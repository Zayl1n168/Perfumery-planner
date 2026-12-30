import { initializeApp } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-auth.js";
import { initializeFirestore, collection, addDoc, query, where, getDocs, serverTimestamp, deleteDoc, doc, updateDoc, getDoc, Timestamp, setDoc, arrayUnion, arrayRemove, runTransaction } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-firestore.js";


// ==========================================
// STARTUP SELF-CHECK (catches mismatched or cached index.html / script.js)
// ==========================================
const APP_VERSION = '2026-12-30-comfort';
const REQUIRED_IDS = ['accord-radar-container', 'add-row-btn', 'admin-filters', 'admin-list', 'admin-nav-li', 'admin-tabs', 'admin-tiles', 'bar-b', 'bar-h', 'bar-t', 'batch-list', 'bottle-cost-input', 'brand-user', 'collab-banner', 'concentration-bottle-row', 'concentration-select', 'create-eyebrow', 'create-title', 'creation-type', 'dash-batches', 'dash-hero-date', 'dash-hero-title', 'dash-lowstock', 'dash-recent', 'dash-tiles', 'desc-count', 'description-input', 'drawer', 'drawer-overlay', 'export-btn', 'fab-btn', 'fab-menu', 'fab-new-accord', 'fab-new-perfume', 'fab-root', 'formula-form', 'gender-chips', 'gender-field', 'hamburger-btn', 'history-btn', 'import-btn', 'import-file-input', 'ingredient-rows-container', 'inspired-box', 'inspired-name', 'inv-density', 'inv-lowstock', 'inv-name', 'inv-price', 'inv-qty', 'inv-size', 'inv-stat-count', 'inv-stat-val', 'inv-stat-vol', 'inv-stat-vol-label', 'inventory-form', 'inventory-list', 'landing-signin-btn', 'log-past-batch-btn', 'manual-base-input', 'modal-root', 'name', 'new-accord-btn', 'new-perfume-btn', 'page-signedout', 'palette-btn', 'profile-btn', 'public-checkbox', 'publish-toggle-row', 'pyramid-percentages', 'pyramid-section', 'search-accords', 'search-admin', 'search-batches', 'search-home', 'search-inventory', 'search-my', 'search-shared', 'search-wishlist', 'shared-badge', 'shared-filters', 'shared-grid', 'sheet-root', 'sign-in-btn', 'sign-out-btn', 'stat-allin', 'stat-cost', 'stat-materials', 'stat-materials-label', 'stat-ml', 'stock-export-csv', 'stock-export-json', 'stock-import-btn', 'stock-import-input', 'theme-icon', 'theme-toggle-btn', 'toast-root', 'unit-mg', 'unit-ml', 'user-avatar', 'user-info', 'visibility-chip-row', 'visibility-choice', 'wish-density', 'wish-export-csv', 'wish-export-json', 'wish-import-btn', 'wish-import-input', 'wish-name', 'wish-price', 'wish-size', 'wish-stat-count', 'wishlist-form', 'wishlist-list'];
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
let isAdminUser = false;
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
            await setDoc(ref, { ...fallback, theme: { palette: themePref.palette, mode: themePref.mode }, ...(customThemes.length ? { customThemes } : {}) });
            userCache[user.uid] = fallback;
        } else {
            userCache[user.uid] = { ...snap.data() };
            if (Array.isArray(snap.data().customThemes)) { customThemes = sanitizeCustomThemes(snap.data().customThemes); localStorage.setItem(CUSTOM_KEY, JSON.stringify(customThemes)); applyThemePref(); }
            else if (customThemes.length) syncCustomThemesToCloud();
            const cloudTheme = snap.data().theme;
            if (isValidTheme(cloudTheme)) { if (cloudTheme.palette !== themePref.palette || cloudTheme.mode !== themePref.mode) setThemePref(cloudTheme, { sync: false }); }
            else syncThemeToCloud();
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

function countUp(el, target, fmt, duration = 900) {
    if (!isFinite(target) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = fmt(target); return; }
    const start = performance.now();
    const step = (now) => {
        const t = Math.min(1, (now - start) / duration);
        el.textContent = fmt(target * (1 - Math.pow(1 - t, 3)));
        if (t < 1) requestAnimationFrame(step); else el.textContent = fmt(target);
    };
    requestAnimationFrame(step);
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
        pyramid: d.pyramid || null, concentration: d.concentration || '', bottleCost: d.bottleCost || 0, gender: genderOf(d),
        description: d.description || ''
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
    const fixSet = (x) => (x.composition || []).filter(isFixative).map(c => (c.name || '').toLowerCase()).sort().join('|');
    if (fixSet(prev) !== fixSet(next)) parts.push('Changed fixative marks');
    if (genderOf(prev) !== genderOf(next)) parts.push('Changed intended-for');
    if ((prev.name || '') !== (next.name || '')) parts.push('Renamed');
    if ((prev.description || '') !== (next.description || '')) parts.push('Edited write-up');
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
let modalCleanup = null;
function closeModal() {
    const root = document.getElementById('modal-root');
    root.innerHTML = '';
    if (modalCleanup) { const f = modalCleanup; modalCleanup = null; f(); }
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
                    <textarea id="modal-batch-notes" placeholder="Dilution tweaks, scent evolution, next steps…">${escHTML(batchData.notes || '')}</textarea>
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
    const reg = docRegistry[formulaId];
    const entry = reg ? { id: formulaId, data: reg.data } : [...feedCaches.my, ...feedCaches.accords, ...feedCaches.home].find(f => f.id === formulaId);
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
    const pbody = openModal({
        title: 'Your profile',
        desc: 'This name appears on your published formulas & next to your edits on shared ones.',
        bodyHTML: `<div class="field"><label class="input-label">Display name</label><input type="text" id="modal-display-name" maxlength="40" value="${escHTML(current)}"></div>
                   <p class="field-hint">Google shares your full name; by default only your first name is used here.</p>
                   <div class="field"><label class="input-label">Your user ID</label><div class="share-add"><input type="text" id="modal-uid" readonly value="${escHTML(me.uid)}"><button type="button" class="btn-secondary" id="copy-uid">Copy</button></div></div>
                   <p class="field-hint">The site admin can view & moderate formulas, including private ones, only to fix problems.</p>`,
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
    pbody.querySelector('#copy-uid').onclick = () => { navigator.clipboard.writeText(me.uid).then(() => toast('User ID copied.'), () => { pbody.querySelector('#modal-uid').select(); toast('Press copy on your keyboard.'); }); };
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
    if (pageId === 'admin' && !isAdminUser) pageId = 'dashboard';
    if (!auth.currentUser && pageId !== 'signedout') {   // signed out: only the welcome screen is available
        document.querySelectorAll('.page').forEach(p => p.style.display = 'none');
        document.getElementById('page-signedout').style.display = 'block';
        document.getElementById('drawer').classList.remove('open');
        document.getElementById('drawer-overlay').classList.remove('show');
        return;
    }
    currentPageId = pageId;
    document.body.dataset.page = pageId;
    window.scrollTo(0, 0);
    closeSheet();
    document.querySelectorAll('.page').forEach(p => p.style.display = 'none');
    const pageEl = document.getElementById('page-' + pageId);
    pageEl.style.display = 'block';
    pageEl.classList.remove('page-enter'); void pageEl.offsetWidth; pageEl.classList.add('page-enter');
    document.getElementById('drawer').classList.remove('open');
    document.getElementById('drawer-overlay').classList.remove('show');
    document.querySelectorAll('.drawer-item, .tab-item').forEach(i => i.classList.toggle('active', i.dataset.page === pageId));
    closeFabMenu();

    if (pageId === 'dashboard') loadDashboard();
    if (pageId === 'home') loadFeed('home');
    if (pageId === 'my') loadFeed('my');
    if (pageId === 'accords') loadFeed('accords');
    if (pageId === 'shared') loadShared();
    if (pageId === 'admin') loadAdmin();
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

const LINE_ICONS = {
    '🧪': '<path d="M10 3h4M11 3v6l-5.5 9.5A1.6 1.6 0 0 0 6.9 21h10.2a1.6 1.6 0 0 0 1.4-2.5L13 9V3M8.5 15h7"/>',
    '📦': '<path d="M4 8l8-4 8 4-8 4zM4 8v8l8 4 8-4V8M12 12v8"/>',
    '📓': '<path d="M6 4h12v16H6zM9.5 8.5h5M9.5 12h5"/>',
    '🌿': '<path d="M5 19C5 10 10 5 19 5c0 9-5 14-14 14zM5 19l8-8"/>',
    '🔍': '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>'
};
function emptyStateHTML(icon, message) {
    const art = LINE_ICONS[icon] ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${LINE_ICONS[icon]}</svg>` : icon;
    return `<div class="empty-state"><div class="eyebrow-icon">${art}</div><p>${message}</p></div>`;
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

    const rings = [...(mini ? [0.5, 1] : [0.25, 0.5, 0.75, 1])].map(f =>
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

    const dots = dataPoints.map(p =>
        `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${mini ? 6 : 3}" class="compass-dot" />`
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
        ${rings}${spokes}<path d="M${polygonPoints.split(' ').join(' L')} Z" pathLength="1" class="compass-fill" />${dots}${labels}
    </svg>`;

    if (mini) return svg;

    const top = [...pts].sort((a, b) => b.pct - a.pct).slice(0, 4);
    const legend = `<div class="compass-legend">${top.map(p => `<span class="compass-chip">${p.acc} <b>${p.pct.toFixed(0)}%</b></span>`).join('')}</div>`;

    return `<div class="compass-wrap">${svg}${legend}</div>`;
}

function groupCategoriesByTier(comp) {
    const byTier = { Top: new Set(), Heart: new Set(), Base: new Set() };
    comp.forEach(c => { if (!isFixative(c) && byTier[c.type]) byTier[c.type].add(c.category); });
    return { Top: [...byTier.Top], Heart: [...byTier.Heart], Base: [...byTier.Base] };
}

function tierCategoryHTML(comp) {
    const grouped = groupCategoriesByTier(comp);
    const rows = ['Top', 'Heart', 'Base'].map(tier => grouped[tier].length
        ? `<div class="recipe-tier"><b>${tier}</b><span class="note-chips">${grouped[tier].map(c => `<span class="note-chip t-${tier.toLowerCase()}">${escHTML(c)}</span>`).join('')}</span></div>` : '').join('');
    return rows || '<div class="recipe-tier" style="color:var(--text-light);">No notes logged yet.</div>';
}

function ingredientRowsHTML(comp, baseMl) {
    const rows = [];
    if (baseMl > 0) rows.push(`<div class="recipe-item"><span>Carrier / Base</span><b>${fmtNum(baseMl, 6)} mL</b></div>`);
    comp.forEach(c => {
        const nm = (c.name || '').toLowerCase().trim();
        const planned = !inventoryNameSet.has(nm) && wishlistNameSet.has(nm);
        const tk = ['top', 'heart', 'base'].includes((c.type || '').toLowerCase()) ? c.type.toLowerCase() : null;
        const pill = tk ? `<span class="tier-pill t-${tk}">${tk.charAt(0).toUpperCase()}</span>` : '';
        rows.push(`<div class="recipe-item"><span>${pill}${escHTML(c.name)}${planned ? ' <span class="badge badge-neutral" style="font-size:0.58rem; padding:2px 6px;">planned</span>' : ''}</span><b>${fmtAmount(parseFloat(c.ml || 0), nm)}</b></div>`);
    });
    return rows.join('');
}

// ==========================================
// FIXATIVES, GENDER & ACCORD VIEW HELPERS
// ==========================================
const isFixative = (c) => !!c && c.fixative === true;
let accordView = localStorage.getItem('accordView') === 'list' ? 'list' : 'rose';

// Fixed colours per accord (Fragrantica-style): the same accord is always the same colour
const ACCORD_COLORS = {
    'Aldehydic': '#DADFE6', 'Amber': '#C4781A', 'Animalic': '#8B5A3C', 'Aquatic': '#4FB3E8', 'Aromatic': '#6FA86B',
    'Balsamic': '#A0613A', 'Boozy': '#A3423A', 'Chocolate': '#5A3320', 'Citrus': '#F5E93D', 'Coconut': '#E9DFC9',
    'Coffee': '#4A2F20', 'Earthy': '#7A6A4A', 'Floral': '#F16C9A', 'Fresh': '#8EE0E6', 'Fruity': '#F59A3C',
    'Gourmand': '#B0643A', 'Green': '#4DB04D', 'Herbal': '#2E9E6B', 'Honey': '#E8A91C', 'Leather': '#6B3A28',
    'Marine': '#2E8FB8', 'Metallic': '#A8B2BD', 'Mossy': '#5E7A3A', 'Musky': '#E6D5F0', 'Nutty': '#B4885A',
    'Oriental': '#B04A2E', 'Ozonic': '#9ED8F0', 'Powdery': '#F4C8D8', 'Resinous': '#8C5A2B', 'Rummy': '#7A3B2B',
    'Salty': '#CFD8E0', 'Smoky': '#6E6E73', 'Soapy': '#BFE6F5', 'Spicy': '#D2422E', 'Sweet': '#F58FB5',
    'Tobacco': '#8A5A2B', 'Tropical': '#FFB347', 'Vanilla': '#F2E3B0', 'Warm Spicy': '#C8623A', 'White Floral': '#F6EAF2', 'Woody': '#76461E'
};
function inkFor(hex) {   // readable label colour for a fill
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) > 0.38 ? '#1c1a17' : '#ffffff';
}

// Reads the "intended for" value, including older field names that may already be in your database
function genderOf(d) {
    const raw = String((d && (d.gender || d.targetGender || d.audience || d.forGender || d.sex || d.gender_target)) || '').toLowerCase();
    if (!raw) return '';
    if (/unisex|neutral|everyone|\ball\b|both/.test(raw)) return 'unisex';
    if (/women|woman|female|feminine|ladies|\bher\b|^f$/.test(raw)) return 'women';
    if (/\bmen\b|\bman\b|male|masculine|\bhim\b|^m$/.test(raw)) return 'men';
    return '';
}
const GENDER_LABEL = { men: 'For men', women: 'For women', unisex: 'Unisex' };
let selectedGender = '';
const genderFilter = { home: 'all', my: 'all' };

function accordBarsHTML(totals, total) {
    const rows = ACCORDS.filter(a => totals[a] > 0).map(a => ({ a, pct: totals[a] / total * 100 })).sort((x, y) => y.pct - x.pct);
    if (!rows.length) return '';
    const max = rows[0].pct;
    return `<div class="accord-bars">${rows.map(r => {
        const col = ACCORD_COLORS[r.a] || '#999999';
        return `<div class="accord-bar" style="width:${Math.max(28, r.pct / max * 100).toFixed(1)}%; background:${col}; color:${inkFor(col)};" title="${r.a} ${r.pct.toFixed(0)}%">${r.a.toLowerCase()}</div>`;
    }).join('')}</div>`;
}

// Both views are rendered; the toggle (remembered per device) decides which one shows
function accordVizHTML(totals, total, fixNames = []) {
    const note = fixNames.length ? `<div class="fixative-note">Fixatives left out of the chart: ${fixNames.map(escHTML).join(', ')}</div>` : '';
    if (!(total > 0)) return fixNames.length ? `<div class="compass-empty">Every ingredient is marked as a fixative, so there is no accord chart to draw.</div>${note}` : '';
    return `<div class="accord-viz" data-view="${accordView}">
        <div class="viz-toggle chip-row">
            <button type="button" class="chip-option viz-chip ${accordView === 'rose' ? 'selected' : ''}" data-view="rose">Accord rose</button>
            <button type="button" class="chip-option viz-chip ${accordView === 'list' ? 'selected' : ''}" data-view="list">Accord list</button>
        </div>
        <div class="viz-rose compass-card">${buildAccordCompass(totals, total, false)}</div>
        <div class="viz-list">${accordBarsHTML(totals, total)}</div>
        ${note}
    </div>`;
}

function computeAccordTotals(comp) {
    const totals = {}; ACCORDS.forEach(a => totals[a] = 0);
    let pureOils = 0, chartTotal = 0;
    comp.forEach(c => {
        const ml = parseFloat(c.ml || 0);
        pureOils += ml;
        if (!isFixative(c)) { chartTotal += ml; if (totals[c.category] !== undefined) totals[c.category] += ml; }
    });
    return { totals, pureOils, chartTotal };
}


// ==========================================
// FORMULA BUILDER
// ==========================================
function updateDescCount() {
    document.getElementById('desc-count').innerText = document.getElementById('description-input').value.length;
}
document.getElementById('description-input').addEventListener('input', updateDescCount);

function toggleInspiredField() {
    const box = document.getElementById('inspired-box');
    const type = document.getElementById('creation-type').value;
    box.style.display = type === 'Inspired' ? 'block' : 'none';
}

function toggleVisibilityChoice() {
    const box = document.getElementById('visibility-choice');
    const lockedOut = isEditingAsCollaborator() && !(isAdminUser && !(editMeta.editors || []).includes(auth.currentUser.uid));
    box.style.display = (document.getElementById('public-checkbox').checked && !lockedOut) ? 'block' : 'none';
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
    return String(str == null ? '' : str).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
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

function setGender(g) {
    selectedGender = g || '';
    document.querySelectorAll('#gender-chips .chip-option').forEach(c => c.classList.toggle('selected', c.dataset.gender === selectedGender));
}
document.getElementById('gender-chips').addEventListener('click', (e) => { const c = e.target.closest('.chip-option'); if (c) setGender(c.dataset.gender); });

function toggleConcentrationRow() {
    const isAccord = currentMode === 'accord';
    document.getElementById('gender-field').style.display = isAccord ? 'none' : 'block';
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
    let chartTotal = 0; const fixNames = [];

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
        if (r.querySelector('.fixative-toggle').classList.contains('on')) { if (ml > 0) fixNames.push(r.querySelector('.ing-name').value.trim() || 'Unnamed'); }
        else { chartTotal += ml; if (accordTotals[cat] !== undefined) accordTotals[cat] += ml; }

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
        ? accordVizHTML(accordTotals, chartTotal, fixNames)
        : `<div class="compass-empty">Add ingredients to see the accords take shape.</div>`;
}

function createRow(data = { type: 'Top', name: '', ml: '', category: 'Floral', fixative: false }) {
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
        <button type="button" class="fixative-toggle ${data.fixative === true ? 'on' : ''}" aria-pressed="${data.fixative === true}" title="Fixative: counted in amounts & cost, but left out of the accord chart">Fix</button>
        <button type="button" class="btn-danger remove-row" aria-label="Remove ingredient">&times;</button>
    `;
    const fixBtn = div.querySelector('.fixative-toggle');
    fixBtn.onclick = () => { const on = fixBtn.classList.toggle('on'); fixBtn.setAttribute('aria-pressed', on); updateFormulaStats(); };
    div.querySelector('.remove-row').onclick = () => { div.remove(); updateFormulaStats(); };
    container.appendChild(div);
    updateFormulaStats();
}

function isEditingAsCollaborator() {
    return !!editMeta && !!auth.currentUser && editMeta.ownerUid !== auth.currentUser.uid;
}

function fillForm(data) {
    document.getElementById('name').value = data.name || '';
    document.getElementById('description-input').value = data.description || '';
    updateDescCount();
    document.getElementById('manual-base-input').value = data.baseAmount || 0;
    document.getElementById('creation-type').value = data.creationType || 'Original';
    document.getElementById('inspired-name').value = data.inspiredName || '';
    document.getElementById('concentration-select').value = data.concentration || '';
    setGender(genderOf(data));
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
    setGender('');
    await syncAllData();

    if (id) {
        const snap = await getDoc(doc(db, "formulas", id));
        if (snap.exists()) {
            const data = snap.data();
            editMeta = { ownerUid: data.uid, rev: data.rev || 0, snapshot: snapshotOf(data), editors: data.editors || [] };
            document.getElementById('public-checkbox').checked = data.public || false;
            setVisibilityChip(data.publicVisibility || 'full');
            fillForm(data);
        }
    } else {
        createRow();
    }

    const collab = isEditingAsCollaborator();
    const adminOnly = collab && isAdminUser && !(editMeta.editors || []).includes(auth.currentUser.uid);
    const banner = document.getElementById('collab-banner');
    if (collab) {
        await ensureProfiles([editMeta.ownerUid]);
        banner.innerHTML = `Editing <b>${escHTML(profileName(editMeta.ownerUid))}</b>'s ${mode === 'accord' ? 'accord' : 'formula'} as ${adminOnly ? 'an admin' : 'a collaborator'}. Every save is stored as a new version.`;
        banner.style.display = 'block';
    } else {
        banner.style.display = 'none';
    }
    document.getElementById('publish-toggle-row').style.display = (collab && !adminOnly) ? 'none' : 'flex';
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

const docRegistry = {};   // formula id -> { data, type, opts }  (feeds the detail sheet)

function cardHTML(id, data, type, opts = {}) {
    const defaultView = type === 'home' ? 'notes' : 'ingredients';
    const isAccord = data.isAccord === true;
    const comp = data.composition || [];
    const baseMl = parseFloat(data.baseAmount || 0);
    const bottleCost = parseFloat(data.bottleCost || 0);
    let ingredientCost = 0;
    comp.forEach(c => { ingredientCost += (parseFloat(c.ml || 0) * priceForMaterial((c.name || '').toLowerCase().trim())); });
    const { totals, pureOils, chartTotal } = computeAccordTotals(comp);
    const fixNames = comp.filter(isFixative).map(c => c.name);
    const materialsUnit = comp.reduce((sum, c) => sum + mlToUnit(parseFloat(c.ml || 0), densityFor(c.name)), 0);
    const safeName = escHTML(data.name || 'Untitled');
    const gLabel = (!isAccord && genderOf(data)) ? ' · ' + GENDER_LABEL[genderOf(data)] : '';
    const typeLabel = (data.creationType === 'Inspired' ? `Inspired by ${escHTML(data.inspiredName)}` : `Original ${isAccord ? 'Accord' : 'Creation'}`) + gLabel;
    const me = auth.currentUser ? auth.currentUser.uid : null;
    const editorsList = data.editors || [];
    const isOwner = me === data.uid;
    const adminHere = isAdminUser && type === 'admin';
    const canEdit = isOwner || editorsList.includes(me) || adminHere;
    const restricted = !canEdit && !isAdminUser && data.public && data.publicVisibility === 'notes';
    const showBy = type === 'home' || opts.shared;
    const byLine = showBy
        ? `<div class="card-by">${avatarHTML(userCache[data.uid], 'xs')}<span>by ${isOwner ? 'you' : escHTML(profileName(data.uid))}</span></div>`
        : ((isOwner && editorsList.length) ? `<div class="card-by">${editorsList.slice(0, 4).map(u => avatarHTML(userCache[u], 'xs')).join('')}<span>Shared with ${editorsList.length}</span></div>` : '');
    const compassHTML = pureOils > 0 ? accordVizHTML(totals, chartTotal, fixNames) : '';
    const descHTML = data.description ? `<p class="card-desc">${escHTML(data.description)}</p>` : '';
    const tags = `
        ${data.public ? '<div class="specimen-tag is-public">Published</div>' : (isOwner ? '<div class="specimen-tag">Private</div>' : (canEdit ? '<div class="specimen-tag is-shared">Shared</div>' : ''))}
        ${data.concentration && !isAccord ? `<div class="specimen-tag-left">${escHTML(data.concentration)}</div>` : ''}
    `;

    if (restricted) {
        return `
            <div class="panel">
                ${tags}
                <div class="card-head"><div>
                    <h3 class="card-title">${safeName}</h3>
                    <div class="card-sub">${typeLabel}</div>
                    ${byLine}
                </div></div>
                ${descHTML}
                <div class="card-body-row">
                    ${compassHTML}
                    <div class="recipe-list">${notesViewHTML(data, comp)}</div>
                </div>
                <div class="privacy-note">Amounts are private — this creator has shared notes only.</div>
                <div class="action-row"><button class="btn-secondary act-pdf" data-id="${id}">Export PDF</button></div>
            </div>`;
    }

    return `
        <div class="panel">
            ${tags}
            <div class="card-head">
                <div>
                    <h3 class="card-title">${safeName}</h3>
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
            ${descHTML}
            <div class="card-body-row">
                ${compassHTML}
                <div class="view-toggle chip-row">
                    <button type="button" class="chip-option view-chip ${defaultView === 'notes' ? 'selected' : ''}" data-view="notes">Notes</button>
                    <button type="button" class="chip-option view-chip ${defaultView === 'ingredients' ? 'selected' : ''}" data-view="ingredients">Ingredients</button>
                </div>
                <div class="recipe-list view-panel view-notes ${defaultView === 'notes' ? 'active' : ''}">${notesViewHTML(data, comp)}</div>
                <div class="recipe-list view-panel view-ingredients ${defaultView === 'ingredients' ? 'active' : ''}">${ingredientRowsHTML(comp, baseMl)}</div>
            </div>
            <div class="action-row">
                ${canEdit ? `
                    <button class="btn-primary act-make" data-id="${id}" data-name="${safeName}">Make Batch</button>
                    <button class="btn-secondary act-edit" data-id="${id}" data-mode="${isAccord ? 'accord' : 'perfume'}">Edit</button>
                    ${isOwner ? `<button class="btn-secondary act-share" data-id="${id}">Share</button>` : ''}
                    <button class="btn-secondary act-notes" data-id="${id}">Notes log</button>
                    <button class="btn-secondary act-pdf" data-id="${id}">Export PDF</button>
                    ${(isOwner || adminHere) ? `<button class="btn-danger act-del-form" data-id="${id}" data-type="${type}">Delete</button>` : ''}
                ` : `<button class="btn-primary act-make" data-id="${id}" data-name="${safeName}">Mix This</button><button class="btn-secondary act-pdf" data-id="${id}">Export PDF</button>`}
            </div>
            ${canEdit ? `<div class="notes-log" data-id="${id}" data-owner="${data.uid}" style="display:none;"></div>` : ''}
        </div>`;
}

function tileHTML(id, data, type, opts, index) {
    const me = auth.currentUser ? auth.currentUser.uid : null;
    const editorsList = data.editors || [];
    const isOwner = me === data.uid;
    const comp = data.composition || [];
    const { totals, chartTotal } = computeAccordTotals(comp);
    const compass = chartTotal > 0 ? buildAccordCompass(totals, chartTotal, true) : '<span class="tile-glyph">✦</span>';
    const showBy = type === 'home' || opts.shared;
    const sub = showBy ? `by ${isOwner ? 'you' : escHTML(profileName(data.uid))}`
        : (data.public ? 'Published' : ((isOwner && editorsList.length) ? `Shared with ${editorsList.length}` : 'Private'));
    const dot = data.public ? 'dot-public' : ((isOwner && !editorsList.length) ? 'dot-private' : 'dot-shared');
    const g = (!data.isAccord && genderOf(data)) ? genderOf(data) : '';
    const conc = (data.concentration && !data.isAccord) || g
        ? `<span class="tile-tags">${(data.concentration && !data.isAccord) ? `<span class="tile-conc">${escHTML(data.concentration)}</span>` : ''}${g ? `<span class="tile-conc">${g}</span>` : ''}</span>` : '<span></span>';
    const name = escHTML(data.name || 'Untitled');
    return `<button type="button" class="tile" data-id="${id}" style="--i:${Math.min(index, 14)}" aria-label="Open ${name}">
        <div class="tile-flags">${conc}<span class="tile-dot ${dot}"></span></div>
        <div class="tile-compass">${compass}</div>
        <div class="tile-name">${name}</div>
        <div class="tile-by">${showBy ? avatarHTML(userCache[data.uid], 'xs') : ''}<span>${sub}</span></div>
    </button>`;
}

function renderFeedCards(containerId, docsArr, type, term, opts = {}) {
    const container = document.getElementById(containerId);
    const gf = genderFilter[type] || 'all';
    const filtered = docsArr.filter(d => matchesSearch(d.data.name, term) && (gf === 'all' || genderOf(d.data) === gf));
    container.className = '';

    if (!docsArr.length) {
        container.innerHTML = emptyStateHTML('🌿', opts.emptyMsg || (type === 'home'
            ? 'No public formulas yet. Be the first to publish one from My Notebook.'
            : type === 'accords'
                ? 'No accords yet. Build a reusable blend with "+ New Accord".'
                : 'Your notebook is empty. Start your first formula.'));
        return;
    }
    if (!filtered.length) {
        container.innerHTML = emptyStateHTML('🔍', `Nothing matches "${escHTML(term)}".`);
        return;
    }

    container.className = 'tile-grid' + (opts.animate === false ? ' no-anim' : '');
    container.innerHTML = filtered.map(({ id, data }, i) => {
        docRegistry[id] = { data, type, opts };
        return tileHTML(id, data, type, opts, i);
    }).join('');
}

// ---------- detail sheet ----------
function openSheet(id) {
    const reg = docRegistry[id];
    if (!reg) return;
    document.getElementById('sheet-root').innerHTML = `
        <div class="sheet-overlay" id="sheet-overlay">
            <div class="sheet" role="dialog" aria-modal="true">
                <button type="button" class="sheet-close" aria-label="Close">&times;</button>
                <div class="sheet-grab"></div>
                ${cardHTML(id, reg.data, reg.type, reg.opts)}
            </div>
        </div>`;
    document.body.style.overflow = 'hidden';
}
function closeSheet() {
    const root = document.getElementById('sheet-root');
    if (root && root.innerHTML) { root.innerHTML = ''; document.body.style.overflow = ''; }
}
document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (document.getElementById('modal-root').innerHTML) closeModal(); else closeSheet();
});

function reloadAfterChange(type) {
    closeSheet();
    if (currentPageId === 'dashboard') loadDashboard(); else if (type === 'shared') loadShared(); else if (type === 'admin') loadAdmin(); else loadFeed(type);
}

async function loadFeed(type) {
    const containerId = type === 'home' ? 'cards' : (type === 'my' ? 'my-cards' : 'accord-list');
    const container = document.getElementById(containerId);
    if (!container) return;

    container.className = '';
    container.innerHTML = skeletonHTML();
    await syncAllData();

    try {
        const me = auth.currentUser.uid;
        let q = query(collection(db, "formulas"), where("uid", "==", me));
        if (type === 'home') q = query(collection(db, "formulas"), where("public", "==", true));
        const snap = await getDocs(q);

        const docsArr = [];
        snap.forEach(d => {
            const data = d.data();
            const isAccord = data.isAccord === true;
            if ((type === 'home' && isAccord) || (type === 'my' && isAccord) || (type === 'accords' && !isAccord)) return;
            docsArr.push({ id: d.id, data });
        });
        await ensureProfiles(docsArr.flatMap(f => [f.data.uid, ...(type === 'home' ? [] : (f.data.editors || []))]));

        feedCaches[type] = docsArr;
        const term = (document.getElementById('search-' + type) || {}).value || '';
        renderFeedCards(containerId, docsArr, type, term, { animate: true });
    } catch (err) {
        container.innerHTML = `<div class="error-state">Couldn't load this feed: ${escHTML(err.message)}</div>`;
    }
}

// ---------- Shared tab ----------
let sharedFilter = 'with-me';
const sharedData = { withMe: [], byMe: [] };

function setSharedBadge(n) {
    const el = document.getElementById('shared-badge');
    el.innerText = n; el.style.display = n > 0 ? 'inline-block' : 'none';
}
async function refreshSharedBadge() {
    try {
        const snap = await getDocs(query(collection(db, 'formulas'), where('editors', 'array-contains', auth.currentUser.uid)));
        setSharedBadge(snap.size !== undefined ? snap.size : snap.docs.length);
    } catch (err) { console.warn('Shared badge failed', err); }
}

function renderSharedGrid(animate = true) {
    const f = sharedFilter;
    const term = (document.getElementById('search-shared') || {}).value || '';
    const docs = f === 'by-me' ? sharedData.byMe
        : sharedData.withMe.filter(d => f === 'perfumes' ? !d.data.isAccord : (f === 'accords' ? d.data.isAccord === true : true));
    const emptyMsg = f === 'by-me'
        ? 'You haven\'t shared anything yet. Open a formula & tap Share to invite a collaborator.'
        : 'Nothing has been shared with you yet. When someone adds you as a collaborator, it shows up here.';
    renderFeedCards('shared-grid', docs, 'shared', term, { shared: f !== 'by-me', animate, emptyMsg });
}

async function loadShared() {
    const grid = document.getElementById('shared-grid');
    grid.className = ''; grid.innerHTML = skeletonHTML();
    await syncAllData();
    try {
        const me = auth.currentUser.uid;
        const [a, b] = await Promise.all([
            getDocs(query(collection(db, 'formulas'), where('editors', 'array-contains', me))),
            getDocs(query(collection(db, 'formulas'), where('uid', '==', me)))
        ]);
        sharedData.withMe = []; a.forEach(d => sharedData.withMe.push({ id: d.id, data: d.data() }));
        sharedData.byMe = []; b.forEach(d => { if ((d.data().editors || []).length) sharedData.byMe.push({ id: d.id, data: d.data() }); });
        await ensureProfiles([...sharedData.withMe, ...sharedData.byMe].flatMap(f => [f.data.uid, ...(f.data.editors || [])]));
        setSharedBadge(sharedData.withMe.length);
        renderSharedGrid(true);
    } catch (err) {
        grid.innerHTML = `<div class="error-state">Couldn't load shared formulas: ${escHTML(err.message)}</div>`;
    }
}
document.getElementById('shared-filters').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip-option');
    if (!chip) return;
    sharedFilter = chip.dataset.filter;
    document.querySelectorAll('#shared-filters .chip-option').forEach(c => c.classList.toggle('selected', c === chip));
    renderSharedGrid(true);
});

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
        const diffDays = Math.max(0, Math.floor((new Date() - created) / (1000 * 60 * 60 * 24)));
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
                        <h3 class="batch-title">${escHTML(data.batchName || "Unnamed Batch")}</h3>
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
                        ${comp.map(c => `<div class="recipe-item"><span>${escHTML(c.name)}</span><b>${fmtAmount(parseFloat(c.ml || 0), c.name)}</b></div>`).join('')}
                    </div>
                ` : ''}

                ${data.notes ? `<div class="batch-notes">${escHTML(data.notes)}</div>` : ''}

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
        document.getElementById('inventory-add').open = true;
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
    recentEl.className = ''; recentEl.innerHTML = skeletonHTML(1);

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
            ['Perfumes', 'my'], ['Accords', 'accords'], ['Active Batches', 'batches'], ['Stock Value', 'inventory']
        ].map(([label, page]) => `<button type="button" class="stat-box" data-goto="${page}"><span>${label}</span><strong>0</strong></button>`).join('');
        const targets = [perfumeCount, accordCount, activeBatches, stockValue];
        document.querySelectorAll('#dash-tiles strong').forEach((el, i) => countUp(el, targets[i], i === 3 ? money : (v) => String(Math.round(v))));

        // The three batches closest to ready; batches without a target come last
        const nearing = [];
        batchSnap.forEach(d => {
            const data = d.data();
            if ((data.status || 'macerating') === 'bottled') return;
            const created = data.createdAt ? data.createdAt.toDate() : new Date();
            const diffDays = Math.max(0, Math.floor((new Date() - created) / (1000 * 60 * 60 * 24)));
            const target = data.targetDays || null;
            nearing.push({ name: data.batchName, diffDays, target, daysLeft: target ? target - diffDays : Infinity });
        });
        nearing.sort((a, b) => a.daysLeft === b.daysLeft ? 0 : a.daysLeft - b.daysLeft);
        const readyCount = nearing.filter(b => b.daysLeft <= 0).length;
        batchesEl.innerHTML = nearing.length ? nearing.slice(0, 3).map(b => `
            <button type="button" class="panel dash-row dash-batch" data-goto="batches">
                <b>${escHTML(b.name || 'Unnamed Batch')}</b>
                <span class="dash-meta${b.daysLeft <= 0 ? ' is-ready' : ''}">${b.target ? (b.daysLeft <= 0 ? 'Ready now' : `${b.daysLeft} day${b.daysLeft === 1 ? '' : 's'} left`) : `Day ${b.diffDays}`}</span>
                ${b.target ? `<span class="progress-track"><span class="progress-fill" style="width:${Math.min(100, Math.round(b.diffDays / b.target * 100))}%"></span></span>` : ''}
            </button>`).join('') : emptyStateHTML('🧪', 'Nothing macerating. Open a formula & choose Make Batch.');

        // Low stock
        const low = [];
        invSnap.forEach(d => {
            const data = d.data();
            if (data.lowStock && (data.qty || 0) <= data.lowStock) low.push({ id: d.id, name: data.name, qty: data.qty, density: data.density });
        });
        lowStockEl.innerHTML = low.length ? low.map(i => `
            <button type="button" class="panel dash-row" data-goto="inventory">
                <b>${escHTML(i.name)}</b>
                <span class="badge badge-low">${fmtWith(i.qty || 0, i.density || 1)} left</span>
            </button>`).join('') : emptyStateHTML('📦', 'Nothing running low.');

        const heroSub = document.getElementById('dash-hero-sub');
        if (heroSub) {
            const bits = [];
            if (readyCount) bits.push(`${readyCount} batch${readyCount === 1 ? ' is' : 'es are'} ready`);
            if (low.length) bits.push(`${low.length} material${low.length === 1 ? ' is' : 's are'} running low`);
            heroSub.innerText = bits.length ? bits.join(' & ') + '.' : 'Everything on your bench is in order.';
        }

        // Recent formulas (client-sorted, no index required)
        const forms = [];
        formSnap.forEach(d => {
            const data = d.data();
            const ts = data.updatedAt || data.createdAt;
            forms.push({ id: d.id, data, sortKey: ts ? ts.toMillis() : 0 });
        });
        forms.sort((a, b) => b.sortKey - a.sortKey);
        const recent = forms.slice(0, 4);
        await Promise.all([syncAllData(), ensureProfiles(recent.flatMap(f => f.data.editors || []))]);   // prices & faces for the detail sheet
        recentEl.className = recent.length ? 'tile-grid' : '';
        recentEl.innerHTML = recent.length ? recent.map((f, i) => {
            docRegistry[f.id] = { data: f.data, type: 'my', opts: {} };
            return tileHTML(f.id, f.data, 'my', {}, i);
        }).join('') : emptyStateHTML('📓', 'No formulas yet. Start your first one with New Perfume.');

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
                concentration: data.concentration || '', bottleCost: data.bottleCost || 0, pyramid: data.pyramid || null, description: data.description || '', gender: genderOf(data)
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
                concentration: f.concentration || '', bottleCost: parseFloat(f.bottleCost || 0), pyramid: f.pyramid || null, gender: genderOf(f), description: String(f.description || '').slice(0, 1500),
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
        document.getElementById('wishlist-add').open = true;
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
                        <button class="btn-primary act-purchase" data-id="${id}" aria-label="Mark as purchased">Purchased</button>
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
// STOCKROOM / WISHLIST: IMPORT, EXPORT, MARK AS PURCHASED
// ==========================================
function parseCSV(text, delim = ',') {
    const rows = []; let row = [], field = '', inQ = false;
    text = text.replace(/^\uFEFF/, '');
    const endRow = () => { row.push(field); field = ''; if (row.some(x => x.trim() !== '')) rows.push(row); row = []; };
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (inQ) {
            if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
            else field += c;
        } else if (c === '"') inQ = true;
        else if (c === delim) { row.push(field); field = ''; }
        else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; endRow(); }
        else field += c;
    }
    if (field !== '' || row.length) endRow();
    return rows;
}
const csvCell = (v) => { const t = String(v == null ? '' : v); return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };

function downloadFile(filename, content, mime) {
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const a = document.createElement('a'); a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}

const STOCK_ALIASES = {
    name: ['name', 'material', 'item', 'ingredient', 'product'],
    size: ['size', 'sizeml', 'bottlesize', 'bottlesizeml', 'volume', 'volumeml', 'bottle'],
    qty: ['qty', 'qtyml', 'quantity', 'quantityml', 'stock', 'stockml', 'currentstock', 'currentstockml', 'remaining', 'remainingml', 'amount', 'amountml'],
    price: ['price', 'cost', 'totalcost', 'totalprice', 'estimatedcost', 'estimatedprice', 'estimatedtotalcost'],
    density: ['density', 'densitygml', 'gml'],
    lowStock: ['lowstock', 'lowstockml', 'lowstockalert', 'lowstockalertml', 'reorderat', 'reorder']
};
const normHeader = (h) => String(h || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const cleanNum = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isFinite(n) ? n : null; };

function normalizeStockItem(raw) {
    const m = {};
    Object.entries(raw || {}).forEach(([k, v]) => {
        const nk = normHeader(k);
        for (const [field, names] of Object.entries(STOCK_ALIASES)) if (names.includes(nk) && m[field] === undefined) m[field] = v;
    });
    const name = String(m.name || '').trim().slice(0, 80);
    const size = cleanNum(m.size), price = cleanNum(m.price);
    if (!name || !(size > 0) || price === null || price < 0) return null;
    return { name, size, price, qty: cleanNum(m.qty), density: cleanNum(m.density), lowStock: cleanNum(m.lowStock) };
}

function parseStockFile(text, filename) {
    const trimmed = text.trim();
    let rawItems;
    if (/\.json$/i.test(filename) || trimmed.startsWith('{') || trimmed.startsWith('[')) {
        const parsed = JSON.parse(trimmed);
        rawItems = Array.isArray(parsed) ? parsed : (parsed.items || []);
    } else {
        const first = trimmed.split(/\r?\n/)[0];
        const rows = parseCSV(trimmed, (first.includes(';') && !first.includes(',')) ? ';' : ',');
        if (rows.length < 2) return { items: [], skipped: 0 };
        rawItems = rows.slice(1).map(r => { const o = {}; rows[0].forEach((hd, i) => { o[hd] = r[i]; }); return o; });
    }
    const items = []; let skipped = 0;
    rawItems.forEach(r => { const it = normalizeStockItem(r); if (it) items.push(it); else skipped++; });
    return { items, skipped };
}

function exportStock(kind, format) {
    const list = kind === 'inventory' ? inventoryItemsCache : wishlistItemsCache;
    if (!list.length) { toast('Nothing to export yet.', 'error'); return; }
    const label = kind === 'inventory' ? 'stockroom' : 'wishlist';
    const stamp = new Date().toISOString().slice(0, 10);
    const items = list.map(({ data: d }) => kind === 'inventory'
        ? { name: d.name, size: d.size, qty: d.qty, price: d.price, density: d.density || null, lowStock: d.lowStock || null }
        : { name: d.name, size: d.size, price: d.price, density: d.density || null });
    if (format === 'json') {
        downloadFile(`latelier-${label}-${stamp}.json`, JSON.stringify({ source: "L'Atelier", type: label, units: 'mL', exportedAt: new Date().toISOString(), items }, null, 2), 'application/json');
    } else {
        const cols = kind === 'inventory' ? ['name', 'size_ml', 'qty_ml', 'price', 'density', 'low_stock_ml'] : ['name', 'size_ml', 'price', 'density'];
        const rows = items.map(i => kind === 'inventory' ? [i.name, i.size, i.qty, i.price, i.density, i.lowStock] : [i.name, i.size, i.price, i.density]);
        downloadFile(`latelier-${label}-${stamp}.csv`, [cols, ...rows].map(r => r.map(csvCell).join(',')).join('\n'), 'text/csv');
    }
    toast(`Exported ${items.length} item${items.length === 1 ? '' : 's'}.`);
}

function stockImportPickerModal(items, kind, existingByName) {
    const label = kind === 'inventory' ? 'stockroom' : 'wishlist';
    return new Promise((resolve) => {
        const rows = items.map((it, i) => {
            const dup = existingByName.get(it.name.toLowerCase());
            return `<label class="import-row">
                <input type="checkbox" class="stock-check" data-idx="${i}" ${dup ? '' : 'checked'} style="width:auto;">
                <span class="import-main"><b>${escHTML(it.name)}</b>
                    <span class="import-sub">${fmtNum(it.size, 4)} mL · ${money(it.price)}${it.density ? ' · ' + it.density + ' g/mL' : ''}</span></span>
                ${dup ? '<span class="badge badge-low" title="Ticking this updates the existing item">Already here · will update</span>' : '<span class="badge badge-neutral">New</span>'}
            </label>`;
        }).join('');
        const body = openModal({
            title: 'Import to ' + (kind === 'inventory' ? 'Stockroom' : 'Wishlist'),
            desc: `Found ${items.length} item${items.length === 1 ? '' : 's'}. Items already in your ${label} start unticked; tick one to update it instead of adding a duplicate. Amounts are read as mL.`,
            bodyHTML: `<button type="button" class="btn-text" id="stock-select-all">Select / deselect all</button><div class="import-list">${rows}</div>`,
            actions: [
                { label: 'Cancel', className: 'btn-secondary', onClick: () => { closeModal(); resolve(null); } },
                { label: 'Import Selected', className: 'btn-primary', onClick: () => {
                    const chosen = Array.from(body.querySelectorAll('.stock-check:checked')).map(c => items[parseInt(c.dataset.idx, 10)]);
                    closeModal(); resolve(chosen);
                }}
            ]
        });
        let all = true;
        body.querySelector('#stock-select-all').onclick = () => { all = !all; body.querySelectorAll('.stock-check').forEach(c => c.checked = all); };
    });
}

async function handleStockImport(kind, file) {
    try {
        const { items, skipped } = parseStockFile(await file.text(), file.name);
        if (!items.length) { toast('No usable rows found. Each row needs a name, a size & a price.', 'error'); return; }
        const cache = kind === 'inventory' ? inventoryItemsCache : wishlistItemsCache;
        const byName = new Map(cache.map(e => [(e.data.name || '').toLowerCase().trim(), e]));
        const chosen = await stockImportPickerModal(items, kind, byName);
        if (!chosen || !chosen.length) return;
        let added = 0, updated = 0;
        for (const it of chosen) {
            const existing = byName.get(it.name.toLowerCase());
            if (existing) {
                const patch = { size: it.size, price: it.price };
                if (it.density) patch.density = it.density;
                if (kind === 'inventory') { if (it.qty !== null) patch.qty = it.qty; if (it.lowStock) patch.lowStock = it.lowStock; }
                await updateDoc(doc(db, kind, existing.id), patch); updated++;
            } else {
                const base = { name: it.name, size: it.size, price: it.price, density: it.density || null, uid: auth.currentUser.uid };
                if (kind === 'inventory') { base.qty = it.qty !== null ? it.qty : it.size; base.lowStock = it.lowStock || null; }
                await addDoc(collection(db, kind), base); added++;
            }
        }
        toast(`Imported ${added} new${updated ? ', updated ' + updated : ''}${skipped ? ' (' + skipped + ' rows skipped)' : ''}.`);
        await (kind === 'inventory' ? renderInventoryList() : renderWishlistList());
        await syncAllData();
    } catch (err) { toast("Couldn't read that file: " + err.message, 'error'); }
}

function purchaseModal(item) {
    const d0 = item.density || 1, u = unitLabel();
    const already = inventoryNameSet.has((item.name || '').toLowerCase().trim());
    return new Promise((resolve) => {
        openModal({
            title: 'Mark as purchased',
            desc: `Moves “${escHTML(item.name)}” into your Stockroom with the real numbers.${already ? ' You already have this in the Stockroom, so this adds a second entry.' : ''}`,
            bodyHTML: `<div class="grid-2">
                <div class="field"><label class="input-label">Bottle size (${u})</label><input type="number" id="pur-size" step="any" value="${fmtNum(mlToUnit(item.size || 0, d0), displayDp())}"></div>
                <div class="field"><label class="input-label">Price paid ($)</label><input type="number" id="pur-price" step="0.01" value="${item.price}"></div>
                <div class="field"><label class="input-label">Amount you have (${u})</label><input type="number" id="pur-qty" step="any" value="${fmtNum(mlToUnit(item.size || 0, d0), displayDp())}"></div>
                <div class="field"><label class="input-label">Low-stock alert (${u})</label><input type="number" id="pur-low" step="any" placeholder="optional"></div>
                <div class="field"><label class="input-label">Density (g/mL)</label><input type="number" id="pur-density" step="any" value="${item.density || ''}" placeholder="default 1"></div>
            </div>`,
            actions: [
                { label: 'Cancel', className: 'btn-secondary', onClick: () => { closeModal(); resolve(null); } },
                { label: 'Move to Stockroom', className: 'btn-primary', onClick: () => {
                    const density = parseFloat(document.getElementById('pur-density').value) || null;
                    const d = density || 1;
                    const size = unitToMl(parseFloat(document.getElementById('pur-size').value || 0), d);
                    if (!(size > 0)) { toast('Enter the bottle size first.', 'error'); return; }
                    const low = document.getElementById('pur-low').value;
                    resolve({
                        name: item.name, size, density,
                        price: parseFloat(document.getElementById('pur-price').value || 0),
                        qty: unitToMl(parseFloat(document.getElementById('pur-qty').value || 0), d),
                        lowStock: low ? unitToMl(parseFloat(low), d) : null
                    });
                    closeModal();
                }}
            ]
        });
    });
}

document.getElementById('stock-export-json').onclick = () => exportStock('inventory', 'json');
document.getElementById('stock-export-csv').onclick = () => exportStock('inventory', 'csv');
document.getElementById('wish-export-json').onclick = () => exportStock('wishlist', 'json');
document.getElementById('wish-export-csv').onclick = () => exportStock('wishlist', 'csv');
document.getElementById('stock-import-btn').onclick = () => document.getElementById('stock-import-input').click();
document.getElementById('wish-import-btn').onclick = () => document.getElementById('wish-import-input').click();
[['stock-import-input', 'inventory'], ['wish-import-input', 'wishlist']].forEach(([id, kind]) => {
    document.getElementById(id).addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) handleStockImport(kind, f); });
});

// ==========================================
// PDF EXPORT (built in the browser; the PDF library loads only when you export)
// ==========================================
let jsPdfPromise = null;
function loadJsPDF() {
    if (window.jspdf && window.jspdf.jsPDF) return Promise.resolve(window.jspdf.jsPDF);
    if (!jsPdfPromise) jsPdfPromise = new Promise((resolve, reject) => {
        const el = document.createElement('script');
        el.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
        el.onload = () => (window.jspdf && window.jspdf.jsPDF) ? resolve(window.jspdf.jsPDF) : reject(new Error('The PDF library did not start'));
        el.onerror = () => { jsPdfPromise = null; reject(new Error("Couldn't load the PDF library. Check your connection & try again")); };
        document.head.appendChild(el);
    });
    return jsPdfPromise;
}

const CONC_NAMES = { Extrait: 'Extrait de Parfum', EDP: 'Eau de Parfum', EDT: 'Eau de Toilette', EDC: 'Eau de Cologne', EDF: 'Eau Fraiche' };
const pdfSafe = (str) => String(str == null ? '' : str).normalize('NFC').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...').replace(/[^\n\x20-\x7E\xA0-\xFF]/g, '?');
const rgbOf = (hx) => hexToRgb(normHex(hx) || '#000000');

function pdfThemeAccent() {
    let c = normHex(getComputedStyle(document.body).getPropertyValue('--accent').trim()) || '#a9762e';
    let g = 0; while (contrastRatio(c, '#ffffff') < 3.2 && g++ < 20) c = mixHex(c, '#000000', 0.12);   // keep it readable on white paper
    return c;
}

function buildFormulaPDF(JsPDF, data, opts) {
    const doc = new JsPDF({ unit: 'mm', format: opts.size === 'letter' ? 'letter' : 'a4' });
    const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 18, CW = W - 2 * M;
    const INK = [34, 29, 38], MUTED = [112, 108, 96], LINE = [222, 220, 203], ACC = rgbOf(pdfThemeAccent());
    let y = M;
    const need = (h) => { if (y + h > H - M - 6) { doc.addPage(); y = M; } };
    const setC = (c) => doc.setTextColor(c[0], c[1], c[2]);
    const heading = (txt) => { need(14); y += 4; doc.setFont('helvetica', 'bold'); doc.setFontSize(8); setC(ACC); doc.text(pdfSafe(txt).toUpperCase().split('').join(' '), M, y); doc.setDrawColor(...LINE); doc.setLineWidth(0.2); doc.line(M, y + 2, W - M, y + 2); y += 8; };

    // header
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); setC(MUTED); doc.text("L ' A T E L I E R", M, y); doc.setDrawColor(...ACC); doc.setLineWidth(0.6); doc.line(M, y + 2.2, M + 22, y + 2.2); y += 11;
    doc.setFont('times', 'bold'); doc.setFontSize(27); setC(INK);
    const titleLines = doc.splitTextToSize(pdfSafe(data.name || 'Untitled'), CW);
    doc.text(titleLines, M, y); y += titleLines.length * 10.5;
    const bits = [];
    if (opts.concLabel) bits.push(opts.concLabel);
    if (opts.pct) bits.push(opts.pct + '%');
    if (opts.genderLabel) bits.push(opts.genderLabel);
    if (data.creationType === 'Inspired' && data.inspiredName) bits.push('Inspired by ' + data.inspiredName);
    if (bits.length) { doc.setFont('helvetica', 'bold'); doc.setFontSize(10); setC(ACC); doc.text(pdfSafe(bits.join('   |   ')), M, y); y += 5.5; }
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); setC(MUTED); doc.text(pdfSafe('by ' + opts.byName), M, y); y += 8;

    // write-up
    if (opts.writeup && data.description) {
        doc.setFont('times', 'italic'); doc.setFontSize(11.5); setC(INK);
        const lines = doc.splitTextToSize(pdfSafe(data.description), CW - 8);
        need(lines.length * 5.2 + 4);
        doc.setDrawColor(...ACC); doc.setLineWidth(0.7); doc.line(M, y - 3.5, M, y - 3.5 + lines.length * 5.2);
        doc.text(lines, M + 5, y); y += lines.length * 5.2 + 5;
    }

    // accords
    const { totals, chartTotal } = computeAccordTotals(data.composition || []);
    if (opts.accords && chartTotal > 0) {
        heading('Accords');
        const rows = ACCORDS.filter(a => totals[a] > 0).map(a => ({ a, pct: totals[a] / chartTotal * 100 })).sort((p, q) => q.pct - p.pct);
        if (opts.view === 'list') {
            const maxW = CW * 0.78, max = rows[0].pct;
            rows.forEach(r => {
                need(9);
                const w = Math.max(24, r.pct / max * maxW), col = rgbOf(ACCORD_COLORS[r.a] || '#999999');
                doc.setFillColor(...col); doc.roundedRect(M, y, w, 6.6, 1.2, 1.2, 'F');
                doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); setC(rgbOf(inkFor(ACCORD_COLORS[r.a] || '#999999')));
                doc.text(pdfSafe(r.a.toLowerCase()), M + w / 2, y + 4.5, { align: 'center' });
                y += 8.4;
            });
        } else {
            const R = 34; need(R * 2 + 24);
            const cx = W / 2, cy = y + R + 9, n = rows.length;
            // keep the original accord order around the circle (stable shape)
            const ordered = ACCORDS.filter(a => totals[a] > 0).map(a => ({ a, pct: totals[a] / chartTotal * 100 }));
            const maxPct = Math.max(...ordered.map(r => r.pct)), scaleMax = Math.min(100, Math.max(10, Math.ceil(maxPct / 10) * 10));
            doc.setDrawColor(...LINE); doc.setLineWidth(0.25);
            [0.25, 0.5, 0.75, 1].forEach(f => doc.circle(cx, cy, R * f, 'S'));
            const ang = (i) => -Math.PI / 2 + i * (2 * Math.PI / ordered.length);
            ordered.forEach((r, i) => doc.line(cx, cy, cx + R * Math.cos(ang(i)), cy + R * Math.sin(ang(i))));
            const pts = ordered.map((r, i) => [cx + (r.pct / scaleMax * R) * Math.cos(ang(i)), cy + (r.pct / scaleMax * R) * Math.sin(ang(i))]);
            if (pts.length >= 3) {
                const seg = pts.slice(1).map((p, i) => [p[0] - pts[i][0], p[1] - pts[i][1]]);
                doc.setFillColor(...ACC); doc.setGState(new doc.GState({ opacity: 0.22 })); doc.lines(seg, pts[0][0], pts[0][1], [1, 1], 'F', true);
                doc.setGState(new doc.GState({ opacity: 1 })); doc.setDrawColor(...ACC); doc.setLineWidth(0.7); doc.lines(seg, pts[0][0], pts[0][1], [1, 1], 'S', true);
            } else {
                doc.setDrawColor(...ACC); doc.setLineWidth(0.7); if (pts.length === 2) doc.line(pts[0][0], pts[0][1], pts[1][0], pts[1][1]);
            }
            doc.setFillColor(...ACC); pts.forEach(p => doc.circle(p[0], p[1], 0.9, 'F'));
            doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); setC(INK);
            ordered.forEach((r, i) => { const c = Math.cos(ang(i)), sn = Math.sin(ang(i)); doc.text(pdfSafe(r.a), cx + (R + 3) * c, cy + (R + 3) * sn + 1, { align: c > 0.35 ? 'left' : (c < -0.35 ? 'right' : 'center') }); });
            y = cy + R + 8;
            doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); setC(MUTED);
            doc.text(pdfSafe(ordered.slice().sort((p, q) => q.pct - p.pct).slice(0, 4).map(r => `${r.a} ${r.pct.toFixed(0)}%`).join('   |   ')), W / 2, y, { align: 'center' }); y += 4;
        }
        const fix = (data.composition || []).filter(isFixative).map(c => c.name);
        if (fix.length) { y += 3; doc.setFont('helvetica', 'italic'); doc.setFontSize(8); setC(MUTED); doc.text(pdfSafe('Fixatives left out of the chart: ' + fix.join(', ')), M, y); y += 4; }
    }

    // notes
    if (opts.notes) {
        const p = data.pyramid;
        const tiers = hasPyramid(p) ? PYR_TIERS.map(([k, label]) => [label, (p[k] || [])]) : (() => { const g = groupCategoriesByTier(data.composition || []); return ['Top', 'Heart', 'Base'].map(l => [l, g[l]]); })();
        const filled = tiers.filter(([, list]) => list.length);
        if (filled.length) {
            heading('Notes');
            filled.forEach(([label, list]) => {
                doc.setFont('times', 'normal'); doc.setFontSize(11);
                const lines = doc.splitTextToSize(pdfSafe(list.join(', ')), CW - 26);
                need(lines.length * 5 + 3);
                doc.setFont('helvetica', 'bold'); doc.setFontSize(8); setC(ACC); doc.text(label.toUpperCase(), M, y);
                doc.setFont('times', 'normal'); doc.setFontSize(11); setC(INK); doc.text(lines, M + 26, y);
                y += lines.length * 5 + 3;
            });
        }
    }

    // ingredients (optional), with amounts (optional)
    if (opts.ingredients && (data.composition || []).length) {
        heading('Ingredients');
        const base = parseFloat(data.baseAmount || 0);
        const rowsOut = [];
        (data.composition || []).forEach(c => rowsOut.push({ tier: (c.type || '-').charAt(0), name: c.name, fix: isFixative(c), amt: opts.amounts ? fmtAmount(parseFloat(c.ml || 0), (c.name || '').toLowerCase().trim()) : '' }));
        if (opts.amounts && base > 0) rowsOut.push({ tier: '', name: 'Carrier / base', fix: false, amt: fmtNum(base, 6) + ' mL', muted: true });
        rowsOut.forEach(r => {
            need(7);
            if (r.tier) { doc.setFillColor(...LINE); doc.roundedRect(M, y - 3.6, 5, 5, 1, 1, 'F'); doc.setFont('helvetica', 'bold'); doc.setFontSize(7); setC(INK); doc.text(r.tier.toUpperCase(), M + 2.5, y - 0.1, { align: 'center' }); }
            doc.setFont('helvetica', 'normal'); doc.setFontSize(10); setC(r.muted ? MUTED : INK); doc.text(pdfSafe(r.name || ''), M + 8, y);
            if (r.fix) { const w = doc.getTextWidth(pdfSafe(r.name || '')); doc.setFont('helvetica', 'italic'); doc.setFontSize(8); setC(MUTED); doc.text('fixative', M + 8 + w + 2, y); }
            if (r.amt) { doc.setFont('courier', 'normal'); doc.setFontSize(9.5); setC(INK); doc.text(pdfSafe(r.amt), W - M, y, { align: 'right' }); }
            doc.setDrawColor(...LINE); doc.setLineWidth(0.15); doc.line(M, y + 2.2, W - M, y + 2.2);
            y += 6.6;
        });
    }

    const pages = doc.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
        doc.setPage(i); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); setC(MUTED);
        doc.text("L'Atelier  |  Perfumery Planner", M, H - 10); doc.text(`Page ${i} of ${pages}`, W - M, H - 10, { align: 'right' });
    }
    return doc;
}

async function openPdfModal(id) {
    const reg = docRegistry[id];
    if (!reg) return;
    const data = reg.data, me = auth.currentUser.uid;
    const canEdit = me === data.uid || (data.editors || []).includes(me);
    const restricted = !canEdit && data.public && data.publicVisibility === 'notes';
    const comp = data.composition || [];
    const mat = comp.reduce((sum, c) => sum + (parseFloat(c.ml) || 0), 0), base = parseFloat(data.baseAmount) || 0;
    const pctGuess = (base > 0 && mat > 0) ? fmtNum(mat / (mat + base) * 100, 1) : '';
    const o = { size: localStorage.getItem('pdfSize') === 'letter' ? 'letter' : 'a4', view: accordView, writeup: !!data.description, accords: true, notes: true, ingredients: false, amounts: false };
    const chip = (grp, key, label, selected, disabled = false, title = '') => `<button type="button" class="chip-option ${selected ? 'selected' : ''}" data-grp="${grp}" data-key="${key}" ${disabled ? 'disabled' : ''} title="${escHTML(title)}">${label}</button>`;
    const render = () => `
        <div class="field"><label class="input-label">Page size</label><div class="chip-row">${chip('size', 'a4', 'A4', o.size === 'a4')}${chip('size', 'letter', 'US Letter', o.size === 'letter')}</div></div>
        <div class="field"><label class="input-label">Accord chart</label><div class="chip-row">${chip('view', 'rose', 'Accord rose', o.view === 'rose')}${chip('view', 'list', 'Accord list', o.view === 'list')}</div></div>
        <div class="field"><label class="input-label">Include</label><div class="chip-row">
            ${chip('opt', 'writeup', 'Write-up', o.writeup, !data.description, 'No write-up on this formula')}
            ${chip('opt', 'accords', 'Accords', o.accords)}
            ${chip('opt', 'notes', 'Notes', o.notes)}
            ${chip('opt', 'ingredients', 'Ingredients', o.ingredients, restricted, restricted ? "This creator shared notes only" : '')}
            ${chip('opt', 'amounts', 'Amounts', o.amounts && o.ingredients, !o.ingredients || restricted, 'Needs Ingredients')}
        </div>${restricted ? '<p class="field-hint">Ingredients & amounts are private on this formula.</p>' : ''}${o.amounts && o.ingredients ? `<p class="field-hint">Amounts use your current unit (${unitLabel()}).</p>` : ''}</div>`;
    const body = openModal({
        title: 'Export as PDF',
        desc: `“${escHTML(data.name || 'Untitled')}” will include the name, your display name & the intended audience.`,
        bodyHTML: `<div id="pdf-opts">${render()}</div>
            <div class="field"><label class="input-label">Concentration % (optional)</label><input type="number" id="pdf-pct" step="any" min="0" max="100" value="${pctGuess}" placeholder="e.g. 18"><p class="field-hint">Prefilled from your oils versus carrier by volume. Change it if you measured differently.</p></div>`,
        actions: [
            { label: 'Cancel', className: 'btn-secondary', onClick: closeModal },
            { label: 'Download PDF', className: 'btn-primary', onClick: async (ev) => {
                const btn = ev.currentTarget; btn.disabled = true; btn.innerText = 'Building…';
                try {
                    const JsPDF = await loadJsPDF();
                    await ensureProfiles([data.uid]);
                    const pctRaw = parseFloat(body.querySelector('#pdf-pct').value);
                    const doc = buildFormulaPDF(JsPDF, data, {
                        ...o, ingredients: o.ingredients && !restricted, amounts: o.amounts && o.ingredients && !restricted,
                        concLabel: (!data.isAccord && data.concentration) ? (CONC_NAMES[data.concentration] || data.concentration) : '',
                        pct: (isFinite(pctRaw) && pctRaw > 0) ? fmtNum(pctRaw, 2) : '',
                        genderLabel: (!data.isAccord && genderOf(data)) ? GENDER_LABEL[genderOf(data)] : '',
                        byName: profileName(data.uid)
                    });
                    localStorage.setItem('pdfSize', o.size);
                    doc.save((String(data.name || 'formula').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'formula') + '.pdf');
                    closeModal(); toast('PDF downloaded.');
                } catch (err) { btn.disabled = false; btn.innerText = 'Download PDF'; toast(err.message, 'error'); }
            }}
        ]
    });
    body.addEventListener('click', (e) => {
        const c = e.target.closest('[data-grp]');
        if (!c || c.disabled) return;
        const { grp, key } = c.dataset;
        if (grp === 'size') o.size = key; else if (grp === 'view') o.view = key;
        else { o[key] = !o[key]; if (key === 'ingredients' && !o.ingredients) o.amounts = false; }
        body.querySelector('#pdf-opts').innerHTML = render();
    });
}

// ==========================================
// ADMIN AREA (only for accounts listed in the admins collection)
// ==========================================
const adminData = { formulas: [], users: [], tab: 'formulas', filter: 'all' };

async function checkAdmin() {
    try { isAdminUser = (await getDoc(doc(db, 'admins', auth.currentUser.uid))).exists(); } catch (err) { isAdminUser = false; }
    document.getElementById('admin-nav-li').style.display = isAdminUser ? '' : 'none';
}

async function loadAdmin() {
    const list = document.getElementById('admin-list');
    list.innerHTML = skeletonHTML();
    try {
        const [fSnap, uSnap] = await Promise.all([getDocs(collection(db, 'formulas')), getDocs(collection(db, 'users'))]);
        adminData.formulas = []; fSnap.forEach(d => adminData.formulas.push({ id: d.id, data: d.data() }));
        adminData.users = []; uSnap.forEach(d => { adminData.users.push({ uid: d.id, ...d.data() }); userCache[d.id] = d.data(); });
        const week = Date.now() - 7 * 86400000;
        const perfumes = adminData.formulas.filter(f => !f.data.isAccord), accords = adminData.formulas.filter(f => f.data.isAccord);
        const stats = [
            ['Users', adminData.users.length], ['Perfumes', perfumes.length], ['Accords', accords.length],
            ['Published', adminData.formulas.filter(f => f.data.public).length],
            ['Shared', adminData.formulas.filter(f => (f.data.editors || []).length).length],
            ['New this week', adminData.formulas.filter(f => f.data.createdAt && f.data.createdAt.toMillis && f.data.createdAt.toMillis() > week).length]
        ];
        document.getElementById('admin-tiles').innerHTML = stats.map(([l]) => `<div class="stat-box"><span>${l}</span><strong>0</strong></div>`).join('');
        document.querySelectorAll('#admin-tiles strong').forEach((el, i) => countUp(el, stats[i][1], (v) => String(Math.round(v))));
        renderAdminList();
    } catch (err) {
        list.innerHTML = `<div class="error-state">Couldn't load admin data: ${escHTML(err.message)}. Check that the updated Firestore rules are published.</div>`;
    }
}

