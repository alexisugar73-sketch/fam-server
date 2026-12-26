// Server FAM World: akun + save + jam dunia + chat global
const express = require('express');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
app.use(express.json({ limit: '10mb' }));

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

app.use(express.static('public'));

const DB = fs.existsSync('/data') ? '/data/data.json' : 'data.json';
let db = { users: {}, tokens: {}, chat: [] };
try { db = { ...db, ...JSON.parse(fs.readFileSync(DB, 'utf8')) }; } catch (e) {}
let timer = null;
function simpan() {
  clearTimeout(timer);
  timer = setTimeout(() => { try { fs.writeFileSync(DB, JSON.stringify(db)); } catch (e) { console.error(e); } }, 300);
}
const hash = (sandi, salt) => crypto.scryptSync(sandi, salt, 64).toString('hex');
const namaDariToken = (req) => db.tokens[(req.headers.authorization || '').trim()];

/* Jam dunia: 1 pekan nyata = 1 musim, 30 pertandingan, 5 per hari,
   Minggu libur. Pertandingan jam 00, 05, 10, 15, 20 WIB. */
function dunia() {
  const now = new Date(Date.now() + 7 * 3600e3);
  const hari = now.getUTCDay();
  const jam = now.getUTCHours();
  const slot = [0, 5, 10, 15, 20].filter((h) => jam >= h).length;
  const hariMain = hari === 0 ? 6 : hari;
  const pekan = Math.min(30, (hariMain - 1) * 5 + Math.max(slot, 1));
  const berikut = [0, 5, 10, 15, 20].find((h) => jam < h);
  return { musimPekan: pekan, pertandinganHariIni: hari === 0 ? 0 : slot,
           libur: hari === 0,
           pertandinganBerikutnyaJamWIB: hari === 0 ? 0 : (berikut === undefined ? 0 : berikut),
           serverTime: Date.now() };
}

app.get('/api/health', (req, res) => res.json({ ok: true, game: 'FAM World', dunia: dunia() }));
app.get('/api/world', (req, res) => res.json(dunia()));

app.post('/api/daftar', (req, res) => {
  const { nama, sandi } = req.body || {};
  if (!nama || !sandi) return res.status(400).json({ error: 'Nama dan sandi wajib diisi' });
  if (db.users[nama]) return res.status(409).json({ error: 'Nama sudah dipakai' });
  const salt = crypto.randomBytes(16).toString('hex');
  db.users[nama] = { salt, sandi: hash(sandi, salt), save: null, dibuat: Date.now() };
  const token = crypto.randomBytes(32).toString('hex');
  db.tokens[token] = nama; simpan();
  res.json({ token });
});

app.post('/api/masuk', (req, res) => {
  const { nama, sandi } = req.body || {};
  const u = nama && db.users[nama];
  if (!u || !sandi || hash(sandi, u.salt) !== u.sandi)
    return res.status(401).json({ error: 'Nama atau sandi salah' });
  const token = crypto.randomBytes(32).toString('hex');
  db.tokens[token] = nama; simpan();
  res.json({ token });
});

app.get('/api/save', (req, res) => {
  const nama = namaDariToken(req);
  if (!nama) return res.status(401).json({ error: 'Belum masuk' });
  res.json({ save: db.users[nama].save });
});
app.post('/api/save', (req, res) => {
  const nama = namaDariToken(req);
  if (!nama) return res.status(401).json({ error: 'Belum masuk' });
  const { save } = req.body || {};
  if (!save || typeof save !== 'object') return res.status(400).json({ error: 'Save kosong' });
  db.users[nama].save = save; simpan();
  res.json({ ok: true });
});

app.get('/api/chat', (req, res) => {
  if (!namaDariToken(req)) return res.status(401).json({ error: 'Belum masuk' });
  res.json({ chat: db.chat.slice(-100) });
});
app.post('/api/chat', (req, res) => {
  const nama = namaDariToken(req);
  if (!nama) return res.status(401).json({ error: 'Belum masuk' });
  const { teks } = req.body || {};
  if (!teks) return res.status(400).json({ error: 'Pesan kosong' });
  db.chat.push({ nama, teks: String(teks).slice(0, 300), at: Date.now() });
  db.chat = db.chat.slice(-500); simpan();
  res.json({ ok: true });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('FAM World server jalan di port ' + PORT));
 Server FAM sederhana: akun + simpan save di server
const express = require('express');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
app.use(express.json({ limit: '5mb' }));

// Izin CORS: biar game dari HP/browser lain boleh nyambung
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(express.static('public'));

const DB = 'data.json';
let db = { users: {} };
try { db = JSON.parse(fs.readFileSync(DB, 'utf8')); } catch (e) {}
const simpan = () => fs.writeFileSync(DB, JSON.stringify(db));
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const tokenBaru = () => crypto.randomBytes(24).toString('hex');

// Cek server hidup
app.get('/', (req, res) => res.json({ ok: true, server: 'FAM', pesan: 'Server hidup' }));

// Daftar akun
app.post('/api/daftar', (req, res) => {
  const { nama, sandi } = req.body || {};
  if (!nama || !sandi) return res.status(400).json({ error: 'Nama dan kata sandi wajib diisi' });
  if (db.users[nama]) return res.status(400).json({ error: 'Nama sudah dipakai' });
  const token = tokenBaru();
  db.users[nama] = { sandi: hash(sandi), token, save: null };
  simpan();
  res.json({ token });
});

// Masuk
app.post('/api/masuk', (req, res) => {
  const { nama, sandi } = req.body || {};
  const u = db.users[nama];
  if (!u || u.sandi !== hash(sandi || '')) return res.status(401).json({ error: 'Nama atau kata sandi salah' });
  u.token = tokenBaru();
  simpan();
  res.json({ token: u.token });
});

function cekToken(req, res, next) {
  const token = req.headers.authorization;
  const nama = Object.keys(db.users).find(n => db.users[n].token === token);
  if (!nama) return res.status(401).json({ error: 'Belum masuk' });
  req.nama = nama;
  next();
}

// Ambil save dari server
app.get('/api/save', cekToken, (req, res) => {
  res.json({ save: db.users[req.nama].save });
});

// Simpan save ke server
app.post('/api/save', cekToken, (req, res) => {
  db.users[req.nama].save = req.body.save;
  simpan();
  res.json({ ok: true });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Server FAM jalan di port ' + PORT));
