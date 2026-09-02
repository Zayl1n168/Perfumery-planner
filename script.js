import { initializeApp } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-auth.js";
import { initializeFirestore, collection, addDoc, query, where, getDocs, serverTimestamp, deleteDoc, doc, updateDoc, getDoc } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-firestore.js";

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
let inventoryCache = {};        // name -> price per mL, for cost lookups
let inventoryItemsCache = [];   // raw inventory docs, for search/render
let feedCaches = { home: [], my: [], accords: [] };
let batchesCache = [];
let editFormulaId = null;
let currentMode = "perfume";
const ACCORDS = ['Citrus', 'Floral', 'Woody', 'Fresh', 'Sweet', 'Spicy', 'Gourmand', 'Animalic', 'Ozonic', 'Green', 'Resinous', 'Fruity', 'Earthy'];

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

// New batch modal: name + optional cure duration
function newBatchModal(defaultName) {
    return new Promise((resolve) => {
        const body = openModal({
            title: 'Start a Batch',
            desc: 'Name this batch and, if you know it, set a target cure time so you can track maceration progress.',
            bodyHTML: `
                <div class="field">
                    <label class="input-label">Batch Name</label>
                    <input type="text" id="modal-batch-name" value="${defaultName.replace(/"/g, '&quot;')}">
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
                    const selected = body.querySelector('.chip-option.selected');
                    const days = selected ? parseInt(selected.dataset.days, 10) : 0;
                    closeModal();
                    resolve({ name, targetDays: days || null });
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
    return new Promise((resolve) => {
        openModal({
            title: 'Edit Material',
            bodyHTML: `
                <div class="field"><label class="input-label">Material Name</label><input type="text" id="modal-inv-name" value="${(item.name || '').replace(/"/g,'&quot;')}"></div>
                <div class="grid-2">
                    <div class="field"><label class="input-label">Bottle Size (mL)</label><input type="number" id="modal-inv-size" value="${item.size}" step="0.1"></div>
                    <div class="field"><label class="input-label">Current Stock (mL)</label><input type="number" id="modal-inv-qty" value="${item.qty}" step="0.1"></div>
                    <div class="field"><label class="input-label">Total Cost ($)</label><input type="number" id="modal-inv-price" value="${item.price}" step="0.01"></div>
                    <div class="field"><label class="input-label">Low-Stock Alert (mL)</label><input type="number" id="modal-inv-lowstock" value="${item.lowStock || ''}" step="0.1"></div>
                </div>
            `,
            actions: [
                { label: 'Cancel', className: 'btn-secondary', onClick: () => { closeModal(); resolve(null); } },
                { label: 'Save Changes', className: 'btn-primary', onClick: () => {
                    resolve({
                        name: document.getElementById('modal-inv-name').value.trim(),
                        size: parseFloat(document.getElementById('modal-inv-size').value || 0),
                        qty: parseFloat(document.getElementById('modal-inv-qty').value || 0),
                        price: parseFloat(document.getElementById('modal-inv-price').value || 0),
                        lowStock: document.getElementById('modal-inv-lowstock').value ? parseFloat(document.getElementById('modal-inv-lowstock').value) : null
                    });
                    closeModal();
                }}
            ]
        });
    });
}

// ==========================================
// CORE APP LOGIC / NAV
// ==========================================
function setActivePage(pageId) {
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
}

async function syncAllData() {
    if (!auth.currentUser) return;
    try {
        const invSnap = await getDocs(query(collection(db, "inventory"), where("uid", "==", auth.currentUser.uid)));
        inventoryCache = {};
        invSnap.forEach(d => {
            const item = d.data();
            const name = item.name || "Unknown";
            inventoryCache[name.toLowerCase().trim()] = (item.price || 0) / (item.size || 1);
        });
    } catch (err) {
        console.error("Failed to sync inventory cache:", err);
    }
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
    const size = 280, center = 140, maxR = mini ? 110 : 95, labelR = 118;
    const n = ACCORDS.length;
    const angleStep = (Math.PI * 2) / n;
    const startAngle = -Math.PI / 2;

    const pts = ACCORDS.map((acc, i) => {
        const pct = pureOils > 0 ? ((accordTotals[acc] || 0) / pureOils) * 100 : 0;
        return { acc, pct, angle: startAngle + i * angleStep };
    });

    const rings = mini ? '' : [0.25, 0.5, 0.75, 1].map(f =>
        `<circle cx="${center}" cy="${center}" r="${(maxR * f).toFixed(1)}" class="compass-ring" />`
    ).join('');

    const spokes = mini ? '' : pts.map(p => {
        const x = center + maxR * Math.cos(p.angle);
        const y = center + maxR * Math.sin(p.angle);
        return `<line x1="${center}" y1="${center}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="compass-spoke" />`;
    }).join('');

    const dataPoints = pts.map(p => {
        const r = (p.pct / 100) * maxR;
        return { x: center + r * Math.cos(p.angle), y: center + r * Math.sin(p.angle), pct: p.pct, acc: p.acc };
    });

    const polygonPoints = dataPoints.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

    const dots = mini ? '' : dataPoints.filter(p => p.pct > 0).map(p =>
        `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3" class="compass-dot" />`
    ).join('');

    const labels = mini ? '' : pts.map(p => {
        const x = center + labelR * Math.cos(p.angle);
        const y = center + labelR * Math.sin(p.angle);
        let anchor = 'middle';
        if (Math.cos(p.angle) > 0.35) anchor = 'start';
        else if (Math.cos(p.angle) < -0.35) anchor = 'end';
        const active = p.pct > 0;
        return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" class="compass-label ${active ? 'active' : ''}" dominant-baseline="middle">${p.acc}</text>`;
    }).join('');

    const svg = `<svg viewBox="0 0 ${size} ${size}" class="${mini ? 'compass-mini' : 'compass-svg'}" preserveAspectRatio="xMidYMid meet">
        ${rings}${spokes}<polygon points="${polygonPoints}" class="compass-fill" />${dots}${labels}
    </svg>`;

    if (mini) return svg;

    const top = pts.filter(p => p.pct > 0).sort((a, b) => b.pct - a.pct).slice(0, 4);
    const legend = top.length ? `<div class="compass-legend">${top.map(p => `<span class="compass-chip">${p.acc} <b>${p.pct.toFixed(0)}%</b></span>`).join('')}</div>` : '';

    return `<div class="compass-wrap">${svg}${legend}</div>`;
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
    box.style.display = document.getElementById('public-checkbox').checked ? 'block' : 'none';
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

function toggleConcentrationRow() {
    document.getElementById('concentration-bottle-row').style.display = currentMode === 'accord' ? 'none' : 'grid';
}

function updateFormulaStats() {
    const rows = document.querySelectorAll('.ingredient-row');
    let totalMl = parseFloat(document.getElementById('manual-base-input').value || 0);
    let totalCost = 0;
    let t = 0, h = 0, b = 0;
    const accordTotals = {}; ACCORDS.forEach(a => accordTotals[a] = 0);

    rows.forEach(r => {
        const type = r.querySelector('.ing-type').value;
        const name = r.querySelector('.ing-name').value.trim().toLowerCase();
        const ml = parseFloat(r.querySelector('.ing-ml').value || 0);
        const cat = r.querySelector('.ing-cat').value;

        totalMl += ml;
        if (type === 'Top') t += ml;
        if (type === 'Heart') h += ml;
        if (type === 'Base') b += ml;
        if (accordTotals[cat] !== undefined) accordTotals[cat] += ml;

        totalCost += (ml * (inventoryCache[name] || 0));
    });

    const bottleCost = parseFloat(document.getElementById('bottle-cost-input').value || 0);
    document.getElementById('stat-ml').innerText = totalMl.toFixed(2) + ' mL';
    document.getElementById('stat-cost').innerText = '$' + totalCost.toFixed(2);
    document.getElementById('stat-allin').innerText = '$' + (totalCost + bottleCost).toFixed(2);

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
    div.innerHTML = `
        <select class="ing-type"><option value="Top" ${data.type==='Top'?'selected':''}>T</option><option value="Heart" ${data.type==='Heart'?'selected':''}>H</option><option value="Base" ${data.type==='Base'?'selected':''}>B</option></select>
        <input type="text" placeholder="Material Name" class="ing-name" value="${data.name}" required>
        <input type="number" step="0.01" placeholder="mL" class="ing-ml" value="${data.ml}" required>
        <select class="ing-cat">${ACCORDS.map(a => `<option value="${a}" ${data.category===a?'selected':''}>${a}</option>`).join('')}</select>
        <button type="button" class="btn-danger remove-row" aria-label="Remove ingredient">&times;</button>
    `;
    div.querySelector('.remove-row').onclick = () => { div.remove(); updateFormulaStats(); };
    container.appendChild(div);
    updateFormulaStats();
}

async function prepareForm(id, mode) {
    currentMode = mode;
    editFormulaId = id;
    setActivePage('create');
    document.getElementById('create-eyebrow').innerText = mode === 'accord' ? 'Accord' : 'Formula';
    document.getElementById('create-title').innerText = id ? "Edit Formula" : (mode === 'accord' ? "New Accord" : "New Perfume");
    document.getElementById('formula-form').reset();
    document.getElementById('ingredient-rows-container').innerHTML = '';
    setVisibilityChip('full');

    if (id) {
        const snap = await getDoc(doc(db, "formulas", id));
        if (snap.exists()) {
            const data = snap.data();
            document.getElementById('name').value = data.name;
            document.getElementById('manual-base-input').value = data.baseAmount || 0;
            document.getElementById('creation-type').value = data.creationType || 'Original';
            document.getElementById('inspired-name').value = data.inspiredName || '';
            document.getElementById('public-checkbox').checked = data.public || false;
            document.getElementById('concentration-select').value = data.concentration || '';
            document.getElementById('bottle-cost-input').value = data.bottleCost || '';
            setVisibilityChip(data.publicVisibility || 'full');
            (data.composition || []).forEach(item => createRow(item));
        }
    } else {
        createRow();
    }
    toggleInspiredField();
    toggleVisibilityChoice();
    toggleConcentrationRow();
    await syncAllData();
    updateFormulaStats();
}

// ==========================================
// RENDERING FEEDS & LISTS
// ==========================================
function matchesSearch(name, term) {
    return !term || (name || '').toLowerCase().includes(term.toLowerCase());
}

function renderFeedCards(containerId, docsArr, type, term) {
    const container = document.getElementById(containerId);
    const filtered = docsArr.filter(d => matchesSearch(d.data.name, term));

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
            ingredientCost += (ml * (inventoryCache[nm] || 0));
        });
        const { totals, pureOils } = computeAccordTotals(comp);
        const safeName = (data.name || 'Untitled').replace(/'/g, "\\'");
        const typeLabel = data.creationType === 'Inspired' ? `Inspired by ${data.inspiredName}` : `Original ${isAccord ? 'Accord' : 'Creation'}`;
        const isOwner = auth.currentUser && auth.currentUser.uid === data.uid;
        const restricted = !isOwner && data.public && data.publicVisibility === 'notes';

        const tags = `
            ${data.public ? '<div class="specimen-tag is-public">Published</div>' : (isOwner ? '<div class="specimen-tag">Private</div>' : '')}
            ${data.concentration && !isAccord ? `<div class="specimen-tag-left">${data.concentration}</div>` : ''}
        `;

        if (restricted) {
            const byTier = { Top: [], Heart: [], Base: [] };
            comp.forEach(c => { if (byTier[c.type]) byTier[c.type].push(c.name); });
            container.insertAdjacentHTML('beforeend', `
                <div class="panel">
                    ${tags}
                    <div class="card-head">
                        <div>
                            <h3 class="card-title">${data.name || "Untitled"}</h3>
                            <div class="card-sub">${typeLabel}</div>
                        </div>
                    </div>
                    <div class="recipe-list" style="margin-top:14px;">
                        ${['Top','Heart','Base'].map(tier => byTier[tier].length ? `<div class="recipe-tier"><b>${tier}</b>${byTier[tier].join(', ')}</div>` : '').join('')}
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
                    </div>
                    <div class="card-figures">
                        <strong>$${ingredientCost.toFixed(2)}</strong>
                        <small>${(pureOils + baseMl).toFixed(2)} mL total</small>
                        ${bottleCost > 0 ? `<small>All-in: $${(ingredientCost + bottleCost).toFixed(2)}</small>` : ''}
                    </div>
                </div>
                <div class="card-body-row">
                    ${pureOils > 0 ? `<div class="compass-card">${buildAccordCompass(totals, pureOils, false)}</div>` : ''}
                    <div class="recipe-list">
                        ${baseMl > 0 ? `<div class="recipe-item"><span>Carrier / Base</span><b>${baseMl} mL</b></div>` : ''}
                        ${comp.map(c => `<div class="recipe-item"><span>${c.type ? c.type.charAt(0) : '-'} — ${c.name}</span><b>${c.ml} mL</b></div>`).join('')}
                    </div>
                </div>
                <div class="action-row">
                    ${isOwner ? `
                        <button class="btn-primary act-make" data-id="${id}" data-name="${safeName}">Make Batch</button>
                        <button class="btn-secondary act-edit" data-id="${id}" data-mode="${isAccord ? 'accord' : 'perfume'}">Edit</button>
                        <button class="btn-danger act-del-form" data-id="${id}" data-type="${type}">Delete</button>
                    ` : `<button class="btn-primary act-make" data-id="${id}" data-name="${safeName}">Mix This</button>`}
                </div>
            </div>`);
    });
}