function renderAdminList() {
    const list = document.getElementById('admin-list');
    const term = (document.getElementById('search-admin').value || '').toLowerCase();
    document.getElementById('admin-filters').style.display = adminData.tab === 'formulas' ? 'flex' : 'none';
    if (adminData.tab === 'users') {
        const counts = {}; adminData.formulas.forEach(f => { counts[f.data.uid] = (counts[f.data.uid] || 0) + 1; });
        const rows = adminData.users.filter(u => (u.displayName || '').toLowerCase().includes(term) || u.uid.toLowerCase().includes(term));
        list.className = '';
        list.innerHTML = rows.length ? rows.map(u => `
            <div class="panel admin-row">
                <div class="admin-main">${avatarHTML(u, 'sm')}<div><b>${escHTML(u.displayName || 'Unnamed')}</b><br><span class="inv-meta">${u.uid} · ${counts[u.uid] || 0} formula${(counts[u.uid] || 0) === 1 ? '' : 's'}</span></div></div>
                <div class="admin-actions"><button class="btn-secondary act-admin-rename" data-uid="${u.uid}">Rename</button></div>
            </div>`).join('') : emptyStateHTML('👤', 'No users match.');
        return;
    }
    const f = adminData.filter;
    const rows = adminData.formulas.filter(x => (f === 'all' || (f === 'published' && x.data.public) || (f === 'private' && !x.data.public) || (f === 'shared' && (x.data.editors || []).length))
        && ((x.data.name || '').toLowerCase().includes(term) || profileName(x.data.uid).toLowerCase().includes(term)))
        .sort((a, b) => ((b.data.updatedAt && b.data.updatedAt.toMillis ? b.data.updatedAt.toMillis() : 0) - (a.data.updatedAt && a.data.updatedAt.toMillis ? a.data.updatedAt.toMillis() : 0)));
    list.className = '';
    list.innerHTML = rows.length ? rows.map(({ id, data }) => {
        const state = data.public ? (data.publicVisibility === 'notes' ? 'Published (notes only)' : 'Published') : ((data.editors || []).length ? 'Shared' : 'Private');
        docRegistry[id] = { data, type: 'admin', opts: { shared: true } };
        return `<div class="panel admin-row">
            <div class="admin-main"><div><b>${escHTML(data.name || 'Untitled')}</b><br><span class="inv-meta">by ${escHTML(profileName(data.uid))} · ${state} · ${data.isAccord ? 'accord' : 'perfume'} · ${timeAgo(data.updatedAt)}</span></div></div>
            <div class="admin-actions">
                <button class="btn-secondary act-admin-open" data-id="${id}">View</button>
                <button class="btn-secondary act-admin-edit" data-id="${id}" data-mode="${data.isAccord ? 'accord' : 'perfume'}">Edit</button>
                ${data.public ? `<button class="btn-secondary act-admin-unpublish" data-id="${id}">Unpublish</button>` : ''}
                <button class="btn-danger act-del-form" data-id="${id}" data-type="admin">Delete</button>
            </div>
        </div>`;
    }).join('') : emptyStateHTML('🗂️', 'No formulas match.');
}

