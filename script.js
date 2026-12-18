import { initializeApp } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-auth.js";
import { initializeFirestore, collection, addDoc, query, where, getDocs, serverTimestamp, deleteDoc, doc, updateDoc, getDoc, Timestamp, setDoc, arrayUnion, arrayRemove, runTransaction } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-firestore.js";


// ==========================================
// STARTUP SELF-CHECK (catches mismatched or cached index.html / script.js)
// ==========================================
const APP_VERSION = '2026-12-18-collab';
const REQUIRED_IDS = ['accord-radar-container', 'add-row-btn', 'bar-b', 'bar-h', 'bar-t', 'batch-list', 'bottle-cost-input', 'brand-user', 'collab-banner', 'concentration-bottle-row', 'concentration-select', 'create-eyebrow', 'create-title', 'creation-type', 'dash-batches', 'dash-hero-date', 'dash-hero-title', 'dash-lowstock', 'dash-recent', 'dash-tiles', 'drawer', 'drawer-overlay', 'export-btn', 'fab-btn', 'fab-menu', 'fab-new-accord', 'fab-new-perfume', 'formula-form', 'hamburger-btn', 'history-btn', 'import-btn', 'import-file-input', 'ingredient-rows-container', 'inspired-box', 'inspired-name', 'inv-density', 'inv-lowstock', 'inv-name', 'inv-price', 'inv-qty', 'inv-size', 'inv-stat-count', 'inv-stat-val', 'inv-stat-vol', 'inv-stat-vol-label', 'inventory-form', 'inventory-list', 'landing-signin-btn', 'log-past-batch-btn', 'manual-base-input', 'modal-root', 'name', 'new-accord-btn', 'new-perfume-btn', 'page-signedout', 'profile-btn', 'public-checkbox', 'publish-toggle-row', 'pyramid-percentages', 'pyramid-section', 'search-accords', 'search-batches', 'search-home', 'search-inventory', 'search-my', 'search-wishlist', 'sign-in-btn', 'sign-out-btn', 'stat-allin', 'stat-cost', 'stat-materials', 'stat-materials-label', 'stat-ml', 'theme-icon', 'theme-toggle-btn', 'toast-root', 'unit-mg', 'unit-ml', 'user-avatar', 'user-info', 'visibility-chip-row', 'visibility-choice', 'wish-density', 'wish-name', 'wish-price', 'wish-size', 'wish-stat-count', 'wishlist-form', 'wishlist-list'];
function startupBanner(msg) {
    let el = document.getElementById('latelier-banner');
    if (!el) {
        el = document.createElement('div'); el.id = 'latelier-banner';
        el.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:5000;background:#B3452E;color:#fff;padding:12px 44px 12px 14px;font:14px/1.4 system-ui,sans-serif;';
        el.innerHTML = '<span id="latelier-banner-text"></span><span style="position:absolute;right:14px;top:8px;font-size:22px;cursor:pointer;" onclick="this.parentNode.remove()">&times;</span>';
        document.body.appendChild(el);
    }
    document.getElementById('latelier-banner-text').textContent = msg;
}
{
    const missing = REQUIRED_IDS.filter(id => !document.getElementById(id));
    if (missing.length) {
        const msg = 'Your index.html is out of date (missing: ' + missing.slice(0, 4).join(', ') + (missing.length > 4 ? ', …' : '') + '). Re-upload index.html, style.css & script.js together, then hard-refresh.';
        startupBanner(msg);
        throw new Error(msg);
    }
    const htmlVersion = (document.querySelector('meta[name="app-version"]') || {}).content;
    if (htmlVersion !== APP_VERSION) startupBanner('index.html & script.js are from different versions. Re-upload both, then hard-refresh.');
}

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
                    <div class="field"><label class="input-label">Current Stock (${u})</label><input type="number" id="modal-inv-qty" value="${show(item.qty)}" step="any"></div>
                    <div class="field"><label class="input-label">Total Cost ($)</label><input type="number" id="modal-inv-price" value="${item.price}" step="0.01"></div>
                    <div class="field"><label class="input-label">Low-Stock Alert (${u})</label><input type="number" id="modal-inv-lowstock" value="${show(item.lowStock)}" step="any"></div>
                    <div class="field"><label class="input-label">Density (g/mL)</label><input type="number" id="modal-inv-density" value="${item.density || ''}" placeholder="default 1" step="any"></div>
                </div>
            `,
            actions: [
                { label: 'Cancel', className: 'btn-secondary', onClick: () => { closeModal(); resolve(null); } },
                { label: 'Save Changes', className: 'btn-primary', onClick: () => {
                    const density = parseFloat(document.getElementById('modal-inv-density').value) || null;
                    const d = density || 1;
                    const low = document.getElementById('modal-inv-lowstock').value;
                    resolve({
                        name: document.getElementById('modal-inv-name').value.trim(),
                        size: unitToMl(parseFloat(document.getElementById('modal-inv-size').value || 0), d),
                        qty: unitToMl(parseFloat(document.getElementById('modal-inv-qty').value || 0), d),
                        price: parseFloat(document.getElementById('modal-inv-price').value || 0),
                        lowStock: low ? unitToMl(parseFloat(low), d) : null,
                        density
                    });
                    closeModal();
                }}
            ]
        });
    });
}

// ---------- Share ----------
async function openShareModal(formulaId) {
    const entry = [...feedCaches.my, ...feedCaches.accords, ...feedCaches.home].find(f => f.id === formulaId);
    if (!entry) return;
    let editors = [...(entry.data.editors || [])];
    await ensureProfiles(editors);
    const listHTML = () => editors.length
        ? editors.map(uid => `<div class="share-row">${avatarHTML(userCache[uid], 'sm')}<span class="share-name">${escHTML(profileName(uid))}</span><button type="button" class="btn-text share-remove" data-uid="${uid}">Remove</button></div>`).join('')
        : '<p class="field-hint">Only you can see & edit this right now.</p>';
    const body = openModal({
        title: 'Share “' + escHTML(entry.data.name || 'Untitled') + '”',
        desc: 'Collaborators can edit ingredients & notes, log notes, & browse the version history. Only you can publish, share, or delete.',
        bodyHTML: `<div id="share-list">${listHTML()}</div>
            <div class="share-add"><input type="email" id="share-email" placeholder="Collaborator's Google email"><button type="button" class="btn-primary" id="share-add-btn">Add</button></div>
            <div class="field-hint" id="share-msg"></div>`,
        actions: [{ label: 'Done', className: 'btn-primary', onClick: () => { closeModal(); rerenderCurrentPage(); } }]
    });
    const msg = body.querySelector('#share-msg');
    const refresh = () => { body.querySelector('#share-list').innerHTML = listHTML(); };
    const add = async () => {
        const email = body.querySelector('#share-email').value.trim().toLowerCase();
        if (!email) return;
        msg.textContent = 'Looking up…';
        try {
            const found = await getDoc(doc(db, 'userEmails', email));
            if (!found.exists()) { msg.textContent = 'No account found for that email. Ask them to sign in once to the updated site, then try again.'; return; }
            const uid = found.data().uid;
            if (uid === auth.currentUser.uid) { msg.textContent = "That's you."; return; }
            if (editors.includes(uid)) { msg.textContent = 'Already a collaborator.'; return; }
            await updateDoc(doc(db, 'formulas', formulaId), { editors: arrayUnion(uid) });
            editors.push(uid); entry.data.editors = [...editors];
            await ensureProfiles([uid]);
            body.querySelector('#share-email').value = '';
            msg.textContent = 'Added ' + profileName(uid) + '.';
            refresh();
        } catch (err) { msg.textContent = "Couldn't add that person: " + err.message; }
    };
    body.querySelector('#share-add-btn').onclick = add;
    body.querySelector('#share-email').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
    body.addEventListener('click', async (e) => {
        const rm = e.target.closest('.share-remove');
        if (!rm) return;
        try {
            await updateDoc(doc(db, 'formulas', formulaId), { editors: arrayRemove(rm.dataset.uid) });
            editors = editors.filter(u => u !== rm.dataset.uid); entry.data.editors = [...editors];
            msg.textContent = 'Removed.';
            refresh();
        } catch (err) { msg.textContent = "Couldn't remove: " + err.message; }
    });
}

// ---------- Profile ----------
function openProfileModal() {
    const me = auth.currentUser;
    if (!me) return;
    const current = (userCache[me.uid] && userCache[me.uid].displayName) || firstName(me.displayName);
    openModal({
        title: 'Your profile',
        desc: 'This name appears on your published formulas & next to your edits on shared ones.',
        bodyHTML: `<div class="field"><label class="input-label">Display name</label><input type="text" id="modal-display-name" maxlength="40" value="${escHTML(current)}"></div>
                   <p class="field-hint">Google shares your full name; by default only your first name is used here.</p>`,
        actions: [
            { label: 'Cancel', className: 'btn-secondary', onClick: closeModal },
            { label: 'Save', className: 'btn-primary', onClick: async () => {
                const name = document.getElementById('modal-display-name').value.trim();
                if (!name) { toast('Pick a display name first.', 'error'); return; }
                try {
                    await setDoc(doc(db, 'users', me.uid), { displayName: name, photoURL: me.photoURL || '' }, { merge: true });
                    userCache[me.uid] = { ...(userCache[me.uid] || {}), displayName: name, photoURL: me.photoURL || '' };
                    document.getElementById('brand-user').innerText = name.toUpperCase();
                    closeModal(); toast('Profile updated.'); rerenderCurrentPage();
                } catch (err) { toast("Couldn't save your profile: " + err.message, 'error'); }
            }}
        ]
    });
}

// ---------- Version conflict ----------
function conflictModal(byName) {
    return new Promise((resolve) => {
        openModal({
            title: 'This formula changed',
            desc: `${escHTML(byName)} saved a newer version while you were editing. Your edits have not been saved yet.`,
            actions: [
                { label: 'Cancel', className: 'btn-secondary', onClick: () => { closeModal(); resolve('cancel'); } },
                { label: 'Save mine as a copy', className: 'btn-secondary', onClick: () => { closeModal(); resolve('copy'); } },
                { label: 'Load latest', className: 'btn-primary', onClick: () => { closeModal(); resolve('reload'); } }
            ]
        });
    });
}

// ---------- Version history ----------
async function openHistoryModal() {
    if (!editFormulaId) return;
    const body = openModal({
        title: 'Version history',
        desc: 'Restoring loads a version into the editor. Nothing changes until you save.',
        bodyHTML: '<div id="history-list"><div class="notes-loading">Loading…</div></div>',
        actions: [{ label: 'Close', className: 'btn-secondary', onClick: closeModal }]
    });
    try {
        const snap = await getDocs(collection(db, 'formulas', editFormulaId, 'revisions'));
        const revs = []; snap.forEach(d => revs.push({ id: d.id, ...d.data() }));
        revs.sort((a, b) => (b.rev || 0) - (a.rev || 0));
        await ensureProfiles(revs.map(r => r.savedBy));
        const currentRev = editMeta ? Math.max(editMeta.rev, 1) : 0;
        body.querySelector('#history-list').innerHTML = revs.length ? revs.map(r => `
            <div class="history-row">
                <div class="history-info">
                    <div class="history-meta"><b>v${r.rev}</b> · ${(r.summary || '').startsWith('Original (') ? 'Original state' : escHTML(profileName(r.savedBy)) + ' · ' + timeAgo(r.savedAt)}</div>
                    <div class="history-summary">${escHTML(r.summary || '')}</div>
                </div>
                ${r.rev === currentRev ? '<span class="badge badge-neutral">Current</span>' : `<button type="button" class="btn-secondary history-restore" data-rev="${r.rev}">Restore</button>`}
            </div>`).join('') : '<p class="field-hint">No history recorded yet. A version is stored every time you save.</p>';
        body.querySelectorAll('.history-restore').forEach(btn => btn.onclick = () => {
            const r = revs.find(x => String(x.rev) === btn.dataset.rev);
            closeModal(); restoreSnapshot(r.snapshot, r.rev);
        });
    } catch (err) {
        body.querySelector('#history-list').innerHTML = `<div class="error-state">Couldn't load history: ${escHTML(err.message)}</div>`;
    }
}

