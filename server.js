// Server FAM sederhana: akun + simpan save di server
// Jalanin: npm install, lalu npm start
const express = require('express');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
app.use(express.json({ limit: '5mb' }));
// Izinkan game di Netlify memanggil server ini
app.use((req,res,next)=>{res.setHeader('Access-Control-Allow-Origin',['https://famworld.netlify.app','https://fam-game-khaki.vercel.app'].includes(req.headers.origin)?req.headers.origin:'https://fam-game-khaki.vercel.app');res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');if(req.method==='OPTIONS')return res.sendStatus(204);next();});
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


// ===== TOPUP MIDTRANS =====
// Server Key HANYA dari Variables Railway, jangan tulis di kode ini
const MIDTRANS_SERVER_KEY = process.env.MIDTRANS_SERVER_KEY || '';
const PAKET = {
  'diamond120':  { nama: '120 Diamond',   diamond: 120,  harga: 15000 },
  'diamond260':  { nama: '260 Diamond',   diamond: 260,  harga: 30000 },
  'diamond480':  { nama: '480 Diamond',   diamond: 480,  harga: 50000 },
  'diamond1050': { nama: '1.050 Diamond', diamond: 1050, harga: 100000 },
  'fame1': { nama: 'Fame Pass 1 Musim', diamond: 0, fame: 1, harga: 15000 },
  'fame4': { nama: 'Fame Pass 4 Musim', diamond: 0, fame: 4, harga: 50000 }
};
if (!db.orders) db.orders = {};

// Buat transaksi, game mengirim { paket: 'diamond55' }
app.post('/api/topup', cekToken, async (req, res) => {
  const p = PAKET[(req.body || {}).paket];
  if (!p) return res.status(400).json({ error: 'Paket tidak ada' });
  if (!MIDTRANS_SERVER_KEY) return res.status(500).json({ error: 'Server Key belum dipasang di Railway' });
  const orderId = 'FAM-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex');
  try {
    const r = await fetch('https://app.midtrans.com/snap/v1/transactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Basic ' + Buffer.from(MIDTRANS_SERVER_KEY + ':').toString('base64')
      },
      body: JSON.stringify({
        transaction_details: { order_id: orderId, gross_amount: p.harga },
        item_details: [{ id: (req.body || {}).paket, price: p.harga, quantity: 1, name: p.nama }],
        customer_details: { first_name: req.nama }
      })
    });
    const data = await r.json();
    if (!data.token) return res.status(502).json({ error: 'Midtrans menolak', detail: data });
    db.orders[orderId] = { nama: req.nama, diamond: p.diamond, fame: p.fame || 0, harga: p.harga, status: 'pending' };
    simpan();
    res.json({ token: data.token, orderId });
  } catch (e) {
    res.status(502).json({ error: 'Gagal menghubungi Midtrans' });
  }
});

// Midtrans memanggil ini otomatis saat pembayaran berubah status
app.post('/api/midtrans/notifikasi', (req, res) => {
  const n = req.body || {};
  const tanda = crypto.createHash('sha512')
    .update(String(n.order_id) + String(n.status_code) + String(n.gross_amount) + MIDTRANS_SERVER_KEY)
    .digest('hex');
  if (tanda !== n.signature_key) return res.status(403).json({ error: 'Tanda tangan salah' });
  const o = db.orders[n.order_id];
  if (!o) return res.json({ ok: true });
  const lunas = n.transaction_status === 'settlement' ||
    (n.transaction_status === 'capture' && n.fraud_status === 'accept');
  if (lunas && o.status !== 'lunas') {
    o.status = 'lunas';
    const u = db.users[o.nama];
    if (u) {
      if (!u.save || typeof u.save !== 'object') u.save = {};
      u.save.gems = (Number(u.save.gems) || 0) + (o.diamond || 0);
      if (o.fame) u.save.elite = (Number(u.save.elite) || 0) + o.fame;
    }
    simpan();
  } else if (['expire','cancel','deny'].includes(n.transaction_status) && o.status === 'pending') {
    o.status = n.transaction_status;
    simpan();
  }
  res.json({ ok: true });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Server FAM jalan di port ' + PORT));
