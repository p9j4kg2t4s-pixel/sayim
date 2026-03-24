const express    = require('express');
const https      = require('https');
const http       = require('http');
const { Server } = require('socket.io');
const xlsx       = require('xlsx');
const path       = require('path');
const fs         = require('fs');
const os         = require('os');
const selfsigned = require('selfsigned');

const app = express();
app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const qrLibPath = path.join(__dirname, 'node_modules', 'html5-qrcode');
if (fs.existsSync(qrLibPath)) app.use('/libs', express.static(qrLibPath));

// ── SSL ───────────────────────────────────────────────────────────────────
const CERT_FILE = path.join(__dirname, 'cert.pem');
const KEY_FILE  = path.join(__dirname, 'key.pem');
if (!fs.existsSync(CERT_FILE) || !fs.existsSync(KEY_FILE)) {
  console.log('🔐 SSL sertifikası oluşturuluyor...');
  const pems = selfsigned.generate([{ name:'commonName', value:'stok-sayim.local' }], { days:3650, keySize:2048 });
  fs.writeFileSync(CERT_FILE, pems.cert);
  fs.writeFileSync(KEY_FILE,  pems.private);
  console.log('✅ Sertifika oluşturuldu\n');
}
const sslOptions = { key: fs.readFileSync(KEY_FILE), cert: fs.readFileSync(CERT_FILE) };
app.get('/cert.pem', (req,res) => {
  res.setHeader('Content-Type','application/x-pem-file');
  res.setHeader('Content-Disposition','attachment; filename="stok-sayim-cert.pem"');
  res.sendFile(CERT_FILE);
});

// ── Helpers ───────────────────────────────────────────────────────────────
function genId() { return Date.now().toString(36) + Math.random().toString(36).substr(2,6); }
function ts()    { return new Date().toLocaleString('tr-TR'); }
function readJSON(file, def) {
  if (!fs.existsSync(file)) return def;
  try { return JSON.parse(fs.readFileSync(file,'utf8')); } catch(e) { return def; }
}
function writeJSON(file, data) { fs.writeFileSync(file, JSON.stringify(data,null,2)); }

// ── Data ──────────────────────────────────────────────────────────────────
const USERS_FILE    = path.join(__dirname,'users.json');
const STOCK_FILE    = path.join(__dirname,'stock.json');
const SESSIONS_FILE = path.join(__dirname,'sessions.json');
const NOTES_FILE    = path.join(__dirname,'notes.json');
const LOG_FILE      = path.join(__dirname,'activity_log.json');
const CATALOG_FILE  = path.join(__dirname,'catalog.json');

let users    = readJSON(USERS_FILE,    { admin:'admin123' });
let stock    = readJSON(STOCK_FILE,    {});
let sessions = readJSON(SESSIONS_FILE, {});
let notes    = readJSON(NOTES_FILE,    {});
let actLog   = readJSON(LOG_FILE,      []);
// catalogData: { rows:[{barcode,name}], updatedAt:string|null }
let catalogData = readJSON(CATALOG_FILE, { rows:[], updatedAt:null });

const saveUsers    = () => writeJSON(USERS_FILE,    users);
const saveStock    = () => writeJSON(STOCK_FILE,    stock);
const saveSessions = () => writeJSON(SESSIONS_FILE, sessions);
const saveNotes    = () => writeJSON(NOTES_FILE,    notes);
const saveLog      = () => writeJSON(LOG_FILE,      actLog);
const saveCatalog  = () => writeJSON(CATALOG_FILE,  catalogData);

// O(1) barkod→isim eşlemesi
function buildCatalogMap() {
  const m = new Map();
  for (const r of catalogData.rows)
    if (r.barcode) m.set(String(r.barcode).trim(), r.name || '');
  return m;
}
let catalogMap = buildCatalogMap();