// ---------- Notes log (per formula, collaborators only) ----------
const noteMs = (n) => (n.createdAt && n.createdAt.toMillis) ? n.createdAt.toMillis() : Date.now();

async function openNotesLog(panel) {
    const id = panel.dataset.id, ownerUid = panel.dataset.owner;
    panel.style.display = 'block';
    panel.innerHTML = '<div class="notes-loading">Loading notes…</div>';
    try {
        const snap = await getDocs(collection(db, 'formulas', id, 'notes'));
        const notes = []; snap.forEach(d => notes.push({ id: d.id, ...d.data() }));
        notes.sort((a, b) => noteMs(b) - noteMs(a));
        await ensureProfiles(notes.map(n => n.authorUid));
        const me = auth.currentUser.uid;
        panel.innerHTML = `
            <div class="note-compose">
                <textarea class="note-input" placeholder="Log a note: what you changed, how it smells, what to try next…"></textarea>
                <button type="button" class="btn-primary note-add" data-id="${id}">Add note</button>
            </div>
            ${notes.length ? notes.map(n => `
                <div class="note-entry">
                    ${avatarHTML(userCache[n.authorUid], 'sm')}
                    <div class="note-main">
                        <div class="note-meta"><b>${escHTML(profileName(n.authorUid))}</b> · ${timeAgo(n.createdAt)}
                            ${(n.authorUid === me || ownerUid === me) ? `<button type="button" class="btn-text note-del" data-id="${id}" data-note="${n.id}">Delete</button>` : ''}</div>
                        <div class="note-text">${escHTML(n.text).replace(/\n/g, '<br>')}</div>
                    </div>
                </div>`).join('') : '<p class="field-hint">No notes yet. Log the first one.</p>'}`;
    } catch (err) {
        panel.innerHTML = `<div class="error-state">Couldn't load notes: ${escHTML(err.message)}</div>`;
    }
}

// ==========================================
// CORE APP LOGIC / NAV
// ==========================================
function setActivePage(pageId) {
    if (!auth.currentUser && pageId !== 'signedout') {   // signed out: only the welcome screen is available
        document.querySelectorAll('.page').forEach(p => p.style.display = 'none');
        document.getElementById('page-signedout').style.display = 'block';
        document.getElementById('drawer').classList.remove('open');
        document.getElementById('drawer-overlay').classList.remove('show');
        return;
    }
    currentPageId = pageId;
    document.querySelectorAll('.page').forEach(p => p.style.display = 'none');
    document.getElementById('page-' + pageId).style.display = 'block';
    document.getElementById('drawer').classList.remove('open');
    document.getElementById('drawer-overlay').classList.remove('show');
    document.querySelectorAll('.drawer-item').forEach(i => i.classList.toggle('active', i.dataset.page === pageId));
    closeFabMenu();

    if (pageId === 'dashboard') loadDashboard();
    if (pageId === 'home') loadFeed('home');
    if (pageId === 'my') loadFeed('my');
    if (pageId === 'accords') loadFeed('accords');
    if (pageId === 'batches') loadBatches();
    if (pageId === 'inventory') renderInventoryList();
    if (pageId === 'wishlist') renderWishlistList();
}

async function syncAllData() {
    if (!auth.currentUser) return;
    try {
        const [invSnap, wishSnap] = await Promise.all([
            getDocs(query(collection(db, "inventory"), where("uid", "==", auth.currentUser.uid))),
            getDocs(query(collection(db, "wishlist"), where("uid", "==", auth.currentUser.uid)))
        ]);
        inventoryCache = {}; inventoryNameSet = new Set(); densityCache = {};
        invSnap.forEach(d => {
            const item = d.data();
            const name = (item.name || "Unknown").toLowerCase().trim();
            inventoryCache[name] = (item.price || 0) / (item.size || 1);
            inventoryNameSet.add(name);
            if (item.density) densityCache[name] = item.density;
        });
        wishlistCache = {}; wishlistNameSet = new Set();
        wishSnap.forEach(d => {
            const item = d.data();
            const name = (item.name || "Unknown").toLowerCase().trim();
            wishlistCache[name] = (item.price || 0) / (item.size || 1);
            wishlistNameSet.add(name);
            if (item.density && !densityCache[name]) densityCache[name] = item.density;
        });
    } catch (err) {
        console.error("Failed to sync inventory/wishlist cache:", err);
    }
}

function priceForMaterial(name) {
    return inventoryCache[name] || wishlistCache[name] || 0;
}

function skeletonHTML(n = 2) {
    let out = '';
    for (let i = 0; i < n; i++) {
        out += `<div class="skeleton-panel"><div class="skel-line w-40"></div><div class="skel-line w-60"></div><div class="skel-line w-full"></div></div>`;
    }
    return out;
}

function emptyStateHTML(icon, message) {
    return `<div class="empty-state"><div class="eyebrow-icon">${icon}</div><p>${message}</p></div>`;
}

// ==========================================
// ACCORD COMPASS (signature radial chart)
// ==========================================
function buildAccordCompass(accordTotals, pureOils, mini = false) {
    const activeAccords = ACCORDS.filter(a => (accordTotals[a] || 0) > 0);
    if (!activeAccords.length || pureOils <= 0) return '';

    const size = 280, center = 140, maxR = mini ? 110 : 95, labelR = 118;
    const n = activeAccords.length;
    const angleStep = (Math.PI * 2) / n;
    const startAngle = -Math.PI / 2;

    const pts = activeAccords.map((acc, i) => ({
        acc, pct: (accordTotals[acc] / pureOils) * 100, angle: startAngle + i * angleStep
    }));

    const maxPct = Math.max(...pts.map(p => p.pct));
    const scaleMax = Math.min(100, Math.max(10, Math.ceil(maxPct / 10) * 10));

    const rings = mini ? '' : [0.25, 0.5, 0.75, 1].map(f =>
        `<circle cx="${center}" cy="${center}" r="${(maxR * f).toFixed(1)}" class="compass-ring" />`
    ).join('');

    const spokes = mini ? '' : pts.map(p => {
        const x = center + maxR * Math.cos(p.angle);
        const y = center + maxR * Math.sin(p.angle);
        return `<line x1="${center}" y1="${center}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="compass-spoke" />`;
    }).join('');

    const dataPoints = pts.map(p => {
        const r = (p.pct / scaleMax) * maxR;
        return { x: center + r * Math.cos(p.angle), y: center + r * Math.sin(p.angle), pct: p.pct, acc: p.acc };
    });

    const polygonPoints = dataPoints.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

    const dots = mini ? '' : dataPoints.map(p =>
        `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3" class="compass-dot" />`
    ).join('');

    const labels = mini ? '' : pts.map(p => {
        const x = center + labelR * Math.cos(p.angle);
        const y = center + labelR * Math.sin(p.angle);
        let anchor = 'middle';
        if (Math.cos(p.angle) > 0.35) anchor = 'start';
        else if (Math.cos(p.angle) < -0.35) anchor = 'end';
        return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" class="compass-label active" dominant-baseline="middle">${p.acc}</text>`;
    }).join('');

    const svg = `<svg viewBox="${mini ? '0 0 280 280' : '-58 -12 396 304'}" class="${mini ? 'compass-mini' : 'compass-svg'}" preserveAspectRatio="xMidYMid meet">
        ${rings}${spokes}<polygon points="${polygonPoints}" class="compass-fill" />${dots}${labels}
    </svg>`;

    if (mini) return svg;

    const top = [...pts].sort((a, b) => b.pct - a.pct).slice(0, 4);
    const legend = `<div class="compass-legend">${top.map(p => `<span class="compass-chip">${p.acc} <b>${p.pct.toFixed(0)}%</b></span>`).join('')}</div>`;

    return `<div class="compass-wrap">${svg}${legend}</div>`;
}

function groupCategoriesByTier(comp) {
    const byTier = { Top: new Set(), Heart: new Set(), Base: new Set() };
    comp.forEach(c => { if (byTier[c.type]) byTier[c.type].add(c.category); });
    return { Top: [...byTier.Top], Heart: [...byTier.Heart], Base: [...byTier.Base] };
}

function tierCategoryHTML(comp) {
    const grouped = groupCategoriesByTier(comp);
    const rows = ['Top', 'Heart', 'Base'].map(tier => grouped[tier].length
        ? `<div class="recipe-tier"><b>${tier}</b><span class="note-chips">${grouped[tier].map(c => `<span class="note-chip t-${tier.toLowerCase()}">${c}</span>`).join('')}</span></div>` : '').join('');
    return rows || '<div class="recipe-tier" style="color:var(--text-light);">No notes logged yet.</div>';
}