document.getElementById('admin-tabs').addEventListener('click', (e) => {
    const c = e.target.closest('.chip-option'); if (!c) return;
    adminData.tab = c.dataset.tab;
    document.querySelectorAll('#admin-tabs .chip-option').forEach(x => x.classList.toggle('selected', x === c));
    renderAdminList();
});
document.getElementById('admin-filters').addEventListener('click', (e) => {
    const c = e.target.closest('.chip-option'); if (!c) return;
    adminData.filter = c.dataset.filter;
    document.querySelectorAll('#admin-filters .chip-option').forEach(x => x.classList.toggle('selected', x === c));
    renderAdminList();
});
document.getElementById('search-admin').addEventListener('input', renderAdminList);

// ==========================================
// SEARCH WIRING
// ==========================================
document.getElementById('search-home').addEventListener('input', (e) => renderFeedCards('cards', feedCaches.home, 'home', e.target.value, { animate: false }));
document.getElementById('search-my').addEventListener('input', (e) => renderFeedCards('my-cards', feedCaches.my, 'my', e.target.value, { animate: false }));
document.getElementById('search-accords').addEventListener('input', (e) => renderFeedCards('accord-list', feedCaches.accords, 'accords', e.target.value, { animate: false }));
document.getElementById('search-shared').addEventListener('input', () => renderSharedGrid(false));
document.getElementById('search-batches').addEventListener('input', (e) => renderBatchCards(e.target.value));
document.getElementById('search-inventory').addEventListener('input', (e) => renderInventoryRows(e.target.value));
document.getElementById('search-wishlist').addEventListener('input', (e) => renderWishlistRows(e.target.value));

