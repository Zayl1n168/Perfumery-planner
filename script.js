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
    const invSnap = await getDocs(query(collection(db, "inventory"), where("uid", "==", auth.currentUser.uid)));
    inventoryCache = {};
    invSnap.forEach(d => {
        const item = d.data();
        inventoryCache[item.name.toLowerCase().trim()] = (item.price || 0) / (item.size || 1);
    });
}

// ==========================================
// FORMULA BUILDER LOGIC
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

    rows.forEach(r => {
        const type = r.querySelector('.ing-type').value;
        const name = r.querySelector('.ing-name').value.trim().toLowerCase();
        const ml = parseFloat(r.querySelector('.ing-ml').value || 0);
        
        totalMl += ml;
        if (type === 'Top') t += ml;
        if (type === 'Heart') h += ml;
        if (type === 'Base') b += ml;

        const pricePerMl = inventoryCache[name] || 0;
        totalCost += (ml * pricePerMl);
    });

    document.getElementById('stat-ml').innerText = totalMl.toFixed(2) + ' mL';
    document.getElementById('stat-cost').innerText = '$' + totalCost.toFixed(2);

    const pureOils = t + h + b;
    if (pureOils > 0) {
        document.getElementById('bar-t').style.width = ((t/pureOils)*100) + '%';
        document.getElementById('bar-h').style.width = ((h/pureOils)*100) + '%';
        document.getElementById('bar-b').style.width = ((b/pureOils)*100) + '%';
    } else {
        document.getElementById('bar-t').style.width = '33.3%';
        document.getElementById('bar-h').style.width = '33.3%';
        document.getElementById('bar-b').style.width = '33.3%';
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

    let q = query(collection(db, "formulas"), where("uid", "==", auth.currentUser.uid));
    if (type === 'home') q = query(collection(db, "formulas"), where("public", "==", true));
    
    const snap = await getDocs(q);
    container.innerHTML = '';

    if(snap.empty) { container.innerHTML = '<p style="text-align:center; color:#64748b;">Nothing here yet.</p>'; return; }

    snap.forEach(d => {
        const data = d.data();
        const isAccord = data.isAccord === true;
        
        if ((type === 'home' && isAccord) || (type === 'my' && isAccord) || (type === 'accords' && !isAccord)) return;

        const comp = data.composition || [];
        const baseMl = parseFloat(data.baseAmount || 0);
        let totalCost = 0;
        let pureOils = 0;
        
        comp.forEach(c => {
            pureOils += parseFloat(c.ml || 0);
            totalCost += (parseFloat(c.ml || 0) * (inventoryCache[c.name.toLowerCase().trim()] || 0));
        });

        const safeName = (data.name || 'Untitled').replace(/'/g, "\\'"); 
        const typeLabel = data.creationType === 'Inspired' ? `Inspired by ${data.inspiredName}` : `Original ${isAccord ? 'Accord' : 'Creation'}`;

        container.insertAdjacentHTML('beforeend', `
            <div class="panel">
                <div style="display:flex; justify-content:space-between; align-items:start;">
                    <div>
                        <h3 style="margin:0;">${data.name}</h3>
                        <small style="color:var(--accent); font-weight:bold;">${typeLabel}</small>
                    </div>
                    <div style="text-align:right;">
                        <strong style="color:var(--primary);">$${totalCost.toFixed(2)}</strong><br>
                        <small style="color:var(--text-light);">${(pureOils + baseMl).toFixed(2)} mL total</small>
                    </div>
                </div>
                
                <div class="recipe-list">
                    ${baseMl > 0 ? `<div class="recipe-item"><span>💧 Carrier / Base</span><b>${baseMl} mL</b></div>` : ''}
                    ${comp.map(c => `<div class="recipe-item"><span>${c.type.charAt(0)} - ${c.name}</span><b>${c.ml} mL</b></div>`).join('')}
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
}

async function loadBatches() {
    const list = document.getElementById('batch-list');
    list.innerHTML = 'Loading batches...';
    const q = query(collection(db, "batches"), where("uid", "==", auth.currentUser.uid));
    const snap = await getDocs(q);
    list.innerHTML = '';
    
    if (snap.empty) { list.innerHTML = '<p style="text-align:center; color:#64748b;">No batches macerating.</p>'; return; }

    snap.forEach(d => {
        const data = d.data();
        const created = data.createdAt ? data.createdAt.toDate() : new Date();
        const diff = Math.floor((new Date() - created) / (1000 * 60 * 60 * 24));
        const comp = data.composition || [];
        const baseMl = data.baseAmount || 0;
        
        list.insertAdjacentHTML('beforeend', `
            <div class="batch-panel">
                <div class="badge">Macerating for ${diff} days</div>
                <h3 style="margin:0 0 10px 0;">${data.batchName}</h3>
                
                <div class="recipe-list">
                    ${baseMl > 0 ? `<div class="recipe-item"><span>💧 Carrier / Base</span><b>${baseMl} mL</b></div>` : ''}
                    ${comp.map(c => `<div class="recipe-item"><span>${c.name}</span><b>${c.ml} mL</b></div>`).join('')}
                </div>
                
                <button class="btn-danger act-del-batch" data-id="${d.id}" style="margin-top:10px;">Dispose Batch</button>
            </div>`);
    });
}

async function renderInventoryList() {
    const list = document.getElementById('inventory-list');
    if (!list) return;
    const q = query(collection(db, "inventory"), where("uid", "==", auth.currentUser.uid));
    const snap = await getDocs(q);
    list.innerHTML = '';
    snap.forEach(d => {
        const item = d.data();
        list.insertAdjacentHTML('beforeend', `
            <div class="panel" style="display:flex; justify-content:space-between; align-items:center; padding:15px; margin-bottom:10px;">
                <div>
                    <b style="font-size:1.1rem;">${item.name}</b><br>
                    <small style="color:var(--text-light);">${item.qty} mL remaining (Cost: $${(item.price/item.size).toFixed(2)}/mL)</small>
                </div>
                <button class="btn-danger act-del-inv" data-id="${d.id}">&times;</button>
            </div>`);
    });
}

// ==========================================
// GLOBAL EVENT DELEGATION (The Bug Fixer)
// ==========================================
document.body.addEventListener('click', async (e) => {
    // Make Batch
    if (e.target.classList.contains('act-make')) {
        const id = e.target.dataset.id;
        const name = e.target.dataset.name;
        const batchName = prompt("Name this batch:", name + " - " + new Date().toLocaleDateString());
        if (batchName) {
            const snap = await getDoc(doc(db, "formulas", id));
            const fData = snap.exists() ? snap.data() : { composition: [], baseAmount: 0 };
            
            await addDoc(collection(db, "batches"), {
                formulaId: id, batchName: batchName,
                composition: fData.composition, baseAmount: fData.baseAmount,
                createdAt: serverTimestamp(), uid: auth.currentUser.uid
            });
            if (confirm("Batch started! View your batches?")) setActivePage('batches');
        }
    }
    // Edit Formula
    if (e.target.classList.contains('act-edit')) {
        prepareForm(e.target.dataset.id, e.target.dataset.mode);
    }
    // Delete Formula
    if (e.target.classList.contains('act-del-form')) {
        if (confirm("Delete this formula?")) {
            await deleteDoc(doc(db, "formulas", e.target.dataset.id));
            loadFeed(e.target.dataset.type);
        }
    }
    // Delete Batch
    if (e.target.classList.contains('act-del-batch')) {
        if (confirm("Dispose of this batch?")) {
            await deleteDoc(doc(db, "batches", e.target.dataset.id));
            loadBatches();
        }
    }
    // Delete Inventory
    if (e.target.classList.contains('act-del-inv')) {
        if (confirm("Remove from stockroom?")) {
            await deleteDoc(doc(db, "inventory", e.target.dataset.id));
            renderInventoryList();
        }
    }
});

// Update stats when typing in formula builder
document.getElementById('formula-form').addEventListener('input', updateFormulaStats);

// ==========================================
// INIT & STATIC LISTENERS
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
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
    };

    // Save Inventory
    document.getElementById('inventory-form').onsubmit = async (e) => {
        e.preventDefault();
        await addDoc(collection(db, "inventory"), {
            name: document.getElementById('inv-name').value,
            qty: parseFloat(document.getElementById('inv-qty').value),
            price: parseFloat(document.getElementById('inv-price').value),
            size: parseFloat(document.getElementById('inv-size').value),
            uid: auth.currentUser.uid
        });
        e.target.reset();
        renderInventoryList();
        syncAllData();
    };
});