// Aktif session'lardaki barkodların katalogla eşleşme istatistiklerini hesapla
function calcSessionMatchStats() {
  let matched = 0, unmatched = 0, sessBarcodes = 0;
  const sessSet = new Set();
  for (const sess of Object.values(sessions)) {
    if (sess.status !== 'active') continue;
    for (const item of sess.items) {
      sessBarcodes++;
      sessSet.add(sess.id);
      if (catalogMap.has(String(item.barcode).trim())) matched++;
      else unmatched++;
    }
  }
  return { matched, unmatched, sessCount: sessSet.size };
}

// ── Activity log helper ───────────────────────────────────────────────────
function addLog(user, action, detail='') {
  actLog.unshift({ id:genId(), user, action, detail, timestamp:ts() });
  if (actLog.length > 500) actLog = actLog.slice(0,500);
  saveLog();
  // broadcast to admin if online
  io.to('admin-room').emit('log_entry', actLog[0]);
}

// ── Sessions helpers ──────────────────────────────────────────────────────
function activeSessions() {
  return Object.values(sessions)
    .filter(s => s.status === 'active')
    .sort((a,b) => (b.updatedAt||'').localeCompare(a.updatedAt||''));
}

// ── Session presence tracking: sessionId → Map<socketId, username> ────────
const sessionPresence = {};  // { sessionId: { socketId: username } }

function getSessionUsers(sessionId) {
  const m = sessionPresence[sessionId];
  if (!m) return [];
  return [...new Set(Object.values(m))];
}

function broadcastSessionPresence(sessionId) {
  io.emit('session_presence', { sessionId, users: getSessionUsers(sessionId) });
}

// ── Notes helpers ─────────────────────────────────────────────────────────
function getNotesForUser(username) {
  return Object.values(notes)
    .filter(n => n.to === username && n.status !== 'archived')
    .sort((a,b) => b.createdAt.localeCompare(a.createdAt));
}

// ── REST ──────────────────────────────────────────────────────────────────
app.post('/api/login', (req,res) => {
  const { username,password } = req.body||{};
  if (!username||!password) return res.status(400).json({success:false,message:'Eksik bilgi'});
  if (users[username]===password) return res.json({success:true,username});
  res.status(401).json({success:false,message:'Kullanıcı adı veya şifre hatalı'});
});
app.get('/api/users', (req,res) => {
  if (req.query.user!=='admin') return res.status(403).json({success:false});
  res.json(Object.keys(users));
});
app.post('/api/users', (req,res) => {
  const { adminUser,username,password } = req.body||{};
  if (adminUser!=='admin') return res.status(403).json({success:false,message:'Yetkisiz'});
  if (!username||!password) return res.status(400).json({success:false,message:'Eksik bilgi'});
  if (users[username]) return res.status(400).json({success:false,message:'Kullanıcı zaten var'});
  users[username]=password; saveUsers();
  addLog('admin',`Kullanıcı eklendi`,username);
  res.json({success:true});
});
app.delete('/api/users/:u', (req,res) => {
  const { adminUser } = req.body||{};
  if (adminUser!=='admin') return res.status(403).json({success:false});
  if (req.params.u==='admin') return res.status(400).json({success:false,message:'Admin silinemez'});
  const u = req.params.u;
  delete users[u]; saveUsers();
  addLog('admin',`Kullanıcı silindi`,u);
  res.json({success:true});
});