// ==========================================
// BULLETPROOF EVENT DELEGATION
// ==========================================
document.body.addEventListener('click', async (e) => {

    // Anything marked data-goto opens that page (tab bar, dashboard shortcuts)
    const goto = e.target.closest('[data-goto]');
    if (goto) { setActivePage(goto.dataset.goto); return; }

    // Accord rose <-> list (remembered per device)
    const vizChip = e.target.closest('.viz-chip');
    if (vizChip) {
        accordView = vizChip.dataset.view; localStorage.setItem('accordView', accordView);
        document.querySelectorAll('.accord-viz').forEach(v => { v.dataset.view = accordView; v.querySelectorAll('.viz-chip').forEach(c => c.classList.toggle('selected', c.dataset.view === accordView)); });
        return;
    }
    // Men / Women / Unisex filter on Discovery & Notebook
    const gChip = e.target.closest('.gender-filter .chip-option');
    if (gChip) {
        const pg = gChip.closest('.gender-filter').dataset.page;
        genderFilter[pg] = gChip.dataset.gender;
        gChip.closest('.gender-filter').querySelectorAll('.chip-option').forEach(c => c.classList.toggle('selected', c === gChip));
        const ids = { home: 'cards', my: 'my-cards' };
        renderFeedCards(ids[pg], feedCaches[pg], pg, (document.getElementById('search-' + pg) || {}).value || '', { animate: true });
        return;
    }

    // Tiles open the detail sheet; the sheet closes via X / backdrop
    const tile = e.target.closest('.tile');
    if (tile) { openSheet(tile.dataset.id); return; }
    if (e.target.id === 'sheet-overlay' || e.target.closest('.sheet-close')) { closeSheet(); return; }

    // Admin actions
    const aOpen = e.target.closest('.act-admin-open');
    if (aOpen) { openSheet(aOpen.dataset.id); return; }
    const aEdit = e.target.closest('.act-admin-edit');
    if (aEdit) { prepareForm(aEdit.dataset.id, aEdit.dataset.mode); return; }
    const aUnpub = e.target.closest('.act-admin-unpublish');
    if (aUnpub) {
        if (await confirmModal('This formula will be hidden from the Discovery feed. The owner keeps it & can publish it again.', 'Unpublish')) {
            try { await updateDoc(doc(db, 'formulas', aUnpub.dataset.id), { public: false }); toast('Unpublished.'); loadAdmin(); }
            catch (err) { toast("Couldn't unpublish: " + err.message, 'error'); }
        }
        return;
    }
    const aRename = e.target.closest('.act-admin-rename');
    if (aRename) {
        const u = adminData.users.find(x => x.uid === aRename.dataset.uid); if (!u) return;
        openModal({
            title: 'Rename user', desc: 'Fix a display name that is wrong or inappropriate. It changes everywhere it is shown.',
            bodyHTML: `<div class="field"><label class="input-label">Display name</label><input type="text" id="admin-new-name" maxlength="40" value="${escHTML(u.displayName || '')}"></div>`,
            actions: [
                { label: 'Cancel', className: 'btn-secondary', onClick: closeModal },
                { label: 'Save', className: 'btn-primary', onClick: async () => {
                    const name = document.getElementById('admin-new-name').value.trim();
                    if (!name) { toast('A name is required.', 'error'); return; }
                    try { await setDoc(doc(db, 'users', u.uid), { displayName: name }, { merge: true }); closeModal(); toast('Renamed.'); delete userCache[u.uid]; loadAdmin(); }
                    catch (err) { toast("Couldn't rename: " + err.message, 'error'); }
                }}
            ]
        });
        return;
    }

    // PDF export
    const pdfBtn = e.target.closest('.act-pdf');
    if (pdfBtn) { openPdfModal(pdfBtn.dataset.id); return; }

    // Share
    const shareBtn = e.target.closest('.act-share');
    if (shareBtn) { const sid = shareBtn.dataset.id; closeSheet(); openShareModal(sid); return; }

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
                reloadAfterChange(delFormBtn.dataset.type);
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

    // Mark wishlist item as purchased -> moves it into the Stockroom
    const purchaseBtn = e.target.closest('.act-purchase');
    if (purchaseBtn) {
        const entry = wishlistItemsCache.find(i => i.id === purchaseBtn.dataset.id);
        if (!entry) return;
        const result = await purchaseModal(entry.data);
        if (result) {
            try {
                await addDoc(collection(db, 'inventory'), { ...result, uid: auth.currentUser.uid });
                await deleteDoc(doc(db, 'wishlist', entry.id));
                toast(`“${result.name}” is now in your Stockroom.`);
                await renderWishlistList();
                await syncAllData();
            } catch (err) { toast("Couldn't move it: " + err.message, 'error'); }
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
// THEMES: colour sets + light / dark / auto, synced to your profile
// ==========================================
const PALETTES = [{"id": "amber", "name": "Amber & Gold", "light": ["#EEF0E9", "#A9762E", "#221D26"], "dark": ["#0B0B09", "#C9A646", "#F1EDE1"]}, {"id": "plum", "name": "Midnight Plum", "light": ["#F1EEF3", "#7A3E9D", "#241B2E"], "dark": ["#0F0A14", "#B98AE0", "#F1EAF6"]}, {"id": "sage", "name": "Sage Garden", "light": ["#EDF1EA", "#4F7A52", "#1F2A22"], "dark": ["#0C110D", "#8FBE8A", "#EAF1EA"]}, {"id": "rose", "name": "Rosewater", "light": ["#F6EEEE", "#B64860", "#2E1D22"], "dark": ["#140B0E", "#E58A9C", "#F7ECEE"]}, {"id": "ocean", "name": "Ocean Glass", "light": ["#EAF1F4", "#1F7A94", "#14262E"], "dark": ["#090F13", "#5CC0DB", "#E6F2F6"]}, {"id": "saffron", "name": "Saffron Spice", "light": ["#F6EFE3", "#BA6A0A", "#2B1F10"], "dark": ["#120D07", "#F0A03C", "#F6EEDF"]}, {"id": "lavender", "name": "Lavender Mist", "light": ["#EEEDF6", "#6C63C9", "#1F1D33"], "dark": ["#0C0C16", "#A59CF2", "#ECECFA"]}, {"id": "cherry", "name": "Cherry Noir", "light": ["#F3ECEC", "#A3182F", "#2A1215"], "dark": ["#0D0708", "#E0425C", "#F6EAEC"]}, {"id": "citrus", "name": "Citrus Grove", "light": ["#F2F4E4", "#7E9B1C", "#232A14"], "dark": ["#0E1008", "#BEDB4A", "#F0F4E0"]}, {"id": "teal", "name": "Deep Teal", "light": ["#E8F1F0", "#0E8078", "#102A2A"], "dark": ["#070F0F", "#3FCBBE", "#E2F4F2"]}, {"id": "graphite", "name": "Graphite", "light": ["#EFEFF0", "#3C4A5C", "#1C1C1F"], "dark": ["#0B0B0C", "#9FB3C8", "#EEEEF0"]}, {"id": "coral", "name": "Coral Sunset", "light": ["#F9EEE9", "#E0603E", "#2D1A14"], "dark": ["#140A07", "#FF8A63", "#FAEEE8"]}];
const THEME_KEY = 'theme2';
const themeBtn = document.getElementById('theme-toggle-btn');
const themeIcon = document.getElementById('theme-icon');
const SUN_PATH = '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M4.2 4.2l1.6 1.6M18.2 18.2l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.2 19.8l1.6-1.6M18.2 5.8l1.6-1.6"/>';
const MOON_PATH = '<path d="M21 12.6A9 9 0 1 1 11.4 3a7 7 0 0 0 9.6 9.6z"/>';
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

// ----- custom themes: three colours per mode, everything else is derived -----
const CUSTOM_KEY = 'customThemes2';
const MAX_CUSTOM = 6;
function normHex(v) {
    let t = String(v == null ? '' : v).trim().toLowerCase().replace(/^#?/, '#');
    if (/^#[0-9a-f]{3}$/.test(t)) t = '#' + t.slice(1).split('').map(c => c + c).join('');
    return /^#[0-9a-f]{6}$/.test(t) ? t : null;
}
const hexToRgb = (hx) => [1, 3, 5].map(i => parseInt(hx.slice(i, i + 2), 16));
const rgbToHex = (rgb) => '#' + rgb.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const mixHex = (a, b, t) => { const A = hexToRgb(a), B = hexToRgb(b); return rgbToHex(A.map((v, i) => v + (B[i] - v) * t)); };
function relLum(hx) { const [r, g, b] = hexToRgb(hx).map(v => v / 255).map(c => c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }
function contrastRatio(a, b) { const [hi, lo] = [relLum(a), relLum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); }
const onColor = (bgHex) => contrastRatio(bgHex, '#ffffff') >= contrastRatio(bgHex, '#14120c') ? '#ffffff' : '#14120c';
function rgbToHsl([r, g, b]) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; let hh = 0, ss = 0;
    if (mx !== mn) { const d = mx - mn; ss = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); hh = mx === r ? (g - b) / d + (g < b ? 6 : 0) : (mx === g ? (b - r) / d + 2 : (r - g) / d + 4); hh *= 60; }
    return [hh, ss, l];
}
function hslToRgb(hh, ss, l) {
    const c = (1 - Math.abs(2 * l - 1)) * ss, x = c * (1 - Math.abs(((hh / 60) % 2) - 1)), m = l - c / 2;
    const [r, g, b] = hh < 60 ? [c, x, 0] : hh < 120 ? [x, c, 0] : hh < 180 ? [0, c, x] : hh < 240 ? [0, x, c] : hh < 300 ? [x, 0, c] : [c, 0, x];
    return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}
function hueShift(hx, deg, dark) {
    const [hh, ss, l] = rgbToHsl(hexToRgb(hx));
    return rgbToHex(hslToRgb((hh + deg) % 360, Math.max(0.35, ss), Math.min(dark ? 0.78 : 0.5, Math.max(dark ? 0.6 : 0.32, l))));
}

// Turns three picks into a full palette; text & accent are nudged until they are readable
function derivePalette(c, dark) {
    const bg = c.bg;
    const surface = dark ? mixHex(bg, '#ffffff', 0.06) : mixHex(bg, '#ffffff', 0.62);
    const sunken = dark ? mixHex(bg, '#000000', 0.25) : mixHex(bg, '#ffffff', 0.32);
    const push = dark ? '#ffffff' : '#000000';
    let text = c.text, g = 0;
    while ((contrastRatio(text, surface) < 7 || contrastRatio(text, bg) < 7) && g++ < 24) text = mixHex(text, push, 0.15);
    let t = 0.45, muted = mixHex(text, bg, t); g = 0;
    while ((contrastRatio(muted, surface) < 4.5 || contrastRatio(muted, bg) < 4.5) && t > 0.02 && g++ < 24) { t = Math.max(0, t - 0.04); muted = mixHex(text, bg, t); }
    let accent = c.accent; g = 0;
    while (contrastRatio(accent, surface) < 3 && g++ < 24) accent = mixHex(accent, push, 0.12);
    const a2 = hueShift(accent, 48, dark);
    const vars = {
        '--bg': bg, '--surface': surface, '--surface-sunken': sunken,
        '--primary': dark ? mixHex(accent, '#ffffff', 0.55) : text, '--text-main': text, '--text-light': muted,
        '--border': mixHex(bg, text, dark ? 0.16 : 0.13),
        '--accent': accent, '--accent-hover': dark ? mixHex(accent, '#ffffff', 0.25) : mixHex(accent, '#000000', 0.2),
        '--accent-2': a2, '--on-accent': onColor(accent), '--on-accent-2': onColor(a2),
        '--accent-soft': 'color-mix(in srgb, var(--accent) 14%, transparent)',
        '--glow-a': 'color-mix(in srgb, var(--accent) 13%, transparent)',
        '--glow-b': 'color-mix(in srgb, var(--accent-2) 9%, transparent)'
    };
    return { vars, adjusted: text !== c.text || accent !== c.accent };
}
function sanitizeCustomThemes(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    list.forEach(t => {
        if (!t || typeof t.id !== 'string' || !/^c-[a-z0-9]{4,10}$/.test(t.id) || typeof t.name !== 'string') return;
        const pick = (o) => { const r = { bg: normHex(o && o.bg), accent: normHex(o && o.accent), text: normHex(o && o.text) }; return (r.bg && r.accent && r.text) ? r : null; };
        const light = pick(t.light), dark = pick(t.dark);
        if (light && dark && !out.some(x => x.id === t.id)) out.push({ id: t.id, name: t.name.slice(0, 24) || 'Custom', light, dark });
    });
    return out.slice(0, MAX_CUSTOM);
}
function loadCustomThemes() { try { return sanitizeCustomThemes(JSON.parse(localStorage.getItem(CUSTOM_KEY) || '[]')); } catch (err) { return []; } }
let customThemes = loadCustomThemes();
const varsToCSS = (v) => Object.entries(v).map(([k, x]) => `${k}:${x}`).join(';');
function paletteCSS(id, t) {
    return `body[data-palette="${id}"]{${varsToCSS(derivePalette(t.light, false).vars)}}\nbody.dark-mode[data-palette="${id}"]{${varsToCSS(derivePalette(t.dark, true).vars)}}`;
}
function refreshCustomStyle(preview) {
    let el = document.getElementById('custom-theme-style');
    if (!el) { el = document.createElement('style'); el.id = 'custom-theme-style'; document.head.appendChild(el); }
    el.textContent = customThemes.map(t => paletteCSS(t.id, t)).join('\n') + (preview ? '\n' + paletteCSS('c-preview', preview) : '');
}
const allPalettes = () => [...PALETTES, ...customThemes.map(t => ({ id: t.id, name: t.name, custom: true, light: [t.light.bg, t.light.accent, t.light.text], dark: [t.dark.bg, t.dark.accent, t.dark.text] }))];
const isValidTheme = (t) => !!t && allPalettes().some(p => p.id === t.palette) && ['light', 'dark', 'auto'].includes(t.mode);
async function syncCustomThemesToCloud() {
    if (!auth.currentUser) return;
    try { await setDoc(doc(db, 'users', auth.currentUser.uid), { customThemes }, { merge: true }); }
    catch (err) { console.warn('Custom theme sync failed (are the updated Firestore rules published?)', err); }
}
function saveCustomThemes() { localStorage.setItem(CUSTOM_KEY, JSON.stringify(customThemes)); syncCustomThemesToCloud(); }

function loadThemePref() {
    try { const t = JSON.parse(localStorage.getItem(THEME_KEY)); if (isValidTheme(t)) return { palette: t.palette, mode: t.mode }; } catch (err) { /* fall through */ }
    return { palette: 'amber', mode: localStorage.getItem('theme') === 'dark' ? 'dark' : 'light' };   // carries over the old toggle
}
let themePref = loadThemePref();
const themeIsDark = () => themePref.mode === 'dark' || (themePref.mode === 'auto' && darkQuery.matches);

function applyThemePref() {
    refreshCustomStyle();
    if (!allPalettes().some(p => p.id === themePref.palette)) themePref.palette = 'amber';
    const dark = themeIsDark();
    document.body.classList.toggle('dark-mode', dark);
    document.body.dataset.palette = themePref.palette;
    themeIcon.innerHTML = dark ? SUN_PATH : MOON_PATH;
    themeBtn.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = getComputedStyle(document.body).getPropertyValue('--surface').trim() || '#ffffff';
}
async function syncThemeToCloud() {
    if (!auth.currentUser) return;
    try { await setDoc(doc(db, 'users', auth.currentUser.uid), { theme: { palette: themePref.palette, mode: themePref.mode } }, { merge: true }); }
    catch (err) { console.warn('Theme sync failed (are the updated Firestore rules published?)', err); }
}
function setThemePref(next, { sync = true } = {}) {
    document.body.classList.add('theme-fade');
    clearTimeout(setThemePref.t); setThemePref.t = setTimeout(() => document.body.classList.remove('theme-fade'), 500);
    themePref = { ...themePref, ...next };
    localStorage.setItem(THEME_KEY, JSON.stringify(themePref));
    applyThemePref();
    if (sync) syncThemeToCloud();
}
darkQuery.addEventListener('change', () => { if (themePref.mode === 'auto') applyThemePref(); });
applyThemePref();
themeBtn.onclick = () => setThemePref({ mode: themeIsDark() ? 'light' : 'dark' });

const swatchHTML = (p, extra = '') => { const c = themeIsDark() ? p.dark : p.light; return `<button type="button" class="swatch ${p.id === themePref.palette ? 'selected' : ''}" data-palette="${p.id}"><span class="swatch-colors"><i style="background:${c[0]}"></i><i style="background:${c[1]}"></i><i style="background:${c[2]}"></i></span><span class="swatch-name">${escHTML(p.name)}</span></button>${extra}`; };

function openAppearanceModal() {
    const swatches = () => PALETTES.map(p => swatchHTML(p)).join('');
    const customs = () => customThemes.map(t => { const p = allPalettes().find(x => x.id === t.id); return `<div class="swatch-wrap">${swatchHTML(p, `<button type="button" class="swatch-edit" data-edit="${t.id}" aria-label="Edit ${escHTML(t.name)}" title="Edit">&#9998;</button>`)}</div>`; }).join('');
    const modes = () => [['light', 'Light'], ['dark', 'Dark'], ['auto', 'Match device']].map(([m, l]) => `<button type="button" class="chip-option ${themePref.mode === m ? 'selected' : ''}" data-mode="${m}">${l}</button>`).join('');
    const customSection = () => `${customThemes.length ? `<div class="swatch-grid">${customs()}</div>` : '<p class="field-hint">Make your own: pick a background, accent & text colour for light mode & for dark mode.</p>'}
        <button type="button" class="btn-secondary" id="new-custom-theme" ${customThemes.length >= MAX_CUSTOM ? 'disabled' : ''} style="margin-top:10px;">+ New custom theme</button>`;
    const body = openModal({
        title: 'Appearance',
        desc: 'Pick a colour set & a mode. Your choice follows you to every device you sign in on.',
        bodyHTML: `<div class="field"><label class="input-label">Mode</label><div class="chip-row" id="mode-chips">${modes()}</div></div>
                   <div class="field"><label class="input-label">Colour set</label><div class="swatch-grid" id="swatch-grid">${swatches()}</div></div>
                   <div class="field"><label class="input-label">Your custom themes</label><div id="custom-section">${customSection()}</div></div>`,
        actions: [{ label: 'Done', className: 'btn-primary', onClick: closeModal }]
    });
    body.closest('.modal-card').style.maxWidth = '560px';
    const refresh = () => { body.querySelector('#mode-chips').innerHTML = modes(); body.querySelector('#swatch-grid').innerHTML = swatches(); body.querySelector('#custom-section').innerHTML = customSection(); };
    body.addEventListener('click', (e) => {
        const ed = e.target.closest('[data-edit]');
        if (ed) { openCustomThemeEditor(customThemes.find(t => t.id === ed.dataset.edit)); return; }
        if (e.target.closest('#new-custom-theme')) { openCustomThemeEditor(null); return; }
        const m = e.target.closest('[data-mode]');
        if (m) { setThemePref({ mode: m.dataset.mode }); refresh(); return; }
        const sw = e.target.closest('.swatch');
        if (sw) { setThemePref({ palette: sw.dataset.palette }); refresh(); }
    });
}

function openCustomThemeEditor(existing) {
    const cur = allPalettes().find(p => p.id === themePref.palette) || PALETTES[0];
    const draft = existing ? JSON.parse(JSON.stringify(existing))
        : { id: null, name: 'My theme', light: { bg: cur.light[0], accent: cur.light[1], text: cur.light[2] }, dark: { bg: cur.dark[0], accent: cur.dark[1], text: cur.dark[2] } };
    const row = (mode, key, label) => `<div class="color-row"><span>${label}</span><input type="color" data-mode="${mode}" data-key="${key}" value="${draft[mode][key]}" aria-label="${mode} ${label}"><input type="text" class="hex-input" data-mode="${mode}" data-key="${key}" value="${draft[mode][key]}" maxlength="7" spellcheck="false" aria-label="${mode} ${label} hex"></div>`;
    const buttons = [{ label: 'Cancel', className: 'btn-secondary', onClick: () => { closeModal(); openAppearanceModal(); } }];
    if (existing) buttons.push({ label: 'Delete', className: 'btn-danger', onClick: () => {
        customThemes = customThemes.filter(t => t.id !== existing.id); saveCustomThemes();
        if (themePref.palette === existing.id) setThemePref({ palette: 'amber' }); else applyThemePref();
        closeModal(); openAppearanceModal();
    }});
    buttons.push({ label: 'Save theme', className: 'btn-primary', onClick: () => {
        const name = body.querySelector('#custom-name').value.trim().slice(0, 24) || 'My theme';
        const id = existing ? existing.id : 'c-' + Math.random().toString(36).slice(2, 8);
        const entry = { id, name, light: { ...draft.light }, dark: { ...draft.dark } };
        customThemes = existing ? customThemes.map(t => t.id === id ? entry : t) : [...customThemes, entry].slice(0, MAX_CUSTOM);
        saveCustomThemes(); setThemePref({ palette: id });
        closeModal(); openAppearanceModal();
    }});
    const body = openModal({
        title: existing ? 'Edit custom theme' : 'New custom theme',
        desc: 'Pick three colours for light mode & three for dark mode. Everything else is derived from them, & text is nudged if it would be hard to read.',
        bodyHTML: `<div class="field"><label class="input-label">Name</label><input type="text" id="custom-name" maxlength="24" value="${escHTML(draft.name)}"></div>
            <div class="color-cols">
                <div><div class="input-label">Light mode</div>${row('light', 'bg', 'Background')}${row('light', 'accent', 'Accent')}${row('light', 'text', 'Text')}</div>
                <div><div class="input-label">Dark mode</div>${row('dark', 'bg', 'Background')}${row('dark', 'accent', 'Accent')}${row('dark', 'text', 'Text')}</div>
            </div>
            <div class="theme-previews"><div class="theme-preview" id="prev-light"></div><div class="theme-preview" id="prev-dark"></div></div>
            <p class="field-hint" id="custom-note"></p>`,
        actions: buttons
    });
    body.closest('.modal-card').style.maxWidth = '560px';
    modalCleanup = () => applyThemePref();   // closing the editor any way restores the real theme
    const renderPreviews = () => {
        ['light', 'dark'].forEach(mode => {
            const d = derivePalette(draft[mode], mode === 'dark');
            const el = body.querySelector('#prev-' + mode);
            el.setAttribute('style', varsToCSS(d.vars));
            el.innerHTML = `<b>${mode === 'dark' ? 'Dark' : 'Light'} preview</b><span class="pv-text">Body text looks like this.</span><span class="pv-row"><i class="pv-btn">Button</i><i class="pv-chip">Chip</i></span>`;
        });
        const adj = ['light', 'dark'].filter(m => derivePalette(draft[m], m === 'dark').adjusted);
        body.querySelector('#custom-note').textContent = adj.length ? `Adjusted for readability in ${adj.join(' & ')} mode: some text or accent colours were nudged.` : '';
        refreshCustomStyle({ id: 'c-preview', light: draft.light, dark: draft.dark });
        document.body.dataset.palette = 'c-preview';
    };
    body.addEventListener('input', (e) => {
        const el = e.target.closest('[data-key]');
        if (!el) return;
        const hx = normHex(el.value);
        if (!hx) { if (el.classList.contains('hex-input')) el.classList.add('bad'); return; }
        const { mode, key } = el.dataset;
        draft[mode][key] = hx;
        body.querySelectorAll(`[data-mode="${mode}"][data-key="${key}"]`).forEach(x => { if (x !== el) x.value = hx; x.classList && x.classList.remove('bad'); });
        renderPreviews();
    });
    renderPreviews();
}
document.getElementById('palette-btn').onclick = openAppearanceModal;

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
    if (feedIds[currentPageId]) renderFeedCards(feedIds[currentPageId], feedCaches[currentPageId], currentPageId, val('search-' + currentPageId), { animate: false });
    else if (currentPageId === 'shared') renderSharedGrid(false);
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
        document.body.classList.remove('signed-out'); document.body.classList.add('signed-in');
        document.getElementById('fab-root').style.display = 'flex';
        document.getElementById('user-info').style.display = 'flex';
        document.getElementById('user-avatar').onerror = function () { this.onerror = null; this.src = initialsAvatarURI(user.displayName); };
        document.getElementById('user-avatar').src = user.photoURL || initialsAvatarURI(user.displayName);
        document.getElementById('user-avatar').alt = user.displayName + "'s profile photo";
        await ensureOwnProfile(user);
        await checkAdmin();
        const brandUser = document.getElementById('brand-user');
        brandUser.innerText = profileName(user.uid).toUpperCase();
        brandUser.style.display = 'inline';
        refreshSharedBadge();
        setActivePage('dashboard');
    } else {
        document.getElementById('sign-in-btn').style.display = 'block';
        document.body.classList.remove('signed-in'); document.body.classList.add('signed-out');
        document.getElementById('fab-root').style.display = 'none';
        document.getElementById('user-info').style.display = 'none';
        document.getElementById('brand-user').style.display = 'none';
        closeSheet(); setSharedBadge(0); isAdminUser = false; document.getElementById('admin-nav-li').style.display = 'none';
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
document.getElementById('add-row-btn').onclick = () => {
    createRow();
    const row = document.getElementById('ingredient-rows-container').lastElementChild;
    row.scrollIntoView({ block: 'center' });
    row.querySelector('.ing-name').focus({ preventScroll: true });
};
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
            category: r.querySelector('.ing-cat').value,
            fixative: r.querySelector('.fixative-toggle').classList.contains('on')
        }));

        content = {
            name: document.getElementById('name').value,
            baseAmount: parseFloat(document.getElementById('manual-base-input').value || 0),
            creationType: document.getElementById('creation-type').value,
            inspiredName: document.getElementById('inspired-name').value,
            isAccord: currentMode === "accord",
            description: document.getElementById('description-input').value.trim(),
            composition,
            pyramid: (currentMode === 'accord' || !hasPyramid(pyramidNotes)) ? null : { top: pyramidNotes.top, heart: pyramidNotes.heart, base: pyramidNotes.base },
            concentration: currentMode === 'accord' ? '' : document.getElementById('concentration-select').value,
            gender: currentMode === 'accord' ? '' : selectedGender,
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
                if (cur.uid === me || isAdminUser) { payload.public = wantsPublic; payload.publicVisibility = visibility; }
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
