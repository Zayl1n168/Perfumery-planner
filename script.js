import { initializeApp } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-auth.js";
import { initializeFirestore, collection, addDoc, query, where, getDocs, serverTimestamp, deleteDoc, doc, updateDoc, getDoc, Timestamp, setDoc, arrayUnion, arrayRemove, runTransaction } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyAe2qcNrIGYBh8VW_rp8ASRi1G6tkqUZMA",
  authDomain: "perfumery-planner.firebaseapp.com",
  projectId: "perfumery-planner",
  storageBucket: "perfumery-planner.firebasestorage.app",
  messagingSenderId: "117069368025",
  appId: "1:117069368025:web:97d3d5398c082946284cc8"
};

const app = initializeApp(firebaseConfig);
const db = initializeFirestore(app, { experimentalForceLongPolling: true, useFetchStreams: false });
const auth = getAuth(app);
const provider = new GoogleAuthProvider();

// --- STATE ---
let inventoryCache = {};        // name -> price per mL, for cost lookups (owned stock)
let wishlistCache = {};         // name -> price per mL, for cost lookups (planned/not-yet-owned)
let inventoryNameSet = new Set();
let wishlistNameSet = new Set();
let inventoryItemsCache = [];   // raw inventory docs, for search/render
let wishlistItemsCache = [];    // raw wishlist docs, for search/render
let feedCaches = { home: [], my: [], accords: [] };
let batchesCache = [];
let editFormulaId = null;
let currentMode = "perfume";
let currentPageId = "dashboard";
let userCache = {};                      // uid -> { displayName, photoURL }
let sharedCaches = { my: [], accords: [] };
let editMeta = null;                     // while editing an existing formula: { ownerUid, rev, snapshot }
const ACCORDS = [
    'Aldehydic', 'Amber', 'Animalic', 'Aquatic', 'Aromatic', 'Balsamic', 'Boozy', 'Chocolate',
    'Citrus', 'Coconut', 'Coffee', 'Earthy', 'Floral', 'Fresh', 'Fruity', 'Gourmand', 'Green',
    'Herbal', 'Honey', 'Leather', 'Marine', 'Metallic', 'Mossy', 'Musky', 'Nutty', 'Oriental',
    'Ozonic', 'Powdery', 'Resinous', 'Rummy', 'Salty', 'Smoky', 'Soapy', 'Spicy', 'Sweet',
    'Tobacco', 'Tropical', 'Vanilla', 'Warm Spicy', 'White Floral', 'Woody'
];

// ==========================================
// PROFILES, SHARING & VERSIONING HELPERS
// ==========================================
function firstName(full) { return (full || '').trim().split(/\s+/)[0] || 'Perfumer'; }
function initials(name) { return (name || '?').trim().split(/\s+/).map(p => p[0]).join('').slice(0, 2).toUpperCase(); }
function avatarHTML(profile, size = 'sm') {
    const name = (profile && profile.displayName) || '?';
    return (profile && profile.photoURL)
        ? `<img class="avatar avatar-${size}" src="${escHTML(profile.photoURL)}" alt="${escHTML(name)}" referrerpolicy="no-referrer">`
        : `<span class="avatar avatar-${size} avatar-initials" title="${escHTML(name)}">${escHTML(initials(name))}</span>`;
}
function initialsAvatarURI(name) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#e9dfc6"/><text x="32" y="41" font-family="Arial" font-size="26" font-weight="700" text-anchor="middle" fill="#8c5f22">${escHTML(initials(name))}</text></svg>`;
    return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}
const profileName = (uid) => (userCache[uid] && userCache[uid].displayName) || 'Anonymous perfumer';

async function ensureProfiles(uids) {
    const missing = [...new Set(uids)].filter(u => u && !userCache[u]);
    await Promise.all(missing.map(async (uid) => {
        try {
            const snap = await getDoc(doc(db, 'users', uid));
            userCache[uid] = snap.exists() ? snap.data() : { displayName: 'Anonymous perfumer' };
        } catch (err) { userCache[uid] = { displayName: 'Anonymous perfumer' }; }
    }));
}

// Creates (or refreshes) the signed-in user's public profile + email lookup entry.
async function ensureOwnProfile(user) {
    const fallback = { displayName: firstName(user.displayName), photoURL: user.photoURL || '' };
    try {
        const ref = doc(db, 'users', user.uid);
        const snap = await getDoc(ref);
        if (!snap.exists()) {
            await setDoc(ref, fallback);
            userCache[user.uid] = fallback;
        } else {
            userCache[user.uid] = { ...snap.data() };
            if ((snap.data().photoURL || '') !== fallback.photoURL) {
                await setDoc(ref, { photoURL: fallback.photoURL }, { merge: true });
                userCache[user.uid].photoURL = fallback.photoURL;
            }
        }
        if (user.email) await setDoc(doc(db, 'userEmails', user.email.toLowerCase()), { uid: user.uid });
    } catch (err) {
        console.warn('Profile sync failed (are the new Firestore rules published?)', err);
        userCache[user.uid] = userCache[user.uid] || fallback;
    }
}