function ingredientRowsHTML(comp, baseMl) {
    const rows = [];
    if (baseMl > 0) rows.push(`<div class="recipe-item"><span>Carrier / Base</span><b>${fmtNum(baseMl, 6)} mL</b></div>`);
    comp.forEach(c => {
        const nm = (c.name || '').toLowerCase().trim();
        const planned = !inventoryNameSet.has(nm) && wishlistNameSet.has(nm);
        const pill = c.type ? `<span class="tier-pill t-${c.type.toLowerCase()}">${c.type.charAt(0)}</span>` : '';
        rows.push(`<div class="recipe-item"><span>${pill}${c.name}${planned ? ' <span class="badge badge-neutral" style="font-size:0.58rem; padding:2px 6px;">planned</span>' : ''}</span><b>${fmtAmount(parseFloat(c.ml || 0), nm)}</b></div>`);
    });
    return rows.join('');
}

function computeAccordTotals(comp) {
    const totals = {}; ACCORDS.forEach(a => totals[a] = 0);
    let pureOils = 0;
    comp.forEach(c => {
        const ml = parseFloat(c.ml || 0);
        pureOils += ml;
        if (totals[c.category] !== undefined) totals[c.category] += ml;
    });
    return { totals, pureOils };
}

// ==========================================
// FORMULA BUILDER
// ==========================================
function toggleInspiredField() {
    const box = document.getElementById('inspired-box');
    const type = document.getElementById('creation-type').value;
    box.style.display = type === 'Inspired' ? 'block' : 'none';
}

function toggleVisibilityChoice() {
    const box = document.getElementById('visibility-choice');
    box.style.display = (document.getElementById('public-checkbox').checked && !isEditingAsCollaborator()) ? 'block' : 'none';
}

function setVisibilityChip(value) {
    document.querySelectorAll('#visibility-chip-row .chip-option').forEach(chip => {
        chip.classList.toggle('selected', chip.dataset.vis === value);
    });
}

function getSelectedVisibility() {
    const selected = document.querySelector('#visibility-chip-row .chip-option.selected');
    return selected ? selected.dataset.vis : 'full';
}

document.getElementById('public-checkbox').addEventListener('change', toggleVisibilityChoice);
document.querySelectorAll('#visibility-chip-row .chip-option').forEach(chip => {
    chip.addEventListener('click', () => setVisibilityChip(chip.dataset.vis));
});

// ==========================================
// OLFACTORY PYRAMID (user-written notes, optional)
// ==========================================
const PYR_TIERS = [['top', 'Top'], ['heart', 'Heart'], ['base', 'Base']];
let pyramidNotes = { top: [], heart: [], base: [] };

function escHTML(str) {
    return String(str).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function hasPyramid(p) { return !!p && PYR_TIERS.some(([k]) => (p[k] || []).length); }

function renderPyramidInputs() {
    document.querySelectorAll('.pyr-input').forEach(box => {
        const tier = box.dataset.tier;
        box.querySelector('.pyr-chips').innerHTML = pyramidNotes[tier].map((n, i) =>
            `<span class="note-chip t-${tier} removable">${escHTML(n)}<button type="button" class="chip-x" data-tier="${tier}" data-idx="${i}" aria-label="Remove ${escHTML(n)}">&times;</button></span>`).join('');
    });
}

function addPyramidNotes(tier, raw) {
    raw.split(',').map(t => t.trim()).filter(Boolean).forEach(note => {
        if (!pyramidNotes[tier].some(n => n.toLowerCase() === note.toLowerCase())) pyramidNotes[tier].push(note);
    });
    renderPyramidInputs();
}

function commitPendingPyramidText() {
    document.querySelectorAll('.pyr-input').forEach(box => {
        const input = box.querySelector('input');
        if (input.value.trim()) { addPyramidNotes(box.dataset.tier, input.value); input.value = ''; }
    });
}

document.querySelectorAll('.pyr-input input').forEach(input => {
    const tier = input.closest('.pyr-input').dataset.tier;
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addPyramidNotes(tier, input.value); input.value = ''; }
        else if (e.key === 'Backspace' && !input.value && pyramidNotes[tier].length) { pyramidNotes[tier].pop(); renderPyramidInputs(); }
    });
    input.addEventListener('blur', () => { if (input.value.trim()) { addPyramidNotes(tier, input.value); input.value = ''; } });
});
document.querySelector('#pyramid-section').addEventListener('click', (e) => {
    const x = e.target.closest('.chip-x');
    if (!x) return;
    pyramidNotes[x.dataset.tier].splice(parseInt(x.dataset.idx, 10), 1);
    renderPyramidInputs();
});

function pyramidHTML(p) {
    const tiers = PYR_TIERS.filter(([k]) => (p[k] || []).length).map(([k, label]) => `
        <div class="pyr-tier pyr-${k}">
            <div class="pyr-tier-label">${label}</div>
            <div class="note-chips">${p[k].map(n => `<span class="note-chip t-${k}">${escHTML(n)}</span>`).join('')}</div>
        </div>`).join('');
    return `<div class="pyramid">${tiers}</div>`;
}

// Written pyramid wins; otherwise fall back to the scent families derived from ingredients
function notesViewHTML(data, comp) {
    return hasPyramid(data.pyramid) ? pyramidHTML(data.pyramid) : tierCategoryHTML(comp);
}

function toggleConcentrationRow() {
    const isAccord = currentMode === 'accord';
    document.getElementById('pyramid-section').style.display = isAccord ? 'none' : 'block';
    document.getElementById('concentration-bottle-row').style.display = isAccord ? 'none' : 'grid';
}

function getRowMl(row) {
    const v = parseFloat(row.querySelector('.ing-ml').value);
    if (isNaN(v)) return 0;
    return unitToMl(v, densityFor(row.querySelector('.ing-name').value));
}

function updateFormulaStats() {
    const rows = document.querySelectorAll('.ingredient-row');
    let totalMl = parseFloat(document.getElementById('manual-base-input').value || 0);
    let totalCost = 0, materialsInUnit = 0;
    let t = 0, h = 0, b = 0;
    const accordTotals = {}; ACCORDS.forEach(a => accordTotals[a] = 0);

    rows.forEach(r => {
        const type = r.querySelector('.ing-type').value;
        const name = r.querySelector('.ing-name').value.trim().toLowerCase();
        const ml = getRowMl(r);
        const cat = r.querySelector('.ing-cat').value;

        totalMl += ml;
        materialsInUnit += mlToUnit(ml, densityFor(name));
        if (type === 'Top') t += ml;
        if (type === 'Heart') h += ml;
        if (type === 'Base') b += ml;
        if (accordTotals[cat] !== undefined) accordTotals[cat] += ml;

        totalCost += (ml * priceForMaterial(name));
    });

    const bottleCost = parseFloat(document.getElementById('bottle-cost-input').value || 0);
    document.getElementById('stat-ml').innerText = fmtNum(totalMl, 4) + ' mL';
    document.getElementById('stat-materials').innerText = fmtNum(materialsInUnit, unit === 'mg' ? 3 : 4) + ' ' + unitLabel();
    document.getElementById('stat-cost').innerText = money(totalCost);
    document.getElementById('stat-allin').innerText = money(totalCost + bottleCost);

    const pureOils = t + h + b;
    if (pureOils > 0) {
        const tPct = ((t / pureOils) * 100).toFixed(1);
        const hPct = ((h / pureOils) * 100).toFixed(1);
        const bPct = ((b / pureOils) * 100).toFixed(1);
        document.getElementById('bar-t').style.width = tPct + '%';
        document.getElementById('bar-h').style.width = hPct + '%';
        document.getElementById('bar-b').style.width = bPct + '%';
        document.getElementById('pyramid-percentages').innerText = `T ${tPct}% · H ${hPct}% · B ${bPct}%`;
    } else {
        document.getElementById('bar-t').style.width = '33.3%';
        document.getElementById('bar-h').style.width = '33.3%';
        document.getElementById('bar-b').style.width = '33.3%';
        document.getElementById('pyramid-percentages').innerText = `T 0% · H 0% · B 0%`;
    }

    const radarContainer = document.getElementById('accord-radar-container');
    radarContainer.innerHTML = pureOils > 0
        ? buildAccordCompass(accordTotals, pureOils, false)
        : `<div class="compass-empty">Add ingredients to see the accord compass take shape.</div>`;
}