// Export endpoints
app.get('/api/export/stock', (req,res) => {
  const rows = Object.values(stock).map((item,i) => ({
    'Sıra':i+1,'Barkod':item.barcode,'Ürün Adı':item.name||'',
    'Adet':item.count,'Son Güncelleme':item.lastUpdated||'','Güncelleyen':item.updatedBy||''
  }));
  const wb = xlsx.utils.book_new();
  const ws = xlsx.utils.json_to_sheet(rows);
  ws['!cols'] = [{wch:6},{wch:20},{wch:30},{wch:8},{wch:22},{wch:15}];
  xlsx.utils.book_append_sheet(wb,ws,'Stok');
  const total = Object.values(stock).reduce((s,i)=>s+i.count,0);
  const ws2 = xlsx.utils.json_to_sheet([
    {'Bilgi':'Toplam Farklı Ürün','Değer':Object.keys(stock).length},
    {'Bilgi':'Toplam Adet','Değer':total},
    {'Bilgi':'Tarih','Değer':new Date().toLocaleString('tr-TR')}
  ]);
  xlsx.utils.book_append_sheet(wb,ws2,'Özet');
  const buf = xlsx.write(wb,{type:'buffer',bookType:'xlsx'});
  const d = new Date().toLocaleDateString('tr-TR').replace(/\./g,'-');
  res.setHeader('Content-Disposition',`attachment; filename="stok_${d}.xlsx"`);
  res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
});
app.get('/api/export/session/:id', (req,res) => {
  const s = sessions[req.params.id];
  if (!s) return res.status(404).json({error:'Bulunamadı'});
  const rows = s.items.map((item,i) => ({
    'Sıra':i+1,'Barkod':item.barcode,'Ürün Adı':item.name||'',
    'Adet':item.qty,'Ekleyen':item.addedBy||'','Tarih':item.updatedAt||''
  }));
  const wb = xlsx.utils.book_new();
  const ws = xlsx.utils.json_to_sheet(rows);
  ws['!cols'] = [{wch:6},{wch:20},{wch:30},{wch:8},{wch:15},{wch:20}];
  xlsx.utils.book_append_sheet(wb,ws,s.name||'Liste');
  const total = s.items.reduce((t,i)=>t+i.qty,0);
  const ws2 = xlsx.utils.json_to_sheet([
    {'Bilgi':'Liste','Değer':s.name||''},
    {'Bilgi':'Oluşturan','Değer':s.creator||''},
    {'Bilgi':'Toplam Ürün','Değer':s.items.length},
    {'Bilgi':'Toplam Adet','Değer':total},
    {'Bilgi':'Tarih','Değer':new Date().toLocaleString('tr-TR')}
  ]);
  xlsx.utils.book_append_sheet(wb,ws2,'Özet');
  const buf = xlsx.write(wb,{type:'buffer',bookType:'xlsx'});
  const safeName = (s.name||'liste').replace(/[^\w]/gi,'_')||'liste';
  res.setHeader('Content-Disposition',`attachment; filename="${safeName}.xlsx"`);
  res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
});
// ── Catalog REST endpoint ─────────────────────────────────────────────────
app.post('/api/catalog', (req, res) => {
  const { newRows, adminUser } = req.body;
  if (adminUser !== 'admin') return res.status(403).json({ success:false, message:'Yetkisiz' });
  if (!Array.isArray(newRows)) return res.status(400).json({ success:false, message:'Geçersiz veri' });

  const existing = new Map(catalogData.rows.map(r => [String(r.barcode).trim(), r.name || '']));
  let added = 0, updated = 0;
  for (const r of newRows) {
    const bc = String(r.barcode || '').trim();
    if (!bc) continue;
    if (!existing.has(bc)) { existing.set(bc, r.name || ''); added++; }
    else if (r.name && !existing.get(bc)) { existing.set(bc, r.name); updated++; }
  }
  catalogData.rows      = Array.from(existing.entries()).map(([barcode, name]) => ({ barcode, name }));
  catalogData.updatedAt = ts();
  saveCatalog();
  catalogMap = buildCatalogMap();

  // Tüm bağlı istemcilere yayınla
  io.emit('catalog_update', catalogData);
  addLog('admin', 'Ürün listesi güncellendi',
    `${catalogData.rows.length} toplam · ${added} yeni · ${updated} güncellendi`);

  // Aktif session eşleşme istatistikleri
  const stats = calcSessionMatchStats();

  res.json({
    success:   true,
    total:     catalogData.rows.length,
    added,
    updated,
    updatedAt: catalogData.updatedAt,
    matchStats: stats
  });
});

