// FAM World: game + akun + save + jam dunia + chat global
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const app = express();
app.use(express.json({ limit: '10mb' }));
app.use((req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.json({ ok: true });
  next();
});

const DIR = fs.existsSync('/data') ? '/data' : __dirname;
const FILE = path.join(DIR, 'fam-db.json');
let db = { users: {}, tokens: {}, chat: [] };
try { db = { ...db, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch (e) {}
let timer = null;
function simpan() {
  clearTimeout(timer);
  timer = setTimeout(() => { try { fs.writeFileSync(FILE, JSON.stringify(db)); } catch (e) { console.error(e); } }, 300);
}
const hash = (sandi, salt) => crypto.scryptSync(sandi, salt, 64).toString('hex');
const namaDariToken = (req) => db.tokens[(req.headers.authorization || '').trim()];

/* Jam dunia: 1 pekan nyata = 1 musim, 30 pertandingan, 5 per hari
   jam 00, 05, 10, 15, 20 WIB, Minggu libur. */
function dunia() {
  const now = new Date(Date.now() + 7 * 3600e3);
  const hari = now.getUTCDay();
  const jam = now.getUTCHours();
  const slot = [0, 5, 10, 15, 20].filter((h) => jam >= h).length;
  const hariMain = hari === 0 ? 6 : hari;
  const berikut = [0, 5, 10, 15, 20].find((h) => jam < h);
  return { musimPekan: Math.min(30, (hariMain - 1) * 5 + Math.max(slot, 1)),
           pertandinganHariIni: hari === 0 ? 0 : slot, libur: hari === 0,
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
  if (!req.body || !req.body.save) return res.status(400).json({ error: 'Save kosong' });
  db.users[nama].save = req.body.save; simpan();
  res.json({ ok: true });
});
app.get('/api/chat', (req, res) => {
  if (!namaDariToken(req)) return res.status(401).json({ error: 'Belum masuk' });
  res.json({ chat: db.chat.slice(-100) });
});
app.post('/api/chat', (req, res) => {
  const nama = namaDariToken(req);
  if (!nama) return res.status(401).json({ error: 'Belum masuk' });
  const teks = req.body && req.body.teks;
  if (!teks) return res.status(400).json({ error: 'Pesan kosong' });
  db.chat.push({ nama, teks: String(teks).slice(0, 300), at: Date.now() });
  db.chat = db.chat.slice(-500); simpan();
  res.json({ ok: true });
});

/* Save game: game memanggil POST /actions, di sini diterjemahkan
   ke save milik akun yang sedang masuk, jadi tiap pemain pisah. */
app.post('/actions', (req, res) => {
  const nama = namaDariToken(req);
  if (!nama) return res.status(401).json({ error: 'Belum masuk' });
  const { action, args } = req.body || {};
  if (action === 'records.list') {
    const save = db.users[nama].save;
    return res.json({ data: { records: save ? [{ id: 'main', value: { state: save }, updated_at: new Date().toISOString() }] : [] } });
  }
  if (action === 'records.create' || action === 'records.replace') {
    const state = args && args.value && args.value.state;
    if (!state) return res.status(400).json({ error: 'Save kosong' });
    db.users[nama].save = state; simpan();
    return res.json({ data: { id: 'main' } });
  }
  res.status(400).json({ error: 'Aksi tidak dikenal' });
});

/* Layar masuk beneran, disisipkan sebelum game jalan.
   Token disimpan di HP, dan ditempel ke setiap panggilan save. */
const SISIPAN = `<script>
(function(){
  var asli = window.fetch;
  window.fetch = function(url, opt){
    opt = opt || {};
    if (String(url).indexOf('actions') !== -1) {
      opt.headers = Object.assign({}, opt.headers, { Authorization: localStorage.getItem('fam_token') || '' });
    }
    return asli(url, opt);
  };
  if (localStorage.getItem('fam_token')) return;
  document.addEventListener('DOMContentLoaded', function(){
    var d = document.createElement('div');
    d.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#0b1220;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;font-family:sans-serif;padding:24px';
    d.innerHTML = '<div style="font-size:28px;font-weight:800">FAM World</div>'
      + '<input id="fam-nama" placeholder="Nama" style="width:100%;max-width:320px;padding:14px;border-radius:12px;border:0;font-size:16px">'
      + '<input id="fam-sandi" type="password" placeholder="Sandi" style="width:100%;max-width:320px;padding:14px;border-radius:12px;border:0;font-size:16px">'
      + '<div id="fam-err" style="color:#fca5a5;min-height:20px"></div>'
      + '<button id="fam-masuk" style="width:100%;max-width:320px;padding:14px;border-radius:12px;border:0;background:#16a34a;color:#fff;font-size:16px;font-weight:700">Masuk</button>'
      + '<button id="fam-daftar" style="width:100%;max-width:320px;padding:14px;border-radius:12px;border:0;background:#1f2937;color:#fff;font-size:16px;font-weight:700">Buat Akun</button>';
    document.body.appendChild(d);
    function kirim(jalur){
      var nama = document.getElementById('fam-nama').value.trim();
      var sandi = document.getElementById('fam-sandi').value;
      var err = document.getElementById('fam-err');
      if (!nama || !sandi) { err.textContent = 'Nama dan sandi wajib diisi'; return; }
      asli(jalur, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({nama:nama, sandi:sandi}) })
        .then(function(r){ return r.json().then(function(j){ return {ok:r.ok, j:j}; }); })
        .then(function(x){
          if (!x.ok || !x.j.token) { err.textContent = (x.j && x.j.error) || 'Gagal, coba lagi'; return; }
          localStorage.setItem('fam_token', x.j.token);
          localStorage.setItem('fam_nama', nama);
          location.reload();
        })
        .catch(function(){ err.textContent = 'Server tidak terjangkau'; });
    }
    document.getElementById('fam-masuk').onclick = function(){ kirim('/api/masuk'); };
    document.getElementById('fam-daftar').onclick = function(){ kirim('/api/daftar'); };
  });
})();
</script>`;

/* File game bisa terkompres (gzip/brotli), dibuka dulu di sini
   baru dikirim ke HP. File HTML biasa juga tetap jalan. */
function bacaGame() {
  const buf = fs.readFileSync(path.join(__dirname, 'index.html'));
  const teks = buf.toString('utf8');
  if (teks.includes('<html') || teks.includes('<!DOCTYPE') || teks.includes('<!doctype')) return teks;
  for (const cara of [zlib.gunzipSync, zlib.brotliDecompressSync, zlib.inflateSync, zlib.unzipSync]) {
    try {
      const hasil = cara(buf).toString('utf8');
      if (hasil.includes('<')) return hasil;
    } catch (e) {}
  }
  throw new Error('file game tidak bisa dibuka');
}

app.get('/', (req, res) => {
  try {
    let html = bacaGame();
    if (!html.includes('name="viewport"')) {
      html = html.replace('<head>', '<head><meta name="viewport" content="width=device-width, initial-scale=1">');
    }
    html = html.includes('</head>') ? html.replace('</head>', SISIPAN + '</head>') : SISIPAN + html;
    res.set('Content-Type', 'text/html; charset=utf-8').send(html);
  } catch (e) {
    res.status(500).send('index.html belum ada atau tidak bisa dibuka: ' + e.message);
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('FAM World jalan di port ' + PORT));