async function loadFeed(type) {
    const containerId = type === 'home' ? 'cards' : (type === 'my' ? 'my-cards' : 'accord-list');
    const container = document.getElementById(containerId);
    if (!container) return;

    container.innerHTML = skeletonHTML();
    await syncAllData();

    try {
        let q = query(collection(db, "formulas"), where("uid", "==", auth.currentUser.uid));
        if (type === 'home') q = query(collection(db, "formulas"), where("public", "==", true));

        const snap = await getDocs(q);
        const docsArr = [];
        snap.forEach(d => {
            const data = d.data();
            const isAccord = data.isAccord === true;
            if ((type === 'home' && isAccord) || (type === 'my' && isAccord) || (type === 'accords' && !isAccord)) return;
            docsArr.push({ id: d.id, data });
        });
        feedCaches[type] = docsArr;
        const searchInput = document.getElementById('search-' + type);
        renderFeedCards(containerId, docsArr, type, searchInput ? searchInput.value : '');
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
                    </div>
                </div>

                ${!isBottled && targetDays ? `
                    <div class="progress-track"><div class="progress-fill" style="width:${pct}%;"></div></div>
                    <div class="progress-label"><span>Day ${diffDays} of ${targetDays}</span><span>${pct}%</span></div>
                ` : ''}

                <div class="recipe-list" style="margin-top:14px;">
                    ${baseMl > 0 ? `<div class="recipe-item"><span>Carrier / Base</span><b>${baseMl} mL</b></div>` : ''}
                    ${comp.map(c => `<div class="recipe-item"><span>${c.name}</span><b>${c.ml} mL</b></div>`).join('')}
                </div>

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
        totalVolume += (data.qty || 0);
    });
    document.getElementById('inv-stat-count').innerText = itemCount;
    document.getElementById('inv-stat-vol').innerText = totalVolume.toFixed(1) + ' mL';
    document.getElementById('inv-stat-val').innerText = '$' + totalValuation.toFixed(2);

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
                    <span class="inv-meta">${qty} mL remaining · $${costPerMl.toFixed(2)}/mL</span>
                </div>
                <div class="inv-right">
                    <strong class="inv-value">$${value.toFixed(2)}</strong>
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
    batchesEl.innerHTML = skeletonHTML(1);
    lowStockEl.innerHTML = skeletonHTML(1);
    recentEl.innerHTML = skeletonHTML(1);

    try {
        const [batchSnap, invSnap, formSnap] = await Promise.all([
            getDocs(query(collection(db, "batches"), where("uid", "==", auth.currentUser.uid))),
            getDocs(query(collection(db, "inventory"), where("uid", "==", auth.currentUser.uid))),
            getDocs(query(collection(db, "formulas"), where("uid", "==", auth.currentUser.uid)))
        ]);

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
            if (data.lowStock && (data.qty || 0) <= data.lowStock) low.push({ id: d.id, name: data.name, qty: data.qty });
        });
        lowStockEl.innerHTML = low.length ? low.map(i => `
            <div class="panel dash-row">
                <div><b>${i.name}</b></div>
                <span class="badge badge-low">${i.qty} mL left</span>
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
                concentration: data.concentration || '', bottleCost: data.bottleCost || 0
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
            await addDoc(collection(db, "formulas"), {
                name: f.name || 'Untitled', baseAmount: parseFloat(f.baseAmount || 0), creationType: f.creationType || 'Original',
                inspiredName: f.inspiredName || '', isAccord: f.isAccord === true, composition: f.composition || [],
                concentration: f.concentration || '', bottleCost: parseFloat(f.bottleCost || 0),
                uid: auth.currentUser.uid, public: false, publicVisibility: 'full', createdAt: serverTimestamp()
            });
        }
        toast(`Imported ${selected.length} formula${selected.length === 1 ? '' : 's'}.`);
        loadFeed('my'); loadFeed('accords');
    } catch (err) {
        toast("Couldn't read that file: " + err.message, 'error');
    }
});

// ==========================================
// SEARCH WIRING
// ==========================================
document.getElementById('search-home').addEventListener('input', (e) => renderFeedCards('cards', feedCaches.home, 'home', e.target.value));
document.getElementById('search-my').addEventListener('input', (e) => renderFeedCards('my-cards', feedCaches.my, 'my', e.target.value));
document.getElementById('search-accords').addEventListener('input', (e) => renderFeedCards('accord-list', feedCaches.accords, 'accords', e.target.value));
document.getElementById('search-batches').addEventListener('input', (e) => renderBatchCards(e.target.value));
document.getElementById('search-inventory').addEventListener('input', (e) => renderInventoryRows(e.target.value));

// ==========================================
// BULLETPROOF EVENT DELEGATION
// ==========================================
document.body.addEventListener('click', async (e) => {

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
                    createdAt: serverTimestamp(),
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
                await deleteDoc(doc(db, "formulas", delFormBtn.dataset.id));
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
});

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
// AUTH
// ==========================================
onAuthStateChanged(auth, (user) => {
    if (user) {
        document.getElementById('sign-in-btn').style.display = 'none';
        document.getElementById('user-info').style.display = 'flex';
        document.getElementById('user-avatar').src = user.photoURL;
        document.getElementById('user-avatar').alt = user.displayName + "'s profile photo";
        const brandUser = document.getElementById('brand-user');
        brandUser.innerText = user.displayName.split(' ')[0].toUpperCase();
        brandUser.style.display = 'inline';
        setActivePage('dashboard');
    } else {
        document.getElementById('sign-in-btn').style.display = 'block';
        document.getElementById('user-info').style.display = 'none';
        document.getElementById('brand-user').style.display = 'none';
    }
});

document.getElementById('sign-in-btn').onclick = () => signInWithPopup(auth, provider).catch(err => toast('Sign-in failed: ' + err.message, 'error'));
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

    try {
        btn.innerText = "Saving…";
        btn.disabled = true;

        const rows = document.querySelectorAll('.ingredient-row');
        const composition = Array.from(rows).map(r => ({
            type: r.querySelector('.ing-type').value,
            name: r.querySelector('.ing-name').value.trim(),
            ml: r.querySelector('.ing-ml').value,
            category: r.querySelector('.ing-cat').value
        }));

        const fData = {
            name: document.getElementById('name').value,
            baseAmount: parseFloat(document.getElementById('manual-base-input').value || 0),
            creationType: document.getElementById('creation-type').value,
            inspiredName: document.getElementById('inspired-name').value,
            isAccord: currentMode === "accord",
            composition,
            uid: auth.currentUser.uid,
            public: document.getElementById('public-checkbox').checked,
            publicVisibility: getSelectedVisibility(),
            concentration: currentMode === 'accord' ? '' : document.getElementById('concentration-select').value,
            bottleCost: currentMode === 'accord' ? 0 : parseFloat(document.getElementById('bottle-cost-input').value || 0),
            updatedAt: serverTimestamp()
        };

        if (editFormulaId) {
            await updateDoc(doc(db, "formulas", editFormulaId), fData);
        } else {
            await addDoc(collection(db, "formulas"), { ...fData, createdAt: serverTimestamp() });
        }
        toast(fData.isAccord ? 'Accord saved.' : 'Formula saved.');
        setActivePage(fData.isAccord ? 'accords' : 'my');
    } catch (err) {
        console.error(err);
        toast("Failed to save formula: " + err.message, 'error');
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
        await addDoc(collection(db, "inventory"), {
            name: document.getElementById('inv-name').value.trim(),
            qty: parseFloat(document.getElementById('inv-qty').value),
            price: parseFloat(document.getElementById('inv-price').value),
            size: parseFloat(document.getElementById('inv-size').value),
            lowStock: lowStockVal ? parseFloat(lowStockVal) : null,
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