app.delete('/api/catalog', (req, res) => {
  const { adminUser } = req.body;
  if (adminUser !== 'admin') return res.status(403).json({ success:false });
  catalogData = { rows:[], updatedAt: ts() };
  saveCatalog();
  catalogMap = buildCatalogMap();
  io.emit('catalog_update', catalogData);
  res.json({ success: true });
});

app.get('/api/log', (req,res) => {
  if (req.query.user!=='admin') return res.status(403).json({success:false});
  res.json(actLog.slice(0,200));
});

// ── Socket ────────────────────────────────────────────────────────────────
const server = https.createServer(sslOptions, app);
const httpApp = express();
httpApp.use('*',(req,res) => res.redirect(301,`https://${req.hostname}:3000${req.originalUrl}`));
const httpServer = http.createServer(httpApp);
const io = new Server(server, { cors:{origin:'*'} });
const onlineUsers   = new Map(); // socketId → username
const userSockets   = new Map(); // username  → socketId  (single-session enforcement)

io.on('connection', (socket) => {
  socket.emit('stock_update', Object.values(stock));
  socket.emit('sessions_update', activeSessions());
  socket.emit('catalog_update', catalogData);

  // ── Auth ────────────────────────────────────────────────────────────────
  socket.on('join', (username) => {
    // ── Single-session: kick existing session for this username ───────────
    const existingSocketId = userSockets.get(username);
    if (existingSocketId && existingSocketId !== socket.id) {
      const existingSocket = io.sockets.sockets.get(existingSocketId);
      if (existingSocket) {
        existingSocket.emit('kicked', { reason: 'Aynı kullanıcı başka bir cihazdan giriş yaptı.' });
        existingSocket.disconnect(true);
      }
      onlineUsers.delete(existingSocketId);
    }

    onlineUsers.set(socket.id, username);
    userSockets.set(username, socket.id);
    if (username === 'admin') socket.join('admin-room');
    io.emit('online_count', onlineUsers.size);
    io.emit('online_users', [...new Set(onlineUsers.values())]);
    io.emit('toast', { type:'info', msg:`👤 ${username} bağlandı` });
    addLog(username,'Giriş yaptı','');

    // Send unread notes
    const userNotes = getNotesForUser(username);
    if (userNotes.length) socket.emit('my_notes', userNotes);
  });

  // ── Session presence ────────────────────────────────────────────────────
  socket.on('join_session', (sessionId) => {
    const username = onlineUsers.get(socket.id);
    if (!username) return;
    if (!sessionPresence[sessionId]) sessionPresence[sessionId] = {};
    sessionPresence[sessionId][socket.id] = username;
    broadcastSessionPresence(sessionId);
  });

  socket.on('leave_session', (sessionId) => {
    if (sessionPresence[sessionId]) {
      delete sessionPresence[sessionId][socket.id];
      broadcastSessionPresence(sessionId);
    }
  });

  // ── Sessions ────────────────────────────────────────────────────────────
  socket.on('create_session', ({ name, username }) => {
    const id = genId(), now = ts();
    const session = {
      id, name:(name||'').trim()||`Sayım ${now}`,
      creator:username, items:[],
      status:'active', createdAt:now, updatedAt:now
    };
    sessions[id] = session; saveSessions();
    io.emit('sessions_update', activeSessions());
    socket.emit('session_created', session);
    addLog(username,'Liste oluşturdu',session.name);
  });

  socket.on('get_session', (id) => {
    if (sessions[id]) socket.emit('session_data', sessions[id]);
  });

  socket.on('rename_session', ({ id, name }) => {
    if (!sessions[id]) return;
    const old = sessions[id].name;
    sessions[id].name = (name||'').trim() || sessions[id].name;
    sessions[id].updatedAt = ts();
    saveSessions();
    io.emit('sessions_update', activeSessions());
    io.emit('session_update', sessions[id]);
    const u = onlineUsers.get(socket.id)||'?';
    addLog(u,'Liste yeniden adlandırıldı',`${old} → ${sessions[id].name}`);
  });

  socket.on('session_add_item', ({ sessionId, barcode, qty, productName, username }) => {
    if (!sessions[sessionId]||sessions[sessionId].status!=='active') return;
    const sess = sessions[sessionId];
    const q = Math.max(1,parseInt(qty)||1);
    const now = ts();
    const ex = sess.items.find(i => i.barcode===barcode);
    if (ex) {
      ex.qty += q; ex.updatedAt = now; ex.addedBy = username;
      if (productName&&productName.trim()) ex.name = productName.trim();
    } else {
      sess.items.push({ barcode, name:(productName||'').trim(), qty:q, addedBy:username, updatedAt:now, createdAt:now });
    }
    sess.updatedAt = now;
    saveSessions();
    io.emit('sessions_update', activeSessions());
    io.emit('session_update', sess);
  });

  socket.on('session_edit_item', ({ sessionId, barcode, name, qty }) => {
    if (!sessions[sessionId]) return;
    const item = sessions[sessionId].items.find(i => i.barcode===barcode);
    if (!item) return;
    if (name!==undefined) item.name = name;
    if (qty!==undefined)  item.qty  = Math.max(0,parseInt(qty)||0);
    item.updatedAt = sessions[sessionId].updatedAt = ts();
    saveSessions();
    io.emit('session_update', sessions[sessionId]);
    io.emit('sessions_update', activeSessions());
  });

  socket.on('session_delete_item', ({ sessionId, barcode }) => {
    if (!sessions[sessionId]) return;
    sessions[sessionId].items = sessions[sessionId].items.filter(i => i.barcode!==barcode);
    sessions[sessionId].updatedAt = ts();
    saveSessions();
    io.emit('session_update', sessions[sessionId]);
    io.emit('sessions_update', activeSessions());
  });

  socket.on('send_session_to_stock', ({ sessionId, username }) => {
    const sess = sessions[sessionId];
    if (!sess||sess.status!=='active') return;
    const now = ts(); let totalQty = 0;
    for (const item of sess.items) {
      if (!item.barcode) continue;
      totalQty += item.qty;
      if (stock[item.barcode]) {
        stock[item.barcode].count      += item.qty;
        stock[item.barcode].lastUpdated = now;
        stock[item.barcode].updatedBy   = username;
        if (item.name) stock[item.barcode].name = item.name;
      } else {
        stock[item.barcode] = { barcode:item.barcode, name:item.name||'', count:item.qty, lastUpdated:now, updatedBy:username };
      }
    }
    saveStock();
    sess.status='sent'; sess.sentBy=username; sess.sentAt=now;
    saveSessions();
    io.emit('stock_update', Object.values(stock));
    io.emit('sessions_update', activeSessions());
    io.emit('session_sent', { sessionId, sentBy:username });
    io.emit('toast', { type:'success', msg:`✅ "${sess.name}" stoğa gönderildi · ${sess.items.length} ürün · ${totalQty} adet` });
    addLog(username,'Listeyi stoğa gönderdi',`${sess.name} · ${sess.items.length} ürün · ${totalQty} adet`);
  });

  socket.on('delete_session', ({ sessionId }) => {
    if (!sessions[sessionId]) return;
    const name = sessions[sessionId].name;
    const u = onlineUsers.get(socket.id)||'?';
    delete sessions[sessionId];
    saveSessions();
    if (sessionPresence[sessionId]) delete sessionPresence[sessionId];
    io.emit('sessions_update', activeSessions());
    io.emit('toast', { type:'info', msg:`🗑 "${name}" listesi silindi` });
    addLog(u,'Liste silindi',name);
  });

  // ── Stock ────────────────────────────────────────────────────────────────
  socket.on('edit_stock_item', ({ barcode, name, count }) => {
    if (!stock[barcode]) return;
    if (name!==undefined)  stock[barcode].name  = name;
    if (count!==undefined) stock[barcode].count = Math.max(0,parseInt(count)||0);
    stock[barcode].lastUpdated = ts();
    saveStock();
    io.emit('stock_update', Object.values(stock));
  });

  socket.on('delete_stock_item', ({ barcode }) => {
    if (!stock[barcode]) return;
    const name = stock[barcode].name||barcode;
    const u = onlineUsers.get(socket.id)||'?';
    delete stock[barcode]; saveStock();
    io.emit('stock_update', Object.values(stock));
    addLog(u,'Stok kalemi silindi',name);
  });

  socket.on('clear_stock', ({ username }) => {
    stock = {}; saveStock();
    io.emit('stock_update', []);
    io.emit('toast', { type:'warning', msg:`⚠️ Stok ${username} tarafından temizlendi` });
    addLog(username,'Stok tamamen temizlendi','');
  });

  // ── Notes ────────────────────────────────────────────────────────────────
  socket.on('create_note', ({ to, type, content }) => {
    const from = onlineUsers.get(socket.id)||'admin';
    if (from!=='admin') return;
    if (!content||!content.trim()) return;
    const id = genId();
    const note = { id, to, from, type:type||'note', content:content.trim(), createdAt:ts(), status:'unread' };
    notes[id] = note; saveNotes();
    // Deliver immediately if user is online
    for (const [sid, uname] of onlineUsers.entries()) {
      if (uname === to) {
        io.to(sid).emit('new_note', note);
        io.to(sid).emit('toast', { type:'info', msg:`📩 Admin'den yeni ${type==='task'?'görev':'not'}` });
      }
    }
    addLog('admin',`${type==='task'?'Görev':'Not'} gönderildi`,`→ ${to}: ${content.slice(0,40)}`);
    socket.emit('note_sent', { success:true });
  });

  // ── Catalog ─────────────────────────────────────────────────────────────
  socket.on('upload_catalog', (newRows) => {
    const from = onlineUsers.get(socket.id);
    if (from !== 'admin') return;
    if (!Array.isArray(newRows)) return;

    // Mevcut kayıtları koru — Map ile hızlı birleştir
    const existing = new Map(catalogData.rows.map(r => [String(r.barcode).trim(), r.name || '']));
    let added = 0, updated = 0;
    for (const r of newRows) {
      const bc = String(r.barcode || '').trim();
      if (!bc) continue;
      if (!existing.has(bc)) { existing.set(bc, r.name || ''); added++; }
      else if (r.name && !existing.get(bc)) { existing.set(bc, r.name); updated++; }
    }
    catalogData.rows      = Array.from(existing.entries()).map(([barcode, name]) => ({ barcode, name }));
    catalogData.updatedAt = ts();
    saveCatalog();
    catalogMap = buildCatalogMap();
    io.emit('catalog_update', catalogData);
    addLog('admin', 'Ürün listesi güncellendi',
      `${catalogData.rows.length} toplam · ${added} yeni · ${updated} güncellendi`);
    // Aktif session'lardaki barkodların eşleşme durumunu bildir
    const sessionStats = calcSessionMatchStats();
    if (sessionStats.unmatched > 0) {
      socket.emit('catalog_match_prompt', {
        total:     catalogData.rows.length,
        matched:   sessionStats.matched,
        unmatched: sessionStats.unmatched,
        sessCount: sessionStats.sessCount
      });
    }
  });

  socket.on('get_catalog', () => {
    socket.emit('catalog_update', catalogData);
  });

  // Yönetici tüm aktif session'lardaki isimsiz barkodları kataloğa göre eşleştirir
  socket.on('match_catalog_to_sessions', () => {
    const from = onlineUsers.get(socket.id);
    if (from !== 'admin') return;
    let filled = 0;
    for (const sess of Object.values(sessions)) {
      if (sess.status !== 'active') continue;
      let changed = false;
      for (const item of sess.items) {
        if (!item.name) {
          const catName = catalogMap.get(String(item.barcode).trim());
          if (catName) { item.name = catName; filled++; changed = true; }
        }
      }
      if (changed) sess.updatedAt = ts();
    }
    if (filled) {
      saveSessions();
      io.emit('sessions_update', activeSessions());
      for (const sess of Object.values(sessions)) {
        if (sess.status === 'active') io.emit('session_update', sess);
      }
    }
    socket.emit('catalog_match_done', { filled });
  });

  socket.on('get_my_notes', () => {
    const username = onlineUsers.get(socket.id);
    if (!username) return;
    socket.emit('my_notes', getNotesForUser(username));
  });

  socket.on('mark_note', ({ id, action }) => {
    if (!notes[id]) return;
    notes[id].status = action; // 'read' or 'archived'
    saveNotes();
    const username = onlineUsers.get(socket.id);
    socket.emit('my_notes', getNotesForUser(username));
  });

  socket.on('get_notes_for_user', ({ targetUser }) => {
    // Admin requests notes sent to a specific user
    const from = onlineUsers.get(socket.id);
    if (from!=='admin') return;
    const userNotes = Object.values(notes)
      .filter(n => n.to===targetUser)
      .sort((a,b) => b.createdAt.localeCompare(a.createdAt));
    socket.emit('notes_for_user', { user:targetUser, notes:userNotes });
  });

  socket.on('get_all_notes', () => {
    const from = onlineUsers.get(socket.id);
    if (from!=='admin') return;
    socket.emit('all_notes', Object.values(notes).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)));
  });

  socket.on('delete_note', ({ id }) => {
    const from = onlineUsers.get(socket.id);
    if (from!=='admin') return;
    delete notes[id]; saveNotes();
    socket.emit('all_notes', Object.values(notes).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)));
  });

  // ── Activity log ─────────────────────────────────────────────────────────
  socket.on('get_log', () => {
    const username = onlineUsers.get(socket.id);
    if (username!=='admin') return;
    socket.emit('activity_log', actLog.slice(0,200));
  });

  // ── Disconnect ───────────────────────────────────────────────────────────
  socket.on('disconnect', () => {
    const username = onlineUsers.get(socket.id);
    onlineUsers.delete(socket.id);
    // Only remove from userSockets if this socket is still the active one
    if (username && userSockets.get(username) === socket.id) {
      userSockets.delete(username);
    }
    io.emit('online_count', onlineUsers.size);
    io.emit('online_users', [...new Set(onlineUsers.values())]);
    // Remove from all session presences
    for (const [sessId, map] of Object.entries(sessionPresence)) {
      if (map[socket.id]) {
        delete map[socket.id];
        broadcastSessionPresence(sessId);
      }
    }
    if (username) {
      io.emit('toast', { type:'info', msg:`👤 ${username} ayrıldı` });
      addLog(username,'Çıkış yaptı','');
    }
  });
});

// ── Start ─────────────────────────────────────────────────────────────────
const PORT = 3000, HTTP_PORT = 3080;
server.listen(PORT,'0.0.0.0',() => {
  let localIP = 'localhost';
  for (const ifaces of Object.values(os.networkInterfaces()))
    for (const d of ifaces)
      if (d.family==='IPv4'&&!d.internal) { localIP=d.address; break; }

  console.log('\n╔══════════════════════════════════════════════╗');
  console.log('║      📦  STOK SAYIM SİSTEMİ HAZIR           ║');
  console.log('╠══════════════════════════════════════════════╣');
  console.log(`║  💻 Bu bilgisayar : https://localhost:${PORT}  ║`);
  console.log(`║  📱 Diğer cihazlar: https://${localIP}:${PORT} ║`);
  console.log('╠══════════════════════════════════════════════╣');
  console.log(`║  iOS sertifika → /cert.pem                   ║`);
  console.log('╠══════════════════════════════════════════════╣');
  console.log('║  Giriş: admin / admin123                     ║');
  console.log('╚══════════════════════════════════════════════╝\n');
});
httpServer.listen(HTTP_PORT,'0.0.0.0',() => console.log(`↩  HTTP :${HTTP_PORT} → HTTPS :${PORT}`));