function createRow(data = { type: 'Top', name: '', ml: '', category: 'Floral' }) {
    const container = document.getElementById('ingredient-rows-container');
    const div = document.createElement('div');
    div.className = 'ingredient-row';
    const hasMl = data.ml !== '' && data.ml != null && !isNaN(parseFloat(data.ml));
    const shown = hasMl ? fmtNum(mlToUnit(parseFloat(data.ml), densityFor(data.name)), displayDp()) : '';
    const safeName = (data.name || '').replace(/"/g, '&quot;');
    div.innerHTML = `
        <select class="ing-type"><option value="Top" ${data.type==='Top'?'selected':''}>T</option><option value="Heart" ${data.type==='Heart'?'selected':''}>H</option><option value="Base" ${data.type==='Base'?'selected':''}>B</option></select>
        <input type="text" placeholder="Material Name" class="ing-name" value="${safeName}" required>
        <input type="number" step="any" min="0" placeholder="${unitLabel()}" class="ing-ml" value="${shown}" required>
        <select class="ing-cat">${ACCORDS.map(a => `<option value="${a}" ${data.category===a?'selected':''}>${a}</option>`).join('')}</select>
        <button type="button" class="btn-danger remove-row" aria-label="Remove ingredient">&times;</button>
    `;
    div.querySelector('.remove-row').onclick = () => { div.remove(); updateFormulaStats(); };
    container.appendChild(div);
    updateFormulaStats();
}

function isEditingAsCollaborator() {
    return !!editMeta && !!auth.currentUser && editMeta.ownerUid !== auth.currentUser.uid;
}

function fillForm(data) {
    document.getElementById('name').value = data.name || '';
    document.getElementById('manual-base-input').value = data.baseAmount || 0;
    document.getElementById('creation-type').value = data.creationType || 'Original';
    document.getElementById('inspired-name').value = data.inspiredName || '';
    document.getElementById('concentration-select').value = data.concentration || '';
    document.getElementById('bottle-cost-input').value = data.bottleCost || '';
    const p = data.pyramid || {};
    pyramidNotes = { top: [...(p.top || [])], heart: [...(p.heart || [])], base: [...(p.base || [])] };
    (data.composition || []).forEach(item => createRow(item));
    if (!(data.composition || []).length) createRow();
}

function restoreSnapshot(snapshot, rev) {
    document.getElementById('ingredient-rows-container').innerHTML = '';
    fillForm(snapshot);
    toggleInspiredField(); renderPyramidInputs(); updateFormulaStats();
    toast(`Version ${rev} loaded into the editor. Review it, then save.`);
}

async function prepareForm(id, mode) {
    currentMode = mode;
    editFormulaId = id;
    editMeta = null;
    setActivePage('create');
    document.getElementById('create-eyebrow').innerText = mode === 'accord' ? 'Accord' : 'Formula';
    document.getElementById('create-title').innerText = id ? "Edit Formula" : (mode === 'accord' ? "New Accord" : "New Perfume");
    document.getElementById('formula-form').reset();
    document.getElementById('ingredient-rows-container').innerHTML = '';
    setVisibilityChip('full');
    pyramidNotes = { top: [], heart: [], base: [] };
    await syncAllData();

    if (id) {
        const snap = await getDoc(doc(db, "formulas", id));
        if (snap.exists()) {
            const data = snap.data();
            editMeta = { ownerUid: data.uid, rev: data.rev || 0, snapshot: snapshotOf(data) };
            document.getElementById('public-checkbox').checked = data.public || false;
            setVisibilityChip(data.publicVisibility || 'full');
            fillForm(data);
        }
    } else {
        createRow();
    }

    const collab = isEditingAsCollaborator();
    const banner = document.getElementById('collab-banner');
    if (collab) {
        await ensureProfiles([editMeta.ownerUid]);
        banner.innerHTML = `Editing <b>${escHTML(profileName(editMeta.ownerUid))}</b>'s ${mode === 'accord' ? 'accord' : 'formula'} as a collaborator. Every save is stored as a new version.`;
        banner.style.display = 'block';
    } else {
        banner.style.display = 'none';
    }
    document.getElementById('publish-toggle-row').style.display = collab ? 'none' : 'flex';
    document.getElementById('history-btn').style.display = id ? 'inline-block' : 'none';

    toggleInspiredField();
    toggleVisibilityChoice();
    toggleConcentrationRow();
    renderPyramidInputs();
    updateFormulaStats();
}

// ==========================================
// RENDERING FEEDS & LISTS
// ==========================================
function matchesSearch(name, term) {
    return !term || (name || '').toLowerCase().includes(term.toLowerCase());
}

function renderFeedCards(containerId, docsArr, type, term, opts = {}) {
    const container = document.getElementById(containerId);
    const filtered = docsArr.filter(d => matchesSearch(d.data.name, term));
    const defaultView = type === 'home' ? 'notes' : 'ingredients';

    if (!docsArr.length) {
        container.innerHTML = emptyStateHTML('🌿', type === 'home'
            ? 'No public formulas yet. Be the first to publish one from My Notebook.'
            : type === 'accords'
                ? 'No accords yet. Build a reusable blend with "+ New Accord".'
                : 'Your notebook is empty. Start your first formula.');
        return;
    }
    if (!filtered.length) {
        container.innerHTML = emptyStateHTML('🔍', `Nothing matches "${term}".`);
        return;
    }

    container.innerHTML = '';
    filtered.forEach(({ id, data }) => {
        const isAccord = data.isAccord === true;
        const comp = data.composition || [];
        const baseMl = parseFloat(data.baseAmount || 0);
        const bottleCost = parseFloat(data.bottleCost || 0);
        let ingredientCost = 0;
        comp.forEach(c => {
            const ml = parseFloat(c.ml || 0);
            const nm = (c.name || "").toLowerCase().trim();
            ingredientCost += (ml * priceForMaterial(nm));
        });
        const { totals, pureOils } = computeAccordTotals(comp);
        const materialsUnit = comp.reduce((sum, c) => sum + mlToUnit(parseFloat(c.ml || 0), densityFor(c.name)), 0);
        const safeName = (data.name || 'Untitled').replace(/'/g, "\\'");
        const typeLabel = data.creationType === 'Inspired' ? `Inspired by ${data.inspiredName}` : `Original ${isAccord ? 'Accord' : 'Creation'}`;
        const me = auth.currentUser ? auth.currentUser.uid : null;
        const editorsList = data.editors || [];
        const isOwner = me === data.uid;
        const canEdit = isOwner || editorsList.includes(me);
        const restricted = !canEdit && data.public && data.publicVisibility === 'notes';
        const showBy = type === 'home' || opts.shared;
        const byLine = showBy
            ? `<div class="card-by">${avatarHTML(userCache[data.uid], 'xs')}<span>by ${isOwner ? 'you' : escHTML(profileName(data.uid))}</span></div>`
            : ((isOwner && editorsList.length) ? `<div class="card-by">${editorsList.slice(0, 4).map(u => avatarHTML(userCache[u], 'xs')).join('')}<span>Shared with ${editorsList.length}</span></div>` : '');
        const compassHTML = pureOils > 0 ? `<div class="compass-card">${buildAccordCompass(totals, pureOils, false)}</div>` : '';

        const tags = `
            ${data.public ? '<div class="specimen-tag is-public">Published</div>' : (isOwner ? '<div class="specimen-tag">Private</div>' : (canEdit ? '<div class="specimen-tag is-shared">Shared</div>' : ''))}
            ${data.concentration && !isAccord ? `<div class="specimen-tag-left">${data.concentration}</div>` : ''}
        `;

        if (restricted) {
            container.insertAdjacentHTML('beforeend', `
                <div class="panel">
                    ${tags}
                    <div class="card-head">
                        <div>
                            <h3 class="card-title">${data.name || "Untitled"}</h3>
                            <div class="card-sub">${typeLabel}</div>
                            ${byLine}
                        </div>
                    </div>
                    <div class="card-body-row">
                        ${compassHTML}
                        <div class="recipe-list">${notesViewHTML(data, comp)}</div>
                    </div>
                    <div class="privacy-note">Amounts are private — this creator has shared notes only.</div>
                </div>`);
            return;
        }

        container.insertAdjacentHTML('beforeend', `
            <div class="panel">
                ${tags}
                <div class="card-head">
                    <div>
                        <h3 class="card-title">${data.name || "Untitled"}</h3>
                        <div class="card-sub">${typeLabel}</div>
                            ${byLine}
                    </div>
                    <div class="card-figures">
                        <strong>${money(ingredientCost)}</strong>
                        <small>${fmtNum(pureOils + baseMl, 4)} mL total</small>
                        ${unit === 'mg' ? `<small>${fmtNum(materialsUnit, 3)} mg materials</small>` : ''}
                        ${bottleCost > 0 ? `<small>All-in: ${money(ingredientCost + bottleCost)}</small>` : ''}
                    </div>
                </div>
                <div class="view-toggle chip-row">
                    <button type="button" class="chip-option view-chip ${defaultView === 'notes' ? 'selected' : ''}" data-view="notes">Notes</button>
                    <button type="button" class="chip-option view-chip ${defaultView === 'ingredients' ? 'selected' : ''}" data-view="ingredients">Ingredients</button>
                </div>
                <div class="card-body-row">
                    ${compassHTML}
                    <div class="recipe-list view-panel view-notes ${defaultView === 'notes' ? 'active' : ''}">${notesViewHTML(data, comp)}</div>
                    <div class="recipe-list view-panel view-ingredients ${defaultView === 'ingredients' ? 'active' : ''}">${ingredientRowsHTML(comp, baseMl)}</div>
                </div>
                <div class="action-row">
                    ${canEdit ? `
                        <button class="btn-primary act-make" data-id="${id}" data-name="${safeName}">Make Batch</button>
                        <button class="btn-secondary act-edit" data-id="${id}" data-mode="${isAccord ? 'accord' : 'perfume'}">Edit</button>
                        ${isOwner ? `<button class="btn-secondary act-share" data-id="${id}">Share</button>` : ''}
                        <button class="btn-secondary act-notes" data-id="${id}">Notes log</button>
                        ${isOwner ? `<button class="btn-danger act-del-form" data-id="${id}" data-type="${type}">Delete</button>` : ''}
                    ` : `<button class="btn-primary act-make" data-id="${id}" data-name="${safeName}">Mix This</button>`}
                </div>
                ${canEdit ? `<div class="notes-log" data-id="${id}" data-owner="${data.uid}" style="display:none;"></div>` : ''}
            </div>`);
    });
}

function renderSharedCards(type, term) {
    const wrap = document.getElementById('shared-wrap-' + type);
    if (!wrap) return;
    const docs = sharedCaches[type] || [];
    wrap.style.display = docs.length ? 'block' : 'none';
    if (docs.length) renderFeedCards('shared-' + type, docs, type, term, { shared: true });
}

async function loadFeed(type) {
    const containerId = type === 'home' ? 'cards' : (type === 'my' ? 'my-cards' : 'accord-list');
    const container = document.getElementById(containerId);
    if (!container) return;

    container.innerHTML = skeletonHTML();
    await syncAllData();

    try {
        const me = auth.currentUser.uid;
        let q = query(collection(db, "formulas"), where("uid", "==", me));
        if (type === 'home') q = query(collection(db, "formulas"), where("public", "==", true));
        const wantsShared = type !== 'home';

        const [snap, sharedSnap] = await Promise.all([
            getDocs(q),
            wantsShared
                ? getDocs(query(collection(db, "formulas"), where("editors", "array-contains", me))).catch(err => { console.warn('Shared-with-me query failed', err); return null; })
                : Promise.resolve(null)
        ]);

        const keep = (data) => {
            const isAccord = data.isAccord === true;
            return !((type === 'home' && isAccord) || (type === 'my' && isAccord) || (type === 'accords' && !isAccord));
        };
        const docsArr = []; snap.forEach(d => { if (keep(d.data())) docsArr.push({ id: d.id, data: d.data() }); });
        const sharedArr = []; if (sharedSnap) sharedSnap.forEach(d => { if (keep(d.data())) sharedArr.push({ id: d.id, data: d.data() }); });

        await ensureProfiles([...docsArr, ...sharedArr].flatMap(f => [f.data.uid, ...(type === 'home' ? [] : (f.data.editors || []))]));

        feedCaches[type] = docsArr;
        if (wantsShared) sharedCaches[type] = sharedArr;
        const term = (document.getElementById('search-' + type) || {}).value || '';
        renderFeedCards(containerId, docsArr, type, term);
        if (wantsShared) renderSharedCards(type, term);
    } catch (err) {
        container.innerHTML = `<div class="error-state">Couldn't load this feed: ${err.message}</div>`;
    }
}

function renderBatchCards(term) {
    const list = document.getElementById('batch-list');
    const filtered = batchesCache.filter(b => matchesSearch(b.data.batchName, term));

    if (!batchesCache.length) {
        list.innerHTML = emptyStateHTML('🧪', 'No batches macerating. Start one from a formula in My Notebook.');
        return;
    }
    if (!filtered.length) {
        list.innerHTML = emptyStateHTML('🔍', `Nothing matches "${term}".`);
        return;
    }

    list.innerHTML = '';
    filtered.forEach(({ id, data }) => {
        const created = data.createdAt ? data.createdAt.toDate() : new Date();
        const diffDays = Math.floor((new Date() - created) / (1000 * 60 * 60 * 24));
        const comp = data.composition || [];
        const baseMl = data.baseAmount || 0;
        const status = data.status || 'macerating';
        const isBottled = status === 'bottled';
        const targetDays = data.targetDays || null;
        const pct = targetDays ? Math.min(100, Math.round((diffDays / targetDays) * 100)) : null;

        list.insertAdjacentHTML('beforeend', `
            <div class="batch-panel ${isBottled ? 'is-bottled' : ''}">
                <div class="batch-head">
                    <div>
                        <h3 class="batch-title">${data.batchName || "Unnamed Batch"}</h3>
                        <span class="badge ${isBottled ? 'badge-bottled' : 'badge-macerating'}">${isBottled ? 'Bottled' : `Macerating · Day ${diffDays}`}</span>
                        ${!data.formulaId ? '<span class="badge badge-manual">Manually Logged</span>' : ''}
                    </div>
                </div>

                ${!isBottled && targetDays ? `
                    <div class="progress-track"><div class="progress-fill" style="width:${pct}%;"></div></div>
                    <div class="progress-label"><span>Day ${diffDays} of ${targetDays}</span><span>${pct}%</span></div>
                ` : ''}

                ${(comp.length || baseMl > 0) ? `
                    <div class="recipe-list" style="margin-top:14px;">
                        ${baseMl > 0 ? `<div class="recipe-item"><span>Carrier / Base</span><b>${fmtNum(parseFloat(baseMl), 6)} mL</b></div>` : ''}
                        ${comp.map(c => `<div class="recipe-item"><span>${c.name}</span><b>${fmtAmount(parseFloat(c.ml || 0), c.name)}</b></div>`).join('')}
                    </div>
                ` : ''}

                ${data.notes ? `<div class="batch-notes">${data.notes}</div>` : ''}

                <div class="action-row">
                    <button class="btn-secondary act-manage-batch" data-id="${id}">Notes &amp; Status</button>
                    <button class="btn-danger act-del-batch" data-id="${id}">Dispose Batch</button>
                </div>
            </div>`);
    });
}

async function loadBatches() {
    const list = document.getElementById('batch-list');
    list.innerHTML = skeletonHTML();
    await syncAllData();
    try {
        const q = query(collection(db, "batches"), where("uid", "==", auth.currentUser.uid));
        const snap = await getDocs(q);
        batchesCache = [];
        snap.forEach(d => batchesCache.push({ id: d.id, data: d.data() }));
        const searchInput = document.getElementById('search-batches');
        renderBatchCards(searchInput ? searchInput.value : '');
    } catch (err) {
        list.innerHTML = `<div class="error-state">Couldn't load batches: ${err.message}</div>`;
    }
}

function renderInventoryRows(term) {
    const list = document.getElementById('inventory-list');
    const filtered = inventoryItemsCache.filter(i => matchesSearch(i.data.name, term));

    let totalValuation = 0, totalVolume = 0, itemCount = inventoryItemsCache.length;
    inventoryItemsCache.forEach(({ data }) => {
        const costPerMl = (data.price || 0) / (data.size || 1);
        totalValuation += (data.qty || 0) * costPerMl;
        totalVolume += mlToUnit(data.qty || 0, data.density || 1);
    });
    document.getElementById('inv-stat-count').innerText = itemCount;
    document.getElementById('inv-stat-vol').innerText = fmtNum(totalVolume, 3) + ' ' + unitLabel();
    document.getElementById('inv-stat-vol-label').innerText = unit === 'mg' ? 'Stock Weight' : 'Stock Volume';
    document.getElementById('inv-stat-val').innerText = money(totalValuation);

    if (!inventoryItemsCache.length) {
        list.innerHTML = emptyStateHTML('📦', 'Your stockroom is empty. Add your first material above.');
        return;
    }
    if (!filtered.length) {
        list.innerHTML = emptyStateHTML('🔍', `Nothing matches "${term}".`);
        return;
    }

    list.innerHTML = '';
    filtered.forEach(({ id, data }) => {
        const qty = parseFloat(data.qty || 0);
        const price = parseFloat(data.price || 0);
        const size = parseFloat(data.size || 1);
        const costPerMl = price / size;
        const value = qty * costPerMl;
        const isLow = data.lowStock && qty <= data.lowStock;

        list.insertAdjacentHTML('beforeend', `
            <div class="panel inv-row">
                <div>
                    <b>${data.name || "Unknown Material"}</b> ${isLow ? '<span class="badge badge-low">Low Stock</span>' : ''}<br>
                    <span class="inv-meta">${fmtWith(qty, data.density || 1)} remaining · ${unit === 'mg' ? money(costPerMl / (data.density || 1)) + '/g' : money(costPerMl) + '/mL'}</span>
                </div>
                <div class="inv-right">
                    <strong class="inv-value">${money(value)}</strong>
                    <div class="inv-actions">
                        <button class="btn-secondary act-edit-inv" data-id="${id}" aria-label="Edit material">Edit</button>
                        <button class="btn-danger act-del-inv" data-id="${id}" aria-label="Remove material">&times;</button>
                    </div>
                </div>
            </div>`);
    });
}

async function renderInventoryList() {
    const list = document.getElementById('inventory-list');
    if (!list) return;
    list.innerHTML = skeletonHTML(3);
    try {
        const q = query(collection(db, "inventory"), where("uid", "==", auth.currentUser.uid));
        const snap = await getDocs(q);
        inventoryItemsCache = [];
        snap.forEach(d => inventoryItemsCache.push({ id: d.id, data: d.data() }));
        const searchInput = document.getElementById('search-inventory');
        renderInventoryRows(searchInput ? searchInput.value : '');
    } catch (err) {
        list.innerHTML = `<div class="error-state">Couldn't load the stockroom: ${err.message}</div>`;
    }
}

// ==========================================
// DASHBOARD
// ==========================================
async function loadDashboard() {
    const batchesEl = document.getElementById('dash-batches');
    const lowStockEl = document.getElementById('dash-lowstock');
    const recentEl = document.getElementById('dash-recent');
    const hour = new Date().getHours();
    const greet = hour < 12 ? 'Good morning' : (hour < 18 ? 'Good afternoon' : 'Good evening');
    const first = (userCache[auth.currentUser.uid] && userCache[auth.currentUser.uid].displayName) || (auth.currentUser.displayName || '').split(' ')[0];
    document.getElementById('dash-hero-title').innerText = greet + (first ? ', ' + first : '');
    document.getElementById('dash-hero-date').innerText = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    batchesEl.innerHTML = skeletonHTML(1);
    lowStockEl.innerHTML = skeletonHTML(1);
    recentEl.innerHTML = skeletonHTML(1);

    try {
        const [batchSnap, invSnap, formSnap] = await Promise.all([
            getDocs(query(collection(db, "batches"), where("uid", "==", auth.currentUser.uid))),
            getDocs(query(collection(db, "inventory"), where("uid", "==", auth.currentUser.uid))),
            getDocs(query(collection(db, "formulas"), where("uid", "==", auth.currentUser.uid)))
        ]);

        // At-a-glance tiles
        let perfumeCount = 0, accordCount = 0, activeBatches = 0, stockValue = 0;
        formSnap.forEach(d => { d.data().isAccord ? accordCount++ : perfumeCount++; });
        batchSnap.forEach(d => { if ((d.data().status || 'macerating') !== 'bottled') activeBatches++; });
        invSnap.forEach(d => { const x = d.data(); stockValue += (x.qty || 0) * ((x.price || 0) / (x.size || 1)); });
        document.getElementById('dash-tiles').innerHTML = [
            ['Perfumes', perfumeCount], ['Accords', accordCount], ['Active Batches', activeBatches], ['Stock Value', money(stockValue)]
        ].map(([label, val]) => `<div class="stat-box"><span>${label}</span><strong>${val}</strong></div>`).join('');

        // Batches nearing ready: macerating, has a target, within 3 days or overdue
        const nearing = [];
        batchSnap.forEach(d => {
            const data = d.data();
            if ((data.status || 'macerating') === 'bottled' || !data.targetDays) return;
            const created = data.createdAt ? data.createdAt.toDate() : new Date();
            const diffDays = Math.floor((new Date() - created) / (1000 * 60 * 60 * 24));
            const daysLeft = data.targetDays - diffDays;
            if (daysLeft <= 3) nearing.push({ id: d.id, name: data.batchName, diffDays, targetDays: data.targetDays, daysLeft });
        });
        nearing.sort((a, b) => a.daysLeft - b.daysLeft);
        batchesEl.innerHTML = nearing.length ? nearing.map(b => `
            <div class="panel dash-row">
                <div><b>${b.name || 'Unnamed Batch'}</b></div>
                <span class="dash-meta">${b.daysLeft <= 0 ? 'Ready now' : `Ready in ${b.daysLeft}d`} · Day ${b.diffDays} of ${b.targetDays}</span>
            </div>`).join('') : emptyStateHTML('🧪', 'No batches nearing their cure target.');

        // Low stock
        const low = [];
        invSnap.forEach(d => {
            const data = d.data();
            if (data.lowStock && (data.qty || 0) <= data.lowStock) low.push({ id: d.id, name: data.name, qty: data.qty, density: data.density });
        });
        lowStockEl.innerHTML = low.length ? low.map(i => `
            <div class="panel dash-row">
                <div><b>${i.name}</b></div>
                <span class="badge badge-low">${fmtWith(i.qty || 0, i.density || 1)} left</span>
            </div>`).join('') : emptyStateHTML('📦', 'Nothing running low.');

        // Recent formulas (client-sorted, no index required)
        const forms = [];
        formSnap.forEach(d => {
            const data = d.data();
            const ts = data.updatedAt || data.createdAt;
            forms.push({ id: d.id, data, sortKey: ts ? ts.toMillis() : 0 });
        });
        forms.sort((a, b) => b.sortKey - a.sortKey);
        const recent = forms.slice(0, 5);
        recentEl.innerHTML = recent.length ? recent.map(f => `
            <div class="panel dash-row">
                <div><b>${f.data.name || 'Untitled'}</b></div>
                <span class="badge badge-neutral">${f.data.isAccord ? 'Accord' : 'Perfume'}</span>
            </div>`).join('') : emptyStateHTML('📓', 'No formulas yet — start your first one.');

    } catch (err) {
        batchesEl.innerHTML = `<div class="error-state">Couldn't load dashboard: ${err.message}</div>`;
        lowStockEl.innerHTML = ''; recentEl.innerHTML = '';
    }
}

// ==========================================
// IMPORT / EXPORT
// ==========================================
function importPickerModal(formulasArr) {
    return new Promise((resolve) => {
        const body = openModal({
            title: 'Import Formulas',
            desc: `Found ${formulasArr.length} formula${formulasArr.length === 1 ? '' : 's'} in this file. Choose which to bring into your notebook.`,
            bodyHTML: `
                <button type="button" class="btn-text" id="import-select-all">Select / deselect all</button>
                <div id="import-list" style="max-height:300px; overflow-y:auto; display:flex; flex-direction:column; gap:8px; margin-top:8px;">
                    ${formulasArr.map((f, i) => `
                        <label style="display:flex; align-items:center; gap:10px; padding:9px 10px; border:1px solid var(--border); border-radius:8px; cursor:pointer;">
                            <input type="checkbox" class="import-check" data-idx="${i}" checked style="width:auto;">
                            <span style="flex:1;"><b>${f.name || 'Untitled'}</b> <span style="color:var(--text-light); font-size:0.78rem;">(${(f.composition||[]).length} ingredients)</span></span>
                            <span class="badge badge-neutral">${f.isAccord ? 'Accord' : 'Perfume'}</span>
                        </label>`).join('')}
                </div>
            `,
            actions: [
                { label: 'Cancel', className: 'btn-secondary', onClick: () => { closeModal(); resolve(null); } },
                { label: 'Import Selected', className: 'btn-primary', onClick: () => {
                    const checked = Array.from(body.querySelectorAll('.import-check:checked')).map(c => formulasArr[parseInt(c.dataset.idx, 10)]);
                    closeModal();
                    resolve(checked);
                }}
            ]
        });
        let allSelected = true;
        body.querySelector('#import-select-all').onclick = () => {
            allSelected = !allSelected;
            body.querySelectorAll('.import-check').forEach(c => c.checked = allSelected);
        };
    });
}

document.getElementById('export-btn').onclick = async () => {
    if (!auth.currentUser) return;
    try {
        const snap = await getDocs(query(collection(db, "formulas"), where("uid", "==", auth.currentUser.uid)));
        const formulas = [];
        snap.forEach(d => {
            const data = d.data();
            formulas.push({
                name: data.name, baseAmount: data.baseAmount || 0, creationType: data.creationType || 'Original',
                inspiredName: data.inspiredName || '', isAccord: data.isAccord === true, composition: data.composition || [],
                concentration: data.concentration || '', bottleCost: data.bottleCost || 0, pyramid: data.pyramid || null
            });
        });
        if (!formulas.length) { toast('Nothing to export yet.', 'error'); return; }
        const blob = new Blob([JSON.stringify({ source: "L'Atelier", exportedAt: new Date().toISOString(), formulas }, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `latelier-export-${new Date().toISOString().slice(0,10)}.json`;
        document.body.appendChild(a); a.click(); a.remove();
        URL.revokeObjectURL(url);
        toast(`Exported ${formulas.length} formula${formulas.length === 1 ? '' : 's'}.`);
    } catch (err) {
        toast('Export failed: ' + err.message, 'error');
    }
};

document.getElementById('import-btn').onclick = () => document.getElementById('import-file-input').click();

document.getElementById('import-file-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const formulasArr = Array.isArray(parsed) ? parsed : parsed.formulas;
        if (!Array.isArray(formulasArr) || !formulasArr.length) { toast('No formulas found in that file.', 'error'); return; }

        const selected = await importPickerModal(formulasArr);
        if (!selected || !selected.length) return;

        for (const f of selected) {
            await createFormula({
                name: f.name || 'Untitled', baseAmount: parseFloat(f.baseAmount || 0), creationType: f.creationType || 'Original',
                inspiredName: f.inspiredName || '', isAccord: f.isAccord === true, composition: f.composition || [],
                concentration: f.concentration || '', bottleCost: parseFloat(f.bottleCost || 0), pyramid: f.pyramid || null,
                public: false, publicVisibility: 'full'
            });
        }
        toast(`Imported ${selected.length} formula${selected.length === 1 ? '' : 's'}.`);
        loadFeed('my'); loadFeed('accords');
    } catch (err) {
        toast("Couldn't read that file: " + err.message, 'error');
    }
});

// WISHLIST LIST (planned / not-yet-owned materials)
function renderWishlistRows(term) {
    const list = document.getElementById('wishlist-list');
    const filtered = wishlistItemsCache.filter(i => matchesSearch(i.data.name, term));

    document.getElementById('wish-stat-count').innerText = wishlistItemsCache.length;

    if (!wishlistItemsCache.length) {
        list.innerHTML = emptyStateHTML('⭐', 'Nothing on your wishlist yet — add materials you\'re planning to buy.');
        return;
    }
    if (!filtered.length) {
        list.innerHTML = emptyStateHTML('🔍', `Nothing matches "${term}".`);
        return;
    }

    list.innerHTML = '';
    filtered.forEach(({ id, data }) => {
        const price = parseFloat(data.price || 0);
        const size = parseFloat(data.size || 1);
        const costPerMl = price / size;

        list.insertAdjacentHTML('beforeend', `
            <div class="panel inv-row">
                <div>
                    <b>${data.name || "Unknown Material"}</b><br>
                    <span class="inv-meta">${fmtWith(size, data.density || 1)} bottle · ${unit === 'mg' ? money(costPerMl / (data.density || 1)) + '/g' : money(costPerMl) + '/mL'} est.</span>
                </div>
                <div class="inv-right">
                    <div class="inv-actions">
                        <button class="btn-secondary act-edit-wish" data-id="${id}" aria-label="Edit wishlist item">Edit</button>
                        <button class="btn-danger act-del-wish" data-id="${id}" aria-label="Remove wishlist item">&times;</button>
                    </div>
                </div>
            </div>`);
    });
}

async function renderWishlistList() {
    const list = document.getElementById('wishlist-list');
    if (!list) return;
    list.innerHTML = skeletonHTML(2);
    try {
        const q = query(collection(db, "wishlist"), where("uid", "==", auth.currentUser.uid));
        const snap = await getDocs(q);
        wishlistItemsCache = [];
        snap.forEach(d => wishlistItemsCache.push({ id: d.id, data: d.data() }));
        const searchInput = document.getElementById('search-wishlist');
        renderWishlistRows(searchInput ? searchInput.value : '');
    } catch (err) {
        list.innerHTML = `<div class="error-state">Couldn't load the wishlist: ${err.message}</div>`;
    }
}

function editWishlistModal(item) {
    const d0 = item.density || 1;
    const u = unitLabel();
    return new Promise((resolve) => {
        openModal({
            title: 'Edit Wishlist Item',
            bodyHTML: `
                <div class="field"><label class="input-label">Material Name</label><input type="text" id="modal-wish-name" value="${(item.name || '').replace(/"/g,'&quot;')}"></div>
                <div class="grid-2">
                    <div class="field"><label class="input-label">Bottle Size (${u})</label><input type="number" id="modal-wish-size" value="${fmtNum(mlToUnit(item.size || 0, d0), displayDp())}" step="any"></div>
                    <div class="field"><label class="input-label">Estimated Cost ($)</label><input type="number" id="modal-wish-price" value="${item.price}" step="0.01"></div>
                    <div class="field"><label class="input-label">Density (g/mL)</label><input type="number" id="modal-wish-density" value="${item.density || ''}" placeholder="default 1" step="any"></div>
                </div>
            `,
            actions: [
                { label: 'Cancel', className: 'btn-secondary', onClick: () => { closeModal(); resolve(null); } },
                { label: 'Save Changes', className: 'btn-primary', onClick: () => {
                    const density = parseFloat(document.getElementById('modal-wish-density').value) || null;
                    resolve({
                        name: document.getElementById('modal-wish-name').value.trim(),
                        size: unitToMl(parseFloat(document.getElementById('modal-wish-size').value || 0), density || 1),
                        price: parseFloat(document.getElementById('modal-wish-price').value || 0),
                        density
                    });
                    closeModal();
                }}
            ]
        });
    });
}

// ==========================================
// SEARCH WIRING
// ==========================================
document.getElementById('search-home').addEventListener('input', (e) => renderFeedCards('cards', feedCaches.home, 'home', e.target.value));
document.getElementById('search-my').addEventListener('input', (e) => { renderFeedCards('my-cards', feedCaches.my, 'my', e.target.value); renderSharedCards('my', e.target.value); });
document.getElementById('search-accords').addEventListener('input', (e) => { renderFeedCards('accord-list', feedCaches.accords, 'accords', e.target.value); renderSharedCards('accords', e.target.value); });
document.getElementById('search-batches').addEventListener('input', (e) => renderBatchCards(e.target.value));
document.getElementById('search-inventory').addEventListener('input', (e) => renderInventoryRows(e.target.value));
document.getElementById('search-wishlist').addEventListener('input', (e) => renderWishlistRows(e.target.value));

// ==========================================
// BULLETPROOF EVENT DELEGATION
// ==========================================
document.body.addEventListener('click', async (e) => {

    // Share
    const shareBtn = e.target.closest('.act-share');
    if (shareBtn) { openShareModal(shareBtn.dataset.id); return; }

    // Notes log: toggle / add / delete
    const notesBtn = e.target.closest('.act-notes');
    if (notesBtn) {
        const panel = notesBtn.closest('.panel').querySelector('.notes-log');
        if (panel.style.display === 'block') panel.style.display = 'none'; else openNotesLog(panel);
        return;
    }
    const noteAdd = e.target.closest('.note-add');
    if (noteAdd) {
        const panel = noteAdd.closest('.notes-log');
        const text = panel.querySelector('.note-input').value.trim();
        if (!text) { toast('Write something first.', 'error'); return; }
        try {
            noteAdd.disabled = true;
            await addDoc(collection(db, 'formulas', noteAdd.dataset.id, 'notes'), {
                text, authorUid: auth.currentUser.uid, authorName: profileName(auth.currentUser.uid), createdAt: serverTimestamp()
            });
            openNotesLog(panel);
        } catch (err) { noteAdd.disabled = false; toast("Couldn't add the note: " + err.message, 'error'); }
        return;
    }
    const noteDel = e.target.closest('.note-del');
    if (noteDel) {
        const ok = await confirmModal('Delete this note from the log?', 'Delete Note');
        if (ok) {
            try { await deleteDoc(doc(db, 'formulas', noteDel.dataset.id, 'notes', noteDel.dataset.note)); openNotesLog(noteDel.closest('.notes-log')); }
            catch (err) { toast("Couldn't delete: " + err.message, 'error'); }
        }
        return;
    }

    // Notes / Ingredients view toggle
    const viewChip = e.target.closest('.view-chip');
    if (viewChip) {
        const panel = viewChip.closest('.panel');
        panel.querySelectorAll('.view-chip').forEach(c => c.classList.remove('selected'));
        viewChip.classList.add('selected');
        const view = viewChip.dataset.view;
        panel.querySelectorAll('.view-panel').forEach(p => p.classList.toggle('active', p.classList.contains('view-' + view)));
        return;
    }

    // Make Batch
    const makeBtn = e.target.closest('.act-make');
    if (makeBtn) {
        const id = makeBtn.dataset.id;
        const name = makeBtn.dataset.name;
        const result = await newBatchModal(name + " - " + new Date().toLocaleDateString());
        if (result) {
            const originalText = makeBtn.innerText;
            try {
                makeBtn.innerText = "Mixing…";
                makeBtn.disabled = true;
                const snap = await getDoc(doc(db, "formulas", id));
                const fData = snap.exists() ? snap.data() : {};
                await addDoc(collection(db, "batches"), {
                    formulaId: id,
                    batchName: result.name,
                    composition: fData.composition || [],
                    baseAmount: fData.baseAmount || 0,
                    status: 'macerating',
                    targetDays: result.targetDays,
                    notes: '',
                    createdAt: Timestamp.fromDate(new Date(result.startDate + 'T12:00:00')),
                    uid: auth.currentUser.uid
                });
                toast(`"${result.name}" is now macerating.`);
                setActivePage('batches');
            } catch (err) {
                console.error(err);
                toast("Couldn't start the batch: " + err.message, 'error');
            } finally {
                makeBtn.innerText = originalText;
                makeBtn.disabled = false;
            }
        }
        return;
    }

    // Manage batch (notes / status)
    const manageBtn = e.target.closest('.act-manage-batch');
    if (manageBtn) {
        const id = manageBtn.dataset.id;
        const entry = batchesCache.find(b => b.id === id);
        if (!entry) return;
        const result = await manageBatchModal(entry.data);
        if (result) {
            try {
                const newStatus = result.toggleStatus
                    ? (entry.data.status === 'bottled' ? 'macerating' : 'bottled')
                    : (entry.data.status || 'macerating');
                await updateDoc(doc(db, "batches", id), { notes: result.notes, status: newStatus });
                toast(result.toggleStatus ? (newStatus === 'bottled' ? 'Marked as bottled.' : 'Reopened batch.') : 'Notes saved.');
                loadBatches();
            } catch (err) {
                toast("Couldn't update the batch: " + err.message, 'error');
            }
        }
        return;
    }

    // Edit Formula
    const editBtn = e.target.closest('.act-edit');
    if (editBtn) { prepareForm(editBtn.dataset.id, editBtn.dataset.mode); return; }

    // Delete Formula
    const delFormBtn = e.target.closest('.act-del-form');
    if (delFormBtn) {
        const ok = await confirmModal('This formula will be permanently deleted.', 'Delete Formula');
        if (ok) {
            try {
                await deleteFormulaCascade(delFormBtn.dataset.id);
                toast('Formula deleted.');
                loadFeed(delFormBtn.dataset.type);
            } catch (err) { toast("Delete failed: " + err.message, 'error'); }
        }
        return;
    }

    // Delete Batch
    const delBatchBtn = e.target.closest('.act-del-batch');
    if (delBatchBtn) {
        const ok = await confirmModal('This batch record will be permanently removed.', 'Dispose Batch');
        if (ok) {
            try {
                await deleteDoc(doc(db, "batches", delBatchBtn.dataset.id));
                toast('Batch disposed.');
                loadBatches();
            } catch (err) { toast("Delete failed: " + err.message, 'error'); }
        }
        return;
    }

    // Edit Inventory
    const editInvBtn = e.target.closest('.act-edit-inv');
    if (editInvBtn) {
        const id = editInvBtn.dataset.id;
        const entry = inventoryItemsCache.find(i => i.id === id);
        if (!entry) return;
        const result = await editInventoryModal(entry.data);
        if (result) {
            try {
                await updateDoc(doc(db, "inventory", id), result);
                toast('Material updated.');
                await renderInventoryList();
                await syncAllData();
            } catch (err) { toast("Update failed: " + err.message, 'error'); }
        }
        return;
    }

    // Delete Inventory
    const delInvBtn = e.target.closest('.act-del-inv');
    if (delInvBtn) {
        const ok = await confirmModal('Remove this material from your stockroom?', 'Remove Material');
        if (ok) {
            try {
                await deleteDoc(doc(db, "inventory", delInvBtn.dataset.id));
                toast('Material removed.');
                renderInventoryList();
            } catch (err) { toast("Delete failed: " + err.message, 'error'); }
        }
        return;
    }

    // Edit Wishlist
    const editWishBtn = e.target.closest('.act-edit-wish');
    if (editWishBtn) {
        const id = editWishBtn.dataset.id;
        const entry = wishlistItemsCache.find(i => i.id === id);
        if (!entry) return;
        const result = await editWishlistModal(entry.data);
        if (result) {
            try {
                await updateDoc(doc(db, "wishlist", id), result);
                toast('Wishlist item updated.');
                await renderWishlistList();
                await syncAllData();
            } catch (err) { toast("Update failed: " + err.message, 'error'); }
        }
        return;
    }

    // Delete Wishlist
    const delWishBtn = e.target.closest('.act-del-wish');
    if (delWishBtn) {
        const ok = await confirmModal('Remove this item from your wishlist?', 'Remove Item');
        if (ok) {
            try {
                await deleteDoc(doc(db, "wishlist", delWishBtn.dataset.id));
                toast('Removed from wishlist.');
                renderWishlistList();
                await syncAllData();
            } catch (err) { toast("Delete failed: " + err.message, 'error'); }
        }
        return;
    }
});

document.getElementById('log-past-batch-btn').onclick = async () => {
    const result = await logPastBatchModal();
    if (!result) return;
    try {
        await addDoc(collection(db, "batches"), {
            formulaId: null,
            batchName: result.name,
            composition: [],
            baseAmount: 0,
            status: result.status,
            targetDays: result.targetDays,
            notes: result.notes,
            createdAt: Timestamp.fromDate(new Date(result.startDate + 'T12:00:00')),
            uid: auth.currentUser.uid
        });
        toast(`Logged "${result.name}".`);
        loadBatches();
    } catch (err) {
        toast("Couldn't log the batch: " + err.message, 'error');
    }
};

document.getElementById('formula-form').addEventListener('input', updateFormulaStats);

// ==========================================
// FAB
// ==========================================
function closeFabMenu() {
    document.getElementById('fab-menu').classList.remove('show');
    document.getElementById('fab-btn').classList.remove('open');
}
document.getElementById('fab-btn').onclick = () => {
    document.getElementById('fab-menu').classList.toggle('show');
    document.getElementById('fab-btn').classList.toggle('open');
};
document.getElementById('fab-new-perfume').onclick = () => prepareForm(null, 'perfume');
document.getElementById('fab-new-accord').onclick = () => prepareForm(null, 'accord');

// ==========================================
// THEME TOGGLE
// ==========================================
const themeBtn = document.getElementById('theme-toggle-btn');
const themeIcon = document.getElementById('theme-icon');
const SUN_PATH = '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M4.2 4.2l1.6 1.6M18.2 18.2l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.2 19.8l1.6-1.6M18.2 5.8l1.6-1.6"/>';
const MOON_PATH = '<path d="M21 12.6A9 9 0 1 1 11.4 3a7 7 0 0 0 9.6 9.6z"/>';

function applyTheme(isDark) {
    document.body.classList.toggle('dark-mode', isDark);
    themeIcon.innerHTML = isDark ? SUN_PATH : MOON_PATH;
    themeBtn.setAttribute('aria-label', isDark ? 'Switch to light mode' : 'Switch to dark mode');
}
applyTheme(localStorage.getItem('theme') === 'dark');
themeBtn.onclick = () => {
    const isDark = !document.body.classList.contains('dark-mode');
    applyTheme(isDark);
    localStorage.setItem('theme', isDark ? 'dark' : 'light');
};

// ==========================================
// UNIT SWITCH
// ==========================================
function refreshUnitUI() {
    document.getElementById('unit-ml').classList.toggle('active', unit === 'ml');
    document.getElementById('unit-mg').classList.toggle('active', unit === 'mg');
    const u = unitLabel();
    document.getElementById('inv-size').placeholder = `Bottle size (${u})`;
    document.getElementById('inv-qty').placeholder = `Current stock (${u})`;
    document.getElementById('inv-lowstock').placeholder = `Low-stock alert (${u}) — optional`;
    document.getElementById('wish-size').placeholder = `Bottle size (${u})`;
    document.querySelectorAll('.ing-ml').forEach(i => i.placeholder = u);
    document.getElementById('stat-materials-label').innerText = unit === 'mg' ? 'Materials Weight' : 'Materials Volume';
}

function rerenderCurrentPage() {
    const feedIds = { home: 'cards', my: 'my-cards', accords: 'accord-list' };
    const val = (id) => { const el = document.getElementById(id); return el ? el.value : ''; };
    if (feedIds[currentPageId]) { renderFeedCards(feedIds[currentPageId], feedCaches[currentPageId], currentPageId, val('search-' + currentPageId)); if (sharedCaches[currentPageId]) renderSharedCards(currentPageId, val('search-' + currentPageId)); }
    else if (currentPageId === 'batches') renderBatchCards(val('search-batches'));
    else if (currentPageId === 'inventory') renderInventoryRows(val('search-inventory'));
    else if (currentPageId === 'wishlist') renderWishlistRows(val('search-wishlist'));
    else if (currentPageId === 'dashboard') loadDashboard();
    else if (currentPageId === 'create') updateFormulaStats();
}

function setUnit(next) {
    if (next === unit) return;
    // read each row in the OLD unit first, then re-express it in the new one
    const rows = Array.from(document.querySelectorAll('.ingredient-row'));
    const mls = rows.map(r => r.querySelector('.ing-ml').value === '' ? null : getRowMl(r));
    unit = next;
    localStorage.setItem('unit', unit);
    rows.forEach((r, i) => {
        if (mls[i] === null) return;
        r.querySelector('.ing-ml').value = fmtNum(mlToUnit(mls[i], densityFor(r.querySelector('.ing-name').value)), displayDp());
    });
    refreshUnitUI();
    rerenderCurrentPage();
}

document.getElementById('unit-ml').onclick = () => setUnit('ml');
document.getElementById('unit-mg').onclick = () => setUnit('mg');
refreshUnitUI();

// ==========================================
// AUTH
// ==========================================
onAuthStateChanged(auth, async (user) => {
    if (user) {
        document.getElementById('sign-in-btn').style.display = 'none';
        document.getElementById('fab-root').style.display = 'flex';
        document.getElementById('user-info').style.display = 'flex';
        document.getElementById('user-avatar').onerror = function () { this.onerror = null; this.src = initialsAvatarURI(user.displayName); };
        document.getElementById('user-avatar').src = user.photoURL || initialsAvatarURI(user.displayName);
        document.getElementById('user-avatar').alt = user.displayName + "'s profile photo";
        await ensureOwnProfile(user);
        const brandUser = document.getElementById('brand-user');
        brandUser.innerText = profileName(user.uid).toUpperCase();
        brandUser.style.display = 'inline';
        setActivePage('dashboard');
    } else {
        document.getElementById('sign-in-btn').style.display = 'block';
        document.getElementById('fab-root').style.display = 'none';
        document.getElementById('user-info').style.display = 'none';
        document.getElementById('brand-user').style.display = 'none';
        document.querySelectorAll('.page').forEach(p => p.style.display = 'none');
        document.getElementById('page-signedout').style.display = 'block';
    }
});

document.getElementById('user-avatar').onclick = openProfileModal;
document.getElementById('profile-btn').onclick = () => { document.getElementById('drawer').classList.remove('open'); document.getElementById('drawer-overlay').classList.remove('show'); openProfileModal(); };
document.getElementById('history-btn').onclick = openHistoryModal;

const doSignIn = () => signInWithPopup(auth, provider).catch(err => toast('Sign-in failed: ' + err.message, 'error'));
document.getElementById('sign-in-btn').onclick = doSignIn;
document.getElementById('landing-signin-btn').onclick = doSignIn;
document.getElementById('sign-out-btn').onclick = () => signOut(auth);

// ==========================================
// DRAWER / NAV WIRING
// ==========================================
document.getElementById('hamburger-btn').onclick = () => {
    document.getElementById('drawer').classList.add('open');
    document.getElementById('drawer-overlay').classList.add('show');
};
document.getElementById('drawer-overlay').onclick = () => {
    document.getElementById('drawer').classList.remove('open');
    document.getElementById('drawer-overlay').classList.remove('show');
};
document.querySelectorAll('.drawer-item').forEach(item => {
    item.onclick = () => setActivePage(item.dataset.page);
});
document.getElementById('new-perfume-btn').onclick = () => prepareForm(null, 'perfume');
document.getElementById('new-accord-btn').onclick = () => prepareForm(null, 'accord');
document.getElementById('add-row-btn').onclick = () => createRow();
document.getElementById('creation-type').onchange = toggleInspiredField;

// ==========================================
// SAVE FORMULA
// ==========================================
document.getElementById('formula-form').onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    const originalText = btn.innerText;
    let content = null;

    try {
        btn.innerText = "Saving…";
        btn.disabled = true;
        commitPendingPyramidText();

        const rows = document.querySelectorAll('.ingredient-row');
        const composition = Array.from(rows).map(r => ({
            type: r.querySelector('.ing-type').value,
            name: r.querySelector('.ing-name').value.trim(),
            ml: parseFloat(getRowMl(r).toFixed(7)),
            category: r.querySelector('.ing-cat').value
        }));

        content = {
            name: document.getElementById('name').value,
            baseAmount: parseFloat(document.getElementById('manual-base-input').value || 0),
            creationType: document.getElementById('creation-type').value,
            inspiredName: document.getElementById('inspired-name').value,
            isAccord: currentMode === "accord",
            composition,
            pyramid: (currentMode === 'accord' || !hasPyramid(pyramidNotes)) ? null : { top: pyramidNotes.top, heart: pyramidNotes.heart, base: pyramidNotes.base },
            concentration: currentMode === 'accord' ? '' : document.getElementById('concentration-select').value,
            bottleCost: currentMode === 'accord' ? 0 : parseFloat(document.getElementById('bottle-cost-input').value || 0)
        };
        const me = auth.currentUser.uid;
        const wantsPublic = document.getElementById('public-checkbox').checked;
        const visibility = getSelectedVisibility();

        if (editFormulaId) {
            const ref = doc(db, 'formulas', editFormulaId);
            await runTransaction(db, async (tx) => {
                const snap = await tx.get(ref);
                if (!snap.exists()) throw new Error('This formula no longer exists.');
                const cur = snap.data();
                const curRev = cur.rev || 0;
                if (curRev !== editMeta.rev) { const err = new Error('conflict'); err.isConflict = true; err.by = cur.lastEditedBy; throw err; }
                let nextRev = curRev + 1;
                if (!curRev) {   // formula predates version tracking: keep its original state as v1
                    tx.set(doc(collection(db, 'formulas', editFormulaId, 'revisions')), revisionDoc(1, cur, 'Original (before version tracking)'));
                    nextRev = 2;
                }
                const payload = { ...content, rev: nextRev, lastEditedBy: me, updatedAt: serverTimestamp() };
                if (cur.uid === me) { payload.public = wantsPublic; payload.publicVisibility = visibility; }
                tx.update(ref, payload);
                tx.set(doc(collection(db, 'formulas', editFormulaId, 'revisions')), revisionDoc(nextRev, content, diffSummary(snapshotOf(cur), content)));
            });
        } else {
            await createFormula({ ...content, public: wantsPublic, publicVisibility: visibility });
        }
        toast(content.isAccord ? 'Accord saved.' : 'Formula saved.');
        setActivePage(content.isAccord ? 'accords' : 'my');
    } catch (err) {
        if (err.isConflict) {
            await ensureProfiles([err.by]);
            const choice = await conflictModal(profileName(err.by));
            if (choice === 'reload') { prepareForm(editFormulaId, currentMode); }
            else if (choice === 'copy') {
                try {
                    await createFormula({ ...content, name: content.name + ' (copy)', public: false, publicVisibility: 'full' });
                    toast('Saved your version as a copy.');
                    setActivePage(content.isAccord ? 'accords' : 'my');
                } catch (copyErr) { toast("Couldn't save the copy: " + copyErr.message, 'error'); }
            }
        } else {
            console.error(err);
            toast("Failed to save formula: " + err.message, 'error');
        }
    } finally {
        btn.innerText = originalText;
        btn.disabled = false;
    }
};

// ==========================================
// SAVE INVENTORY
// ==========================================
document.getElementById('inventory-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    const originalText = btn.innerText;

    try {
        btn.innerText = "Adding…";
        btn.disabled = true;

        const lowStockVal = document.getElementById('inv-lowstock').value;
        const density = parseFloat(document.getElementById('inv-density').value) || null;
        const d = density || 1;
        await addDoc(collection(db, "inventory"), {
            name: document.getElementById('inv-name').value.trim(),
            qty: unitToMl(parseFloat(document.getElementById('inv-qty').value), d),
            price: parseFloat(document.getElementById('inv-price').value),
            size: unitToMl(parseFloat(document.getElementById('inv-size').value), d),
            lowStock: lowStockVal ? unitToMl(parseFloat(lowStockVal), d) : null,
            density,
            uid: auth.currentUser.uid
        });

        e.target.reset();
        toast('Added to stock.');
        await renderInventoryList();
        await syncAllData();

    } catch (err) {
        console.error(err);
        toast("Database Error: " + err.message, 'error');
    } finally {
        btn.innerText = originalText;
        btn.disabled = false;
    }
});

// Save Wishlist Item
document.getElementById('wishlist-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    const originalText = btn.innerText;

    try {
        btn.innerText = "Adding…";
        btn.disabled = true;

        const density = parseFloat(document.getElementById('wish-density').value) || null;
        await addDoc(collection(db, "wishlist"), {
            name: document.getElementById('wish-name').value.trim(),
            size: unitToMl(parseFloat(document.getElementById('wish-size').value), density || 1),
            price: parseFloat(document.getElementById('wish-price').value),
            density,
            uid: auth.currentUser.uid
        });

        e.target.reset();
        toast('Added to wishlist.');
        await renderWishlistList();
        await syncAllData();

    } catch (err) {
        console.error(err);
        toast("Database Error: " + err.message, 'error');
    } finally {
        btn.innerText = originalText;
        btn.disabled = false;
    }
});

window.__latelierReady = true;