function timeAgo(ts) {
    const ms = ts && ts.toMillis ? ts.toMillis() : Date.now();
    const sec = Math.floor((Date.now() - ms) / 1000);
    if (sec < 60) return 'just now';
    if (sec < 3600) return Math.floor(sec / 60) + ' min ago';
    if (sec < 86400) return Math.floor(sec / 3600) + ' h ago';
    if (sec < 604800) return Math.floor(sec / 86400) + ' d ago';
    return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function snapshotOf(d) {
    return {
        name: d.name || '', baseAmount: d.baseAmount || 0, creationType: d.creationType || 'Original',
        inspiredName: d.inspiredName || '', isAccord: d.isAccord === true, composition: d.composition || [],
        pyramid: d.pyramid || null, concentration: d.concentration || '', bottleCost: d.bottleCost || 0
    };
}

function diffSummary(prev, next) {
    const toMap = (arr) => { const m = {}; (arr || []).forEach(c => { m[(c.name || '').toLowerCase().trim()] = { name: c.name, ml: parseFloat(c.ml) || 0 }; }); return m; };
    const a = toMap(prev.composition), b = toMap(next.composition);
    const added = Object.keys(b).filter(k => !a[k]).map(k => b[k].name);
    const removed = Object.keys(a).filter(k => !b[k]).map(k => a[k].name);
    const changed = Object.keys(b).filter(k => a[k] && Math.abs(a[k].ml - b[k].ml) > 1e-9).map(k => b[k].name);
    const parts = [];
    if (added.length) parts.push('Added ' + added.join(', '));
    if (removed.length) parts.push('Removed ' + removed.join(', '));
    if (changed.length) parts.push('Changed amount of ' + changed.join(', '));
    if (JSON.stringify(prev.pyramid || null) !== JSON.stringify(next.pyramid || null)) parts.push('Edited notes pyramid');
    if ((prev.name || '') !== (next.name || '')) parts.push('Renamed');
    if (['baseAmount', 'concentration', 'bottleCost', 'creationType', 'inspiredName'].some(k => String(prev[k] || '') !== String(next[k] || ''))) parts.push('Edited details');
    return (parts.join(' · ') || 'No changes').slice(0, 220);
}

function revisionDoc(rev, content, summary) {
    const me = auth.currentUser.uid;
    return { rev, savedBy: me, savedByName: profileName(me), savedAt: serverTimestamp(), summary, snapshot: snapshotOf(content) };
}

// Every new formula starts at version 1 with a history entry
async function createFormula(data) {
    const me = auth.currentUser.uid;
    const ref = await addDoc(collection(db, 'formulas'), {
        ...data, uid: me, editors: [], rev: 1, lastEditedBy: me,
        createdAt: serverTimestamp(), updatedAt: serverTimestamp()
    });
    try { await addDoc(collection(db, 'formulas', ref.id, 'revisions'), revisionDoc(1, data, 'Created')); }
    catch (err) { console.warn('Could not write the first history entry', err); }
    return ref;
}

async function deleteFormulaCascade(id) {
    for (const sub of ['revisions', 'notes']) {
        try {
            const snap = await getDocs(collection(db, 'formulas', id, sub));
            await Promise.all(snap.docs.map(d => deleteDoc(doc(db, 'formulas', id, sub, d.id))));
        } catch (err) { console.warn('Could not clean up ' + sub, err); }
    }
    await deleteDoc(doc(db, 'formulas', id));
}

// ==========================================
// UNITS  (everything is stored in mL; mg is an entry/display unit that uses material density)
// ==========================================
let unit = localStorage.getItem('unit') === 'mg' ? 'mg' : 'ml';
let densityCache = {};   // lowercase name -> g/mL (Stockroom wins over Wishlist)
const unitLabel = () => unit === 'mg' ? 'mg' : 'mL';
const displayDp = () => unit === 'mg' ? 3 : 6;
function densityFor(name) { return densityCache[(name || '').toLowerCase().trim()] || 1; }
function mlToUnit(ml, d = 1) { return unit === 'mg' ? ml * d * 1000 : ml; }
function unitToMl(v, d = 1) { return unit === 'mg' ? v / (d * 1000) : v; }
function fmtNum(v, dp = 3) {
    if (!isFinite(v)) return '0';
    const out = parseFloat(v.toFixed(dp)).toString();
    return (out === '0' && v > 0) ? v.toPrecision(2) : out;
}
function fmtWith(ml, d = 1) { return fmtNum(mlToUnit(ml, d), displayDp()) + ' ' + unitLabel(); }
function fmtAmount(ml, name) { return fmtWith(ml, densityFor(name)); }
function money(v) { return '$' + ((v > 0 && v < 0.1) ? v.toFixed(3) : v.toFixed(2)); }

// ==========================================
// TOAST
// ==========================================
function toast(message, type = 'default') {
    const root = document.getElementById('toast-root');
    const el = document.createElement('div');
    el.className = 'toast' + (type === 'error' ? ' toast-error' : '');
    el.innerText = message;
    root.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
        el.classList.remove('show');
        setTimeout(() => el.remove(), 300);
    }, 3200);
}

