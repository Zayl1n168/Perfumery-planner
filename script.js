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
let inventoryCache = {}; 
let editFormulaId = null; 
let currentMode = "perfume"; 
const ACCORDS = ['Citrus', 'Floral', 'Woody', 'Fresh', 'Sweet', 'Spicy', 'Gourmand', 'Animalic', 'Ozonic', 'Green', 'Resinous', 'Fruity', 'Earthy'];

// ==========================================
// CORE APP LOGIC
// ==========================================

function setActivePage(pageId) {
    document.querySelectorAll('.page').forEach(p => p.style.display = 'none');
    document.getElementById('page-' + pageId).style.display = 'block';
    document.getElementById('drawer').classList.remove('open');
    document.getElementById('drawer-overlay').classList.remove('show');
    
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

// ==========================================
// FORMULA BUILDER & BALANCE RADAR LOGIC
// ==========================================

function toggleInspiredField() {
    const box = document.getElementById('inspired-box');
    const type = document.getElementById('creation-type').value;
    box.style.display = type === 'Inspired' ? 'block' : 'none';
}

function updateFormulaStats() {
    const rows = document.querySelectorAll('.ingredient-row');
    let totalMl = parseFloat(document.getElementById('manual-base-input').value || 0);
    let totalCost = 0;
    let t = 0, h = 0, b = 0;
    const accordTotals = {};
    ACCORDS.forEach(a => accordTotals[a] = 0);

    rows.forEach(r => {
        const type = r.querySelector('.ing-type').value;
        const name = r.querySelector('.ing-name').value.trim().toLowerCase();
        const ml = parseFloat(r.querySelector('.ing-ml').value || 0);
        const cat = r.querySelector('.ing-cat').value;
        
        totalMl += ml;
        if (type === 'Top') t += ml;
        if (type === 'Heart') h += ml;
        if (type === 'Base') b += ml;

        if (accordTotals[cat] !== undefined) {
            accordTotals[cat] += ml;
        }

        const pricePerMl = inventoryCache[name] || 0;
        totalCost += (ml * pricePerMl);
    });

    document.getElementById('stat-ml').innerText = totalMl.toFixed(2) + ' mL';
    document.getElementById('stat-cost').innerText = '$' + totalCost.toFixed(2);

    // Olfactory Pyramid Calculation
    const pureOils = t + h + b;
    if (pureOils > 0) {
        const tPct = ((t/pureOils)*100).toFixed(1);
        const hPct = ((h/pureOils)*100).toFixed(1);
        const bPct = ((b/pureOils)*100).toFixed(1);

        document.getElementById('bar-t').style.width = tPct + '%';
        document.getElementById('bar-h').style.width = hPct + '%';
        document.getElementById('bar-b').style.width = bPct + '%';
        document.getElementById('pyramid-percentages').innerText = `T: ${tPct}% | H: ${hPct}% | B: ${bPct}%`;
    } else {
        document.getElementById('bar-t').style.width = '33.3%';
        document.getElementById('bar-h').style.width = '33.3%';
        document.getElementById('bar-b').style.width = '33.3%';
        document.getElementById('pyramid-percentages').innerText = `T: 0% | H: 0% | B: 0%`;
    }

    // Accord Balance Radar Rendering
    const radarContainer = document.getElementById('accord-radar-container');
    radarContainer.innerHTML = '';
    
    // Sort accords to show highest concentration first
    const activeAccords = Object.entries(accordTotals)
        .filter(([_, amount]) => amount > 0)
        .sort((a, b) => b[1] - a[1]);

    if (activeAccords.length === 0) {
        radarContainer.innerHTML = '<span style="font-size:0.8rem; color:var(--text-light); text-align:center;">Add ingredients to view accord balance distribution.</span>';
    } else {
        activeAccords.forEach(([acc, amount]) => {
            const pct = pureOils > 0 ? ((amount / pureOils) * 100).toFixed(0) : 0;
            radarContainer.insertAdjacentHTML('beforeend', `
                <div class="radar-item">
                    <span class="radar-label">${acc}</span>
                    <div class="radar-track"><div class="radar-fill" style="width:${pct}%;"></div></div>
                    <span class="radar-val">${pct}%</span>
                </div>
            `);
        });
    }
}

function createRow(data = { type: 'Top', name: '', ml: '', category: 'Floral' }) {
    const container = document.getElementById('ingredient-rows-container');
    const div = document.createElement('div');
    div.className = 'ingredient-row';
    div.innerHTML = `
        <select class="ing-type" style="padding:10px 5px;"><option value="Top" ${data.type==='Top'?'selected':''}>T</option><option value="Heart" ${data.type==='Heart'?'selected':''}>H</option><option value="Base" ${data.type==='Base'?'selected':''}>B</option></select>
        <input type="text" placeholder="Material Name" class="ing-name" value="${data.name}" required>
        <input type="number" step="0.01" placeholder="mL" class="ing-ml" value="${data.ml}" required>
        <select class="ing-cat">${ACCORDS.map(a => `<option value="${a}" ${data.category===a?'selected':''}>${a}</option>`).join('')}</select>
        <button type="button" class="btn-danger remove-row">&times;</button>
    `;
    div.querySelector('.remove-row').onclick = () => { div.remove(); updateFormulaStats(); };
    container.appendChild(div);
    updateFormulaStats();
}

async function prepareForm(id, mode) {
    currentMode = mode;
    editFormulaId = id;
    setActivePage('create');
    document.getElementById('create-title').innerText = id ? "Edit Formula" : (mode === 'accord' ? "New Accord" : "New Perfume");
    document.getElementById('formula-form').reset();
    document.getElementById('ingredient-rows-container').innerHTML = '';
    
    if (id) {
        const snap = await getDoc(doc(db, "formulas", id));
        if (snap.exists()) {
            const data = snap.data();
            document.getElementById('name').value = data.name;
            document.getElementById('manual-base-input').value = data.baseAmount || 0;
            document.getElementById('creation-type').value = data.creationType || 'Original';
            document.getElementById('inspired-name').value = data.inspiredName || '';
            document.getElementById('public-checkbox').checked = data.public || false;
            (data.composition || []).forEach(item => createRow(item));
        }
    } else {
        createRow();
    }
    toggleInspiredField();
    await syncAllData();
    updateFormulaStats();
}

// ==========================================
// RENDERING FEEDS & LISTS
// ==========================================

async function loadFeed(type) {
    const containerId = type === 'home' ? 'cards' : (type === 'my' ? 'my-cards' : 'accord-list');
    const container = document.getElementById(containerId);
    if (!container) return;
    
    container.innerHTML = '<p style="text-align:center;">Loading formulas...</p>';
    await syncAllData();

    try {
        let q = query(collection(db, "formulas"), where("uid", "==", auth.currentUser.uid));
        if (type === 'home') q = query(collection(db, "formulas"), where("public", "==", true));
        
        const snap = await getDocs(q);
        container.innerHTML = '';

        if(snap.empty) { container.innerHTML = '<p style="text-align:center; color:var(--text-light);">Nothing here yet.</p>'; return; }

        snap.forEach(d => {
            const data = d.data();
            const isAccord = data.isAccord === true;
            
            if ((type === 'home' && isAccord) || (type === 'my' && isAccord) || (type === 'accords' && !isAccord)) return;

            const comp = data.composition || [];
            const baseMl = parseFloat(data.baseAmount || 0);
            let totalCost = 0;
            let pureOils = 0;
            
            comp.forEach(c => {
                const ml = parseFloat(c.ml || 0);
                const name = (c.name || "").toLowerCase().trim();
                pureOils += ml;
                totalCost += (ml * (inventoryCache[name] || 0));
            });

            const safeName = (data.name || 'Untitled').replace(/'/g, "\\'"); 
            const typeLabel = data.creationType === 'Inspired' ? `Inspired by ${data.inspiredName}` : `Original ${isAccord ? 'Accord' : 'Creation'}`;

            container.insertAdjacentHTML('beforeend', `
                <div class="panel">
                    <div style="display:flex; justify-content:space-between; align-items:start;">
                        <div>
                            <h3 style="margin:0;">${data.name || "Untitled"}</h3>
                            <small style="color:var(--accent); font-weight:bold;">${typeLabel}</small>
                        </div>
                        <div style="text-align:right;">
                            <strong style="color:var(--primary);">$${totalCost.toFixed(2)}</strong><br>
                            <small style="color:var(--text-light);">${(pureOils + baseMl).toFixed(2)} mL total</small>
                        </div>
                    </div>
                    
                    <div class="recipe-list">
                        ${baseMl > 0 ? `<div class="recipe-item"><span>💧 Carrier / Base</span><b>${baseMl} mL</b></div>` : ''}
                        ${comp.map(c => `<div class="recipe-item"><span>${c.type ? c.type.charAt(0) : '-'} - ${c.name}</span><b>${c.ml} mL</b></div>`).join('')}
                    </div>

                    <div class="action-row">
                        ${auth.currentUser.uid === data.uid ? `
                            <button class="btn-primary act-make" data-id="${d.id}" data-name="${safeName}">Make Batch</button>
                            <button class="btn-secondary act-edit" data-id="${d.id}" data-mode="${isAccord ? 'accord' : 'perfume'}">Edit</button>
                            <button class="btn-danger act-del-form" data-id="${d.id}" data-type="${type}">Delete</button>
                        ` : `<button class="btn-primary act-make" data-id="${d.id}" data-name="${safeName}">Mix This</button>`}
                    </div>
                </div>`);
        });
    } catch (err) {
        container.innerHTML = `<p style="color:var(--danger); text-align:center;">Error loading feed: ${err.message}</p>`;
    }
}

async function loadBatches() {
    const list = document.getElementById('batch-list');
    list.innerHTML = 'Loading batches...';
    try {
        const q = query(collection(db, "batches"), where("uid", "==", auth.currentUser.uid));
        const snap = await getDocs(q);
        list.innerHTML = '';
        
        if (snap.empty) { list.innerHTML = '<p style="text-align:center; color:var(--text-light);">No batches macerating.</p>'; return; }

        snap.forEach(d => {
            const data = d.data();
            const created = data.createdAt ? data.createdAt.toDate() : new Date();
            const diff = Math.floor((new Date() - created) / (1000 * 60 * 60 * 24));
            const comp = data.composition || [];
            const baseMl = data.baseAmount || 0;
            
            list.insertAdjacentHTML('beforeend', `
                <div class="batch-panel">
                    <div class="badge">Macerating for ${diff} days</div>
                    <h3 style="margin:0 0 10px 0;">${data.batchName || "Unnamed Batch"}</h3>
                    
                    <div class="recipe-list">
                        ${baseMl > 0 ? `<div class="recipe-item"><span>💧 Carrier / Base</span><b>${baseMl} mL</b></div>` : ''}
                        ${comp.map(c => `<div class="recipe-item"><span>${c.name}</span><b>${c.ml} mL</b></div>`).join('')}
                    </div>
                    
                    <button class="btn-danger act-del-batch" data-id="${d.id}" style="margin-top:10px;">Dispose Batch</button>
                </div>`);
        });
    } catch (err) {
        list.innerHTML = `<p style="color:var(--danger);">Error loading batches: ${err.message}</p>`;
    }
}

// STOCKROOM LIST & TOTAL VALUE CALCULATOR
async function renderInventoryList() {
    const list = document.getElementById('inventory-list');
    if (!list) return;
    try {
        const q = query(collection(db, "inventory"), where("uid", "==", auth.currentUser.uid));
        const snap = await getDocs(q);
        list.innerHTML = '';
        
        let totalValuation = 0;
        let totalVolume = 0;
        let itemCount = 0;

        snap.forEach(d => {
            const item = d.data();
            const name = item.name || "Unknown Material";
            const qty = parseFloat(item.qty || 0);
            const price = parseFloat(item.price || 0);
            const size = parseFloat(item.size || 1);
            
            const costPerMl = price / size;
            const currentStockValue = qty * costPerMl;

            totalValuation += currentStockValue;
            totalVolume += qty;
            itemCount += 1;

            list.insertAdjacentHTML('beforeend', `
                <div class="panel" style="display:flex; justify-content:space-between; align-items:center; padding:15px; margin-bottom:10px;">
                    <div>
                        <b style="font-size:1.1rem;">${name}</b><br>
                        <small style="color:var(--text-light);">${qty} mL remaining ($${costPerMl.toFixed(2)}/mL)</small>
                    </div>
                    <div style="display:flex; align-items:center; gap:15px;">
                        <strong style="color:var(--accent);">$${currentStockValue.toFixed(2)}</strong>
                        <button class="btn-danger act-del-inv" data-id="${d.id}">&times;</button>
                    </div>
                </div>`);
        });

        // Update Stockroom Header Stats
        document.getElementById('inv-stat-count').innerText = itemCount;
        document.getElementById('inv-stat-vol').innerText = totalVolume.toFixed(1) + ' mL';
        document.getElementById('inv-stat-val').innerText = '$' + totalValuation.toFixed(2);

    } catch (err) {
        list.innerHTML = `<p style="color:var(--danger);">Error loading inventory: ${err.message}</p>`;
    }
}

// ==========================================
// BULLETPROOF EVENT DELEGATION 
// ==========================================
document.body.addEventListener('click', async (e) => {
    
    // Make Batch
    const makeBtn = e.target.closest('.act-make');
    if (makeBtn) {
        const id = makeBtn.dataset.id;
        const name = makeBtn.dataset.name;
        const batchName = prompt("Name this batch:", name + " - " + new Date().toLocaleDateString());
        
        if (batchName) {
            const originalText = makeBtn.innerText;
            try {
                makeBtn.innerText = "Mixing...";
                makeBtn.disabled = true;

                const snap = await getDoc(doc(db, "formulas", id));
                const fData = snap.exists() ? snap.data() : {};
                
                await addDoc(collection(db, "batches"), {
                    formulaId: id, 
                    batchName: batchName,
                    composition: fData.composition || [], 
                    baseAmount: fData.baseAmount || 0,
                    createdAt: serverTimestamp(), 
                    uid: auth.currentUser.uid
                });
                
                if (confirm("Batch successfully started! View your batches?")) setActivePage('batches');
            } catch (err) {
                console.error(err);
                alert("Database Error: " + err.message);
            } finally {
                makeBtn.innerText = originalText;
                makeBtn.disabled = false;
            }
        }
        return;
    }

    // Edit Formula
    const editBtn = e.target.closest('.act-edit');
    if (editBtn) prepareForm(editBtn.dataset.id, editBtn.dataset.mode);

    // Delete Formula
    const delFormBtn = e.target.closest('.act-del-form');
    if (delFormBtn && confirm("Delete this formula?")) {
        try {
            await deleteDoc(doc(db, "formulas", delFormBtn.dataset.id));
            loadFeed(delFormBtn.dataset.type);
        } catch (err) { alert("Delete failed: " + err.message); }
    }

    // Delete Batch
    const delBatchBtn = e.target.closest('.act-del-batch');
    if (delBatchBtn && confirm("Dispose of this batch?")) {
        try {
            await deleteDoc(doc(db, "batches", delBatchBtn.dataset.id));
            loadBatches();
        } catch (err) { alert("Delete failed: " + err.message); }
    }

    // Delete Inventory
    const delInvBtn = e.target.closest('.act-del-inv');
    if (delInvBtn && confirm("Remove from stockroom?")) {
        try {
            await deleteDoc(doc(db, "inventory", delInvBtn.dataset.id));
            renderInventoryList();
        } catch (err) { alert("Delete failed: " + err.message); }
    }
});

// Update stats when typing in formula builder
document.getElementById('formula-form').addEventListener('input', updateFormulaStats);

// ==========================================
// INIT & THEME TOGGLE LISTENERS
// ==========================================

// Dark Mode Toggle
const themeBtn = document.getElementById('theme-toggle-btn');
if (localStorage.getItem('theme') === 'dark') {
    document.body.classList.add('dark-mode');
    themeBtn.innerText = '☀️ Light';
}

themeBtn.onclick = () => {
    document.body.classList.toggle('dark-mode');
    const isDark = document.body.classList.contains('dark-mode');
    localStorage.setItem('theme', isDark ? 'dark' : 'light');
    themeBtn.innerText = isDark ? '☀️ Light' : '🌙 Dark';
};

onAuthStateChanged(auth, (user) => {
    if (user) {
        document.getElementById('sign-in-btn').style.display = 'none';
        document.getElementById('user-info').style.display = 'flex';
        document.getElementById('user-avatar').src = user.photoURL;
        document.querySelector('.brand span').innerText = user.displayName.split(' ')[0].toUpperCase();
        setActivePage('home');
    } else {
        document.getElementById('sign-in-btn').style.display = 'block';
        document.getElementById('user-info').style.display = 'none';
    }
});

document.getElementById('sign-in-btn').onclick = () => signInWithPopup(auth, provider);
document.getElementById('sign-out-btn').onclick = () => signOut(auth);

document.getElementById('menu-btn').onclick = () => {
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

// Save Formula
document.getElementById('formula-form').onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    const originalText = btn.innerText;

    try {
        btn.innerText = "Saving...";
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
            updatedAt: serverTimestamp()
        };

        if (editFormulaId) {
            await updateDoc(doc(db, "formulas", editFormulaId), fData);
        } else {
            await addDoc(collection(db, "formulas"), { ...fData, createdAt: serverTimestamp() });
        }
        setActivePage(fData.isAccord ? 'accords' : 'my');
    } catch (err) {
        console.error(err);
        alert("Failed to save formula: " + err.message);
    } finally {
        btn.innerText = originalText;
        btn.disabled = false;
    }
};

// Save Inventory
document.getElementById('inventory-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    const originalText = btn.innerText;
    
    try {
        btn.innerText = "Adding...";
        btn.disabled = true;

        await addDoc(collection(db, "inventory"), {
            name: document.getElementById('inv-name').value.trim(),
            qty: parseFloat(document.getElementById('inv-qty').value),
            price: parseFloat(document.getElementById('inv-price').value),
            size: parseFloat(document.getElementById('inv-size').value),
            uid: auth.currentUser.uid
        });
        
        e.target.reset();
        await renderInventoryList();
        await syncAllData();
        
    } catch (err) {
        console.error(err);
        alert("Database Error: " + err.message);
    } finally {
        btn.innerText = originalText;
        btn.disabled = false;
    }
});
