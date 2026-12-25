// Server FAM sederhana: akun + simpan save di server
// Jalanin: npm install, lalu npm start
const express = require('express');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(express.static('public')); // taruh file game HTML di folder public, nama index.html

const DB = 'data.json';
let db = { users: {} };
try { db = JSON.parse(fs.readFileSync(DB, 'utf8')); } catch (e) {}
const simpan = () => fs.writeFileSync(DB, JSON.stringify(db));
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const tokenBaru = () => crypto.randomBytes(24).toString('hex');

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