// ==========================================
// MODAL SYSTEM
// ==========================================
function closeModal() {
    const root = document.getElementById('modal-root');
    root.innerHTML = '';
}

function openModal({ title, desc = '', bodyHTML = '', actions }) {
    const root = document.getElementById('modal-root');
    root.innerHTML = `
        <div class="modal-overlay" id="active-modal-overlay">
            <div class="modal-card" role="dialog" aria-modal="true">
                <h3>${title}</h3>
                ${desc ? `<p class="modal-desc">${desc}</p>` : ''}
                <div id="modal-body">${bodyHTML}</div>
                <div class="modal-actions" id="modal-actions"></div>
            </div>
        </div>`;
    document.getElementById('active-modal-overlay').addEventListener('click', (e) => {
        if (e.target.id === 'active-modal-overlay') closeModal();
    });
    const actionsEl = document.getElementById('modal-actions');
    actions.forEach(a => {
        const btn = document.createElement('button');
        btn.className = a.className || 'btn-secondary';
        btn.innerText = a.label;
        btn.onclick = a.onClick;
        actionsEl.appendChild(btn);
    });
    return document.getElementById('modal-body');
}

function confirmModal(message, confirmLabel = 'Confirm') {
    return new Promise((resolve) => {
        openModal({
            title: 'Are you sure?',
            desc: message,
            actions: [
                { label: 'Cancel', className: 'btn-secondary', onClick: () => { closeModal(); resolve(false); } },
                { label: confirmLabel, className: 'btn-danger', onClick: () => { closeModal(); resolve(true); } }
            ]
        });
    });
}

// New batch modal: name + start date + optional cure duration
function newBatchModal(defaultName) {
    const today = new Date().toISOString().slice(0, 10);
    return new Promise((resolve) => {
        const body = openModal({
            title: 'Start a Batch',
            desc: 'Name this batch and, if you know it, set a target cure time so you can track maceration progress. Backdate the start if this batch has already been macerating a while.',
            bodyHTML: `
                <div class="field">
                    <label class="input-label">Batch Name</label>
                    <input type="text" id="modal-batch-name" value="${defaultName.replace(/"/g, '&quot;')}">
                </div>
                <div class="field">
                    <label class="input-label">Start Date</label>
                    <input type="date" id="modal-batch-date" value="${today}" max="${today}">
                </div>
                <div class="field">
                    <label class="input-label">Target Cure Time (optional)</label>
                    <div class="chip-row" id="cure-chip-row">
                        ${[7, 14, 30, 60, 90].map(d => `<button type="button" class="chip-option" data-days="${d}">${d} days</button>`).join('')}
                        <button type="button" class="chip-option" data-days="0">No target</button>
                    </div>
                </div>
            `,
            actions: [
                { label: 'Cancel', className: 'btn-secondary', onClick: () => { closeModal(); resolve(null); } },
                { label: 'Start Batch', className: 'btn-primary', onClick: () => {
                    const name = document.getElementById('modal-batch-name').value.trim();
                    if (!name) { toast('Give your batch a name first.', 'error'); return; }
                    const startDate = document.getElementById('modal-batch-date').value || today;
                    const selected = body.querySelector('.chip-option.selected');
                    const days = selected ? parseInt(selected.dataset.days, 10) : 0;
                    closeModal();
                    resolve({ name, startDate, targetDays: days || null });
                }}
            ]
        });
        body.querySelectorAll('.chip-option').forEach(chip => {
            chip.onclick = () => {
                body.querySelectorAll('.chip-option').forEach(c => c.classList.remove('selected'));
                chip.classList.add('selected');
            };
        });
    });
}

// Log a past batch with no associated formula (predates the app / no digital record)
function logPastBatchModal() {
    const today = new Date().toISOString().slice(0, 10);
    return new Promise((resolve) => {
        const body = openModal({
            title: 'Log a Past Batch',
            desc: "For batches you made before tracking them here — no formula record required.",
            bodyHTML: `
                <div class="field">
                    <label class="input-label">Batch Name</label>
                    <input type="text" id="modal-past-name" placeholder="e.g. Summer Amber, First Try">
                </div>
                <div class="field">
                    <label class="input-label">Start Date</label>
                    <input type="date" id="modal-past-date" value="${today}" max="${today}">
                </div>
                <div class="field">
                    <label class="input-label">Current Status</label>
                    <div class="chip-row" id="past-status-row">
                        <button type="button" class="chip-option" data-status="macerating">Still Macerating</button>
                        <button type="button" class="chip-option selected" data-status="bottled">Already Bottled</button>
                    </div>
                </div>
                <div class="field">
                    <label class="input-label">Target Cure Time (optional, if still macerating)</label>
                    <div class="chip-row" id="past-cure-row">
                        ${[7, 14, 30, 60, 90].map(d => `<button type="button" class="chip-option" data-days="${d}">${d} days</button>`).join('')}
                        <button type="button" class="chip-option" data-days="0">No target</button>
                    </div>
                </div>
                <div class="field">
                    <label class="input-label">Notes (optional)</label>
                    <textarea id="modal-past-notes" placeholder="What's in it, how it's evolved, anything you remember…"></textarea>
                </div>
            `,
            actions: [
                { label: 'Cancel', className: 'btn-secondary', onClick: () => { closeModal(); resolve(null); } },
                { label: 'Log Batch', className: 'btn-primary', onClick: () => {
                    const name = document.getElementById('modal-past-name').value.trim();
                    if (!name) { toast('Give your batch a name first.', 'error'); return; }
                    const startDate = document.getElementById('modal-past-date').value || today;
                    const statusChip = body.querySelector('#past-status-row .chip-option.selected');
                    const cureChip = body.querySelector('#past-cure-row .chip-option.selected');
                    const notes = document.getElementById('modal-past-notes').value.trim();
                    closeModal();
                    resolve({
                        name, startDate, notes,
                        status: statusChip ? statusChip.dataset.status : 'bottled',
                        targetDays: cureChip ? (parseInt(cureChip.dataset.days, 10) || null) : null
                    });
                }}
            ]
        });
        body.querySelectorAll('#past-status-row .chip-option').forEach(chip => {
            chip.onclick = () => { body.querySelectorAll('#past-status-row .chip-option').forEach(c => c.classList.remove('selected')); chip.classList.add('selected'); };
        });
        body.querySelectorAll('#past-cure-row .chip-option').forEach(chip => {
            chip.onclick = () => { body.querySelectorAll('#past-cure-row .chip-option').forEach(c => c.classList.remove('selected')); chip.classList.add('selected'); };
        });
    });
}

// Manage batch modal: notes + status toggle
function manageBatchModal(batchData) {
    return new Promise((resolve) => {
        openModal({
            title: batchData.batchName || 'Batch',
            bodyHTML: `
                <div class="field">
                    <label class="input-label">Notes</label>
                    <textarea id="modal-batch-notes" placeholder="Dilution tweaks, scent evolution, next steps…">${batchData.notes || ''}</textarea>
                </div>
            `,
            actions: [
                { label: 'Cancel', className: 'btn-secondary', onClick: () => { closeModal(); resolve(null); } },
                { label: batchData.status === 'bottled' ? 'Reopen Batch' : 'Mark as Bottled', className: 'btn-secondary', onClick: () => {
                    const notes = document.getElementById('modal-batch-notes').value.trim();
                    closeModal();
                    resolve({ notes, toggleStatus: true });
                }},
                { label: 'Save Notes', className: 'btn-primary', onClick: () => {
                    const notes = document.getElementById('modal-batch-notes').value.trim();
                    closeModal();
                    resolve({ notes, toggleStatus: false });
                }}
            ]
        });
    });
}

// Edit / restock inventory modal
function editInventoryModal(item) {
    const d0 = item.density || 1;
    const u = unitLabel();
    const show = (ml) => (ml == null || ml === '') ? '' : fmtNum(mlToUnit(ml, d0), displayDp());
    return new Promise((resolve) => {
        openModal({
            title: 'Edit Material',
            bodyHTML: `
                <div class="field"><label class="input-label">Material Name</label><input type="text" id="modal-inv-name" value="${(item.name || '').replace(/"/g,'&quot;')}"></div>
                <div class="grid-2">
                    <div class="field"><label class="input-label">Bottle Size (${u})</label><input type="number" id="modal-inv-size" value="${show(item.size)}" step="any"></div>
           
