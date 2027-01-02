// Server FAM sederhana: akun + simpan save di server
// Jalanin: npm install, lalu npm start
const express = require('express');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
app.use(express.json({ limit: '5mb' }));
// Izinkan game di Netlify memanggil server ini
app.use((req,res,next)=>{res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');if(req.method==='OPTIONS')return res.sendStatus(204);next();});
app.use(express.static('public')); // taruh file game HTML di folder public, nama index.html

// DATA_DIR: arahkan ke Volume Railway supaya data tidak hilang saat deploy ulang
const path = require('path');
const DATA_DIR = process.env.DATA_DIR || '.';
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) {}
const DB = path.join(DATA_DIR, 'data.json');
let db = { users: {} };
// File rusak = server berhenti, jangan diam-diam mulai dari kosong
if (fs.existsSync(DB)) db = JSON.parse(fs.readFileSync(DB, 'utf8'));
if (!db.users) db.users = {};
if (!db.orders) db.orders = {};
const simpan = () => { try { fs.writeFileSync(DB + '.tmp', JSON.stringify(db)); fs.renameSync(DB + '.tmp', DB); } catch (e) { console.error('GAGAL SIMPAN', e.message); } };
const tokenBaru = () => crypto.randomBytes(24).toString('hex');

// ===== SANDI (scrypt + garam). Hash lama SHA-256 otomatis diperbarui saat login =====
const hash = (s, garam = crypto.randomBytes(16).toString('hex')) => 's1$' + garam + '$' + crypto.scryptSync(String(s), garam, 32).toString('hex');
const sama = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
function cocokSandi(sandi, tersimpan) {
  if (String(tersimpan).startsWith('s1$')) return sama(hash(sandi, tersimpan.split('$')[1]), tersimpan);
  return sama(crypto.createHash('sha256').update(String(sandi)).digest('hex'), tersimpan);
}
const adaUser = n => Object.prototype.hasOwnProperty.call(db.users, n);

// ===== BATAS PERCOBAAN (anti tebak sandi) =====
app.set('trust proxy', 1);
const percobaan = new Map();
const batasi = (maks) => (req, res, next) => {
  const k = req.path + '|' + req.ip, now = Date.now();
  let c = percobaan.get(k);
  if (!c || now > c.sampai) percobaan.set(k, c = { n: 0, sampai: now + 15 * 60 * 1000 });
  if (++c.n > maks) return res.status(429).json({ error: 'Terlalu banyak percobaan, tunggu 15 menit', pesan: 'Terlalu banyak percobaan, tunggu 15 menit' });
  next();
};

// ===== SALDO SAH: angka dari HP tidak dipercaya mentah-mentah =====
const MODE_TESTER = process.env.MODE_TESTER === '1';           // 1 = Fame Pass/Premium dari HP masih diterima
const JATAH_HADIAH = Number(process.env.JATAH_HADIAH) || 0 // jatah Diamond lokal DITUTUP: Diamond hanya dari server;  // maks diamond hadiah dari dalam game per hari
const EXP_PER_HARI = Number(process.env.EXP_PER_HARI) || 1800; // maks tambahan exp manager per hari
const AWAL_GEMS = 50;
const angka = v => Math.max(0, Math.floor(Number(v) || 0));
const hariWib = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta'}).format(new Date());
function akun(u) {
  if (!u.sah) {
    const sv = u.save || {}; // akun lama: nilai yang ada sekarang dipakai sebagai titik awal
    u.sah = { gems: u.save ? angka(sv.gems ?? AWAL_GEMS) : AWAL_GEMS, elite: angka(sv.elite), premium: angka(sv.premiumUntil), coins: u.save ? angka(sv.coins ?? 1200000) : 1200000 };
    u.kredit = []; u.kreditNo = 0; u.kreditDilihat = 0;
  }
  return u;
}
// Catat pemberian dari server, supaya tidak tertimpa autosave HP yang belum tahu
function kredit(u, gems, elite = 0, premiumHari = 0, coins = 0) {
  akun(u);
  if (u.sah.coins === undefined) u.sah.coins = u.save ? angka(u.save.coins ?? 1200000) : 1200000;
  u.sah.gems += gems; u.sah.elite += elite;
  if (elite > 0) u.pernahFame = true; u.sah.coins = Math.max(0, u.sah.coins + coins);
  if (premiumHari) u.sah.premium = Math.max(Date.now(), u.sah.premium) + premiumHari * 86400000;
  u.kredit.push({ no: ++u.kreditNo, gems, elite, coins }); u.kredit = u.kredit.slice(-100);
  if (u.save) tempel(u, u.save);
}
function tempel(u, sv) { sv.gems = u.sah.gems; sv.elite = u.sah.elite; sv.premiumUntil = u.sah.premium; if (u.sah.coins === undefined) u.sah.coins = angka(sv.coins ?? 1200000); sv.coins = u.sah.coins; sv.kreditKe = u.kreditNo; }

// Penyesuaian pemilik dari /rahasia (coin/pemain): antre, diterapkan sekali,
// tidak tertimpa autosave HP yang belum tahu.
function terapkanSesuai(u, sv) {
  if (!Array.isArray(u.sesuai)) u.sesuai = [];
  const sudah = angka(sv.sesuaiKe);
  for (const a of u.sesuai.filter(x => x.no > sudah)) {
    if (a.coin) sv.coins = Math.max(0, angka(sv.coins) + a.coin);
    if (a.musim) { sv.season = 1; sv.week = 1; }
    if (a.hapus) for (const w of ['squad','academy','legends'])
      if (Array.isArray(sv[w])) sv[w] = sv[w].filter(p => !p || String(p.name||'').trim().toLowerCase() !== a.hapus);
    if (a.tambah && Array.isArray(sv.squad) && !sv.squad.some(p => p && p.id === a.tambah.id))
      sv.squad.push(a.tambah);
  }
  sv.sesuaiKe = Math.max(sudah, u.sesuaiNo || 0);
  return sv;
}
function masukPengumuman(sv) {
  if (!db.pengumuman || !sv || typeof sv !== 'object') return;
  if (!Array.isArray(sv.inbox)) sv.inbox = [];
  const id = 'pengumuman-' + db.pengumuman.waktu;
  if (!sv.inbox.some(m => m && m.id === id))
    sv.inbox.unshift({ id, title: '\u{1F4E2} Pengumuman', body: db.pengumuman.teks,
      label: 'Dari pemilik game', at: db.pengumuman.waktu, read: false });
}
// ===== Akun kembar: catat IP terakhir + perpindahan pemain antar akun =====
function catatPemain(namaAkun, sv) {
  if (!db.pemilikPemain) db.pemilikPemain = {};
  if (!Array.isArray(db.pindahPemain)) db.pindahPemain = [];
  for (const w of ['squad','academy','legends'])
    for (const p of (Array.isArray(sv[w]) ? sv[w] : [])) {
      if (!p || !p.id) continue;
      const lama = db.pemilikPemain[p.id];
      if (lama && lama !== namaAkun) {
        const ipSama = !!(db.users[lama] && db.users[namaAkun] &&
          db.users[lama].ipTerakhir && db.users[lama].ipTerakhir === db.users[namaAkun].ipTerakhir);
        db.pindahPemain.unshift({ pemain: p.name || p.id, rat: angka(p.rat),
          dari: lama, ke: namaAkun, waktu: Date.now(), ipSama });
        db.pindahPemain = db.pindahPemain.slice(0, 100);
      }
      db.pemilikPemain[p.id] = namaAkun;
    }
}
// Pemain hasil barter/lelang: dijaga server supaya tidak tertimpa autosave HP yang belum tahu
function pindahkan(uAsal, uTujuan, pemain) {
  const id = String(pemain.id);
  uAsal.keluar = uAsal.keluar || {}; uAsal.keluar[id] = 1;
  uAsal.masuk = (uAsal.masuk || []).filter(x => String(x.pemain.id) !== id);
  if (uTujuan.keluar) delete uTujuan.keluar[id];
  uTujuan.masukNo = (uTujuan.masukNo || 0) + 1;
  uTujuan.masuk = [...(uTujuan.masuk || []), { no: uTujuan.masukNo, pemain: { ...pemain, starter: false } }].slice(-100);
  // supaya rating pemain kiriman tidak dipotong validasi saat disimpan HP
  if (uTujuan.validasi && uTujuan.validasi.pemain)
    uTujuan.validasi.pemain[id] = { rat: angka(pemain.rat), pot: angka(pemain.pot), sejak: 0, ratDasar: angka(pemain.rat) };
}
function terapkanPindah(u, sv) {
  if (u.keluar) for (const w of ['squad','academy','legends'])
    if (Array.isArray(sv[w])) sv[w] = sv[w].filter(p => !p || !u.keluar[String(p.id)]);
  const sudah = angka(sv.masukKe);
  for (const m of (u.masuk || []))
    if (m.no > sudah && Array.isArray(sv.squad) && !['squad','academy','legends'].some(w => Array.isArray(sv[w]) && sv[w].some(p => p && String(p.id) === String(m.pemain.id))))
      sv.squad.push({ ...m.pemain });
}
// Hapus akun beserta jejaknya, supaya lelang/barter tidak error dan nama lama tidak mewarisi pembelian
function hapusAkun(nama) {
  delete db.users[nama];
  if (db.liga && db.liga.clubs) delete db.liga.clubs[nama];
  db.barter = (db.barter || []).filter(t => t.dari !== nama && t.ke !== nama);
  db.lelang = (db.lelang || []).filter(l => l.dari !== nama);
  for (const l of db.lelang) if (l.penawar === nama) { l.penawar = null; if (l.status === 'jalan') l.status = 'batal'; }
  for (const u of Object.values(db.users))
    for (const k of ['teman','mintaMasuk','mintaKeluar']) if (Array.isArray(u[k])) u[k] = u[k].filter(n => n !== nama);
  for (const [k, a] of Object.entries(db.asosiasi || {})) {
    a.anggota = (a.anggota || []).filter(n => n !== nama); if (a.ketua === nama) a.ketua = a.anggota[0] || null; if (a.wakil === nama) a.wakil = null;
    if (!a.anggota.length) delete db.asosiasi[k];
  }
  for (const o of Object.values(db.orders || {})) if (o.nama === nama) o.nama = '(dihapus)';
  db.chatGlobal = (db.chatGlobal || []).filter(m => m.akun !== nama);
  for (const [id, n] of Object.entries(db.pemilikPemain || {})) if (n === nama) delete db.pemilikPemain[id];
}
function terimaSave(u, sv) {
  akun(u);
  const dilihat = Math.min(u.kreditNo, Math.max(u.kreditDilihat, angka(sv.kreditKe)));
  const tunda = u.kredit.filter(k => k.no > dilihat);
  const tg = tunda.reduce((a, k) => a + k.gems, 0), te = tunda.reduce((a, k) => a + k.elite, 0), tc = tunda.reduce((a, k) => a + (k.coins || 0), 0);
  if (u.jatahHari !== hariWib()) { u.jatahHari = hariWib(); u.jatahPakai = 0; }
  const dasar = u.sah.gems - tg;
  const kirim = angka(sv.gems ?? dasar);
  const naik = Math.min(Math.max(0, kirim - dasar), Math.max(0, JATAH_HADIAH - u.jatahPakai) + angka(sv.__gemsGranted)); delete sv.__gemsGranted;
  u.jatahPakai += naik;
  u.sah.gems = Math.max(0, Math.min(kirim, dasar + naik) + tg);
  const elite = angka(sv.elite);
  u.sah.elite = MODE_TESTER ? elite + te : Math.max(0, Math.min(elite, u.sah.elite - te) + te);
  if (MODE_TESTER) u.sah.premium = Math.max(u.sah.premium, angka(sv.premiumUntil));
  u.kreditDilihat = dilihat;
  // kreditKe tetap angka milik HP sampai HP mengambil save terbaru
  terapkanSesuai(u, sv); terapkanPindah(u, sv); masukPengumuman(sv);
  { const terlihat = new Set();
    for (const w of ['squad','academy','legends'])
      if (Array.isArray(sv[w])) sv[w] = sv[w].filter(p => { if (!p || !p.id) return true;
        const id = String(p.id); if (terlihat.has(id)) return false; terlihat.add(id); return true; }); }
  if (u.sah.coins === undefined) u.sah.coins = angka(sv.coins ?? 1200000);
  u.sah.coins = Math.max(0, angka(sv.coins) + tc);
  u.save = { ...sv, gems: u.sah.gems, elite: u.sah.elite, premiumUntil: u.sah.premium, coins: u.sah.coins, kreditKe: dilihat };
}

// Daftar akun
app.post('/api/daftar', batasi(10), (req, res) => {
  const { nama, sandi } = req.body || {};
  if (!nama || !sandi) return res.status(400).json({ error: 'Nama dan kata sandi wajib diisi' });
  if (typeof nama !== 'string' || nama.length > 40 || nama in {} || /[<>]/.test(nama)) return res.status(400).json({ error: 'Nama tidak boleh dipakai' });
  if (adaUser(nama)) return res.status(400).json({ error: 'Nama sudah dipakai' });
  const token = tokenBaru();
  db.users[nama] = { sandi: hash(sandi), token, tokens: [token], save: null };
  simpan();
  res.json({ token });
});

app.get('/api/sehat', (req, res) => res.json({ ok: true, akun: Object.keys(db.users).length, ligaEra: db.ligaEra || 0 }));

// Masuk
app.post('/api/masuk', batasi(20), (req, res) => {
  const { nama, sandi } = req.body || {};
  const u = adaUser(nama) ? db.users[nama] : null;
  if (!u || !cocokSandi(sandi || '', u.sandi)) return res.status(401).json({ error: 'Nama atau kata sandi salah' });
  if (u.ban) return res.status(403).json({ error: 'Akun diblokir pemilik' });
  if (!u.sandi.startsWith('s1$')) u.sandi = hash(sandi);
  u.token = tokenBaru(); u.tokens = [...(Array.isArray(u.tokens) ? u.tokens : []), u.token].slice(-5); u.ipTerakhir = req.ip || '';
  simpan();
  res.json({ token: u.token });
});

function cekToken(req, res, next) {
  const token = req.headers.authorization;
  const nama = token ? Object.keys(db.users).find(n => db.users[n].token === token || (Array.isArray(db.users[n].tokens) && db.users[n].tokens.includes(token))) : null;
  if (!nama) return res.status(401).json({ error: 'Belum masuk' });
  if (db.users[nama].ban) return res.status(403).json({ error: 'Akun diblokir pemilik' });
  req.nama = nama;
  next();
}

// Ambil save dari server
app.get('/api/save', cekToken, (req, res) => {
  const u = akun(db.users[req.nama]);
  if (u.save) { tempel(u, u.save); u.save.masukKe = u.masukNo || 0; if (db.pengumuman) u.save.pengumumanPemilik = db.pengumuman; }
  res.json({ save: u.save });
});


// ===== MESIN KLUB SERVER: latihan, akademi, sponsor, fasilitas, misi,
// keuangan laga, jual pemain, staff, kontrak dihitung SERVER dari perubahan
// save. Angka coin/XP dari HP tidak dipercaya; HP cuma menampilkan. =====
const MESIN = {
  sponsor: {
    himbo:{bonus:1000000,weekly:180000,menang:20000,seri:8000,promosi:500000},
    sugapay:{bonus:500000,weekly:150000,menang:60000,seri:20000,promosi:750000},
    rva:{bonus:2500000,weekly:90000,menang:15000,seri:5000,promosi:2000000},
    nusantara:{bonus:300000,weekly:160000,menang:15000,seri:6000,promosi:600000,setia:true},
    garuda:{bonus:800000,weekly:230000,menang:5000,seri:2000,promosi:250000}
  },
  sponsorDiv: [2.6,2.25,1.95,1.68,1.45,1.22,1],
  fasilitas: {2:400000,3:800000,4:1400000,5:2200000,6:3400000,7:5000000,8:9000000,9:15000000,10:25000000},
  misi: { debut:25000,menang5:50000,menang15:120000,menang30:250000,clean5:60000,unbeaten5:75000,unbeaten10:180000,
    derby1:80000,derby3:200000,gol50:100000,fans75:60000,board75:60000,trofi1:200000,trofi3:400000,
    fasilitas12:80000,fasilitas22:220000,bintang80:100000,wonder:90000,sponsor:30000,legenda1:70000,musim2:150000,
    latihan:30000,taktik:20000,inbox:15000,pers:20000,energi:20000,fokus:25000,mood:30000,direksi:30000,hasil:40000 },
  misiMingguanSponsor: 25000,
  tv: [600000,450000,320000,220000,150000,100000,70000],
  kb: [null,{exp:7,pemulihan:20,intens:-15},{exp:14,pemulihan:21,intens:-15},{exp:21,pemulihan:22,intens:-14},
    {exp:28,pemulihan:23,intens:-14},{exp:35,pemulihan:24,intens:-13},{exp:42,pemulihan:25,intens:-13},
    {exp:49,pemulihan:26,intens:-12},{exp:56,pemulihan:27,intens:-12},{exp:63,pemulihan:28,intens:-11},
    {exp:70,pemulihan:29,intens:-11}],
  oV:[[14,.86],[15,.9],[16,.94],[17,.98],[18,1.02],[19,1.04],[20,1.06],[21,1.1],[22,1.15],[23,1.2],[24,1.27],[25,1.35],[26,1.44],[27,1.5],[28,1.56],[29,1.63],[30,1.72],[31,1.83],[32,1.95],[33,2.09],[34,2.24],[35,2.42],[38,3],[42,3.9]],
  aV:[[1,2],[2,1.78],[3,1.58],[4,1.42],[5,1.28],[6,1.16],[7,1.11],[8,1.08],[10,1.08],[12,1.04],[15,1],[18,.97],[20,.95],[25,.88],[30,.82],[35,.78],[45,.74]],
  pV:[[30,.97],[55,.97],[60,.99],[65,1.01],[70,1.04],[75,1.08],[80,1.15],[83,1.2],[85,1.25],[88,1.31],[90,1.36],[93,1.45],[96,1.56],[99,1.68]]
};
function mesinInterp(t,x){ if(x<=t[0][0])return t[0][1]; for(let i=1;i<t.length;i++) if(x<=t[i][0]){const[a,b]=t[i-1],[c,d]=t[i];return b+(d-b)*(x-a)/(c-a);} return t[t.length-1][1]; }
function mesinXpCost(p){ const age=Math.max(14,Math.min(45,Math.round(Number(p.age)||18)));
  const ups=Object.values(p.attrUp||{}).reduce((a,v)=>a+Math.max(0,Math.floor(Number(v)||0)),0);
  const gap=(Number(p.pot)||0)-((Number(p.rat)||0)+ups%4/4);
  if((Number(p.rat)||0)>=(Number(p.pot)||0)) return 0;
  return Math.max(1,Math.round(90*mesinInterp(MESIN.oV,age)*mesinInterp(MESIN.aV,Math.max(1,gap))*mesinInterp(MESIN.pV,Number(p.rat)||0))); }
const NAMA_INDO_A = ['Rizky','Fajar','Bagas','Dimas','Ilham','Raka','Galih','Yoga','Arif','Bayu','Fikri','Hendra'];
const NAMA_INDO_B = ['Pratama','Saputra','Nugroho','Hidayat','Ramadhan','Firmansyah','Setiawan','Prabowo','Utama','Wijaya','Kurniawan','Maulana'];
const NAMA_ASING_A = ['Lucas','Mateo','Luka','Enzo','Kai','Noah','Thiago','Marco','Felix','Jonas','Arda','Viktor','Diego','Bruno','Andre','Stefan'];
const NAMA_ASING_B = ['Moreira','Kovac','Silva','Rossi','Novak','Fischer','Almeida','Petrov','Costa','Weber','Santos','Lindqvist','Moretti','Horvat','Bakker','Vidal'];
function identitasServer(p) {
  // negara: 30% Indonesia (0), sisanya asing; nama mengikuti negara
  p.nat = Math.random() < 0.3 ? 0 : 1 + Math.floor(Math.random() * 15);
  const A_ = p.nat === 0 ? NAMA_INDO_A : NAMA_ASING_A;
  const B_ = p.nat === 0 ? NAMA_INDO_B : NAMA_ASING_B;
  p.name = A_[Math.floor(Math.random() * A_.length)] + ' ' + B_[Math.floor(Math.random() * B_.length)];
  const r = Math.random();
  p.pos = r < 0.12 ? 'GK' : r < 0.45 ? 'DF' : r < 0.78 ? 'MF' : 'FW';
  p.posDetail = { GK:'GK', DF:['CB','RB','LB'][Math.floor(Math.random()*3)],
    MF:['CDM','CM','CAM','RM','LM'][Math.floor(Math.random()*5)],
    FW:['ST','RW','LW','SS'][Math.floor(Math.random()*4)] }[p.pos];
  p.posAlt = [];
  return p;
}
function mesinKlub(lama, sv, u) {
  if (!lama || !lama.clubName || !u) return;
  const A = v => Number(v) || 0;
  let granted = 0;
  const musimNaik = A(sv.season) > A(lama.season);
  const lamaSquad = Array.isArray(lama.squad) ? lama.squad : [];
  const svSquad = Array.isArray(sv.squad) ? sv.squad : [];
  const lamaById = {}; lamaSquad.forEach(p => { if (p && p.id) lamaById[p.id] = p; });
  const svIds = new Set(svSquad.map(p => p && p.id));

  // --- Latihan: sesi baru dihitung server (XP, naik rating, stamina) ---
  const trL = lama.training || {}, trB = sv.training || {};
  const sesiL = trL.dayKey === trB.dayKey ? A(trL.sesi) : 0;
  const dipilihBaru = (Array.isArray(trB.dipilih) ? trB.dipilih : []).slice(sesiL);
  if (dipilihBaru.length && trB.dayKey) {
    const kb = MESIN.kb[Math.max(1, Math.min(10, A((lama.facilities||{}).training) || 1))];
    const base = { pemulihan:5, normal:12, intens:20 };
    for (const intensitas of dipilihBaru.slice(0, 2)) {
      if (!base[intensitas]) continue;
      for (const p of svSquad) {
        const lp = lamaById[p && p.id]; if (!lp || A(lp.inj) > 0) continue;
        if (intensitas !== 'normal') p.stam = Math.max(0, Math.min(100, A(lp.stam) + kb[intensitas]));
        if (A(lp.rat) >= A(lp.pot)) { p.xp = 0; continue; }
        let gain = Math.max(1, Math.round(base[intensitas] * (1 + kb.exp/100) *
          (A(lp.age) <= 21 ? 1.3 : A(lp.age) <= 25 ? 1 : A(lp.age) <= 29 ? .7 : .4) *
          ((A(lp.pot)-A(lp.rat)) > 15 ? 1.2 : (A(lp.pot)-A(lp.rat)) >= 6 ? 1 : .7)));
        if (A(lp.stam) < 30) gain = Math.max(1, Math.round(gain/2));
        if ((A(sv.country) === 7 || A(sv.country) === 10) && A(lp.age) <= 23) gain = Math.max(1, Math.round(gain*1.3));
        if (A(sv.expBoostUntil) > Date.now()) gain *= 2;
        let xp = A(lp.xp) + gain, rat = A(lp.rat);
        const cost = mesinXpCost(lp);
        if (cost > 0 && xp >= cost && rat < A(lp.pot)) { xp -= cost; rat += 1; }
        p.xp = rat >= A(lp.pot) ? 0 : xp; p.rat = rat;
      }
    }
  }

  // --- Keuangan laga: pekan hasil baru, tiket/sponsor/TV/gaji dari server ---
  const resL = lama.res || {}, resB = sv.res || {};
  const pekanBaru = musimNaik ? [] : Object.keys(resB).filter(k => !resL[k]);
  for (const k of pekanBaru.slice(0, 3)) {
    const stadium = Math.max(1, Math.min(10, A((lama.facilities||{}).stadium) || 1));
    const div = Math.max(0, A(lama.div));
    const tiketMaks = Math.round((6000 + stadium*2500) * .95 * (34 - div*3) / 1000) * 1000;
    const tiketKlien = Math.max(0, A((sv.fin||{}).ticket) - A((lama.fin||{}).ticket));
    const sp = MESIN.sponsor[lama.sponsor];
    const faktorDiv = MESIN.sponsorDiv[Math.min(6, div)];
    let sponsorPay = sp ? Math.round(sp.weekly * faktorDiv) : 0;
    if (sp && sp.setia && u.sponsorSejak && u.sponsorSejak.id === lama.sponsor) {
      const musimSetia = Math.max(0, A(lama.season) - A(u.sponsorSejak.season));
      sponsorPay = Math.round(sponsorPay * (1 + Math.min(0.3, musimSetia * 0.05)));
    }
    const rHasil = resB[k] || {};
    if (sp && A(rHasil.gf) > A(rHasil.ga)) sponsorPay += Math.round(sp.menang * faktorDiv);
    else if (sp && rHasil.gf !== undefined && A(rHasil.gf) === A(rHasil.ga)) sponsorPay += Math.round(sp.seri * faktorDiv);
    if (A(lama.country) === 0 || A(lama.country) === 13) sponsorPay = Math.round(sponsorPay * 1.35);
    const tv = (A(lama.country) === 2 || A(lama.country) === 12) ? MESIN.tv[Math.min(6, div)] : 0;
    const gaji = lamaSquad.filter(p => p && !p.loanOut).reduce((a,p) => a + A(p.wage), 0);
    granted += Math.min(tiketKlien, tiketMaks) + sponsorPay + tv - gaji;
    // XP laga: starter maks +40, dihitung server dari hasil
    const r = resB[k] || {}; const menang = A(r.gf) > A(r.ga);
    for (const p of svSquad) { const lp = lamaById[p && p.id];
      if (lp && lp.starter && A(lp.inj) === 0 && A(lp.rat) < A(lp.pot) && !dipilihBaru.length) {
        let xp = A(lp.xp) + (menang ? 34 : A(r.gf) === A(r.ga) ? 26 : 20), rat = A(lp.rat);
        const cost = mesinXpCost(lp);
        if (cost > 0 && xp >= cost && rat < A(lp.pot)) { xp -= cost; rat += 1; }
        p.xp = rat >= A(lp.pot) ? 0 : xp; p.rat = rat;
      } }
  }

  // --- Sponsor baru: bonus tanda tangan dari tabel server ---
  if (sv.sponsor && !lama.sponsor && MESIN.sponsor[sv.sponsor]) {
    let bonus = MESIN.sponsor[sv.sponsor].bonus;
    if (A(sv.country) === 0 || A(sv.country) === 13) bonus = Math.round(bonus * 1.35);
    granted += bonus;
    u.sponsorSejak = { id: sv.sponsor, season: A(sv.season) };
  }
  if (sv.sponsor && MESIN.sponsor[sv.sponsor] && (!u.sponsorSejak || u.sponsorSejak.id !== sv.sponsor))
    u.sponsorSejak = { id: sv.sponsor, season: A(sv.season) };
  // --- Bonus promosi sponsor: naik divisi saat musim berganti ---
  if (musimNaik && A(sv.div) < A(lama.div) && MESIN.sponsor[lama.sponsor]) {
    let bonusPromosi = Math.round(MESIN.sponsor[lama.sponsor].promosi *
      MESIN.sponsorDiv[Math.min(6, Math.max(0, A(sv.div)))]);
    if (A(lama.country) === 0 || A(lama.country) === 13) bonusPromosi = Math.round(bonusPromosi * 1.35);
    granted += bonusPromosi;
  }

  // --- Misi & pencapaian: klaim baru dibayar tabel server, sekali ---
  const maxL = lama.max || {}, maxB = sv.max || {};
  for (const grup of ['claimed','daily','weekly']) {
    const lamaKeys = new Set(Object.keys(maxL[grup] || {}));
    for (const key of Object.keys(maxB[grup] || {})) {
      if (lamaKeys.has(key)) continue;
      const id = key.includes('|') ? key.split('|').pop() : key;
      granted += (grup === 'weekly' && id === 'sponsor') ? MESIN.misiMingguanSponsor : (MESIN.misi[id] || 0);
    }
  }

  // --- Pemain keluar: jual cepat/tawaran langsung/lelang lokal dibayar
  // server maks 90% nilai pasar pemain yang benar-benar hilang dari skuad.
  // Pemain masuk pinjaman keluar: fee maks 15% nilai. ---
  const finTransferDiff = Math.max(0, A((sv.fin||{}).transfer) - A((lama.fin||{}).transfer));
  if (finTransferDiff > 0 || (Array.isArray(sv.fameClaims) && sv.fameClaims.length !== (Array.isArray(lama.fameClaims) ? lama.fameClaims.length : 0))) {
    let plafon = 0;
    for (const p of lamaSquad) {
      if (!p || !p.id) continue;
      if (!svIds.has(p.id)) {
        const offer = (Array.isArray(lama.directOffers) ? lama.directOffers : [])
          .find(o => o && o.dir === 'masuk' && o.playerId === p.id && o.status === 'open');
        if (offer) { const amt = Math.min(A(offer.amount), A(offer.npcCap) || A(offer.amount), A(p.val) * 1.25);
          plafon += Math.round(amt * .95) + (A(lama.country) === 6 ? Math.round(amt * .1) : 0); }
        else { const listing = (Array.isArray(lama.own) ? lama.own : []).find(o => o && o.playerId === p.id);
          if (listing && (A(listing.bid) > 0 || A(listing.buyNow) > 0)) {
            const amt = Math.min(Math.max(A(listing.bid), 0) || A(listing.buyNow), A(p.val) * 1.25);
            plafon += Math.round(amt * .95) + (A(lama.country) === 6 ? Math.round(amt * .1) : 0);
          } else plafon += A(p.val) * .9; }
      }
      else { const np = svSquad.find(x => x && x.id === p.id);
        if (np && np.loanOut && !p.loanOut) plafon += A(p.val) * .15; }
    }
    const FAME = { f1:[50000,0],p1:[0,5],f2:[0,2],p2:[250000,0],f3:[0,0],p3:[300000,0],f4:[100000,0],p4:[0,5],
      f5:[0,3],p5:[500000,0],f6:[150000,0],p6:[0,0],f7:[0,0],p7:[0,0],f8:[0,3],p8:[750000,0],f9:[250000,0],p9:[0,0],f10:[0,5],p10:[0,30] };
    const fameLama = new Set(Array.isArray(lama.fameClaims) ? lama.fameClaims : []);
    for (const k of (Array.isArray(sv.fameClaims) ? sv.fameClaims : [])) {
      if (fameLama.has(k) || !FAME[k]) continue;
      if (k[0] === 'p' && !(A(lama.elite) > 0)) continue;
      plafon += FAME[k][0]; sv.__gemsGranted = A(sv.__gemsGranted) + FAME[k][1];
    }
    if (musimNaik) plafon += 3500000; // hadiah Fame Pass awal musim
    granted += Math.min(finTransferDiff, plafon);
  }
  // Hadiah akhir musim (prize) hanya saat musim berganti, plafon server
  if (musimNaik) granted += Math.min(Math.max(0, A((sv.fin||{}).prize) - A((lama.fin||{}).prize)), 25000000);

  // --- Fasilitas naik: biaya tabel server, kekurangan potong paksa ---
  let biayaFasilitas = 0;
  for (const k of ['stadium','training','academy','medical']) {
    const lvL = A((lama.facilities||{})[k]) || 1, lvB = A((sv.facilities||{})[k]) || lvL;
    if (lvB > lvL) biayaFasilitas += MESIN.fasilitas[Math.min(10, lvB)] || 0;
  }

  // --- Akademi: 2 pemain muda dilahirkan SERVER saat musim berganti.
  // Pemain akademi buatan HP dibuang; yang lama dipertahankan. ---
  if (Array.isArray(sv.academy)) {
    const lamaAk = Array.isArray(lama.academy) ? lama.academy : [];
    const lamaAkIds = new Set(lamaAk.map(p => p && p.id));
    sv.academy = sv.academy.filter(p => p && lamaAkIds.has(p.id));
    if (musimNaik) {
      const lv = Math.max(1, Math.min(10, A((lama.facilities||{}).academy) || 1));
      const stafAk = lama.staffLevel && lama.staff && lama.staff.academy ? A(lama.staffLevel.academy) : -1;
      for (let n = 0; n < 2; n++) {
        const basis = Math.round(54 + lv * 1.6 + (stafAk >= 0 ? stafAk + 1 : 0));
        const p = { id: 'ac-srv-' + A(sv.season) + '-' + n + '-' + Math.floor(Math.random()*99999),
          rat: Math.max(40, Math.min(65, basis + Math.floor(Math.random()*9) - 4)),
          age: 16 + Math.floor(Math.random()*3), stam: 100, morale: 70, contract: 3,
          inj: 0, injSev: 0, susp: 0, yellows: 0, wait: 0, starter: false,
          stats: { goals:0, assists:0, apps:0 }, joinedSeason: A(sv.season), joinedWeek: 1 };
        p.pot = Math.min(96, p.rat + 8 + Math.floor(Math.random()*18));
        identitasServer(p);
        p.val = Math.round(Math.pow(Math.max(1, p.rat - 35), 2) * 220);
        p.wage = Math.max(500, Math.round(p.val * 0.004));
        sv.academy.push(p);
      }
    }
  }

  // --- Agen bebas siluman: pemain baru bertanda agen bebas yang tidak
  // lewat endpoint rekrut server dibuang (rekrut resmi sudah ada di save lama) ---
  if (Array.isArray(sv.squad)) {
    const pilihanId = u.pilihanAwal && u.pilihanAwal.id;
    sv.squad = sv.squad.filter(p => {
      if (!p || lamaById[p.id]) return true;
      if ((p.freeAgentFrom || p.freeAgentCountry !== undefined) && p.id !== pilihanId &&
          !(Array.isArray(u.agenBebasDiambil) && u.agenBebasDiambil.includes(String(p.id)))) return false;
      return true;
    });
  }

  // --- Umur, moral, kontrak: tidak bisa diubah bebas dari HP ---
  for (const p of svSquad) {
    const lp = lamaById[p && p.id]; if (!lp) continue;
    if ('age' in p) p.age = musimNaik ? Math.min(45, A(lp.age) + 1) : A(lp.age);
    if ('morale' in p) p.morale = Math.max(A(lp.morale) - 15, Math.min(A(lp.morale) + 15, A(p.morale)));
    if ('contract' in p) p.contract = Math.max(0, Math.min(5, A(lp.contract) + 5, A(p.contract)));
    // Negosiasi kontrak: gaji tidak bisa diturunkan dari HP, perpanjangan
    // hanya sah kalau gaji naik minimal 2% (permintaan agen sekitar gaji
    // lama x1,0-1,4), naik gaji sekali nego maks 2x.
    if ('wage' in p) p.wage = Math.max(A(lp.wage), Math.min(A(p.wage), A(lp.wage) * 2));
    if (A(p.contract) > A(lp.contract) && A(p.wage) < A(lp.wage) * 1.02)
      p.contract = A(lp.contract);
    if (A(p.contract) > A(lp.contract) + 4) p.contract = A(lp.contract) + 4;
    // Kunci negosiasi hanya boleh pekan ini atau dibuka lagi.
    if (p.negLockKey !== lp.negLockKey && p.negLockKey !== null &&
        p.negLockKey !== (A(sv.season) + '-' + A(sv.week))) p.negLockKey = lp.negLockKey || null;
    if (!dipilihBaru.length && !pekanBaru.length && 'xp' in p)
      p.xp = Math.min(A(p.xp), A(lp.xp) + 5);
  }

  // --- Staff: maks 2 per posisi (4 kalau Premium), selebihnya dibuang ---
  const premium = A(sv.premiumUntil) > Date.now();
  if (!premium) { sv.staff3 = null; sv.staff4 = null; }
  const STAFF_LEVEL = ['Pemula','Senior','Profesional','Elite','Legend'];
  const STAFF_COST = [50000,200000,600000,2500000,5000000];
  const STAFF_GAJI = [5000,20000,60000,250000,500000];
  for (const R of ['academy','fitness','psikolog','medical']) {
    let isi = 0, legendDipakai = false;
    for (const wadah of ['staff','staff2','staff3','staff4']) {
      const st = sv[wadah] && sv[wadah][R];
      if (!st) continue;
      // kandidat staff katalog tetap: level/biaya/gaji dipaksa tabel server
      let lv = Math.floor(A(st.levelIdx));
      if (!(lv >= 0 && lv <= 4)) lv = Math.max(0, STAFF_LEVEL.indexOf(st.level));
      if (lv === 4 && legendDipakai) { sv[wadah][R] = null; continue; }
      if (lv === 4) legendDipakai = true;
      st.levelIdx = lv; st.level = STAFF_LEVEL[lv];
      st.cost = STAFF_COST[lv]; st.gaji = STAFF_GAJI[lv]; st.role = R;
      isi++; if (isi > (premium ? 4 : 2)) sv[wadah][R] = null;
    }
  }

  // --- Tawaran langsung NPC: tawaran baru divalidasi server (80-95% nilai
  // pasar, batas nego maks 125%, maks 2 tawaran masuk terbuka). Negosiasi
  // tidak bisa melewati batas yang tercatat di server. ---
  if (Array.isArray(sv.directOffers)) {
    const lamaOffer = {}; (Array.isArray(lama.directOffers) ? lama.directOffers : [])
      .forEach(o => { if (o && o.id) lamaOffer[o.id] = o; });
    let masukTerbuka = 0;
    sv.directOffers = sv.directOffers.filter(o => {
      if (!o || typeof o !== 'object') return false;
      const lp = lamaById[o.playerId];
      if (o.dir === 'masuk') {
        if (!lp) return false;
        if (!lamaOffer[o.id]) {
          o.amount = Math.max(Math.round(A(lp.val) * .8), Math.min(Math.round(A(lp.val) * .95), A(o.amount)));
          o.npcCap = Math.min(A(lp.val) * 1.25, Math.max(o.amount, A(o.npcCap)));
        } else {
          o.npcCap = A(lamaOffer[o.id].npcCap) || o.npcCap;
          o.amount = Math.min(A(o.amount), A(o.npcCap) || A(o.amount));
        }
        if (o.status === 'open') { masukTerbuka++; if (masukTerbuka > 2) return false; }
      }
      return true;
    });
  }

  // --- Tim B: XP laga dihitung server, beku total tanpa Premium.
  // Pemain Tim B baru dari roster lokal dibatasi rating/potensi/umur. ---
  {
    const premiumAktif = A(sv.premiumUntil) > Date.now();
    if (!premiumAktif && lama.teamBClub) sv.teamBClub = lama.teamBClub;
    for (const p of svSquad) {
      if (!p || !p.teamB) continue;
      const lp = lamaById[p.id];
      if (!lp) { p.rat = 45 + Math.floor(Math.random() * 21);
        p.pot = Math.min(85, p.rat + 5 + Math.floor(Math.random() * 16));
        p.age = 17 + Math.floor(Math.random() * 6);
        identitasServer(p); continue; }
      if (!premiumAktif) { p.xp = A(lp.xp); p.rat = A(lp.rat); p.stam = A(lp.stam); continue; }
      if (pekanBaru.length && lp.starter && A(lp.inj) === 0 && A(lp.rat) < A(lp.pot)) {
        const r = resB[pekanBaru[0]] || {};
        let gain = A(r.gf) > A(r.ga) ? 34 : A(r.gf) === A(r.ga) ? 26 : 20;
        if (A(lp.age) <= 23) gain = Math.round(gain * 1.25);
        let xp = A(lp.xp) + gain, rat = A(lp.rat);
        const cost = mesinXpCost(lp);
        if (cost > 0 && xp >= cost && rat < A(lp.pot)) { xp -= cost; rat += 1; }
        p.xp = rat >= A(lp.pot) ? 0 : xp; p.rat = rat;
      }
    }
  }

  // --- Lelang pemain sendiri: tawaran NPC divalidasi server. Bid tidak
  // bisa melewati beli-langsung / 125% nilai pasar, naiknya bertahap dan
  // hanya setelah jadwal bid berikutnya yang tercatat di server. ---
  if (Array.isArray(sv.own)) {
    const lamaOwn = {}; (Array.isArray(lama.own) ? lama.own : []).forEach(o => { if (o && o.id) lamaOwn[o.id] = o; });
    sv.own = sv.own.filter(o => {
      if (!o || typeof o !== 'object') return false;
      const lp = lamaById[o.playerId]; if (!lp) return false;
      const lo = lamaOwn[o.id];
      if (!lo) { o.bid = 0; o.leaderClub = null; o.history = [];
        o.startPrice = Math.max(1000, A(o.startPrice));
        if (o.buyNow) o.buyNow = Math.max(o.startPrice, A(o.buyNow));
        o.nextBidAt = Date.now() + 25000; return true; }
      o.startPrice = A(lo.startPrice); o.buyNow = lo.buyNow || null;
      const cap = Math.min(o.buyNow || Infinity, A(lp.val) * 1.25);
      if (A(o.bid) > A(lo.bid)) {
        const step = Math.max(1000, Math.round(A(lp.val) * .025));
        const bolehNaik = !lo.nextBidAt || Date.now() >= A(lo.nextBidAt);
        o.bid = bolehNaik ? Math.min(A(o.bid), cap, (A(lo.bid) || o.startPrice) + step * 4) : A(lo.bid);
        if (o.bid <= A(lo.bid)) { o.bid = A(lo.bid); o.leaderClub = lo.leaderClub || null; }
        o.nextBidAt = Date.now() + Math.max(45000, Math.min(21600000, (A(o.realSec) || 300) * 100));
      } else { o.bid = Math.min(A(o.bid), cap); }
      return true;
    });
  }

  // --- Kejadian laga: cedera, kartu, moral, suporter, direksi di-roll
  // SERVER saat hasil pekan baru masuk. Tampilan animasi di HP bisa beda
  // tipis, hasil akhir yang berlaku yang ini. ---
  if (pekanBaru.length) {
    const r = resB[pekanBaru[0]] || {};
    const hasil = A(r.gf) > A(r.ga) ? 1 : A(r.gf) === A(r.ga) ? 0 : -1;
    const medis = Math.max(1, Math.min(10, A((lama.facilities||{}).medical) || 1));
    const starter = svSquad.filter(p => { const lp = lamaById[p && p.id];
      return lp && lp.starter && !lp.teamB && A(lp.inj) === 0; });
    for (const p of svSquad) {
      const lp = lamaById[p && p.id]; if (!lp || lp.teamB) continue;
      if ('morale' in p) p.morale = Math.max(20, Math.min(99,
        A(lp.morale) + (lp.starter ? (hasil === 1 ? 3 : hasil === 0 ? 1 : -3) : -1)));
      p.susp = A(lp.susp); p.yellows = A(lp.yellows);
      if (A(lp.inj) === 0 && A(p.inj) > 0 && !starter.includes(p)) { p.inj = 0; p.injSev = 0; p.injUntil = 0; }
    }
    // cedera: maks 1 pemain per laga
    const calon = starter.filter(p => Math.random() <
      Math.max(.005, .04 + (A(lamaById[p.id].stam) < 50 ? .04 : 0) - medis * .003));
    if (calon.length) {
      const p = calon[Math.floor(Math.random() * calon.length)];
      const roll = Math.random();
      const sev = roll < .6 ? 1 : roll < .9 ? 2 : 3;
      let pekan = sev === 1 ? 1 : sev === 2 ? 2 + Math.floor(Math.random()*2) : 4 + Math.floor(Math.random()*3);
      if (medis >= 7) pekan = Math.max(1, pekan - 1);
      p.inj = pekan; p.injSev = sev;
      p.injUntil = Date.now() + (sev >= 3 ? 5*24 : sev === 2 ? 2*24 : 6) * 3600000;
      if (sev >= 3) p.injSevere = A(lamaById[p.id].injSevere) + 1;
      p.morale = Math.max(20, A(p.morale) - 6);
    }
    // kartu: kuning 18%, merah langsung 3%
    if (starter.length && Math.random() < .18) {
      const p = starter[Math.floor(Math.random() * starter.length)];
      p.yellows = A(p.yellows) + 1;
      if (p.yellows >= 5) { p.susp = Math.max(A(p.susp), 1); p.yellows = 0; p.suspReason = 'kuning'; }
    }
    if (starter.length && Math.random() < .03) {
      const p = starter[Math.floor(Math.random() * starter.length)];
      p.susp = Math.max(A(p.susp), 1); p.suspReason = 'merah';
    }
    if (sv.life && typeof sv.life === 'object') {
      const lifeL = (lama.life && typeof lama.life === 'object') ? lama.life : {};
      sv.life.fans = Math.max(0, Math.min(100, A(lifeL.fans ?? 62) + (hasil === 1 ? 4 : hasil === 0 ? 1 : -4)));
      sv.life.board = Math.max(0, Math.min(100, A(lifeL.board ?? 58) + (hasil === 1 ? 3 : hasil === 0 ? 0 : -3)));
    }
  }

  // --- Transisi musim: kontrak berkurang 1, kontrak habis pergi gratis,
  // pensiun jadi legenda di-roll SERVER (umur 35+ peluang naik, GOAT 38+).
  // Perpanjangan di jeda musim tetap sah kalau gaji naik. ---
  if (musimNaik && Array.isArray(sv.squad)) {
    if (!Array.isArray(sv.legends)) sv.legends = [];
    const lamaLegends = Array.isArray(lama.legends) ? lama.legends : [];
    // legenda baru dari HP hanya sah kalau pemainnya memang dari skuad lama
    // dan umurnya masuk syarat pensiun; ratingnya dari data server.
    sv.legends = sv.legends.filter(lg => {
      if (!lg || lamaLegends.some(x => x && x.name === lg.name && A(x.season) === A(lg.season))) return !!lg;
      const lp = lamaSquad.find(p => p && p.name === lg.name);
      if (!lp) return false;
      const umurBaru = A(lp.age) + 1;
      if (!(umurBaru >= 35 || (A(lp.pot) >= 98 && umurBaru >= 38))) return false;
      lg.rat = A(lp.rat); lg.pot = A(lp.pot); lg.age = umurBaru; lg.season = A(lama.season);
      return true;
    }).slice(0, 50);
    sv.squad = sv.squad.filter(p => {
      const lp = lamaById[p && p.id];
      if (!lp || lp.loan || lp.teamB) return true;
      // kontrak musim baru = kontrak lama - 1, kecuali nego gaji naik
      const negoSah = A(p.wage) >= A(lp.wage) * 1.02;
      if (!negoSah) p.contract = A(lp.contract) - 1;
      if (A(p.contract) <= 0) return false; // pergi gratis
      const umurBaru = A(lp.age) + 1;
      const peluang = A(lp.pot) >= 98
        ? (umurBaru >= 38 ? Math.min(.9, (umurBaru - 37) * .25) : 0)
        : (umurBaru >= 35 ? Math.min(.95, (umurBaru - 34) * .24) : 0);
      if (peluang > 0 && Math.random() < peluang) {
        if (!sv.legends.some(x => x && x.name === lp.name && A(x.season) === A(lama.season)))
          sv.legends.unshift({ name: lp.name, pos: lp.pos, rat: A(lp.rat), pot: A(lp.pot),
            age: umurBaru, nat: A(lp.nat), season: A(lama.season), role: null,
            skin: lp.skin, hair: lp.hair, hairC: lp.hairC, face: lp.face });
        return false;
      }
      p.stam = 100;
      if ('morale' in p) p.morale = Math.max(55, Math.min(85, A(p.morale)));
      p.inj = Math.max(0, A(lp.inj) - 4);
      if (p.inj === 0) { p.injSev = 0; p.injUntil = 0; }
      p.yellows = 0; p.susp = 0;
      return true;
    });
  }

  // Lelang GOAT: state di save tidak dipercaya, yang berlaku server.
  if (sv.goatEvent && typeof sv.goatEvent === 'object' && sv.goatEvent.stage !== 'idle')
    sv.goatEvent = { stage: 'idle', lastSeason: A(sv.goatEvent.lastSeason) };
  if (Array.isArray(sv.squad)) sv.squad = sv.squad.filter(p => {
    if (!p || lamaById[p.id]) return true;
    if ((p.goatEvent || p.goatCand) && A(p.pot) >= 98)
      return (u.goatMenang || []).includes(String(p.originId || p.id));
    return true;
  });

  // --- TIMPA TOTAL: hitungan HP tidak dipakai. Semua nilai turunan
  // dihitung ulang / dikunci dari data server di sini. ---
  {
    // identitas klub permanen dari server
    sv.clubName = lama.clubName; sv.manager = lama.manager;
    sv.country = lama.country; sv.div = lama.div;
    // musim/pekan tidak bisa loncat dari HP
    if (musimNaik) { sv.season = A(lama.season) + 1; sv.week = 1; }
    else {
      sv.season = A(lama.season);
      sv.week = Math.max(A(lama.week), Math.min(A(lama.week) + 1, A(sv.week) || A(lama.week)));
    }
    // nilai pasar & gaji dihitung ulang rumus server
    const nilaiServer = p => {
      const rat = A(p.rat), age = A(p.age) || 20, pot = A(p.pot);
      const u_ = age <= 18 ? .45 : age <= 21 ? .38 : age <= 24 ? .25 : age <= 29 ? .1 : .03;
      const H = Math.max(33, Math.min(99, rat + Math.max(0, pot - rat) * u_));
      let z = 14000 * Math.pow(1.148, H - 33);
      if (age <= 21) z *= 1.15; else if (age <= 25) z *= 1.05;
      else if (age >= 33) z *= .5; else if (age >= 30) z *= .72;
      return Math.round(Math.min(z, 65000000) / 1000) * 1000;
    };
    const adaPekanBaru = typeof pekanBaru !== 'undefined' && pekanBaru.length > 0;
    for (const wadah of ['squad','academy']) {
      if (!Array.isArray(sv[wadah])) continue;
      for (const p of sv[wadah]) {
        if (!p) continue;
        p.val = nilaiServer(p);
        const lp = lamaById[p.id] ||
          (Array.isArray(lama.academy) ? lama.academy.find(x => x && x.id === p.id) : null);
        const gajiRumus = Math.max(500, Math.round(p.val * .0035 / 500) * 500);
        // gaji hasil nego sah (naik dari lama) dipertahankan, inflasi HP dipotong
        p.wage = lp ? Math.max(gajiRumus, Math.min(A(p.wage) || gajiRumus, A(lp.wage) * 1.5)) : gajiRumus;
        // statistik laga: tanpa pekan hasil baru, kembali ke data server;
        // ganti musim statistik direset server
        if (lp && musimNaik) {
          p.apps = 0; p.goals = 0; p.assists = 0; p.yellows = 0;
          if (p.stats) p.stats = { apps:0, goals:0, assists:0, ratingSum:0, ratingCount:0, yellows:0, reds:0 };
        } else if (lp && !adaPekanBaru) {
          for (const k of ['apps','goals','assists','clubApps'])
            if (k in lp) p[k] = A(lp[k]);
          if (lp.stats) p.stats = JSON.parse(JSON.stringify(lp.stats));
        }
        if (lp) { p.joinedSeason = lp.joinedSeason; p.joinedWeek = lp.joinedWeek; }
      }
    }
    // starter maks 11
    let jmlStarter = 0;
    for (const p of (Array.isArray(sv.squad) ? sv.squad : [])) {
      if (p && p.starter && !p.teamB) { jmlStarter++; if (jmlStarter > 11) p.starter = false; }
    }
    // suporter/direksi: perubahan dibatasi, kejadian laga sudah di-roll di atas
    if (sv.life && lama.life) {
      for (const k of ['fans','board'])
        sv.life[k] = Math.max(0, Math.min(100,
          Math.max(A(lama.life[k]) - 6, Math.min(A(lama.life[k]) + 6, A(sv.life[k])))));
    }
    // item EXP x2 tidak bisa bertambah dari HP (kecuali jatah Fame Pass)
    if ('expBoostItems' in sv)
      sv.expBoostItems = Math.max(0, Math.min(A(sv.expBoostItems),
        A(lama.expBoostItems) + (A(lama.elite) > 0 ? 1 : 0)));
    // level manager dari catatan server
    if (u.levelManager && u.levelManager.level) sv.managerLevel = u.levelManager.level;
    else if ('managerLevel' in sv)
      sv.managerLevel = Math.max(1, Math.min(100, A(lama.managerLevel) + 1, A(sv.managerLevel) || 1));
    // formasi whitelist, taktik disaring
    const FORMASI = ['4-3-3','4-4-2','3-5-2','4-2-3-1','3-4-3','5-3-2','4-1-4-1','4-3-1-2','3-4-1-2','5-4-1','4-4-1-1','4-2-2-2','3-1-4-2','3-4-2-1','5-2-1-2'];
    if (sv.formation && !FORMASI.includes(sv.formation)) sv.formation = lama.formation || '4-3-3';
    if (sv.tactics && typeof sv.tactics === 'object') {
      const t = {};
      for (const [k, v] of Object.entries(sv.tactics).slice(0, 20))
        if (typeof v === 'string') t[k] = v.slice(0, 30);
        else if (typeof v === 'number') t[k] = Math.max(0, Math.min(100, v));
        else if (typeof v === 'boolean') t[k] = v;
      sv.tactics = t;
    }
    // fasilitas tidak bisa turun dari HP
    if (sv.facilities && lama.facilities)
      for (const k of ['stadium','training','academy','medical'])
        sv.facilities[k] = Math.max(A(lama.facilities[k]) || 1, A(sv.facilities[k]) || 1);
    // tawaran langsung: jumlah & harga dibatasi nilai server
    if (Array.isArray(sv.directOffers)) {
      const maksTawaran = (Array.isArray(lama.directOffers) ? lama.directOffers.length : 0) + 3;
      sv.directOffers = sv.directOffers.slice(0, Math.max(3, maksTawaran)).filter(o => {
        if (!o) return false;
        const p = (sv.squad || []).find(x => x && x.id === (o.playerId || o.id));
        if (p && o.price) o.price = Math.max(0, Math.min(A(o.price), Math.round(p.val * 1.2)));
        return true;
      });
    }
    // inbox dibatasi, pratinjau mengikuti musim/pekan server
    if (Array.isArray(sv.inbox)) sv.inbox = sv.inbox.slice(0, 50);
    if (sv.preview && typeof sv.preview === 'object') {
      sv.preview.season = sv.season; sv.preview.week = sv.week;
    }
    if (A(sv.marketStart) > Date.now()) sv.marketStart = lama.marketStart || Date.now();
  }

  // --- Coin final: saldo lama + pemberian server - belanja terdeteksi.
  // Kenaikan coin dari HP di luar pemberian server tidak diakui. ---
  const coinsLama = A(lama.coins);
  const belanja = Math.max(0, coinsLama - A(sv.coins));
  const kurangFasilitas = Math.max(0, biayaFasilitas - belanja);
  sv.coins = Math.max(0, coinsLama + granted - belanja - kurangFasilitas);
  sv.__mesinGranted = granted;
}

// Simpan save ke server + VALIDASI: save dari HP tidak dipercaya mentah-mentah.
// Nilai yang hanya boleh bertambah dari server (Fame Pass, Premium, item premium)
// dikunci ke nilai lama di server. Diamond/coin boleh naik tapi dibatasi wajar
// per simpan, supaya edit save tidak bisa jadi jutaan sekaligus.
function validasiSave(lama, baru, u) {
  if (!baru || typeof baru !== 'object' || Array.isArray(baru)) return null;
  const sv = baru;
  const adaLama = lama && typeof lama === 'object' && lama.clubName;
  if (adaLama && u) mesinKlub(lama, sv, u);
  const angka = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  // Coin: awal 1,2 jt, naik maks 20 jt per simpan (hadiah musim/Fame Pass di bawah itu)
  const coinsLama = adaLama ? angka(lama.coins, 0) : 1200000;
  if (sv.__mesinGranted !== undefined) { delete sv.__mesinGranted; }
  else if (u) {
    if (!u.validasi) u.validasi = { waktu: Date.now(), pemain: {} };
    const hariIni = typeof hariWib === 'function' ? hariWib() : new Date().toISOString().slice(0,10);
    if (u.validasi.coinHari !== hariIni) { u.validasi.coinHari = hariIni; u.validasi.coinAwal = coinsLama; }
    const plafonCoin = Math.max(coinsLama, (u.validasi.coinAwal ?? coinsLama) + 25000000);
    sv.coins = Math.max(0, Math.min(Math.floor(angka(sv.coins, coinsLama)), plafonCoin));
  } else {
    sv.coins = Math.max(0, Math.min(Math.floor(angka(sv.coins, coinsLama)), coinsLama + 20000000));
  }
  sv.skin = false; // Emas Legenda sudah dihapus
  // Item premium tidak bisa bertambah dari save
  for (const k of ['premiumJerseys','premiumLogos','premiumFrames']) {
    const lamaArr = adaLama && Array.isArray(lama[k]) ? lama[k] : [];
    sv[k] = (Array.isArray(sv[k]) ? sv[k] : []).filter(x => lamaArr.includes(x));
  }
  // Pemain squad/academy/legends: rating tidak bisa melonjak, pemain baru dibatasi
  if (u) {
    if (!u.validasi) u.validasi = { waktu: Date.now(), pemain: {} };
    if (!u.validasi.pemain) { u.validasi.pemain = {};
      if (adaLama) for (const w of ['squad','academy','legends'])
        if (Array.isArray(lama[w])) for (const p of lama[w])
          if (p && p.id) u.validasi.pemain[p.id] = { rat: angka(p.rat,0), pot: angka(p.pot,0), sejak: 0, ratDasar: angka(p.rat,0) };
    }
    if (Array.isArray(sv.legends)) {
      const asal = {};
      if (adaLama) for (const w of ['squad','legends'])
        if (Array.isArray(lama[w])) for (const p of lama[w]) if (p && p.name) asal[String(p.name).trim()] = p;
      sv.legends = sv.legends.filter(p => p && asal[String(p.name||'').trim()]).slice(0,60);
      for (const p of sv.legends) { const a = asal[String(p.name).trim()];
        p.rat = Math.max(0, Math.min(99, angka(p.rat,0), angka(a.rat,99)));
        p.pot = Math.max(0, Math.min(99, angka(p.pot,0), Math.max(angka(a.pot,0), p.rat))); }
    }
    const jam = Math.max(0, (Date.now() - (u.validasi.waktu || Date.now())) / 3600000);
    const naikMaks = 2 + Math.floor(jam / 24) * 2;
    for (const wadah of ['squad','academy','legends']) {
      if (!Array.isArray(sv[wadah])) continue;
      sv[wadah] = sv[wadah].slice(0, 60);
      for (const p of sv[wadah]) {
        if (!p || typeof p !== 'object') continue;
        const dikenal = p.id ? u.validasi.pemain[p.id] : null;
        if (dikenal) {
          p.rat = Math.max(0, Math.min(99, angka(p.rat,0), (dikenal.ratDasar ?? dikenal.rat) + naikMaks));
          p.pot = Math.max(0, Math.min(99, angka(p.pot,0), Math.max(dikenal.pot, p.rat)));
        } else if (adaLama) {
          p.rat = Math.max(0, Math.min(85, angka(p.rat,0)));
          p.pot = Math.max(0, Math.min(90, angka(p.pot,0)));
        } else {
          p.rat = Math.max(0, Math.min(80, angka(p.rat,0)));
          p.pot = Math.max(0, Math.min(88, angka(p.pot,0)));
        }
        if (wadah === 'academy') {
          p.rat = Math.min(p.rat, 65); p.pot = Math.min(p.pot, 96);
          if ('age' in p) p.age = Math.max(16, Math.min(20, angka(p.age, 17)));
        } else if ('age' in p) p.age = Math.max(14, Math.min(45, angka(p.age, 20)));
        // Cedera: waktu pulih dikunci server, tidak bisa dimajukan dari HP
        const lamaP = adaLama && Array.isArray(lama[wadah]) ? lama[wadah].find(x => x && p.id && x.id === p.id) : null;
        const sekarang = Date.now();
        if (angka(p.inj,0) > 0) {
          const maksPulih = sekarang + 7*24*3600000;
          let pulih = angka(p.injUntil, 0);
          if (!pulih) pulih = sekarang + (angka(p.injSev,1) >= 3 ? 5*24 : angka(p.injSev,1) === 2 ? 2*24 : 6) * 3600000;
          if (lamaP && angka(lamaP.injUntil,0) > sekarang && !p.physioUsed) pulih = Math.max(pulih, angka(lamaP.injUntil,0));
          p.injUntil = Math.min(pulih, maksPulih);
          if (p.injUntil <= sekarang) { p.inj = 0; p.injUntil = 0; p.injType = null; p.injSev = 0; p.forced = false; }
        } else { p.injUntil = 0; }
        // Stamina: pulih maks 4%/jam dari stamina terakhir di server.
        if ('stam' in p) {
          const stamLama = lamaP ? angka(lamaP.stam, 100) : 100;
          p.stam = Math.max(0, Math.min(100, angka(p.stam, stamLama), stamLama + jam * 4 + 2));
        }
        // Kontrak, moral, janji peran: dibatasi server.
        if ('contract' in p) p.contract = Math.max(0, Math.min(5, Math.floor(angka(p.contract,1))));
        if ('morale' in p) p.morale = Math.max(0, Math.min(100, angka(p.morale,70)));
        if (p.rolePromise && angka(p.rolePromise.season,0) > angka(sv.season,1)) p.rolePromise = null;
        const parahLama = lamaP ? angka(lamaP.injSevere,0) : 0;
        p.injSevere = Math.max(parahLama, Math.min(angka(p.injSevere,parahLama), parahLama + 1));
        if (p.injSevere < 6) p.injRetire = false;
        if (p.id) u.validasi.pemain[p.id] = { rat: p.rat, pot: p.pot,
          sejak: dikenal ? (dikenal.sejak||0) : Date.now(),
          ratDasar: dikenal ? Math.min(dikenal.ratDasar ?? dikenal.rat, p.rat) : p.rat };
      }
    }
  }

  // Fasilitas: level 1-10, naik maks 1 tingkat per simpan (upgrade beneran satu-satu)
  if (sv.facilities && typeof sv.facilities === 'object') {
    for (const k of ['stadium','training','academy','medical']) {
      const lamaLv = adaLama && lama.facilities ? angka(lama.facilities[k], 1) : 1;
      sv.facilities[k] = Math.max(1, Math.min(10, lamaLv + 1, Math.floor(angka(sv.facilities[k], lamaLv))));
    }
  }
  // Misi & pencapaian: klaim yang sudah tercatat tidak bisa dihapus dari HP
  if (adaLama && lama.max && typeof lama.max === 'object') {
    if (!sv.max || typeof sv.max !== 'object') sv.max = {};
    for (const k of ['claimed','daily','weekly']) {
      const lamaObj = lama.max[k] && typeof lama.max[k] === 'object' ? lama.max[k] : {};
      const baruObj = sv.max[k] && typeof sv.max[k] === 'object' ? sv.max[k] : {};
      sv.max[k] = { ...lamaObj, ...baruObj };
    }
  }
  // Sponsor: kontrak aktif tidak bisa diganti di tengah musim yang sama
  if (adaLama && lama.sponsor && sv.sponsor !== lama.sponsor && angka(sv.season,1) === angka(lama.season,1)) {
    sv.sponsor = lama.sponsor;
  }

  // Gaji staff: dihitung SERVER saat musim berganti, dari staff musim lama.
  // Game cuma menampilkan totalnya, potongannya di sini biar tidak bisa diakali edit save.
  if (adaLama && u) {
    const musimLama = angka(lama.season, 1), musimBaru = angka(sv.season, musimLama);
    if (musimBaru > musimLama && u.gajiStaffMusim !== musimBaru) {
      const GAJI = [5000, 20000, 60000, 250000, 500000];
      let total = 0;
      for (const R of ['academy','fitness','psikolog','medical']) {
        if (lama.staff && lama.staff[R]) total += GAJI[Math.min(4, Math.max(0, angka(lama.staffLevel && lama.staffLevel[R], 2)))];
        if (lama.staff2 && lama.staff2[R]) total += GAJI[Math.min(4, Math.max(0, angka(lama.staff2[R].level, 2)))];
        if (angka(lama.premiumUntil,0) > Date.now()) for (const k of ['staff3','staff4']) if (lama[k] && lama[k][R]) total += GAJI[Math.min(4, Math.max(0, angka(lama[k][R].level, 2)))];
      }
      total *= Math.min(4, musimBaru - musimLama);
      if (total > 0) {
        sv.coins = Math.max(0, angka(sv.coins, 0) - total);
        if (sv.fin && typeof sv.fin === 'object') sv.fin.wages = angka(sv.fin.wages, 0) + total;
      }
      u.gajiStaffMusim = musimBaru;
    }
  }
  if (sv.sponsor !== null && sv.sponsor !== undefined && typeof sv.sponsor !== 'string') sv.sponsor = null;
  if (angka(sv.staminaAt,0) > Date.now()) sv.staminaAt = Date.now();
  // Tim B hanya aktif selama Premium; lewat itu dibekukan server.
  sv.teamBFrozen = !(angka(sv.premiumUntil,0) > Date.now());
  return sv;
}
app.post('/api/save', cekToken, (req, res) => {
  const u = db.users[req.nama];
  const sv = validasiSave(u.save, (req.body || {}).save, u);
  if (!sv) return res.status(400).json({ error: 'Save tidak valid' });
  u.ipTerakhir = req.ip || '';
  terimaSave(u, sv);
  catatPemain(req.nama, u.save);
  simpan();
  res.json({ ok: true, gems: u.save.gems, coins: u.save.coins });
});


// Diamond resmi: hanya bertambah dari server (topup lunas, login harian, hadiah level, pintu pemilik).
function tambahDiamondResmi(u,n){ if(!u.save||typeof u.save!=='object')u.save={};
  u.diamondResmi=(Number(u.diamondResmi)||0)+n;
  kredit(u,n); }

// ===== LOGIN HARIAN 1-2-3-4-5-6-10, bolong kembali ke 1 =====
app.post('/api/login-harian', cekToken, (req, res) => {
  const u = db.users[req.nama];
  const hariIni = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta'}).format(new Date());
  if (!u.loginHarian) u.loginHarian = { terakhir:'', runtun:0 };
  const L = u.loginHarian;
  if (L.terakhir === hariIni) return res.json({ sudah:true, hari:((L.runtun-1)%7)+1 });
  const kemarin = new Date(Date.parse(hariIni+'T00:00:00Z') - 86400000).toISOString().slice(0,10);
  L.runtun = (L.terakhir === kemarin) ? L.runtun + 1 : 1;
  L.terakhir = hariIni;
  const hari = ((L.runtun-1)%7)+1;
  const hadiah = [1,2,3,4,5,6,10][hari-1];
  if (!u.save || typeof u.save !== 'object') u.save = {};
  tambahDiamondResmi(u, hadiah);
  simpan();
  res.json({ sudah:false, hari, hadiah });
});

// ===== TOPUP MIDTRANS =====
// Server Key HANYA dari Variables Railway, jangan tulis di kode ini
const MIDTRANS_SERVER_KEY = process.env.MIDTRANS_SERVER_KEY || '';
const PAKET = {
  'diamond120':  { nama: '120 Diamond',   diamond: 120,  harga: 14900 },
  'diamond260':  { nama: '260 Diamond',   diamond: 260,  harga: 29900 },
  'diamond480':  { nama: '480 Diamond',   diamond: 480,  harga: 49900 },
  'diamond1050': { nama: '1.050 Diamond', diamond: 1050, harga: 99000 },
  'diamond3400': { nama: '3.400 Diamond', diamond: 3400, harga: 299000 },
  'diamond12000': { nama: '12.000 Diamond', diamond: 12000, harga: 999000 },
  'fame1': { nama: 'Fame Pass 1 Musim', diamond: 0, fame: 1, harga: 15000 },
  'fame4': { nama: 'Fame Pass 4 Musim', diamond: 0, fame: 4, harga: 50000 },
  'premium1': { nama: 'Premium 1 Bulan', diamond: 0, premiumHari: 30, harga: 34999 },
  'premium12': { nama: 'Premium 1 Tahun', diamond: 0, premiumHari: 365, harga: 199999 }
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
    db.orders[orderId] = { nama: req.nama, diamond: p.diamond, fame: p.fame || 0, premiumHari: p.premiumHari || 0, harga: p.harga, status: 'pending' };
    simpan();
    res.json({ token: data.token, orderId });
  } catch (e) {
    res.status(502).json({ error: 'Gagal menghubungi Midtrans' });
  }
});

// Midtrans memanggil ini otomatis saat pembayaran berubah status
app.post('/api/midtrans/notifikasi', (req, res) => {
  const n = req.body || {};
  if (!MIDTRANS_SERVER_KEY) return res.status(503).json({ ok: false });
  const tanda = crypto.createHash('sha512')
    .update(String(n.order_id) + String(n.status_code) + String(n.gross_amount) + MIDTRANS_SERVER_KEY)
    .digest('hex');
  // Kabar tes dari dashboard tanda tangannya tidak cocok: balas ok supaya tes lolos,
  // tapi jangan kredit apa pun. Pembayaran asli tetap wajib tanda tangan cocok.
  if (tanda !== n.signature_key) return res.json({ ok: true, tes: true });
  const o = db.orders[n.order_id];
  if (!o || Number(n.gross_amount) !== o.harga) return res.json({ ok: true });
  const lunas = n.transaction_status === 'settlement' ||
    (n.transaction_status === 'capture' && n.fraud_status === 'accept');
  if (lunas && o.status !== 'lunas') {
    o.status = 'lunas';
    const u = db.users[o.nama];
    if (u) {
      if (!u.save || typeof u.save !== 'object') u.save = {};
      let masuk = o.diamond || 0;
      if (masuk > 0 && !u.bonusTopupPertama) { u.bonusTopupPertama = true; masuk = masuk * 2; }
      tambahDiamondResmi(u, masuk);
      if (o.fame || o.premiumHari) kredit(u, 0, o.fame || 0, o.premiumHari || 0);
      if (o.fame >= 4) u.paketFame4 = true;
    }
    simpan();
  } else if (['expire','cancel','deny'].includes(n.transaction_status) && o.status === 'pending') {
    o.status = n.transaction_status;
    simpan();
  }
  res.json({ ok: true });
});


app.get('/api/bonus-topup', cekToken, (req,res)=>{res.json({tersedia:!db.users[req.nama].bonusTopupPertama})});


// ===== LEVEL MANAGER (mentok 100) + AVATAR + KAPTEN =====
function expButuh(level){ return 80 + (level-1)*30 + Math.pow(Math.max(0,level-40),2)*2; }
function levelDariExp(exp){ let lv=1,sisa=exp; while(lv<100 && sisa>=expButuh(lv)){ sisa-=expButuh(lv); lv++; } return {level:lv, expDiLevel:sisa, expButuh: lv>=100?0:expButuh(lv)}; }
function hadiahLevel(lv){ if(lv===50)return 50; if(lv===60)return 100; if(lv%10===0)return 25; if(lv%5===0)return 10; return 5; }
app.post('/api/level-manager', cekToken, (req,res)=>{
  const u=db.users[req.nama];
  if(!u.levelManager) u.levelManager={exp:0,hadiahSampai:1};
  const L=u.levelManager;
  if(L.hari!==hariWib()){L.hari=hariWib();L.awalHari=L.exp;}
  const expBaru=Math.max(L.exp, Math.min(angka((req.body||{}).exp), L.awalHari+EXP_PER_HARI));
  u.levelManager.exp=expBaru;
  const info=levelDariExp(expBaru);
  let hadiah=0; const naik=[];
  for(let lv=u.levelManager.hadiahSampai+1; lv<=info.level; lv++){ hadiah+=hadiahLevel(lv); naik.push(lv); }
  if(hadiah>0){ u.levelManager.hadiahSampai=info.level; if(!u.save||typeof u.save!=='object')u.save={}; tambahDiamondResmi(u,hadiah); }
  simpan();
  res.json({...info, exp:expBaru, hadiah, naik});
});
app.post('/api/avatar', cekToken, (req,res)=>{
  const foto=String((req.body||{}).foto||'');
  if(!foto.startsWith('data:image/')||foto.length>400000) return res.status(400).json({error:'Foto tidak valid / terlalu besar'});
  db.users[req.nama].avatar=foto; simpan(); res.json({ok:true});
});
app.get('/api/avatar', cekToken, (req,res)=>{ res.json({foto:db.users[req.nama].avatar||null}); });
app.post('/api/kapten', cekToken, (req,res)=>{
  db.users[req.nama].kapten={c:String((req.body||{}).c||''),v:String((req.body||{}).v||'')}; simpan(); res.json({ok:true});
});
app.get('/api/kapten', cekToken, (req,res)=>{ res.json(db.users[req.nama].kapten||{c:'',v:''}); });

// ===== PROFIL ONLINE: bio, frame, gelar, slot taktik, asisten, logo galeri,
// badge sakura disimpan SERVER per akun (dulu cuma localStorage HP) =====
function bersihkanProfil(p, u) {
  const out = {};
  if (!p || typeof p !== 'object') return out;
  if (typeof p.bio === 'string') out.bio = p.bio.slice(0, 300);
  // Hadiah Fame Pass terkunci: frame musim (sakura/aurora/inferno/nebula)
  // belum bisa dimiliki siapa pun (Segera Hadir), frame emas hanya selama
  // Fame Pass aktif di server. NPC tidak punya profilOnline sama sekali.
  if (typeof p.frame === 'string') {
    const f = p.frame.slice(0, 40);
    const eliteAktif = !!(u && u.sah && u.sah.elite > 0);
    out.frame = (f === 'emas' && eliteAktif) ? 'emas' : 'polos';
  }
  if (Array.isArray(p.gelar)) out.gelar = p.gelar.filter(x => typeof x === 'string').slice(0, 100).map(x => x.slice(0, 80));
  if (Array.isArray(p.slotTaktik)) out.slotTaktik = p.slotTaktik.slice(0, 5).map(s =>
    s && typeof s === 'object' ? { formation: String(s.formation || '4-3-3').slice(0, 12),
      tactics: (s.tactics && typeof s.tactics === 'object' && JSON.stringify(s.tactics).length < 2000) ? s.tactics : {} } : null);
  if (p.asisten && typeof p.asisten === 'object')
    out.asisten = { latihan: !!p.asisten.latihan, pers: !!p.asisten.pers };
  if (typeof p.logoGaleri === 'string' && p.logoGaleri.startsWith('data:image/') && p.logoGaleri.length <= 400000)
    out.logoGaleri = p.logoGaleri;
  if (p.logoGaleriUnlock) out.logoGaleriUnlock = true;
  // Badge sakura hanya untuk yang pernah Fame Pass menurut server.
  if (p.badgeSakura && u && (u.pernahFame || (u.sah && u.sah.elite > 0))) out.badgeSakura = true;
  return out;
}
app.get('/api/profil-online', cekToken, (req, res) => {
  res.json({ profil: db.users[req.nama].profilOnline || null });
});
app.post('/api/profil-online', cekToken, (req, res) => {
  const u = db.users[req.nama];
  akun(u);
  const masuk = bersihkanProfil((req.body || {}).profil, u);
  u.profilOnline = { ...(u.profilOnline || {}), ...masuk };
  simpan();
  res.json({ ok: true, profil: u.profilOnline });
});

// ===== LIGA ONLINE + CUP (pemain vs pemain, otomatis ikut jam) =====
if (!db.liga) db.liga = { clubs: {}, hasil: {}, grupMulai: {} };
// ===== ERA BARU: satu Liga Online saja, mulai dari 0 (sekali jalan) =====
const LIGA_ERA = 2;
if (db.ligaEra !== LIGA_ERA) {
  db.liga = { clubs: {}, hasil: {}, grupMulai: {} };
  Object.values(db.users).forEach(u => { if (u) { u.divServer = 6; u.hadiahMusim = {}; } });
  db.ligaEra = LIGA_ERA; simpan();
}
if (!db.liga.grupMulai) db.liga.grupMulai = {};
if (!db.liga.hasil) db.liga.hasil = {};
const KAPASITAS_GRUP = 16;
const JARAK_TANDING_MS = (24 * 60 / 5) * 60 * 1000; // 24 jam dibagi 5 = 4 jam 48 menit
const PEKAN_CUP = [7, 14, 21, 28];
const NAMA_BABAK = ['16 Besar', '8 Besar', 'Semifinal', 'Final'];
const NAMA_BOT = ['Garuda Muda','Banteng Timur','Elang Pesisir','Macan Selatan','Rajawali FC','Bintang Utara','Singa Baruna','Kuda Hitam','Pantai Biru','Gunung Api','Sungai Emas','Harimau Kecil','Cakra Buana','Tunas Bangsa','Wijaya Kusuma','Arunika FC'];
const MGR_BOT = ['Budi Santoso','Agus Wijaya','Rudi Hartono','Dedi Supriadi','Hendra Gunawan','Fajar Ramadhan','Yusuf Maulana','Rizky Pratama','Andi Kurniawan','Bambang Sutrisno','Eko Purnomo','Dimas Aditya','Galih Permana','Ilham Saputra','Joko Prasetyo','Wahyu Hidayat'];
const MGR_NEGARA=[["Budi Santoso", "Agus Wijaya", "Rudi Hartono", "Dedi Supriadi", "Hendra Gunawan", "Fajar Ramadhan", "Andi Kurniawan", "Bambang Sutrisno"], ["Carlos Mendez", "Javier Ortega", "Miguel Torres", "Alejandro Ruiz", "Fernando Garcia", "Sergio Navarro", "Raul Jimenez", "Diego Alonso"], ["James Whitaker", "Oliver Bennett", "Harry Thompson", "George Walker", "Jack Harrison", "Thomas Reed", "William Clarke", "Edward Hughes"], ["Marco Rossi", "Luca Bianchi", "Giovanni Romano", "Alessandro Greco", "Matteo Marino", "Francesco Costa", "Andrea Conti", "Stefano Ricci"], ["Lukas Weber", "Felix Wagner", "Jonas Becker", "Maximilian Hoffmann", "Leon Schneider", "Paul Fischer", "Finn Koch", "Noah Richter"], ["Lucas Martin", "Hugo Bernard", "Louis Dubois", "Gabriel Moreau", "Raphael Laurent", "Arthur Simon", "Jules Michel", "Ethan Leroy"], ["Joao Santos", "Miguel Costa", "Tiago Ferreira", "Andre Silva", "Bruno Almeida", "Ricardo Pereira", "Diogo Carvalho", "Goncalo Rocha"], ["Daan de Vries", "Sem Jansen", "Lucas Bakker", "Finn Visser", "Milan Smit", "Jesse Meijer", "Thijs de Boer", "Bram Mulder"], ["Gabriel Santos", "Lucas Oliveira", "Matheus Souza", "Rafael Costa", "Bruno Almeida", "Thiago Pereira", "Vinicius Rocha", "Andre Ferreira"], ["Santiago Fernandez", "Mateo Gonzalez", "Lucas Rodriguez", "Martin Lopez", "Nicolas Martinez", "Tomas Garcia", "Joaquin Perez", "Facundo Sanchez"], ["Haruto Tanaka", "Sota Yamamoto", "Ren Nakamura", "Yuto Kobayashi", "Kaito Ito", "Riku Watanabe", "Sora Takahashi", "Daiki Suzuki"], ["Minjun Kim", "Seojun Lee", "Jiho Park", "Hyunwoo Choi", "Donghyun Kang", "Taeyang Cho", "Jaein Yoon", "Sanghoon Han"], ["James Miller", "Michael Johnson", "Robert Williams", "David Brown", "John Jones", "William Garcia", "Richard Davis", "Joseph Wilson"], ["Santiago Hernandez", "Mateo Garcia", "Sebastian Martinez", "Leonardo Lopez", "Emiliano Gonzalez", "Diego Perez", "Fernando Sanchez", "Alejandro Ramirez"], ["Emre Yilmaz", "Mert Kaya", "Burak Demir", "Kerem Sahin", "Arda Celik", "Deniz Arslan", "Kaan Erdogan", "Onur Ozturk"], ["Jack Smith", "Oliver Jones", "William Brown", "Noah Taylor", "Lucas Wilson", "Henry Thompson", "Leo White", "Charlie Martin"]];
function mgrBot(country,slot,geser){const a=MGR_NEGARA[country]||MGR_NEGARA[0];return a[(slot*3+(geser||0))%a.length];}
const WARNA_BOT = [['#dc2626','#111827'],['#2563eb','#f8fafc'],['#16a34a','#fef08a'],['#f59e0b','#111827'],['#7c3aed','#f8fafc'],['#0891b2','#111827'],['#db2777','#111827'],['#65a30d','#111827']];
function acakTetap(teks) { let h = 2166136261; for (let i = 0; i < teks.length; i++) { h ^= teks.charCodeAt(i); h = Math.imul(h, 16777619); } return () => { h = Math.imul(h ^ (h >>> 15), 2246822519); h ^= h >>> 13; return ((h >>> 0) % 10000) / 10000; }; }
function grupUntuk(country, div, nama) {
  const ada = db.liga.clubs[nama];
  if (ada && ada.country === country && ada.div === div) return ada.group;
  for (let g = 0; ; g++) {
    const isi = Object.values(db.liga.clubs).filter(c => c.country === country && c.div === div && c.group === g).length;
    if (isi < KAPASITAS_GRUP) return g;
  }
}
function kunciGrup(c) { return c.country + '|' + c.div + '|' + c.group + '|' + musimGrup(c); }
function awalGrup(c) {
  // SEMUA grup 16 negara x 7 divisi jalan bareng dari jam mulai yang sama,
  // bukan menunggu ada pemain di grup itu. Jam global diambil dari grup
  // paling awal yang sudah jalan, jadi musim yang sedang berjalan tidak reset.
  if (!db.liga.mulaiGlobal) {
    const ada = Object.values(db.liga.grupMulai || {}).filter(Boolean);
    if (ada.length) db.liga.mulaiGlobal = Math.min(...ada);
    else {
      const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + 1);
      db.liga.mulaiGlobal = d.getTime();
    }
    simpan();
  }
  return db.liga.mulaiGlobal;
}
function musimGrup(c) {
  const lewat = Date.now() - awalGrup(c);
  return Math.max(1, Math.floor(lewat / (30 * JARAK_TANDING_MS)) + 1);
}
function jadwalGrup(c) {
  const mulai = awalGrup(c) + (musimGrup(c) - 1) * 30 * JARAK_TANDING_MS;
  const jadwal = [];
  for (let i = 0; i < 30; i++) jadwal.push(mulai + i * JARAK_TANDING_MS);
  return jadwal;
}
function lawanSlot(slot, pekan) {
  const putaran = pekan <= 15 ? pekan - 1 : pekan - 16;
  const urutan = [0]; for (let i = 1; i < 16; i++) urutan.push(((i + putaran - 1) % 15) + 1);
  return urutan[15 - urutan.indexOf(slot)];
}
function klubBot(saya, slot, mainMaks, musim) {
  const rnd = acakTetap(saya.country + '|' + saya.div + '|' + saya.group + '|' + slot + '|' + (musim || musimGrup(saya)));
  const rating = Math.max(38, 82 - saya.div * 5 + Math.floor(rnd() * 9) - 4);
  let menang = 0, seri = 0, gf = 0, ga = 0;
  for (let w = 0; w < mainMaks; w++) {
    const r = rnd();
    if (r < 0.38) { menang++; gf += 1 + Math.floor(rnd() * 3); ga += Math.floor(rnd() * 2); }
    else if (r < 0.62) { seri++; const g = Math.floor(rnd() * 3); gf += g; ga += g; }
    else { gf += Math.floor(rnd() * 2); ga += 1 + Math.floor(rnd() * 3); }
  }
  const warna = WARNA_BOT[slot % WARNA_BOT.length];
  const negBot = NEGARA_RANK[saya.country] || NEGARA_RANK[0];
  const kotaBot = negBot[1][(slot + saya.group * 5 + saya.div * 3) % negBot[1].length];
  const polaBot = saya.country === 0 ? ['PS {c}','{c} FC','{c} Raya','Persada {c}','Garuda {c}','{c} United','Bintang {c}'] : ['{c} FC','{c} United','{c} City','{c} Rovers','{c} Athletic','{c}'];
  const namaBot = polaBot[(slot + saya.group) % polaBot.length].replace('{c}', kotaBot);
  const formasiBot = ['4-4-2','4-3-3','4-2-3-1','3-5-2','5-3-2','4-1-4-1'][Math.floor(rnd() * 6)];
  const taktikBot = { formation: formasiBot,
    style: ['menyerang','seimbang','bertahan'][Math.floor(rnd() * 3)],
    press: ['rendah','sedang','tinggi'][Math.floor(rnd() * 3)],
    tempo: ['lambat','normal','cepat'][Math.floor(rnd() * 3)],
    playStyle: ['penguasaan','pressing','serangan-balik','main-sayap','bertahan-rapat'][Math.floor(rnd() * 5)],
    width: ['sempit','normal','lebar'][Math.floor(rnd() * 3)],
    line: ['dalam','normal','tinggi'][Math.floor(rnd() * 3)],
    passing: ['pendek','campuran','langsung'][Math.floor(rnd() * 3)] };
  return { clubName: namaBot, short: kotaBot.slice(0,3).toUpperCase(),
    manager: mgrBot(saya.country,slot,saya.group), c1: warna[0], c2: warna[1],
    rating, slot, main: mainMaks, menang, seri, kalah: mainMaks - menang - seri,
    gf, ga, poin: menang * 3 + seri, saya: false, onlineBaru: false,
    formation: formasiBot, tactics: taktikBot };
}
function skorOtomatis(ratingSaya, ratingLawan, benih) {
  const rnd = acakTetap(benih);
  const selisih = (ratingSaya - ratingLawan) / 10;
  return [Math.max(0, Math.round(1.3 + selisih + (rnd() * 2.4 - 1.2))),
          Math.max(0, Math.round(1.1 - selisih + (rnd() * 2.4 - 1.2)))];
}
function pesertaGrup(saya, musim) {
  const peserta = [];
  for (let slot = 0; slot < 16; slot++) {
    const asli = Object.values(db.liga.clubs).find(c => c.country === saya.country && c.div === saya.div && c.group === saya.group && c.slot === slot);
    peserta.push(asli ? { ...asli, saya: asli.nama === saya.nama } : klubBot(saya, slot, 0, musim));
  }
  return peserta;
}

function kekuatan(c){
  const sq=(c.squad||[]).filter(p=>p&&p.starter);
  const pakai=sq.length>=7?sq:(c.squad||[]).slice(0,11);
  if(!pakai.length)return{serang:c.rating||50,bertahan:c.rating||50};
  const rata=a=>a.length?a.reduce((x,p)=>x+(Number(p.rat)||50),0)/a.length:(c.rating||50);
  const fw=pakai.filter(p=>['FW','ST','LW','RW'].includes(p.pos)||['ST','LW','RW'].includes(p.posDetail));
  const df=pakai.filter(p=>['DF','GK'].includes(p.pos)||['CB','RB','LB','GK'].includes(p.posDetail));
  let serang=rata(fw.length?fw:pakai), bertahan=rata(df.length?df:pakai);
  // Stamina starter ikut hitungan hasil.
  const stamRata=pakai.reduce((x,p)=>x+(Number.isFinite(Number(p.stam))?Number(p.stam):85),0)/pakai.length;
  const efekStam=Math.max(-2.5,Math.min(1,(stamRata-80)*0.06));
  serang+=efekStam; bertahan+=efekStam;
  // Chemistry pemain lokal, tier sama seperti tulisan di game.
  const lokal=pakai.filter(p=>Number(p.country)===Number(c.country)).length;
  if(lokal>=8){serang+=1;bertahan+=0.65}else if(lokal>=5){serang+=0.7;bertahan+=0.45}else if(lokal>=3){serang+=0.4;bertahan+=0.25}
  // Taktik terkunci untuk laga ini menang atas taktik umum.
  const taktik=(c.taktikKunci&&c.taktikKunci.tactics)||c.tactics||{};
  const gaya=String(taktik.style||'');
  const pressing=String(taktik.pressing||'');
  if(/tinggi|high/i.test(pressing)){serang+=0.5;bertahan-=0.5}
  if(/rendah|low/i.test(pressing)){bertahan+=0.5;serang-=0.5}
  if(c.konferensi&&c.konferensi.pilihan==='berani')serang+=0.3;
  if(c.konferensi&&c.konferensi.pilihan==='rendah')bertahan+=0.3;
  if(/serang|attack/i.test(gaya)){serang+=2;bertahan-=1.5;}
  if(/bertahan|defen/i.test(gaya)){bertahan+=2;serang-=1.5;}
  return{serang,bertahan};
}
function hasilPekan(saya,pekan,musim){
  musim=musim||musimGrup(saya);
  const kunci=saya.country+'|'+saya.div+'|'+saya.group+'|'+musim+'|pekan'+pekan;
  if(db.liga.hasil[kunci])return db.liga.hasil[kunci];
  const peserta=pesertaGrup(saya,musim),hasil=[],sudah=new Set();
  for(let slot=0;slot<16;slot++){
    if(sudah.has(slot))continue;
    const lawan=lawanSlot(slot,pekan);sudah.add(slot);sudah.add(lawan);
    const kandang=pekan%2===1?slot:lawan,tandang=kandang===slot?lawan:slot;
    const A=peserta[kandang],B=peserta[tandang],ka=kekuatan(A),kb=kekuatan(B);
    const rnd=acakTetap(kunci+'|'+kandang+'v'+tandang);
    const gol=(serang,bertahan,kandangBonus)=>Math.max(0,Math.min(6,Math.round(1.25+(serang-bertahan)/9+kandangBonus+(rnd()*2.6-1.3))));
    hasil.push({pekan,kandang,tandang,skor:[gol(ka.serang,kb.bertahan,0.25),gol(kb.serang,ka.bertahan,0)],
      namaKandang:A.clubName,namaTandang:B.clubName});
  }
  db.liga.hasil[kunci]=hasil;simpan();return hasil;
}
function skuadBot(saya,slot,rating){
  const rnd = acakTetap('skuad|' + saya.country + '|' + saya.div + '|' + saya.group + '|' + slot);
  const nm = MGR_NEGARA[saya.country] || MGR_NEGARA[0];
  const ambil = () => nm[Math.floor(rnd() * nm.length)].split(' ');
  return ['GK','GK','RB','CB','CB','CB','LB','CDM','CM','CM','CAM','RW','LW','ST','ST','ST'].map(pos => {
    const age = 18 + Math.floor(rnd() * 16);
    const rat = Math.max(30, Math.min(99, rating + Math.floor(rnd() * 9) - 4));
    const lini = pos === 'GK' ? 'GK' : ['RB','CB','LB'].includes(pos) ? 'DF' : ['CDM','CM','CAM'].includes(pos) ? 'MF' : 'FW';
    return { name: ambil()[0] + ' ' + ambil().slice(-1)[0], pos: lini, posDetail: pos, age, rat,
      pot: Math.min(99, rat + Math.max(0, 30 - age) + Math.floor(rnd() * 6)),
      val: Math.round(rat * rat * (age < 24 ? 900 : age < 30 ? 650 : 350)),
      wage: Math.round(rat * rat * 1.2), contract: 1 + Math.floor(rnd() * 4),
      apps: Math.floor(rnd() * 30), goals: lini === 'FW' ? Math.floor(rnd() * 15) : lini === 'MF' ? Math.floor(rnd() * 7) : Math.floor(rnd() * 3),
      assists: Math.floor(rnd() * 10), morale: 55 + Math.floor(rnd() * 45), stam: 60 + Math.floor(rnd() * 40),
      nat: saya.country, starter: true };
  });
}
function pilihPemain(skuad,rnd,untukAssist){
  const pool=(skuad||[]).filter(p=>p&&p.name);
  if(!pool.length)return null;
  const bobot=p=>{const d=String(p.posDetail||p.pos||'').toUpperCase();
    if(untukAssist)return /GK/.test(d)?0.05:/CAM|CM|LW|RW/.test(d)?8:/LM|RM|CDM/.test(d)?4:/ST|FW/.test(d)?3:1;
    return /ST|FW/.test(d)?12:/LW|RW/.test(d)?8:/CAM/.test(d)?5:/CM|LM|RM/.test(d)?3:/GK/.test(d)?0.1:1;};
  let total=0;const w=pool.map(p=>{const x=bobot(p)*(0.6+(Number(p.rat)||50)/60);total+=x;return x});
  let r=rnd()*total;
  for(let i=0;i<pool.length;i++){r-=w[i];if(r<=0)return pool[i]}
  return pool[pool.length-1];
}
function detailGol(saya,h,peserta){
  if(h.pencetak)return h.pencetak;
  const musim=musimGrup(saya);
  const rnd=acakTetap(saya.country+'|'+saya.div+'|'+saya.group+'|'+musim+'|gol|'+h.pekan+'|'+h.kandang+'v'+h.tandang);
  const out=[];
  [[h.kandang,h.skor[0]],[h.tandang,h.skor[1]]].forEach(([slot,jml])=>{
    const klub=peserta[slot];if(!klub)return;
    let skuad=(klub.squad||[]).filter(p=>p&&p.starter).length>=7?(klub.squad||[]).filter(p=>p&&p.starter):(klub.squad||[]).slice(0,11);if(!skuad.length)skuad=skuadBot(saya,slot,klub.rating||50);
    for(let i=0;i<jml;i++){
      const g=pilihPemain(skuad,rnd,false);if(!g)continue;
      let a=null;if(rnd()<0.75){for(let t=0;t<4&&(!a||a.name===g.name);t++)a=pilihPemain(skuad,rnd,true);if(a&&a.name===g.name)a=null}
      out.push({slot,klub:klub.clubName,pencetak:g.name,pos:g.posDetail||g.pos||'',assist:a?a.name:null,assistPos:a?(a.posDetail||a.pos||''):null});
    }
  });
  const menit=out.map(()=>4+Math.floor(rnd()*87)).sort((x,y)=>x-y);
  out.forEach((d,i)=>{d.menit=menit[i]});
  return out.sort((x,y)=>x.menit-y.menit);
}
function hasilSampaiSekarang(saya){
  const jadwal=jadwalGrup(saya),semua=[];
  jadwal.forEach((t,i)=>{if(t<=Date.now())semua.push(...hasilPekan(saya,i+1));});
  return{jadwal,semua};
}
app.post('/api/liga/sinkron', cekToken, (req, res) => {
  const b = req.body || {};
  if (!b.clubName || b.country === undefined || b.country === null || b.country === '') return res.status(400).json({ error: 'Profil klub belum lengkap' });
  const uSink = db.users[req.nama];
  const svSink = (uSink && uSink.save && uSink.save.clubName) ? uSink.save : null;
  if (svSink) { b.clubName = svSink.clubName; b.manager = svSink.manager || b.manager; b.short = svSink.short || b.short;
    b.country = (db.liga.clubs[req.nama] || {}).country ?? svSink.country ?? b.country;
    b.c1 = svSink.c1 || b.c1; b.c2 = svSink.c2 || b.c2; b.formation = svSink.formation || b.formation;
    b.pattern = svSink.pattern || b.pattern; b.tactics = svSink.tactics || b.tactics;
    b.logoShape = svSink.logoShape || b.logoShape; b.jc1 = svSink.jc1 || b.jc1; b.jc2 = svSink.jc2 || b.jc2;
    b.tc1 = svSink.tc1 || b.tc1; b.tc2 = svSink.tc2 || b.tc2; b.pattern2 = svSink.pattern2 || b.pattern2;
    b.taktikKunci = (svSink.preview && svSink.preview.locked) || b.taktikKunci || null;
    b.squad = Array.isArray(svSink.squad) ? svSink.squad : b.squad;
    const terbaik = (b.squad || []).map(p => angka(p && p.rat)).sort((x, y) => y - x).slice(0, 11);
    b.rating = terbaik.length ? Math.round(terbaik.reduce((t, x) => t + x, 0) / terbaik.length) : angka(b.rating); }
  const div = (uSink && uSink.divServer !== undefined && uSink.divServer !== null) ? uSink.divServer : (Number(b.div) || 0);
  const group = grupUntuk(b.country, div, req.nama);
  const lama = db.liga.clubs[req.nama];
  let slot = (lama && lama.country === b.country && lama.div === div && lama.group === group) ? lama.slot : null;
  if (slot === null || slot === undefined) {
    const terpakai = Object.values(db.liga.clubs).filter(c => c.country === b.country && c.div === div && c.group === group).map(c => c.slot);
    slot = 0; while (terpakai.includes(slot)) slot++;
  }
  db.liga.clubs[req.nama] = {
    nama: req.nama, manager: String(b.manager || req.nama), clubName: String(b.clubName),
    short: String(b.short || ''), country: b.country, div, group, slot,
    c1: b.c1 || '#f5b942', c2: b.c2 || '#111827', rating: Math.min(99, angka(b.rating)),
    logoShape: ['shield','circle','hexagon','banner'].includes(b.logoShape) ? b.logoShape : 'shield',
    jc1: /^#[0-9a-fA-F]{6}$/.test(b.jc1 || '') ? b.jc1 : (b.c1 || '#f5b942'),
    jc2: /^#[0-9a-fA-F]{6}$/.test(b.jc2 || '') ? b.jc2 : (b.c2 || '#111827'),
    tc1: /^#[0-9a-fA-F]{6}$/.test(b.tc1 || '') ? b.tc1 : (b.c2 || '#111827'),
    tc2: /^#[0-9a-fA-F]{6}$/.test(b.tc2 || '') ? b.tc2 : (b.c1 || '#f5b942'),
    pattern2: String(b.pattern2 || b.pattern || 'polos').slice(0, 30),
    logoGaleri: (typeof b.logoGaleri === 'string' && b.logoGaleri.startsWith('data:image/') && b.logoGaleri.length <= 400000)
      ? b.logoGaleri
      : ((uSink && uSink.profilOnline && uSink.profilOnline.logoGaleri) || undefined),
    formation: b.formation || '4-3-3', pattern: b.pattern || 'polos', tactics: b.tactics || {},
    squad: Array.isArray(b.squad) ? b.squad.slice(0, 25).map(p => p && { ...p, rat: Math.min(99, angka(p.rat)) }) : [],
    intip: lama ? lama.intip : undefined, taktikKunci: b.taktikKunci || null,
    konferensi: lama ? lama.konferensi : undefined,
    season: musimGrup({ country: b.country, div, group }), week: Number(b.week) || 1, online: Date.now()
  };
  simpan();
  res.json({ ok: true, group, slot });
});
const bersih = t => String(t || '').replace(/[<>"]/g, '');
const publik = ({ nama, tactics, squad, ...c }) => ({ ...c, asli: !!nama, clubName: bersih(c.clubName), manager: bersih(c.manager), short: bersih(c.short) });
function tabelGrup(peserta, semua) {
  const t = peserta.map(c => ({ ...c, onlineBaru: !!(c.nama && Date.now() - (c.online || 0) < 5 * 60 * 1000),
    main: 0, menang: 0, seri: 0, kalah: 0, gf: 0, ga: 0, poin: 0, form: [] }));
  semua.forEach(h => [[t[h.kandang], h.skor[0], h.skor[1]], [t[h.tandang], h.skor[1], h.skor[0]]].forEach(([c, f, a]) => {
    c.main++; c.gf += f; c.ga += a;
    if (f > a) { c.menang++; c.poin += 3; } else if (f < a) c.kalah++; else { c.seri++; c.poin++; }
    c.form = [...c.form, { week: h.pekan, gf: f, ga: a }].slice(-5);
  }));
  return t.sort((a, b) => b.poin - a.poin || (b.gf - b.ga) - (a.gf - a.ga) || b.gf - a.gf);
}
// klasemen negara & divisi mana pun (hanya baca, tidak membuat jadwal baru)
app.get('/api/liga/dunia', cekToken, (req, res) => {
  const country = Number(req.query.country), div = Number(req.query.div);
  if (!(Number.isInteger(country) && country >= 0 && country < 16 && Number.isInteger(div) && div >= 0 && div < 7)) return res.status(400).json({ error: 'Negara/divisi salah' });
  const grup = [...new Set(Object.values(db.liga.clubs).filter(c => c.country === country && c.div === div).map(c => c.group))].sort((a, b) => a - b);
  const group = grup.includes(Number(req.query.group)) ? Number(req.query.group) : (grup[0] || 0);
  const saya = { country, div, group, nama: req.nama };
  const semua = hasilSampaiSekarang(saya).semua;
  res.json({ grup, group, clubs: tabelGrup(pesertaGrup(saya), semua).map(publik) });
});
// profil + skuad klub mana pun
app.get('/api/liga/klub', cekToken, (req, res) => {
  const [country, div, group, slot] = ['country', 'div', 'group', 'slot'].map(k => Number(req.query[k]));
  if (![country, div, group, slot].every(Number.isInteger) || country < 0 || country > 15 || div < 0 || div > 6 || group < 0 || group > 999 || slot < 0 || slot > 15) return res.status(400).json({ error: 'Klub tidak valid' });
  const saya = { country, div, group, nama: req.nama };
  const c = tabelGrup(pesertaGrup(saya), hasilSampaiSekarang(saya).semua).find(x => x.slot === slot);
  let squad;
  if (c.nama) squad = (c.squad || []).filter(Boolean).map(p => ({ id:p.id, name: bersih(p.name), pos: bersih(p.pos), posDetail: bersih(p.posDetail||p.pos), age: p.age, rat: p.rat, pot: p.pot, val: p.val, wage: p.wage, contract: p.contract, apps: p.apps, clubApps: p.clubApps, goals: p.goals, assists: p.assists, morale: p.morale, stam: p.stam, nat: p.nat, face: p.face, faceV: p.faceV, attr: p.attr }));
  else {
    squad = skuadBot(saya, slot, c.rating);
  }
  res.json({ ...publik(c), pemilik: c.nama || null, squad });
});
app.get('/api/liga/klasemen', cekToken, (req, res) => {
  const saya = db.liga.clubs[req.nama];
  if (!saya) return res.json({ clubs: [], group: 0, kapasitas: KAPASITAS_GRUP });
  const { jadwal, semua } = hasilSampaiSekarang(saya);
  const clubs = tabelGrup(pesertaGrup(saya), semua);
  const berikut = jadwal.findIndex(t => t > Date.now());
  const peserta = pesertaGrup(saya);
  const lawanBerikut = berikut >= 0 ? peserta[lawanSlot(saya.slot, berikut + 1)] : null;
  const hasilSaya = semua.filter(h => h.kandang === saya.slot || h.tandang === saya.slot);
  const jadwalSaya = jadwal.map((jam, i) => { const pekan = i + 1; const lw = lawanSlot(saya.slot, pekan);
    const kandang = pekan % 2 === 1 ? saya.slot < lw : saya.slot > lw;
    const h = hasilSaya.find(x => x.pekan === pekan);
    return { pekan, jam, lawan: peserta[lw].clubName, lawanAsli: !!peserta[lw].nama, kandang,
      skor: h ? (h.kandang === saya.slot ? h.skor : [h.skor[1], h.skor[0]]) : null }; });
  const aman = clubs.map(c => ({ ...publik(c), pemilik: c.nama || null, squad: (c.squad && c.squad.length) ? c.squad : skuadBot(saya, c.slot, c.rating || 50), tactics: c.tactics }));
  // Pratinjau laga berikutnya, semua dari data server.
  let pratinjau = null;
  if (berikut >= 0) {
    const pekanB = berikut + 1, slotL = lawanSlot(saya.slot, pekanB);
    const info = (slot) => {
      const c = peserta[slot], pos = clubs.findIndex(x => x.slot === slot) + 1;
      const sq = (c.squad && c.squad.length) ? c.squad : skuadBot(saya, slot, c.rating || 50);
      const rata = (arr) => arr.length ? Math.round(arr.reduce((x,p)=>x+(Number(p.rat)||50),0)/arr.length) : (c.rating||50);
      const lini = (re) => rata(sq.filter(p => re.test(String(p.posDetail||p.pos||'').toUpperCase())));
      const gayaList = ['Penguasaan bola','Pressing tinggi','Serangan balik','Sayap lebar','Bertahan rapat'];
      const gayaMap = { menyerang: 'Serangan balik', seimbang: 'Penguasaan bola', bertahan: 'Bertahan rapat' };
      const gaya = gayaMap[c.tactics && c.tactics.style] || (c.tactics && c.tactics.style) || gayaList[Math.floor(acakTetap('gaya|'+saya.country+'|'+saya.div+'|'+saya.group+'|'+slot)()*gayaList.length)];
      const formC = (clubs.find(x => x.slot === slot) || {}).form || [];
      return { clubName: c.clubName, short: c.short, posisi: pos, rating: c.rating || rata(sq),
        serangan: lini(/ST|LW|RW|FW/), tengah: lini(/CDM|CM|CAM|LM|RM|MF/), pertahanan: lini(/GK|CB|RB|LB|DF/),
        gaya, form: formC.map(f => f.gf > f.ga ? 'M' : f.gf < f.ga ? 'K' : 'S'),
        stamina: Math.round(sq.filter(p=>p.starter).reduce((x,p)=>x+(Number.isFinite(Number(p.stam))?Number(p.stam):85),0)/Math.max(1,sq.filter(p=>p.starter).length)),
        lokal: sq.filter(p=>p.starter&&Number(p.country)===Number(c.country)).length };
    };
    const rndW = acakTetap('wasit|' + saya.country + '|' + saya.div + '|' + saya.group + '|' + pekanB + '|' + Math.min(saya.slot,slotL) + '-' + Math.max(saya.slot,slotL));
    const nmW = MGR_NEGARA[saya.country] || MGR_NEGARA[0];
    const wasit = { nama: nmW[Math.floor(rndW()*nmW.length)],
      ketegasan: ['Longgar','Normal','Tegas','Sangat tegas'][Math.floor(rndW()*4)],
      level: ['Level daerah','Level nasional','Level nasional','Level internasional'][Math.floor(rndW()*4)] };
    let rM=0,rS=0,rK=0;
    semua.forEach(h => { if ([h.kandang,h.tandang].includes(saya.slot) && [h.kandang,h.tandang].includes(slotL)) {
      const gf = h.kandang===saya.slot?h.skor[0]:h.skor[1], ga = h.kandang===saya.slot?h.skor[1]:h.skor[0];
      if (gf>ga)rM++; else if (gf<ga)rK++; else rS++; } });
    const kunciIntip = musimGrup(saya) + '|' + pekanB;
    const intipSaya = (saya.intip && saya.intip.kunci === kunciIntip) ? saya.intip : {};
    const klubLawan = peserta[slotL];
    const intipLawan = (klubLawan.intip && klubLawan.intip.kunci === kunciIntip) ? klubLawan.intip : {};
    const infoSaya = info(saya.slot), infoLawan = info(slotL);
    infoSaya.formasi = saya.formation || '4-3-3';
    if (intipSaya.laporan && !intipLawan.tabir) infoLawan.formasi = klubLawan.formation || '4-3-3';
    else { infoLawan.gaya = 'Belum terlihat'; infoLawan.formasi = null; }
    const uSaya = db.users[req.nama];
    pratinjau = { pekan: pekanB, jam: jadwal[berikut], kandang: jadwalSaya[berikut].kandang,
      saya: infoSaya, lawan: infoLawan, wasit, rekor: { menang:rM, seri:rS, kalah:rK },
      intip: { laporan: !!intipSaya.laporan,
        harga: 5, saldo: uSaya ? akun(uSaya).sah.gems : 0 } };
  }
  res.json({ clubs: aman, group: saya.group, kapasitas: KAPASITAS_GRUP, country: saya.country,
    div: saya.div, season: musimGrup(saya), pekan: Math.min(30, jadwal.filter(t => t <= Date.now()).length + 1), slotSaya: saya.slot,
    tandingBerikut: berikut >= 0 ? { pekan: berikut + 1, jam: jadwal[berikut],
      lawan: lawanBerikut.clubName, lawanAsli: !!lawanBerikut.nama,
      kandang: jadwalSaya[berikut].kandang } : null,
    hasilTerakhir: hasilSaya.length ? { ...hasilSaya[hasilSaya.length - 1], pencetak: detailGol(saya, hasilSaya[hasilSaya.length - 1], peserta) } : null, jadwalSaya, pratinjau,
    semuaHasil: semua.map(h => ({ pekan: h.pekan, kandang: h.kandang, tandang: h.tandang, skor: h.skor, namaKandang: h.namaKandang, namaTandang: h.namaTandang, pencetak: detailGol(saya, h, peserta) })) });
});
app.post('/api/liga/intip', cekToken, (req, res) => {
  const jenis = req.body && req.body.jenis;
  if (!['laporan','tabir'].includes(jenis)) return res.status(400).json({ error: 'Jenis tidak dikenal' });
  const saya = db.liga.clubs[req.nama], u = db.users[req.nama];
  if (!saya || !u) return res.status(400).json({ error: 'Klub belum terdaftar di liga' });
  const { jadwal } = hasilSampaiSekarang(saya);
  const berikut = jadwal.findIndex(t => t > Date.now());
  if (berikut < 0) return res.status(400).json({ error: 'Musim sudah selesai' });
  const kunci = musimGrup(saya) + '|' + (berikut + 1);
  if (!saya.intip || saya.intip.kunci !== kunci) saya.intip = { kunci };
  if (saya.intip[jenis]) return res.json({ ok: true, sudah: true, saldo: akun(u).sah.gems });
  if (akun(u).sah.gems < 5) return res.status(400).json({ error: 'Diamond tidak cukup. Butuh 5, saldomu ' + akun(u).sah.gems });
  kredit(u, -5);
  saya.intip[jenis] = true;
  simpan();
  res.json({ ok: true, saldo: akun(u).sah.gems });
});
app.get('/api/liga/statistik', cekToken, (req, res) => {
  const saya = db.liga.clubs[req.nama];
  if (!saya) return res.json({ skor: [], assist: [] });
  const { semua } = hasilSampaiSekarang(saya);
  const peserta = pesertaGrup(saya);
  const gol = {}, ast = {};
  semua.forEach(h => detailGol(saya, h, peserta).forEach(d => {
    const k = d.pencetak + '|' + d.klub;
    if (!gol[k]) gol[k] = { nama: d.pencetak, klub: d.klub, pos: d.pos, jumlah: 0 };
    gol[k].jumlah++;
    if (d.assist) { const k2 = d.assist + '|' + d.klub;
      if (!ast[k2]) ast[k2] = { nama: d.assist, klub: d.klub, pos: d.assistPos, jumlah: 0 };
      ast[k2].jumlah++; }
  }));
  const urut = o => Object.values(o).sort((a,b)=>b.jumlah-a.jumlah||a.nama.localeCompare(b.nama)).slice(0,20);
  const gabung = {};
  Object.values(gol).forEach(p => { gabung[p.nama+'|'+p.klub] = { ...p, gol:p.jumlah, assist:0 }; });
  Object.values(ast).forEach(p => { const k=p.nama+'|'+p.klub;
    if (!gabung[k]) gabung[k] = { ...p, gol:0, assist:p.jumlah }; else gabung[k].assist = p.jumlah; });
  const semuaPemain = Object.values(gabung).map(p => ({ ...p, poin: p.gol*2 + p.assist }))
    .sort((a,b)=>b.poin-a.poin||b.gol-a.gol);
  const formasiXI = ['GK','RB','CB','CB','LB','CDM','CM','CAM','RW','ST','LW'];
  const terpakai = new Set(), topXI = formasiXI.map(pos => {
    const p = semuaPemain.find(x => !terpakai.has(x.nama+'|'+x.klub) && String(x.pos||'').toUpperCase() === pos)
      || semuaPemain.find(x => !terpakai.has(x.nama+'|'+x.klub));
    if (p) terpakai.add(p.nama+'|'+p.klub);
    return p ? { pos, nama:p.nama, klub:p.klub, gol:p.gol, assist:p.assist } : { pos, nama:null };
  });
  res.json({ skor: urut(gol), assist: urut(ast), mvp: semuaPemain.slice(0,10), topXI, country: saya.country, div: saya.div, group: saya.group, season: musimGrup(saya) });
});
// ===== TRANSFER NPC: tawaran & harga dari server =====
function hargaPemain(p){ const rat=Number(p.rat)||50, pot=Number(p.pot)||rat, umur=Number(p.age)||25;
  return Math.max(10000, Math.round(Math.pow(Math.max(1,rat-35),2.2)*900*(1+Math.max(0,pot-rat)*0.04)*(umur<=23?1.25:umur>=32?0.55:1)/1000)*1000); }
app.get('/api/transfer/tawaran-npc', cekToken, (req,res)=>{
  const u=db.users[req.nama], saya=db.liga.clubs[req.nama];
  if(!u||!u.save||!Array.isArray(u.save.squad)||!saya) return res.json({tawaran:null});
  const hari=new Date().toISOString().slice(0,10);
  const rnd=acakTetap('tawaran|'+req.nama+'|'+hari);
  if(rnd()<0.35) return res.json({tawaran:null});
  const kandidat=u.save.squad.filter(p=>p&&p.id&&!p.starter);
  const pool=kandidat.length?kandidat:u.save.squad.filter(p=>p&&p.id);
  if(!pool.length) return res.json({tawaran:null});
  const p=pool[Math.floor(rnd()*pool.length)];
  const peserta=pesertaGrup(saya).filter(c=>c.slot!==saya.slot);
  const klub=peserta[Math.floor(rnd()*peserta.length)];
  const hargaT = Math.round(hargaPemain(p)*(0.85+rnd()*0.5)/1000)*1000;
  if (!db.tawaranNpc) db.tawaranNpc = {};
  if (!db.tawaranNpc[req.nama] || db.tawaranNpc[req.nama].hari !== hari)
    db.tawaranNpc[req.nama] = { pemainId:p.id, dari:klub.clubName, harga:hargaT,
      cap:Math.round(hargaPemain(p)*(1.0+rnd()*0.25)/1000)*1000, hari };
  const t = db.tawaranNpc[req.nama]; simpan();
  res.json({tawaran:{pemainId:t.pemainId,nama:p.name,pos:p.posDetail||p.pos,rat:p.rat,
    dari:t.dari,harga:t.harga,hari}});
});
app.post('/api/transfer/jual-npc', cekToken, (req,res)=>{
  const u=db.users[req.nama];
  if(!u||!u.save||!Array.isArray(u.save.squad)) return res.status(400).json({error:'Skuad tidak ada'});
  const id=req.body&&req.body.pemainId;
  const idx=u.save.squad.findIndex(p=>p&&p.id===id);
  if(idx<0) return res.status(400).json({error:'Pemain tidak ada di skuad'});
  if(u.save.squad.length<=14) return res.status(400).json({error:'Skuad terlalu tipis, minimal 14 pemain'});
  const p=u.save.squad[idx], harga=hargaPemain(p);
  u.save.squad.splice(idx,1);
  kredit(u,0,0,0,harga); simpan();
  res.json({ok:true,nama:p.name,harga,coins:akun(u).sah.coins});
});
// ===== SAHAM KLUB: fitur dibatalkan, coin pembeli dibalikin full sekali jalan =====
for (const u of Object.values(db.users)) {
  if (u && u.saham) { if (!Array.isArray(u.kredit)) { u.kredit = []; u.kreditNo = 0; } kredit(u, 0, 0, 0, Number(u.saham.harga) || 0); u.saham = null; }
}
simpan();
// ===== KONFERENSI PERS: pilihan dicatat server, efek kecil ke laga =====
app.post('/api/liga/konferensi', cekToken, (req,res)=>{
  const saya=db.liga.clubs[req.nama];
  if(!saya) return res.status(400).json({error:'Klub belum terdaftar'});
  const pilihan=String((req.body&&req.body.pilihan)||'netral');
  if(!['berani','netral','rendah'].includes(pilihan)) return res.status(400).json({error:'Pilihan tidak dikenal'});
  const {jadwal}=hasilSampaiSekarang(saya);
  const berikut=jadwal.findIndex(t=>t>Date.now());
  saya.konferensi={kunci:musimGrup(saya)+'|'+(berikut+1),pilihan};
  simpan(); res.json({ok:true,pilihan});
});
const HADIAH_MUSIM = [8000000,5000000,3000000,1500000,900000,550000,350000];
app.post('/api/liga/hadiah-musim', cekToken, (req, res) => {
  const saya = db.liga.clubs[req.nama]; if (!saya) return res.json({ belum: true });
  const musimNow = musimGrup(saya); if (musimNow < 2) return res.json({ belum: true, musim: musimNow });
  const musimLalu = musimNow - 1;
  const u = db.users[req.nama]; akun(u); if (!u.hadiahMusim) u.hadiahMusim = {};
  const kunciKlaim = saya.country + '|' + saya.div + '|' + saya.group + '|' + musimLalu;
  if (u.hadiahMusim[kunciKlaim]) return res.json({ sudah: true, musim: musimLalu });
  const clubs = pesertaGrup(saya, musimLalu).map(c => ({ ...c, main:0, menang:0, seri:0, kalah:0, gf:0, ga:0, poin:0 }));
  for (let pekan = 1; pekan <= 30; pekan++) hasilPekan(saya, pekan, musimLalu).forEach(h => {
    const A = clubs[h.kandang], B = clubs[h.tandang];
    A.main++; B.main++; A.gf += h.skor[0]; A.ga += h.skor[1]; B.gf += h.skor[1]; B.ga += h.skor[0];
    if (h.skor[0] > h.skor[1]) { A.menang++; B.kalah++; A.poin += 3; }
    else if (h.skor[0] < h.skor[1]) { B.menang++; A.kalah++; B.poin += 3; }
    else { A.seri++; B.seri++; A.poin++; B.poin++; }
  });
  clubs.sort((a,b) => b.poin - a.poin || (b.gf-b.ga) - (a.gf-a.ga) || b.gf - a.gf);
  const posisi = clubs.findIndex(c => c.saya) + 1;
  const R = HADIAH_MUSIM[Math.min(6, Math.max(0, saya.div))] || 350000;
  const bonus = posisi === 1 ? Math.floor(R * 0.25) : (posisi <= 3 && saya.div > 0 ? Math.floor(R * 0.12) : 0);
  const hadiah = Math.floor(R * (1.35 - posisi * 0.03)) + bonus;
  let divBaru = saya.div;
  if (posisi <= 3 && saya.div > 0) divBaru = saya.div - 1;
  else if (posisi > 13 && saya.div < 6) divBaru = saya.div + 1;
  u.hadiahMusim[kunciKlaim] = { posisi, hadiah, divBaru, waktu: Date.now() };
  kredit(u, 0, 0, 0, hadiah);
  if (divBaru !== saya.div) u.divServer = divBaru;
  simpan();
  res.json({ hadiah, posisi, bonus, musim: musimLalu, divBaru, coins: u.sah.coins });
});
app.get('/api/liga/cup', cekToken, (req, res) => {
  const saya = db.liga.clubs[req.nama];
  if (!saya) return res.json({ babak: [] });
  const jadwal = jadwalGrup(saya);
  let hidup = pesertaGrup(saya);
  const babak = [];
  for (let r = 0; r < 4; r++) {
    const due = Date.now() >= jadwal[PEKAN_CUP[r] - 1];
    const pasangan = []; const pemenang = [];
    const urut = r === 0 ? hidup.slice().sort((a, b) => a.slot - b.slot) : hidup;
    for (let i = 0; i < urut.length / 2; i++) {
      const a = r === 0 ? urut[i] : urut[i * 2];
      const b = r === 0 ? urut[urut.length - 1 - i] : urut[i * 2 + 1];
      let skor = null, menang = null;
      if (due) {
        let [ga, gb] = skorOtomatis(a.rating, b.rating, kunciGrup(saya) + '|cup|' + r + '|' + a.slot + '|' + b.slot);
        if (ga === gb) { if (acakTetap(kunciGrup(saya) + '|pen|' + r + '|' + a.slot)() > 0.5) ga++; else gb++; }
        skor = [ga, gb]; menang = ga > gb ? a : b; pemenang.push(menang);
      }
      const ringkas = c => ({ clubName: c.clubName, manager: c.manager, rating: c.rating, slot: c.slot, c1: c.c1, c2: c.c2, saya: !!c.saya });
      pasangan.push({ a: ringkas(a), b: ringkas(b), skor, pemenangSlot: menang ? menang.slot : null });
    }
    babak.push({ nama: NAMA_BABAK[r], pekan: PEKAN_CUP[r], jam: jadwal[PEKAN_CUP[r] - 1], selesai: due, pasangan });
    if (!due) break;
    hidup = pemenang;
  }
  res.json({ babak });
});




// ===== BARTER + CHAT GLOBAL + HADIAH PEKAN/CUP =====
if (!db.barter) db.barter = [];
function cariPemainAkun(namaAkun, id) {
  const u = db.users[namaAkun]; if (!u || !u.save || !Array.isArray(u.save.squad)) return null;
  return u.save.squad.find(p => p && String(p.id) === String(id)) || null;
}

function nilaiPemain(p) { return Math.max(1000, Math.floor(Number(p.val || p.value) || 10000 * Math.pow(1.18, (Number(p.rat) || 50) - 50))); }
function barterAdil(pDari, pKe, coin) {
  if (!Number.isFinite(coin) || coin < 0) return 'Coin tambahan tidak boleh minus.';
  const total = nilaiPemain(pDari) + coin, target = nilaiPemain(pKe), persen = total / target * 100;
  if (persen < 70) return 'Tawaran terlalu murah (' + Math.round(persen) + '%). Minimal 70% dari nilai pemain incaran.';
  if (persen > 160) return 'Tawaran terlalu mahal (' + Math.round(persen) + '%). Maksimal 160% dari nilai pemain incaran.';
  return '';
}
app.get('/api/barter/cari-pemain', cekToken, (req, res) => {
  const nama = String((req.query || {}).nama || '').trim().toLowerCase();
  for (const [akunNama, u] of Object.entries(db.users)) {
    if (akunNama === req.nama || !u.save || !Array.isArray(u.save.squad)) continue;
    const p = u.save.squad.find(x => x && String(x.name || '').trim().toLowerCase() === nama);
    if (p) return res.json({ ok: true, akun: akunNama, manager: u.save.manager || akunNama, klub: u.save.clubName || '', pemain: { id: p.id, name: p.name, rat: p.rat, pos: p.pos, val: p.val || p.value || 0 } });
  }
  res.json({ ok: false });
});
app.get('/api/barter/daftar', cekToken, (req, res) => {
  const masuk = db.barter.filter(t => t.ke === req.nama && t.status === 'menunggu').map(t => {
    const a = cariPemainAkun(t.dari, t.pemainSayaId), b = cariPemainAkun(t.ke, t.pemainDiaId);
    return { id: t.id, dari: ((db.users[t.dari] || {}).save || {}).manager || t.dari,
      namaSaya: a ? a.name : '?', ratSaya: a ? a.rat : 0, namaDia: b ? b.name : '?', ratDia: b ? b.rat : 0, coin: t.coin };
  });
  res.json({ masuk });
});
app.post('/api/barter/buat', cekToken, (req, res) => {
  const b = req.body || {};
  if (!db.users[b.ke] || b.ke === req.nama) return res.json({ ok: false, pesan: 'Manager tujuan tidak ditemukan.' });
  const saya = cariPemainAkun(req.nama, b.pemainSayaId), dia = cariPemainAkun(b.ke, b.pemainDiaId);
  if ((db.lelang || []).some(l => l.status === 'jalan' && ((l.dari === req.nama && String(l.pemainId) === String(b.pemainSayaId)) || (l.dari === b.ke && String(l.pemainId) === String(b.pemainDiaId)))))
    return res.json({ ok: false, pesan: 'Salah satu pemain sedang dilelang, barter tidak bisa.' });
  db.barter.forEach(t => { if (t.status === 'menunggu' && Date.now() - (t.waktu || 0) > 3 * 86400000) t.status = 'kedaluwarsa'; });
  if (db.barter.some(t => t.status === 'menunggu' && t.dari === req.nama && t.ke === b.ke && String(t.pemainSayaId) === String(b.pemainSayaId) && String(t.pemainDiaId) === String(b.pemainDiaId)))
    return res.json({ ok: false, pesan: 'Tawaran yang sama sudah terkirim, tunggu dijawab.' });
  if (db.barter.filter(t => t.status === 'menunggu' && t.dari === req.nama).length >= 10)
    return res.json({ ok: false, pesan: 'Tawaran barter menunggumu sudah 10, tunggu dijawab dulu.' });
  if (!saya || !dia) return res.json({ ok: false, pesan: 'Pemainnya sudah tidak ada di skuad.' });
  const coinBuat = Math.floor(Number(b.coin) || 0);
  const tidakAdil = barterAdil(saya, dia, coinBuat);
  if (tidakAdil) return res.json({ ok: false, pesan: tidakAdil });
  akun(db.users[req.nama]);
  if ((db.users[req.nama].sah.coins || 0) < coinBuat) return res.json({ ok: false, pesan: 'Coin kamu tidak cukup.' });
  db.barter.push({ id: 'b' + Date.now() + Math.floor(Math.random() * 999), dari: req.nama, ke: b.ke,
    pemainSayaId: b.pemainSayaId, pemainDiaId: b.pemainDiaId, coin: coinBuat, status: 'menunggu', waktu: Date.now() });
  simpan(); res.json({ ok: true, pesan: 'Tawaran barter terkirim, tunggu dijawab.' });
});
// ===== AGEN BEBAS: transaksi dijalankan server, biaya rekrut 40% nilai transfer =====
function nilaiTransfer(rat, age, pot) {
  const z = Math.max(0, pot - rat);
  const u = age <= 18 ? 0.45 : age <= 21 ? 0.38 : age <= 24 ? 0.25 : age <= 29 ? 0.1 : 0.03;
  const H = Math.max(33, Math.min(99, rat + z * u));
  let Z = 14000 * Math.pow(1.148, H - 33);
  if (age <= 21) Z *= 1.15; else if (age <= 25) Z *= 1.05;
  else if (age >= 33) Z *= 0.5; else if (age >= 30) Z *= 0.72;
  return Math.max(10000, Math.round(Math.min(Z, 65000000) / 10000) * 10000);
}
app.post('/api/agen-bebas/rekrut', cekToken, (req, res) => {
  const u = db.users[req.nama]; akun(u);
  if (!u.save || !Array.isArray(u.save.squad)) return res.json({ ok: false, pesan: 'Save klub belum ada di server. Main sebentar lalu coba lagi.' });
  const b = req.body || {}, p = b.pemain || {};
  const rat = Math.floor(angka(p.rat)), age = Math.floor(angka(p.age)), pot = Math.floor(angka(p.pot));
  if (!p.id || !p.name || !(rat >= 30 && rat <= 85) || !(age >= 14 && age <= 45) || !(pot >= rat && pot <= 90))
    return res.json({ ok: false, pesan: 'Data pemain agen bebas tidak valid.' });
  // Daftar agen bebas dibuat dari seed musim/pekan: id harus cocok pola
  // daftar pekan ini/pekan lalu, rating dibatasi basis divisi +12.
  const MF = [82,75,69,63,58,53,48];
  const divS = Math.max(0, Math.min(6, Math.floor(angka(u.save.div, 6))));
  const mId = String(p.id).match(/^m-bebas-(\d+)-(\d+)-(\d+)$/);
  const dariTimB = (u.save.teamBFreeAgents || []).some(x => x && String(x.id) === String(p.id));
  if (!dariTimB) {
    const musimS = Math.max(1, Math.floor(angka(u.save.season, 1)));
    const pekanS = Math.max(1, Math.floor(angka(u.save.week, 1)));
    const cocok = mId && Number(mId[3]) < 6 &&
      ((Number(mId[1]) === musimS && Math.abs(Number(mId[2]) - pekanS) <= 1) ||
       (Number(mId[1]) === musimS - 1 && Number(mId[2]) >= 29));
    if (!cocok) return res.json({ ok: false, pesan: 'Pemain ini tidak ada di daftar agen bebas pekan ini.' });
    if (rat > MF[divS] + 12) return res.json({ ok: false, pesan: 'Rating pemain ini di atas batas daftar agen bebas divisimu.' });
    if (age >= 24 && pot > rat + 6) return res.json({ ok: false, pesan: 'Potensi pemain ini tidak cocok dengan daftar agen bebas.' });
  }
  if ((u.save.squad || []).filter(x => x && !x.loanOut).length >= 25)
    return res.json({ ok: false, pesan: 'Skuad penuh (25). Jual pemain dulu.' });
  u.agenBebasDiambil = u.agenBebasDiambil || [];
  if (u.agenBebasDiambil.includes(String(p.id)) ||
      (u.save.squad || []).some(x => x && (String(x.id) === String(p.id) || String(x.originId) === String(p.id))))
    return res.json({ ok: false, pesan: 'Pemain ini sudah kamu rekrut.' });
  const musim = Math.min(4, Math.max(2, Math.floor(angka(b.musim, 2))));
  const val = nilaiTransfer(rat, age, pot);
  const wagePekan = Math.max(500, Math.round(val * 0.0035 / 500) * 500);
  const minta = wagePekan * 30;
  const syarat = Math.round(minta * (musim >= 4 ? 0.94 : musim === 3 ? 0.97 : 1));
  const gajiMusim = Math.floor(angka(b.gajiMusim));
  if (gajiMusim < syarat)
    return res.json({ ok: false, pesan: p.name + ' minta gaji minimal ' + syarat.toLocaleString('id-ID') + '/musim untuk kontrak ' + musim + ' musim.' });
  const biaya = Math.max(10000, Math.round(val * 0.4 / 10000) * 10000);
  const total = biaya + gajiMusim;
  if ((u.sah.coins || 0) < total)
    return res.json({ ok: false, pesan: 'Coin tidak cukup. Bayar sekarang ' + total.toLocaleString('id-ID') + ' (biaya rekrut + gaji musim ini).' });
  const pemain = { ...p, id: 'p-' + Date.now(), originId: String(p.id), rat, age, pot, val,
    wage: Math.max(500, Math.round(gajiMusim / 30 / 500) * 500), contract: musim, starter: false,
    noTransferUntil: Date.now() + 7 * 86400000,
    joinedSeason: u.save.season || 1, joinedWeek: Math.min(u.save.week || 1, 22), clubApps: 0, apps: 0 };
  u.save.squad.push(pemain);
  if (Array.isArray(u.save.teamBFreeAgents)) u.save.teamBFreeAgents = u.save.teamBFreeAgents.filter(x => String(x.id) !== String(p.id));
  u.masukNo = (u.masukNo || 0) + 1;
  u.masuk = [...(u.masuk || []), { no: u.masukNo, pemain }].slice(-100);
  if (u.validasi && u.validasi.pemain) u.validasi.pemain[pemain.id] = { rat, pot, sejak: 0, ratDasar: rat };
  u.agenBebasDiambil.push(String(p.id)); u.agenBebasDiambil = u.agenBebasDiambil.slice(-200);
  if (db.pasar) { db.pasar.bebasDiambil[String(p.id)] = req.nama; feedPasar(((u.save || {}).clubName || req.nama) + ' merekrut agen bebas ' + p.name + '.', 'transfer'); }
  kredit(u, 0, 0, 0, -total);
  simpan();
  res.json({ ok: true, pesan: p.name + ' resmi bergabung! Biaya rekrut ' + biaya.toLocaleString('id-ID') +
    ' + gaji musim ini ' + gajiMusim.toLocaleString('id-ID') + ' sudah dipotong server. Kontrak ' + musim + ' musim.' });
});

// ===== PASAR ONLINE: batch lelang, bebas transfer, pinjaman, feed arena =====
// Semua dibuat dan diselesaikan server. HP hanya menampilkan.
if (!db.pasar) db.pasar = { batch: {}, feed: [], bebasDiambil: {}, pinjamDiambil: {} };
const MF_PASAR = [82, 75, 69, 63, 58, 53, 48];
function feedPasar(text, kind) {
  db.pasar.feed = [...(db.pasar.feed || []), { text, kind: kind || 'transfer', at: Date.now() }].slice(-50);
}
function pekanGlobal() {
  const c = { country: 0, div: 0, group: 0 };
  const musim = musimGrup(c);
  const mulaiMusim = awalGrup(c) + (musim - 1) * 30 * JARAK_TANDING_MS;
  const pekan = Math.min(30, Math.max(1, Math.floor((Date.now() - mulaiMusim) / JARAK_TANDING_MS) + 1));
  return { musim, pekan };
}
function pemainPasar(rnd, div, id, nat) {
  const posList = [['GK','GK'],['CB','DF'],['RB','DF'],['LB','DF'],['CDM','MF'],['CM','MF'],['CAM','MF'],['RW','FW'],['LW','FW'],['ST','FW']];
  const [posDetail, pos] = posList[Math.floor(rnd() * posList.length)];
  const namaNeg = MGR_NEGARA[nat] || MGR_NEGARA[0];
  const ambil = () => namaNeg[Math.floor(rnd() * namaNeg.length)].split(' ');
  const name = ambil()[0] + ' ' + ambil().slice(-1)[0];
  const Q = MF_PASAR[div];
  let rat = Q - 4 + Math.floor(rnd() * 8);
  const tier = Math.floor(rnd() * 1000);
  const cap = tier < 680 ? Q + 2 : tier < 900 ? Q + 5 : tier < 980 ? Q + 8 : Q + 12;
  rat = Math.max(30, Math.min(rat, cap));
  const age = 17 + Math.floor(rnd() * 18);
  let pot = Math.min(99, rat + Math.floor(rnd() * (age <= 21 ? 14 : age <= 25 ? 8 : 4)));
  if (age >= 24 && tier < 980) pot = Math.min(pot, rat + 6);
  const val = nilaiTransfer(rat, age, pot);
  return { id, name, pos, posDetail, age, rat, pot, val, nat,
    wage: Math.max(500, Math.round(val * 0.004 / 500) * 500),
    stam: 80 + Math.floor(rnd() * 18), morale: 70 + Math.floor(rnd() * 25),
    face: Math.floor(rnd() * 400), faceV: 10, contract: 2, story: null, starter: false };
}
function klubNpcPasar(rnd, country, div) {
  const slot = Math.floor(rnd() * 16);
  const peserta = pesertaGrup({ country, div, group: 0 });
  const klub = peserta[slot];
  return { name: klub.clubName, ref: { country, div, idx: slot } };
}
function buatBatch(div, no) {
  const { musim, pekan } = pekanGlobal();
  const items = [];
  for (let i = 0; i < 12; i++) {
    const rnd = acakTetap('pasar-lelang|' + div + '|' + no + '|' + i);
    const nat = rnd() < 0.55 ? 0 : Math.floor(rnd() * 16);
    const p = pemainPasar(rnd, div, 'm-lelang-' + div + '-' + no + '-' + i, nat);
    const sellerDiv = Math.max(0, Math.min(6, div + (rnd() < 0.7 ? 0 : rnd() < 0.5 ? -1 : 1)));
    const seller = klubNpcPasar(rnd, nat, sellerDiv);
    const realSec = [300, 600, 1200, 2100][Math.floor(rnd() * 4)];
    items.push({ id: p.id, type: 'lelang', player: p, seller: seller.name, sellerRef: seller.ref,
      durH: realSec >= 3600 ? 24 : 4, realSec, startPrice: Math.max(10000, Math.round(p.val * 0.8 / 1000) * 1000),
      buyNow: null, signFee: Math.round(p.val * 0.85), loanFee: Math.round(p.val * 0.08),
      bid: 0, leader: null, leaderNama: null, leaderClub: null, history: [], auto: {},
      endsAt: Date.now() + realSec * 1000, resolved: false,
      nextNpcAt: Date.now() + (30 + rnd() * 150) * 1000 });
  }
  db.pasar.batch[div] = { no, mulai: Date.now(), musim, pekan, items };
  feedPasar('Batch lelang baru dibuka: 12 pemain baru di Bursa > Beli > Lelang.', 'bid');
}
function kenaikanBid(item) { return Math.max(5000, Math.round(item.player.val * 0.02 / 1000) * 1000); }
function selesaikanItemPasar(item) {
  item.resolved = true;
  if (item.leaderNama && db.users[item.leaderNama]) {
    const u = db.users[item.leaderNama]; akun(u);
    const skuad = (u.save && u.save.squad) || [];
    if ((u.sah.coins || 0) >= item.bid && skuad.filter(x => x && !x.loanOut).length < 25) {
      const pemain = { ...item.player, id: 'p-' + Date.now() + Math.floor(Math.random() * 999),
        originId: item.id, starter: false, contract: 3, apps: 0, clubApps: 0,
        joinedSeason: (u.save && u.save.season) || 1, joinedWeek: Math.min((u.save && u.save.week) || 1, 22) };
      if (!Array.isArray(u.save.squad)) u.save.squad = [];
      u.save.squad.push(pemain);
      u.masukNo = (u.masukNo || 0) + 1;
      u.masuk = [...(u.masuk || []), { no: u.masukNo, pemain }].slice(-100);
      kredit(u, 0, 0, 0, -item.bid);
      feedPasar(((u.save && u.save.clubName) || item.leaderNama) + ' memenangkan lelang ' + item.player.name + ' seharga ' + item.bid.toLocaleString('id-ID') + ' Coin.', 'bid');
      return;
    }
    feedPasar('Lelang ' + item.player.name + ' batal, pemenang tidak bisa membayar atau skuad penuh.', 'bid');
    return;
  }
  if (item.leaderClub) feedPasar(item.leaderClub + ' memenangkan lelang ' + item.player.name + '.', 'bid');
}
function prosesPasar(div) {
  let batch = db.pasar.batch[div];
  if (!batch) { buatBatch(div, 1); batch = db.pasar.batch[div]; }
  let berubah = false;
  batch.items.forEach(item => {
    if (item.resolved) return;
    if (Date.now() >= item.endsAt) { selesaikanItemPasar(item); berubah = true; return; }
    // bid NPC dari server, dibatasi nilai pemain
    if (Date.now() >= item.nextNpcAt && !item.leaderNama || (Date.now() >= item.nextNpcAt && item.leaderNama)) {
      const rnd = Math.random();
      item.nextNpcAt = Date.now() + (60 + Math.random() * 180) * 1000;
      const hargaBerikut = item.leader ? item.bid + kenaikanBid(item) : item.startPrice;
      if (rnd < 0.55 && hargaBerikut <= item.player.val * 1.1) {
        const seller = klubNpcPasar(Math.random, item.player.nat || 0, div);
        item.bid = hargaBerikut; item.leader = 'npc'; item.leaderNama = null; item.leaderClub = seller.name;
        item.history = [...item.history, { who: 'ai', name: seller.name, amount: item.bid, at: Date.now() }].slice(-8);
        feedPasar(seller.name + ' menawar ' + item.player.name + ' ' + item.bid.toLocaleString('id-ID') + ' Coin.', 'bid');
        berubah = true;
        // auto-bid manager membalas
        Object.entries(item.auto || {}).forEach(([nama, maks]) => {
          const balas = item.bid + kenaikanBid(item);
          if (maks >= balas && db.users[nama]) {
            item.bid = balas; item.leader = 'user'; item.leaderNama = nama;
            item.leaderClub = (db.users[nama].save || {}).clubName || nama;
            item.history = [...item.history, { who: 'user', name: item.leaderClub, amount: balas, at: Date.now() }].slice(-8);
            feedPasar('Auto-bid ' + item.leaderClub + ' membalas untuk ' + item.player.name + '.', 'bid');
          }
        });
      }
    }
  });
  if (batch.items.every(i => i.resolved)) { buatBatch(div, (batch.no || 1) + 1); berubah = true; }
  if (berubah) simpan();
  return db.pasar.batch[div];
}
function daftarMingguan(div, type) {
  const { musim, pekan } = pekanGlobal();
  const out = [];
  for (let i = 0; i < 6; i++) {
    const rnd = acakTetap('pasar-' + type + '|' + div + '|' + musim + '|' + pekan + '|' + i);
    const nat = type === 'bebas' ? (rnd() < 0.6 ? 0 : Math.floor(rnd() * 16)) : Math.floor(rnd() * 16);
    const id = 'm-' + type + '-' + musim + '-' + pekan + '-' + i;
    const p = pemainPasar(rnd, div, id, nat);
    let seller = 'Tanpa klub', sellerRef = null;
    if (type === 'pinjam') { const s = klubNpcPasar(rnd, nat, div); seller = s.name; sellerRef = s.ref; }
    out.push({ id, type, player: p, seller, sellerRef, durH: 24, realSec: 1200,
      startPrice: Math.round(p.val * 0.8), buyNow: null,
      signFee: Math.max(10000, Math.round(p.val * 0.4 / 10000) * 10000),
      loanFee: Math.max(5000, Math.round(p.val * 0.08 / 1000) * 1000) });
  }
  return out;
}
function divPemain(req) {
  const c = db.liga.clubs[req.nama];
  if (c) return Math.max(0, Math.min(6, c.div));
  const u = db.users[req.nama];
  return Math.max(0, Math.min(6, Math.floor(angka(u && u.save && u.save.div, 6))));
}
app.get('/api/pasar', cekToken, (req, res) => {
  const div = divPemain(req);
  const batch = prosesPasar(div);
  const lelang = batch.items.map(item => ({ ...item, auto: undefined, nextNpcAt: undefined,
    _bidState: { bid: item.bid || item.startPrice,
      leader: item.leaderNama === req.nama ? 'user' : item.leader ? 'ai' : 'none',
      leaderClub: item.leaderClub ? { name: item.leaderClub, country: item.player.nat || 0, div, idx: 0 } : null,
      endsAt: item.endsAt, history: item.history, resolved: item.resolved,
      autoMax: (item.auto || {})[req.nama] || null } }));
  const bebas = daftarMingguan(div, 'bebas').filter(x => !db.pasar.bebasDiambil[x.id]);
  const pinjam = daftarMingguan(div, 'pinjam').filter(x => !db.pasar.pinjamDiambil[x.id]);
  res.json({ div, lelang, bebas, pinjam, feed: (db.pasar.feed || []).slice(-5).reverse() });
});
app.post('/api/pasar/bid', cekToken, (req, res) => {
  const div = divPemain(req);
  const batch = prosesPasar(div);
  const item = batch.items.find(x => x.id === (req.body || {}).id);
  if (!item || item.resolved || Date.now() >= item.endsAt) return res.json({ ok: false, pesan: 'Lelang ini sudah ditutup.' });
  if (item.leaderNama === req.nama && !(req.body || {}).autoMax) return res.json({ ok: false, pesan: 'Kamu sedang memimpin lelang ini.' });
  const u = db.users[req.nama]; akun(u);
  if ((req.body || {}).autoMax) {
    const maks = Math.floor(Number(req.body.autoMax) || 0);
    if (maks <= item.bid) return res.json({ ok: false, pesan: 'Batas auto-bid harus di atas bid saat ini.' });
    item.auto[req.nama] = maks; simpan();
    return res.json({ ok: true, pesan: 'Auto-bid aktif sampai ' + maks.toLocaleString('id-ID') + ' Coin.' });
  }
  const aktif = batch.items.filter(x => !x.resolved && (x.leaderNama === req.nama || x.history.some(h => h.who === 'user' && h.name === ((u.save || {}).clubName || ''))));
  if (aktif.length >= 5 && !aktif.some(x => x.id === item.id)) return res.json({ ok: false, pesan: 'Bid aktifmu sudah 5/5, batas maksimal.' });
  if (((u.save && u.save.squad) || []).filter(x => x && !x.loanOut).length >= 25) return res.json({ ok: false, pesan: 'Skuad penuh. Jual pemain dulu.' });
  const jumlah = item.leader ? item.bid + kenaikanBid(item) : item.startPrice;
  const terkunci = batch.items.filter(x => !x.resolved && x.leaderNama === req.nama && x.id !== item.id).reduce((t, x) => t + x.bid, 0);
  if ((u.sah.coins || 0) - terkunci < jumlah) return res.json({ ok: false, pesan: 'Coin bebasmu tidak cukup untuk bid ini.' });
  const sebelum = item.leaderClub;
  item.bid = jumlah; item.leader = 'user'; item.leaderNama = req.nama;
  item.leaderClub = (u.save || {}).clubName || req.nama;
  if (item.endsAt - Date.now() <= 60000) item.endsAt = Date.now() + 60000;
  item.history = [...item.history, { who: 'user', name: item.leaderClub, amount: jumlah, at: Date.now() }].slice(-8);
  feedPasar(item.leaderClub + ' menawar ' + item.player.name + ' ' + jumlah.toLocaleString('id-ID') + ' Coin' + (sebelum ? ', melewati ' + sebelum : '') + '.', 'bid');
  simpan();
  res.json({ ok: true, pesan: 'Bid masuk, kamu memimpin di ' + jumlah.toLocaleString('id-ID') + ' Coin.' });
});
app.post('/api/pasar/pinjam', cekToken, (req, res) => {
  const div = divPemain(req);
  const item = daftarMingguan(div, 'pinjam').find(x => x.id === (req.body || {}).id);
  if (!item || db.pasar.pinjamDiambil[item.id]) return res.json({ ok: false, pesan: 'Pemain pinjaman ini sudah diambil klub lain.' });
  const u = db.users[req.nama]; akun(u);
  if (!u.save || !Array.isArray(u.save.squad)) return res.json({ ok: false, pesan: 'Save klub belum ada di server.' });
  if (u.save.squad.filter(x => x && !x.loanOut).length >= 25) return res.json({ ok: false, pesan: 'Skuad penuh. Jual pemain dulu.' });
  if ((u.sah.coins || 0) < item.loanFee) return res.json({ ok: false, pesan: 'Coin tidak cukup untuk biaya pinjaman.' });
  const pemain = { ...item.player, id: 'p-' + Date.now(), originId: item.id, starter: false,
    loan: true, loanFrom: item.seller, contract: 1, apps: 0, clubApps: 0,
    joinedSeason: u.save.season || 1, joinedWeek: Math.min(u.save.week || 1, 22) };
  u.save.squad.push(pemain);
  u.masukNo = (u.masukNo || 0) + 1;
  u.masuk = [...(u.masuk || []), { no: u.masukNo, pemain }].slice(-100);
  db.pasar.pinjamDiambil[item.id] = req.nama;
  kredit(u, 0, 0, 0, -item.loanFee);
  feedPasar(((u.save || {}).clubName || req.nama) + ' meminjam ' + item.player.name + ' dari ' + item.seller + '.', 'transfer');
  simpan();
  res.json({ ok: true, pesan: item.player.name + ' dipinjam semusim dari ' + item.seller + '. Biaya ' + item.loanFee.toLocaleString('id-ID') + ' Coin dipotong server.' });
});


// ===== CHAT PRIBADI ANTAR MANAGER ASLI =====
if (!db.chatPribadi) db.chatPribadi = {};
function kunciChat(a, b) { return [a, b].sort().join('|'); }
function cariAkun(target) {
  const t = String(target || '').trim().toLowerCase();
  return Object.keys(db.users).find(n => n.toLowerCase() === t ||
    (((db.users[n].save || {}).manager || '').toLowerCase() === t)) || null;
}
app.get('/api/chat-pribadi', cekToken, (req, res) => {
  const ke = cariAkun(req.query.ke);
  if (!ke) return res.json({ pesan: [] });
  const daftar = db.chatPribadi[kunciChat(req.nama, ke)] || [];
  res.json({ pesan: daftar.slice(-80).map(m => ({ teks: m.teks, ts: m.ts, me: m.dari === req.nama })) });
});
app.post('/api/chat-pribadi', cekToken, (req, res) => {
  const ke = cariAkun((req.body || {}).ke);
  const teks = String((req.body || {}).teks || '').trim().slice(0, 300);
  if (!ke || ke === req.nama) return res.json({ ok: false, pesan: 'Manager tidak ditemukan.' });
  if (!teks) return res.json({ ok: false });
  const u = db.users[req.nama]; temanInit(u);
  if (!u.teman.includes(ke)) return res.json({ ok: false, pesan: 'Chat pribadi hanya untuk kawan yang sudah diterima.' });
  const k = kunciChat(req.nama, ke);
  db.chatPribadi[k] = [...(db.chatPribadi[k] || []), { dari: req.nama, teks, ts: Date.now() }].slice(-200);
  simpan(); res.json({ ok: true });
});

// ===== STAFF CLUB: kandidat, rekrut, pecat dari server =====
const STAFF_ROLE = [['academy','Pencari Bakat'],['fitness','Fisik'],['psikolog','Psikolog'],['medical','Fisioterapis']];
const STAFF_LEVEL = [['Pemula',50000,5000],['Senior',200000,20000],['Profesional',600000,60000],['Elite',2500000,250000],['Legend',5000000,500000]];
function kandidatStaff(nama) {
  const { musim, pekan } = pekanGlobal();
  const dipakai = new Set();
  const out = [];
  STAFF_ROLE.forEach(([role, roleLabel]) => {
    STAFF_LEVEL.forEach(([level, cost, gaji], levelIdx) => {
      const rnd = acakTetap('staff|' + nama + '|' + musim + '|' + pekan + '|' + role + '|' + levelIdx);
      let name = '';
      for (let c = 0; c < 80; c++) {
        const indo = rnd() < 0.3;
        const A_ = indo ? NAMA_INDO_A : NAMA_ASING_A, B_ = indo ? NAMA_INDO_B : NAMA_ASING_B;
        name = A_[Math.floor(rnd() * A_.length)] + ' ' + B_[Math.floor(rnd() * B_.length)];
        if (!dipakai.has(name)) break;
      }
      dipakai.add(name);
      out.push({ role, roleLabel, level, levelIdx, cost, gaji, name });
    });
  });
  return out;
}
app.get('/api/staff/kandidat', cekToken, (req, res) => {
  res.json({ kandidat: kandidatStaff(req.nama) });
});
app.post('/api/staff/rekrut', cekToken, (req, res) => {
  const u = db.users[req.nama]; akun(u);
  if (!u.save) return res.json({ ok: false, pesan: 'Save klub belum ada di server.' });
  const b = req.body || {};
  const k = kandidatStaff(req.nama).find(x => x.role === b.role && x.levelIdx === Math.floor(Number(b.levelIdx)));
  if (!k) return res.json({ ok: false, pesan: 'Kandidat staff tidak ada di daftar pekan ini.' });
  const sv = u.save;
  sv.staff = sv.staff || {}; sv.staffLevel = sv.staffLevel || {};
  const kursi = [null, 'staff2', 'staff3', 'staff4'];
  const levelAda = [];
  if (sv.staff[k.role]) levelAda.push(sv.staffLevel[k.role]);
  kursi.slice(1).forEach(key => { if (sv[key] && sv[key][k.role]) levelAda.push(sv[key][k.role].level); });
  if (levelAda.includes(k.levelIdx)) return res.json({ ok: false, pesan: 'Staff level ' + k.level + ' sudah ada di posisi ini.' });
  const kap = (u.sah.premium > Date.now()) ? 4 : 2;
  const terisi = (sv.staff[k.role] ? 1 : 0) + kursi.slice(1).filter(key => sv[key] && sv[key][k.role]).length;
  if (terisi >= kap) return res.json({ ok: false, pesan: 'Kursi staff posisi ini penuh (' + kap + '). Pecat satu dulu.' });
  if ((u.sah.coins || 0) < k.cost) return res.json({ ok: false, pesan: 'Coin tidak cukup untuk merekrut staff ini.' });
  if (!sv.staff[k.role]) { sv.staff[k.role] = k.name; sv.staffLevel[k.role] = k.levelIdx; }
  else {
    const key = kursi.slice(1).find(key => !(sv[key] && sv[key][k.role]));
    sv[key] = sv[key] || {}; sv[key][k.role] = { name: k.name, level: k.levelIdx };
  }
  kredit(u, 0, 0, 0, -k.cost); simpan();
  res.json({ ok: true, pesan: k.name + ' resmi jadi staff ' + k.roleLabel + ' level ' + k.level + '.' });
});
app.post('/api/staff/pecat', cekToken, (req, res) => {
  const u = db.users[req.nama];
  if (!u.save) return res.json({ ok: false, pesan: 'Save klub belum ada di server.' });
  const b = req.body || {}, sv = u.save;
  sv.staff = sv.staff || {}; sv.staffLevel = sv.staffLevel || {};
  const kursi = Math.max(1, Math.min(4, Math.floor(Number(b.kursi) || 1)));
  if (kursi === 1) {
    if (!sv.staff[b.role]) return res.json({ ok: false, pesan: 'Kursi ini kosong.' });
    const nama = sv.staff[b.role];
    delete sv.staff[b.role]; delete sv.staffLevel[b.role];
    (sv.legends || []).forEach(lg => { if (lg && lg.name === nama && lg.role === b.role) delete lg.role; });
    if (sv.staff2 && sv.staff2[b.role]) {
      sv.staff[b.role] = sv.staff2[b.role].name; sv.staffLevel[b.role] = sv.staff2[b.role].level;
      delete sv.staff2[b.role];
    }
    simpan(); return res.json({ ok: true, pesan: nama + ' dipecat.' });
  }
  const key = 'staff' + kursi;
  if (!sv[key] || !sv[key][b.role]) return res.json({ ok: false, pesan: 'Kursi ini kosong.' });
  const nama = sv[key][b.role].name; delete sv[key][b.role];
  (sv.legends || []).forEach(lg => { if (lg && lg.name === nama && lg.role === b.role) delete lg.role; });
  simpan(); res.json({ ok: true, pesan: nama + ' dipecat.' });
});

// ===== TAWARAN NPC: disimpan dan diselesaikan server =====
if (!db.tawaranNpc) db.tawaranNpc = {};
app.post('/api/transfer/tawaran-jawab', cekToken, (req, res) => {
  const u = db.users[req.nama]; akun(u);
  const t = db.tawaranNpc[req.nama];
  const b = req.body || {};
  if (!t || t.pemainId !== b.pemainId) return res.json({ ok: false, pesan: 'Tawaran ini sudah tidak berlaku.' });
  if (b.aksi === 'tolak') { delete db.tawaranNpc[req.nama]; simpan(); return res.json({ ok: true, pesan: 'Tawaran ditolak.' }); }
  if (b.aksi === 'nego') {
    const minta = Math.floor(Number(b.minta) || 0);
    if (minta <= t.harga) return res.json({ ok: false, pesan: 'Minta di atas tawaran sekarang.' });
    if (minta <= t.cap) { t.harga = minta; simpan(); return res.json({ ok: true, diterima: true, harga: minta, pesan: t.dari + ' setuju di ' + minta.toLocaleString('id-ID') + ' Coin. Terima untuk menjual.' }); }
    const balas = Math.round((t.harga + Math.min(minta, t.cap)) / 2 / 1000) * 1000;
    if (balas > t.harga) { t.harga = balas; simpan(); return res.json({ ok: true, diterima: false, harga: balas, pesan: t.dari + ' naik ke ' + balas.toLocaleString('id-ID') + ' Coin.' }); }
    delete db.tawaranNpc[req.nama]; simpan();
    return res.json({ ok: true, mundur: true, pesan: t.dari + ' mundur, terlalu mahal.' });
  }
  // terima
  const idx = (u.save.squad || []).findIndex(p => p && p.id === t.pemainId);
  if (idx < 0) { delete db.tawaranNpc[req.nama]; simpan(); return res.json({ ok: false, pesan: 'Pemainnya sudah tidak ada di skuad.' }); }
  if (u.save.squad.length <= 14) return res.json({ ok: false, pesan: 'Skuad terlalu tipis, minimal 14 pemain.' });
  const p = u.save.squad[idx];
  u.save.squad.splice(idx, 1);
  const bersih = Math.round(t.harga * 0.95);
  delete db.tawaranNpc[req.nama];
  kredit(u, 0, 0, 0, bersih); simpan();
  res.json({ ok: true, pesan: p.name + ' terjual ke ' + t.dari + '. Kamu menerima ' + bersih.toLocaleString('id-ID') + ' Coin setelah komisi 5%.' });
});


// ===== LEGENDA JADI STAFF, SPONSOR, FASILITAS: server =====
app.post('/api/staff/legenda', cekToken, (req, res) => {
  const u = db.users[req.nama]; akun(u);
  if (!u.save) return res.json({ ok:false, pesan:'Save klub belum ada di server.' });
  const b = req.body || {}, sv = u.save;
  const lg = (sv.legends || []).find(x => x && x.name === b.nama && !x.role);
  if (!lg) return res.json({ ok:false, pesan:'Legenda itu tidak ada atau sudah jadi staff.' });
  if (!['academy','fitness','psikolog','medical'].includes(b.role))
    return res.json({ ok:false, pesan:'Posisi staff tidak dikenal.' });
  sv.staff = sv.staff || {}; sv.staffLevel = sv.staffLevel || {};
  const kap = (u.sah.premium > Date.now()) ? 4 : 2;
  const terisi = (sv.staff[b.role] ? 1 : 0) +
    ['staff2','staff3','staff4'].filter(k => sv[k] && sv[k][b.role]).length;
  if (terisi >= kap) return res.json({ ok:false, pesan:'Posisi itu penuh ' + kap + '/' + kap + '. Pecat 1 dulu.' });
  if ((u.sah.coins || 0) < 750000) return res.json({ ok:false, pesan:'Butuh 750.000 Coin untuk merekrut legenda.' });
  if (!sv.staff[b.role]) { sv.staff[b.role] = lg.name; delete sv.staffLevel[b.role]; }
  else {
    const key = ['staff2','staff3','staff4'].find(k => !(sv[k] && sv[k][b.role]));
    sv[key] = sv[key] || {}; sv[key][b.role] = { name: lg.name, level: null };
  }
  lg.role = b.role;
  kredit(u, 0, 0, 0, -750000); simpan();
  res.json({ ok:true, pesan: lg.name + ' resmi jadi staff.' });
});
app.post('/api/sponsor/pilih', cekToken, (req, res) => {
  const u = db.users[req.nama]; akun(u);
  if (!u.save) return res.json({ ok:false, pesan:'Save klub belum ada di server.' });
  const id = String((req.body || {}).id || '');
  const sp = MESIN.sponsor[id];
  if (!sp) return res.json({ ok:false, pesan:'Sponsor tidak dikenal.' });
  if (u.save.sponsor) return res.json({ ok:false, pesan:'Kontrak sponsor aktif sampai akhir musim.' });
  let bonus = sp.bonus;
  const country = Number(u.save.country) || 0;
  if (country === 0 || country === 13) bonus = Math.round(bonus * 1.35);
  u.save.sponsor = id;
  u.save.fin = u.save.fin || {}; u.save.fin.sponsor = (Number(u.save.fin.sponsor) || 0) + bonus;
  u.sponsorSejak = { id, season: Number(u.save.season) || 1 };
  kredit(u, 0, 0, 0, bonus); simpan();
  res.json({ ok:true, pesan:'Kontrak ditandatangani! Bonus ' + bonus.toLocaleString('id-ID') + ' Coin diterima.' });
});
app.post('/api/fasilitas/naik', cekToken, (req, res) => {
  const u = db.users[req.nama]; akun(u);
  if (!u.save) return res.json({ ok:false, pesan:'Save klub belum ada di server.' });
  const id = String((req.body || {}).id || '');
  if (!['stadium','training','academy','medical'].includes(id))
    return res.json({ ok:false, pesan:'Fasilitas tidak dikenal.' });
  u.save.facilities = u.save.facilities || {};
  const lv = Math.max(1, Math.min(10, Number(u.save.facilities[id]) || 1));
  if (lv >= 10) return res.json({ ok:false, pesan:'Fasilitas ini sudah level maksimal.' });
  const biaya = MESIN.fasilitas[lv + 1];
  if ((u.sah.coins || 0) < biaya)
    return res.json({ ok:false, pesan:'Uang klub belum cukup. Butuh ' + biaya.toLocaleString('id-ID') + ' Coin.' });
  u.save.facilities[id] = lv + 1;
  kredit(u, 0, 0, 0, -biaya); simpan();
  res.json({ ok:true, pesan:'Fasilitas naik ke level ' + (lv + 1) + '.' });
});

// ===== SISA LOKAL: latihan, janji peran, fisio, akademi, pinjam NPC, pindah negara =====
app.post('/api/latihan/sesi', cekToken, (req, res) => {
  const u = db.users[req.nama]; akun(u);
  if (!u.save || !Array.isArray(u.save.squad)) return res.json({ ok:false, pesan:'Save klub belum ada di server.' });
  const intensitas = String((req.body || {}).intensitas || '');
  const tabel = { pemulihan:{ label:'Pemulihan', base:5 }, normal:{ label:'Normal', base:12 }, intens:{ label:'Intens', base:20 } };
  if (!tabel[intensitas]) return res.json({ ok:false, pesan:'Pilih intensitas dulu.' });
  const hari = hariJakarta();
  const premium = (u.sah.premium || 0) > Date.now();
  let tr = u.save.training;
  if (!tr || tr.dayKey !== hari) tr = { dayKey:hari, sesi:0, dipilih:[], done:false };
  if (tr.done || (tr.sesi || 0) >= (premium ? 2 : 1))
    return res.json({ ok:false, pesan:'Latihan hari ini sudah selesai. Berikutnya besok.' });
  if ((tr.dipilih || []).includes(intensitas))
    return res.json({ ok:false, pesan:tabel[intensitas].label + ' sudah dipilih hari ini, pilih yang lain.' });
  const lv = Math.max(1, Math.min(10, angka((u.save.facilities || {}).training, 1)));
  const kb = MESIN.kb[lv];
  const stamDelta = intensitas === 'pemulihan' ? kb.pemulihan : intensitas === 'intens' ? kb.intens : 0;
  const naik = [], gains = {};
  for (const p of u.save.squad) {
    if (!p || p.loanOut || angka(p.inj, 0) > 0) continue;
    p.stam = Math.max(0, Math.min(100, angka(p.stam, 100) + stamDelta));
    if (angka(p.rat, 0) >= angka(p.pot, 0)) { p.xp = 0; continue; }
    let gain = tabel[intensitas].base + lv * 2;
    if (angka(p.age, 99) <= 23) gain = Math.round(gain * 1.2);
    if (angka(u.save.expBoostUntil, 0) > Date.now()) gain *= 2;
    gains[p.id] = gain;
    p.xp = angka(p.xp, 0) + gain;
    const cost = mesinXpCost(p);
    if (cost > 0 && p.xp >= cost && p.rat < p.pot) { p.xp -= cost; p.rat += 1; naik.push(p.name); }
  }
  tr.sesi = (tr.sesi || 0) + 1;
  tr.dipilih = [...(tr.dipilih || []), intensitas];
  tr.done = tr.sesi >= (premium ? 2 : 1);
  tr.intensity = intensitas; tr.selected = tr.done ? intensitas : null;
  tr.stamDelta = stamDelta; tr.gains = gains; tr.dayKey = hari;
  u.save.training = tr; simpan();
  res.json({ ok:true, pesan:'Latihan ' + tabel[intensitas].label + ' selesai.' +
    (naik.length ? ' ' + naik.length + ' pemain naik kemampuan: ' + naik.join(', ') + '.' : ' Progres XP tersimpan.') });
});
app.post('/api/pemain/janji-peran', cekToken, (req, res) => {
  const u = db.users[req.nama]; akun(u);
  if (!u.save || !Array.isArray(u.save.squad)) return res.json({ ok:false, pesan:'Save klub belum ada di server.' });
  const b = req.body || {};
  const p = u.save.squad.find(x => x && String(x.id) === String(b.pemainId));
  if (!p) return res.json({ ok:false, pesan:'Pemain tidak ada di skuad.' });
  if (p.loanOut) return res.json({ ok:false, pesan:p.name + ' sedang dipinjamkan.' });
  if (p.promiseRole && angka(p.promiseRole.season, 0) === angka(u.save.season, 1))
    return res.json({ ok:false, pesan:'Peran ' + p.name + ' sudah dijanjikan musim ini.' });
  const role = b.role === 'starter' ? 'starter' : 'rotasi';
  p.promiseRole = { role, season:u.save.season, fromWeek:Math.min(u.save.week || 1, 22), status:'active', log:[] };
  p.morale = Math.max(20, Math.min(99, angka(p.morale, 60) + 8));
  simpan();
  res.json({ ok:true, pesan:'Janji peran ' + (role === 'starter' ? 'Starter' : 'Rotasi') + ' untuk ' + p.name + '. Moral +8.' });
});
app.post('/api/pemain/fisio-kilat', cekToken, (req, res) => {
  const u = db.users[req.nama]; akun(u);
  if (!u.save) return res.json({ ok:false, pesan:'Save klub belum ada di server.' });
  const semua = [...(u.save.squad || []), ...(u.save.academy || [])];
  const p = semua.find(x => x && String(x.id) === String((req.body || {}).pemainId));
  if (!p || !(angka(p.inj, 0) > 0)) return res.json({ ok:false, pesan:'Pemain ini tidak sedang cedera.' });
  if (p.physioUsed) return res.json({ ok:false, pesan:'Fisioterapi kilat sudah dipakai untuk cedera ini.' });
  const biaya = Math.max(5, Math.min(50, 5 + angka(p.injSev, 1) * 5 + Math.floor(angka(p.inj, 0) / 2)));
  if ((u.sah.gems || 0) < biaya)
    return res.json({ ok:false, pesan:'Diamond tidak cukup. Butuh ' + biaya + ' Diamond.' });
  p.physioUsed = true;
  p.inj = Math.floor(angka(p.inj, 0) / 2);
  if (p.inj === 0) { p.injType = null; p.injSev = 0; p.forced = false; }
  kredit(u, -biaya, 0, 0, 0); simpan();
  res.json({ ok:true, pesan:p.inj === 0 ? p.name + ' pulih! Fisioterapi kilat -' + biaya + ' Diamond.'
    : 'Sisa cedera ' + p.name + ' jadi ~' + p.inj + ' pekan. Fisioterapi kilat -' + biaya + ' Diamond.' });
});
app.post('/api/akademi/promosi', cekToken, (req, res) => {
  const u = db.users[req.nama]; akun(u);
  if (!u.save || !Array.isArray(u.save.academy)) return res.json({ ok:false, pesan:'Save klub belum ada di server.' });
  const idx = u.save.academy.findIndex(x => x && String(x.id) === String((req.body || {}).pemainId));
  if (idx < 0) return res.json({ ok:false, pesan:'Pemain tidak ada di akademi.' });
  if (((u.save.squad) || []).filter(x => x && !x.loanOut).length >= 25)
    return res.json({ ok:false, pesan:'Skuad penuh. Jual pemain dulu.' });
  const p = u.save.academy.splice(idx, 1)[0];
  p.starter = false; p.wait = 0; p.contract = Math.max(angka(p.contract, 0), 3);
  p.apps = 0; p.clubApps = 0;
  p.joinedSeason = u.save.season; p.joinedWeek = Math.min(u.save.week || 1, 22);
  if (!Array.isArray(u.save.squad)) u.save.squad = [];
  u.save.squad.push(p); simpan();
  res.json({ ok:true, pesan:p.name + ' dipromosikan ke skuad utama.' });
});
app.post('/api/akademi/lepas', cekToken, (req, res) => {
  const u = db.users[req.nama]; akun(u);
  if (!u.save || !Array.isArray(u.save.academy)) return res.json({ ok:false, pesan:'Save klub belum ada di server.' });
  const p = u.save.academy.find(x => x && String(x.id) === String((req.body || {}).pemainId));
  if (!p) return res.json({ ok:false, pesan:'Pemain tidak ada di akademi.' });
  u.save.academy = u.save.academy.filter(x => x !== p); simpan();
  res.json({ ok:true, pesan:p.name + ' dilepas dari akademi.' });
});
app.post('/api/transfer/pinjam-klub', cekToken, (req, res) => {
  const u = db.users[req.nama]; akun(u);
  if (!u.save) return res.json({ ok:false, pesan:'Save klub belum ada di server.' });
  const b = req.body || {}, asal = b.pemain || {};
  if (!asal.name || !asal.pos) return res.json({ ok:false, pesan:'Data pemain tidak lengkap.' });
  if (angka(asal.inj, 0) > 0) return res.json({ ok:false, pesan:asal.name + ' sedang cedera, tidak bisa dipinjam.' });
  const wonder = angka(asal.age, 99) <= 21 && angka(asal.pot, 0) >= 88;
  if (wonder && asal.starter) return res.json({ ok:false, pesan:'Klub asal tidak mau meminjamkan wonderkid starter-nya.' });
  if (asal.starter && b.durasi === 'half')
    return res.json({ ok:false, pesan:'Starter hanya dilepas untuk pinjaman 1 musim penuh.' });
  if (((u.save.squad) || []).filter(x => x && !x.loanOut).length >= 25)
    return res.json({ ok:false, pesan:'Skuad penuh. Jual pemain dulu.' });
  const div = Math.max(0, Math.min(6, angka(u.save.div, 6)));
  const batasRat = [92, 88, 84, 80, 76, 72, 68][div];
  const rat = Math.max(30, Math.min(batasRat, angka(asal.rat, 50)));
  const pot = Math.max(rat, Math.min(99, angka(asal.pot, rat)));
  const pemain = { ...asal, rat, pot, id:'p-' + Date.now() + Math.floor(Math.random()*999),
    originId:asal.id || null, starter:false, listed:false, loanOut:false, loan:true,
    apps:0, clubApps:0, joinedSeason:u.save.season, joinedWeek:Math.min(u.save.week || 1, 22),
    loanFromClub:String(b.klubAsal || 'Klub NPC').slice(0, 60) };
  pemain.val = nilaiPemainSrv(pemain);
  let fee = Math.round(pemain.val * (b.durasi === 'half' ? 0.05 : 0.08) *
    (asal.starter ? 1.4 : 1) * (wonder ? 1.3 : 1));
  if (b.opsiBeli) {
    fee += Math.round(fee * 0.25);
    pemain.loanBuyOption = Math.round(pemain.val * (wonder ? 1.15 : pot >= 85 ? 1.08 : asal.starter ? 1.05 : angka(asal.age,0) >= 30 ? 0.92 : 1));
  } else pemain.loanBuyOption = null;
  if (b.durasi === 'half') pemain.loanReturnWeek = Math.min(23, angka(u.save.week, 1) + 11);
  if ((u.sah.coins || 0) < fee)
    return res.json({ ok:false, pesan:'Coin tidak cukup. Biaya pinjam ' + fee.toLocaleString('id-ID') + '.' });
  if (!Array.isArray(u.save.squad)) u.save.squad = [];
  u.save.squad.push(pemain);
  u.masukNo = (u.masukNo || 0) + 1;
  u.masuk = [...(u.masuk || []), { no:u.masukNo, pemain }].slice(-100);
  u.save.fin = u.save.fin || {}; u.save.fin.transfer = (Number(u.save.fin.transfer) || 0) - fee;
  kredit(u, 0, 0, 0, -fee); simpan();
  res.json({ ok:true, pesan:pemain.name + ' resmi dipinjam dari ' + pemain.loanFromClub +
    ' seharga ' + fee.toLocaleString('id-ID') + ' Coin.' });
});
app.post('/api/klub/pindah-negara', cekToken, (req, res) => {
  const u = db.users[req.nama]; akun(u);
  if (!u.save) return res.json({ ok:false, pesan:'Save klub belum ada di server.' });
  const tujuan = Math.floor(angka((req.body || {}).negara, -1));
  if (tujuan < 0 || tujuan > 15) return res.json({ ok:false, pesan:'Negara tujuan tidak dikenal.' });
  if (tujuan === angka(u.save.country, 0)) return res.json({ ok:false, pesan:'Itu negara klubmu sekarang.' });
  if (!(angka(u.save.week, 1) > 30))
    return res.json({ ok:false, pesan:'Pindah negara hanya bisa di jeda akhir musim.' });
  const biaya = angka(u.save.countryMoves, 0) === 0 ? 0 : 100;
  if ((u.sah.gems || 0) < biaya)
    return res.json({ ok:false, pesan:'Diamond tidak cukup. Pindah berikutnya 100 Diamond.' });
  u.save.countryMoves = angka(u.save.countryMoves, 0) + 1;
  u.save.country = tujuan; u.save.div = 6;
  u.save.slot = Math.floor(Math.random() * 16);
  u.save.res = {}; u.save.teamBDiv = 6;
  const klub = db.liga && db.liga.clubs && db.liga.clubs[req.nama];
  if (klub) { klub.country = tujuan; klub.div = 6; klub.group = 0; klub.slot = u.save.slot; }
  if (biaya) kredit(u, -biaya, 0, 0, 0);
  simpan();
  res.json({ ok:true, pesan:'Klubmu pindah negara dan mulai lagi dari Divisi 7.' +
    (biaya ? ' Biaya 100 Diamond.' : ' Pindah pertama gratis.') });
});

app.post('/api/pratinjau/beli', cekToken, (req, res) => {
  const u = db.users[req.nama]; akun(u);
  if (!u.save) return res.json({ ok:false, pesan:'Save klub belum ada di server.' });
  const b = req.body || {};
  if (b.jenis !== 'scout') return res.json({ ok:false, pesan:'Jenis pratinjau tidak dikenal.' });
  const key = angka(u.save.season, 1) + '-' + Math.min(angka(u.save.week, 1), 30);
  let pv = u.save.preview;
  if (!pv || pv.key !== key) pv = { key, locked:null, scout:false };
  if (pv.scout) return res.json({ ok:false, pesan:'Laporan lawan sudah aktif untuk laga ini.' });
  const harga = Math.max(3, Math.min(30, Math.floor(angka(b.harga, 5))));
  if ((u.sah.gems || 0) < harga)
    return res.json({ ok:false, pesan:'Diamond tidak cukup. Butuh ' + harga + ' Diamond, saldomu ' + (u.sah.gems || 0) + '. Top up Diamond di TOKO.' });
  pv.scout = true; delete pv.smoke; u.save.preview = pv;
  kredit(u, -harga); simpan();
  res.json({ ok:true, pesan:'Laporan lawan terbuka, -' + harga + ' Diamond. Taktik persis lawan terlihat di bawah.' });
});

app.post('/api/kontrak/perpanjang', cekToken, (req, res) => {
  const u = db.users[req.nama]; akun(u);
  if (!u.save) return res.json({ ok:false, pesan:'Save klub belum ada di server.' });
  const b = req.body || {};
  const p = (u.save.squad || []).find(x => x && String(x.id) === String(b.pemainId));
  if (!p) return res.json({ ok:false, pesan:'Pemain tidak ada di skuadmu.' });
  if (p.loan || p.loanOut) return res.json({ ok:false, pesan:'Pemain pinjaman tidak bisa dinegosiasi di sini.' });
  const years = Math.max(1, Math.min(5, Math.floor(angka(b.years, 2))));
  const bonus = Math.max(0, Math.min(5000000, Math.floor(angka(b.bonus, 0))));
  const wageMusim = Math.max(15000, Math.min(20000000, Math.floor(angka(b.wage, 0))));
  if (wageMusim < Math.round(angka(p.wage, 0) * 30 * 0.85))
    return res.json({ ok:false, pesan:'Agen ' + p.name + ' menolak. Gaji tawaranmu terlalu di bawah gaji sekarang, naikkan dulu.' });
  if ((u.sah.coins || 0) < bonus)
    return res.json({ ok:false, pesan:'Uang klub tidak cukup untuk bonus tanda tangan ' + bonus.toLocaleString('id-ID') + ' Coin.' });
  const musimDepan = angka(u.save.week, 1) > 30;
  p.wage = Math.max(500, Math.round(wageMusim / 30 / 500) * 500);
  p.contract = Math.max(1, angka(p.contract, 1)) + years;
  p.rolePromise = { role:String(b.role || 'rotasi').slice(0, 20),
    season:musimDepan ? angka(u.save.season, 1) + 1 : angka(u.save.season, 1),
    fromWeek:musimDepan ? 1 : Math.min(angka(u.save.week, 1), 30), appsAtStart:angka(p.apps, 0) };
  p.negLockKey = null;
  p.morale = Math.max(20, Math.min(99, angka(p.morale, 60) + 4));
  if (u.save.fin) u.save.fin.wages = angka(u.save.fin.wages, 0) + bonus;
  kredit(u, 0, 0, 0, -bonus); simpan();
  res.json({ ok:true, pesan:'Sepakat! Kontrak ' + p.name + ' diperpanjang ' + years + ' musim.' });
});

app.post('/api/barter/jawab', cekToken, (req, res) => {
  const b = req.body || {};
  const t = db.barter.find(x => x.id === b.id && x.ke === req.nama && x.status === 'menunggu');
  if (!t) return res.json({ ok: false, pesan: 'Tawaran sudah tidak ada.' });
  if (b.aksi === 'tolak') { t.status = 'ditolak'; simpan(); return res.json({ ok: true, pesan: 'Tawaran ditolak.' }); }
  if (b.aksi === 'nego') {
    const coinNego = Math.abs(Math.floor(Number(b.coin) || 0));
    const pAwalDari = cariPemainAkun(t.dari, t.pemainSayaId), pAwalKe = cariPemainAkun(t.ke, t.pemainDiaId);
    if (!pAwalDari || !pAwalKe) return res.json({ ok: false, pesan: 'Pemainnya sudah pindah, barter batal.' });
    const tidakAdilNego = barterAdil(pAwalKe, pAwalDari, coinNego);
    if (tidakAdilNego) return res.json({ ok: false, pesan: tidakAdilNego });
    t.coin = coinNego;
    const dari = t.dari; t.dari = t.ke; t.ke = dari;
    const ps = t.pemainSayaId; t.pemainSayaId = t.pemainDiaId; t.pemainDiaId = ps;
    simpan(); return res.json({ ok: true, pesan: 'Nego balik terkirim.' });
  }
  if (b.aksi !== 'terima') return res.json({ ok: false, pesan: 'Aksi tidak dikenal.' });
  const uDari = db.users[t.dari], uKe = db.users[t.ke];
  const pDari = cariPemainAkun(t.dari, t.pemainSayaId), pKe = cariPemainAkun(t.ke, t.pemainDiaId);
  if (!pDari || !pKe) { t.status = 'batal'; simpan(); return res.json({ ok: false, pesan: 'Pemainnya sudah pindah, barter batal.' }); }
  const tidakAdilTerima = barterAdil(pDari, pKe, t.coin);
  if (tidakAdilTerima) { t.status = 'batal'; simpan(); return res.json({ ok: false, pesan: tidakAdilTerima + ' Barter dibatalkan.' }); }
  akun(uDari); akun(uKe);
  if (t.coin > 0 && (uDari.sah.coins || 0) < t.coin) return res.json({ ok: false, pesan: 'Coin pengirim tidak cukup.' });
  if (t.coin < 0 && (uKe.sah.coins || 0) < -t.coin) return res.json({ ok: false, pesan: 'Coin kamu tidak cukup.' });
  uDari.save.squad = uDari.save.squad.filter(p => String(p.id) !== String(pDari.id));
  uKe.save.squad = uKe.save.squad.filter(p => String(p.id) !== String(pKe.id));
  uDari.save.squad.push({ ...pKe, starter: false });
  uKe.save.squad.push({ ...pDari, starter: false });
  pindahkan(uDari, uKe, pDari); pindahkan(uKe, uDari, pKe);
  if (t.coin) { kredit(uDari, 0, 0, 0, -t.coin); kredit(uKe, 0, 0, 0, t.coin); }
  t.status = 'selesai'; simpan();
  res.json({ ok: true, pesan: 'Barter selesai, pemain sudah bertukar.' });
});
if (!db.chatGlobal) db.chatGlobal = [];
app.get('/api/chat-global', cekToken, (req, res) => {
  res.json({ pesan: db.chatGlobal.slice(-60).map(m => ({ ...m, me: m.akun === req.nama })) });
});
app.post('/api/chat-global', cekToken, (req, res) => {
  const teks = String((req.body || {}).teks || '').trim().slice(0, 300);
  if (!teks) return res.json({ ok: false });
  const u = db.users[req.nama];
  if (Date.now() - (u.chatTerakhir || 0) < 2000) return res.json({ ok: false, pesan: 'Pelan-pelan, tunggu 2 detik.' });
  const pesanTerakhirSaya = [...db.chatGlobal].reverse().find(m => m.akun === req.nama);
  if (pesanTerakhirSaya && pesanTerakhirSaya.teks === teks && Date.now() - pesanTerakhirSaya.ts < 60000) return res.json({ ok: false, pesan: 'Pesan yang sama baru saja terkirim.' });
  u.chatTerakhir = Date.now();
  db.chatGlobal.push({ akun: req.nama, manager: (u.save || {}).manager || req.nama, klub: (u.save || {}).clubName || '', teks, ts: Date.now() });
  db.chatGlobal = db.chatGlobal.slice(-200); simpan();
  res.json({ ok: true });
});
app.post('/api/liga/hadiah-pekan', cekToken, (req, res) => {
  const saya = db.liga.clubs[req.nama]; if (!saya) return res.json({ belum: true });
  const u = db.users[req.nama]; akun(u); if (!u.hadiahPekan) u.hadiahPekan = {};
  const musim = musimGrup(saya), jadwal = jadwalGrup(saya);
  const R = HADIAH_MUSIM[Math.min(6, Math.max(0, saya.div))] || 350000;
  let total = 0; const pekanBaru = [];
  jadwal.forEach((t, i) => {
    if (t > Date.now()) return;
    const kunci = saya.country + '|' + saya.div + '|' + saya.group + '|' + musim + '|pekan' + (i + 1);
    if (u.hadiahPekan[kunci]) return;
    const h = hasilPekan(saya, i + 1, musim).find(x => x.kandang === saya.slot || x.tandang === saya.slot);
    if (!h) return;
    const gf = h.kandang === saya.slot ? h.skor[0] : h.skor[1];
    const ga = h.kandang === saya.slot ? h.skor[1] : h.skor[0];
    const hadiah = Math.floor(R * (gf > ga ? 0.02 : gf === ga ? 0.008 : 0.003));
    u.hadiahPekan[kunci] = hadiah; total += hadiah; pekanBaru.push(i + 1);
  });
  if (total) kredit(u, 0, 0, 0, total);
  simpan();
  res.json({ hadiah: total, pekan: pekanBaru, musim, coins: u.sah.coins });
});
app.post('/api/liga/hadiah-cup', cekToken, (req, res) => {
  const saya = db.liga.clubs[req.nama]; if (!saya) return res.json({ belum: true });
  const jadwal = jadwalGrup(saya);
  if (Date.now() < jadwal[PEKAN_CUP[3] - 1]) return res.json({ belum: true });
  const u = db.users[req.nama]; akun(u); if (!u.hadiahCup) u.hadiahCup = {};
  const musim = musimGrup(saya);
  const kunci = saya.country + '|' + saya.div + '|' + saya.group + '|' + musim;
  if (u.hadiahCup[kunci]) return res.json({ sudah: true });
  let hidup = pesertaGrup(saya, musim), babakSaya = 0, juara = false;
  for (let r = 0; r < 4; r++) {
    const pemenang = [];
    const urut = r === 0 ? hidup.slice().sort((a, b) => a.slot - b.slot) : hidup;
    for (let i = 0; i < urut.length / 2; i++) {
      const a = r === 0 ? urut[i] : urut[i * 2];
      const b = r === 0 ? urut[urut.length - 1 - i] : urut[i * 2 + 1];
      let [ga, gb] = skorOtomatis(a.rating, b.rating, kunciGrup(saya) + '|cup|' + r + '|' + a.slot + '|' + b.slot);
      if (ga === gb) { if (acakTetap(kunciGrup(saya) + '|pen|' + r + '|' + a.slot)() > 0.5) ga++; else gb++; }
      const menang = ga > gb ? a : b; pemenang.push(menang);
      if (a.saya || b.saya) { babakSaya = r + 1; if (r === 3 && menang.saya) juara = true; }
    }
    hidup = pemenang;
  }
  const R = HADIAH_MUSIM[Math.min(6, Math.max(0, saya.div))] || 350000;
  const persen = juara ? 0.15 : [0, 0.01, 0.02, 0.04, 0.08][babakSaya] || 0.01;
  const hadiah = Math.floor(R * persen);
  u.hadiahCup[kunci] = { hadiah, babak: babakSaya, juara };
  kredit(u, 0, 0, 0, hadiah); simpan();
  res.json({ hadiah, babak: babakSaya, juara, musim, coins: u.sah.coins });
});

// ===== LELANG PEMAIN ANTAR MANAGER ASLI =====
if (!db.lelang) db.lelang = [];
function selesaikanLelang() {
  let berubah = false;
  for (const l of db.lelang) {
    if (l.status !== 'jalan' || Date.now() < l.berakhir) continue;
    berubah = true;
    const penjual = db.users[l.dari];
    const pemain = penjual ? cariPemainAkun(l.dari, l.pemainId) : null;
    if (!l.penawar || !pemain) { l.status = 'batal'; continue; }
    const pembeli = db.users[l.penawar]; if (!pembeli || !pembeli.save) { l.status = 'batal'; continue; } akun(pembeli); akun(penjual);
    if ((pembeli.sah.coins || 0) < l.tawaran) { l.status = 'batal'; continue; }
    penjual.save.squad = penjual.save.squad.filter(p => String(p.id) !== String(pemain.id));
    if (!Array.isArray(pembeli.save.squad)) pembeli.save.squad = [];
    pembeli.save.squad.push({ ...pemain, starter: false });
    pindahkan(penjual, pembeli, pemain);
    kredit(pembeli, 0, 0, 0, -l.tawaran); kredit(penjual, 0, 0, 0, l.tawaran);
    l.status = 'selesai';
  }
  if (berubah) simpan();
}
app.get('/api/lelang/daftar', cekToken, (req, res) => {
  selesaikanLelang();
  const daftar = db.lelang.filter(l => l.status === 'jalan' && db.users[l.dari]).map(l => ({
    id: l.id, penjual: (db.users[l.dari].save || {}).manager || l.dari,
    klub: (db.users[l.dari].save || {}).clubName || '', pemain: l.snapshot,
    ref: (c => c ? [c.country, c.div, c.group, c.slot].join('|') : '')(db.liga.clubs[l.dari]),
    tawaran: l.tawaran, penawarSaya: l.penawar === req.nama, punyaSaya: l.dari === req.nama, adaPenawar: !!l.penawar,
    berakhir: l.berakhir }));
  res.json({ daftar });
});
app.post('/api/lelang/buat', cekToken, (req, res) => {
  selesaikanLelang();
  const b = req.body || {};
  const p = cariPemainAkun(req.nama, b.pemainId);
  if (!p) return res.json({ ok: false, pesan: 'Pemainnya tidak ada di skuadmu.' });
  if ((db.barter || []).some(t => t.status === 'menunggu' && ((t.dari === req.nama && String(t.pemainSayaId) === String(b.pemainId)) || (t.ke === req.nama && String(t.pemainDiaId) === String(b.pemainId)))))
    return res.json({ ok: false, pesan: 'Pemain ini sedang dalam tawaran barter.' });
  if (db.lelang.some(l => l.status === 'jalan' && l.dari === req.nama && String(l.pemainId) === String(b.pemainId)))
    return res.json({ ok: false, pesan: 'Pemain ini sudah dilelang.' });
  const harga = Math.floor(Number(b.harga) || 0);
  const nilaiLelang = nilaiPemain(p);
  if (harga < Math.ceil(nilaiLelang * 0.7)) return res.json({ ok: false, pesan: 'Harga awal terlalu murah. Minimal ' + Math.ceil(nilaiLelang * 0.7).toLocaleString('id-ID') + ' Coin (70% nilai pemain).' });
  if (harga > Math.floor(nilaiLelang * 1.6)) return res.json({ ok: false, pesan: 'Harga awal terlalu mahal. Maksimal ' + Math.floor(nilaiLelang * 1.6).toLocaleString('id-ID') + ' Coin (160% nilai pemain).' });
  const jam = Math.min(24, Math.max(0.01, Number(b.durasiJam) || 24));
  db.lelang.push({ id: 'l' + Date.now() + Math.floor(Math.random() * 999), dari: req.nama, pemainId: b.pemainId,
    snapshot: { id: p.id, name: p.name, rat: p.rat, pos: p.pos, age: p.age, val: nilaiPemain(p) },
    tawaran: harga, penawar: null, berakhir: Date.now() + jam * 3600000, status: 'jalan' });
  simpan(); res.json({ ok: true, pesan: p.name + ' masuk lelang pemain asli.' });
});
app.post('/api/lelang/batal', cekToken, (req, res) => {
  selesaikanLelang();
  const l = db.lelang.find(x => x.id === (req.body || {}).id && x.status === 'jalan' && x.dari === req.nama);
  if (!l) return res.json({ ok: false, pesan: 'Lelang tidak ditemukan.' });
  if (l.penawar) return res.json({ ok: false, pesan: 'Sudah ada penawar, tidak bisa dibatalkan.' });
  l.status = 'batal'; simpan(); res.json({ ok: true, pesan: 'Lelang dibatalkan. Pemain tetap di skuadmu.' });
});
app.post('/api/lelang/tawar', cekToken, (req, res) => {
  selesaikanLelang();
  const b = req.body || {};
  const l = db.lelang.find(x => x.id === b.id && x.status === 'jalan');
  if (!l) return res.json({ ok: false, pesan: 'Lelangnya sudah selesai.' });
  if (l.dari === req.nama) return res.json({ ok: false, pesan: 'Tidak bisa menawar pemain sendiri.' });
  const jumlah = Math.floor(Number(b.jumlah) || 0);
  const minimal = l.penawar ? Math.floor(l.tawaran * 1.05) : l.tawaran;
  if (jumlah < minimal) return res.json({ ok: false, pesan: 'Tawaran minimal ' + minimal.toLocaleString('id-ID') + ' Coin.' });
  const u = db.users[req.nama]; akun(u);
  const terkunci = db.lelang.filter(x => x.status === 'jalan' && x.penawar === req.nama && x.id !== l.id).reduce((t, x) => t + x.tawaran, 0);
  if ((u.sah.coins || 0) - terkunci < jumlah) return res.json({ ok: false, pesan: 'Coin bebasmu tidak cukup, sebagian terkunci di lelang lain yang sedang kamu pimpin.' });
  l.tawaran = jumlah; l.penawar = req.nama;
  if (l.berakhir - Date.now() < 5 * 60000) l.berakhir = Date.now() + 5 * 60000;
  simpan(); res.json({ ok: true, pesan: 'Tawaranmu paling tinggi sekarang.' });
});


// ===== TAWAR / PINJAM / BARTER dari profil pemain klub lain =====
if (!db.tawaranKlub) db.tawaranKlub = [];
function masukPemain(u, pemain){ u.masukNo=(u.masukNo||0)+1; u.masuk=[...(u.masuk||[]),{no:u.masukNo,pemain}].slice(-100); }
app.post('/api/transfer/tawar-klub', cekToken, (req,res)=>{
  const b=req.body||{}, u=db.users[req.nama]; akun(u);
  if(!u.save||!Array.isArray(u.save.squad)) return res.json({ok:false,pesan:'Save klub belum ada di server.'});
  const jumlah=Math.floor(Number(b.jumlah)||0);
  if(jumlah<=0) return res.json({ok:false,pesan:'Isi jumlah tawarannya dulu.'});
  if((u.sah.coins||0)<jumlah) return res.json({ok:false,pesan:'Coin kamu tidak cukup.'});
  if(u.save.squad.filter(x=>x&&!x.loanOut).length>=25) return res.json({ok:false,pesan:'Skuad penuh. Jual pemain dulu.'});
  if(b.ke){ // manager asli: tawaran menunggu dijawab
    if(b.ke===req.nama||!db.users[b.ke]) return res.json({ok:false,pesan:'Manager tujuan tidak ditemukan.'});
    const dia=cariPemainAkun(b.ke,b.pemainId);
    if(!dia) return res.json({ok:false,pesan:'Pemainnya sudah tidak ada di skuad dia.'});
    if(db.tawaranKlub.some(t=>t.status==='menunggu'&&t.dari===req.nama&&t.ke===b.ke&&String(t.pemainId)===String(b.pemainId)&&t.jenis==='beli'))
      return res.json({ok:false,pesan:'Tawaran belimu untuk pemain ini masih menunggu dijawab.'});
    db.tawaranKlub.push({id:'tk'+Date.now()+Math.floor(Math.random()*999),jenis:'beli',dari:req.nama,ke:b.ke,pemainId:b.pemainId,jumlah,status:'menunggu',waktu:Date.now()});
    simpan(); return res.json({ok:true,pesan:'Tawaran '+jumlah.toLocaleString('id-ID')+' Coin terkirim. Menunggu dijawab managernya.'});
  }
  // klub NPC: server yang mutusin
  const asal=b.pemain||{};
  if(!asal.name||!asal.pos) return res.json({ok:false,pesan:'Data pemain tidak lengkap.'});
  const harga=Math.round(nilaiPemain(asal)*1.1);
  if(jumlah<harga) return res.json({ok:false,pesan:(b.klubAsal||'Klubnya')+' menolak. Mereka minta minimal '+harga.toLocaleString('id-ID')+' Coin.'});
  const pemain={...asal,id:'p-'+Date.now()+Math.floor(Math.random()*999),originId:asal.id||null,starter:false,listed:false,loan:false,loanOut:false,apps:0,clubApps:0,joinedSeason:u.save.season,joinedWeek:Math.min(u.save.week||1,22)};
  pemain.val=nilaiPemain(pemain);
  u.save.squad.push(pemain); masukPemain(u,pemain);
  kredit(u,0,0,0,-jumlah); simpan();
  res.json({ok:true,pesan:asal.name+' resmi pindah ke klubmu seharga '+jumlah.toLocaleString('id-ID')+' Coin.'});
});
app.post('/api/transfer/pinjam-manager', cekToken, (req,res)=>{
  const b=req.body||{}, u=db.users[req.nama]; akun(u);
  if(!b.ke||b.ke===req.nama||!db.users[b.ke]) return res.json({ok:false,pesan:'Manager tujuan tidak ditemukan.'});
  const dia=cariPemainAkun(b.ke,b.pemainId);
  if(!dia) return res.json({ok:false,pesan:'Pemainnya sudah tidak ada di skuad dia.'});
  if(dia.loanOut) return res.json({ok:false,pesan:'Pemain ini sedang dipinjamkan ke klub lain.'});
  if(db.tawaranKlub.some(t=>t.status==='menunggu'&&t.dari===req.nama&&t.ke===b.ke&&String(t.pemainId)===String(b.pemainId)&&t.jenis==='pinjam'))
    return res.json({ok:false,pesan:'Permintaan pinjamu untuk pemain ini masih menunggu dijawab.'});
  db.tawaranKlub.push({id:'tk'+Date.now()+Math.floor(Math.random()*999),jenis:'pinjam',dari:req.nama,ke:b.ke,pemainId:b.pemainId,durasi:b.durasi==='half'?'half':'full',status:'menunggu',waktu:Date.now()});
  simpan(); res.json({ok:true,pesan:'Permintaan pinjam terkirim. Menunggu dijawab managernya.'});
});
app.get('/api/transfer/tawaran-klub', cekToken, (req,res)=>{
  const namaAkun=a=>((db.users[a]||{}).save||{}).manager||a;
  const klubAkun=a=>((db.users[a]||{}).save||{}).clubName||'';
  const masuk=db.tawaranKlub.filter(t=>t.ke===req.nama&&t.status==='menunggu').map(t=>{
    const p=cariPemainAkun(t.ke,t.pemainId);
    return {id:t.id,jenis:t.jenis,dari:namaAkun(t.dari),klubDari:klubAkun(t.dari),nama:p?p.name:'?',rat:p?p.rat:0,jumlah:t.jumlah||0,durasi:t.durasi||null};
  });
  res.json({masuk});
});
app.post('/api/transfer/tawaran-klub-jawab', cekToken, (req,res)=>{
  const b=req.body||{};
  const t=db.tawaranKlub.find(x=>x.id===b.id&&x.ke===req.nama&&x.status==='menunggu');
  if(!t) return res.json({ok:false,pesan:'Tawaran ini sudah tidak berlaku.'});
  if(b.aksi==='tolak'){t.status='ditolak';simpan();return res.json({ok:true,pesan:'Tawaran ditolak.'});}
  const pemilik=db.users[req.nama], pembeli=db.users[t.dari];
  if(!pemilik||!pembeli||!pemilik.save||!pembeli.save) return res.json({ok:false,pesan:'Akun tidak ditemukan.'});
  akun(pemilik); akun(pembeli);
  const idx=(pemilik.save.squad||[]).findIndex(p=>p&&String(p.id)===String(t.pemainId));
  if(idx<0){t.status='batal';simpan();return res.json({ok:false,pesan:'Pemainnya sudah tidak ada di skuadmu.'});}
  const p=pemilik.save.squad[idx];
  if(t.jenis==='beli'){
    if((pembeli.sah.coins||0)<t.jumlah) return res.json({ok:false,pesan:'Coin penawar sudah tidak cukup.'});
    if(pembeli.save.squad.filter(x=>x&&!x.loanOut).length>=25) return res.json({ok:false,pesan:'Skuad penawar penuh.'});
    pemilik.save.squad.splice(idx,1);
    const baru={...p,starter:false,listed:false,loan:false,loanOut:false,apps:0,clubApps:0,joinedSeason:pembeli.save.season,joinedWeek:Math.min(pembeli.save.week||1,22)};
    pembeli.save.squad.push(baru); masukPemain(pembeli,baru);
    kredit(pembeli,0,0,0,-t.jumlah); kredit(pemilik,0,0,0,t.jumlah);
    t.status='diterima'; simpan();
    return res.json({ok:true,pesan:p.name+' terjual seharga '+t.jumlah.toLocaleString('id-ID')+' Coin.'});
  }
  // pinjam
  if(p.loanOut) return res.json({ok:false,pesan:'Pemain ini sedang dipinjamkan.'});
  if(pembeli.save.squad.filter(x=>x&&!x.loanOut).length>=25) return res.json({ok:false,pesan:'Skuad peminjam penuh.'});
  p.loanOut=true;
  const salinan={...p,id:'p-'+Date.now()+Math.floor(Math.random()*999),originId:p.id,starter:false,listed:false,loan:true,loanOut:false,loanFromClub:pemilik.save.clubName||'',apps:0,clubApps:0,joinedSeason:pembeli.save.season,joinedWeek:Math.min(pembeli.save.week||1,22)};
  pembeli.save.squad.push(salinan); masukPemain(pembeli,salinan);
  t.status='diterima'; simpan();
  res.json({ok:true,pesan:p.name+' dipinjamkan '+(t.durasi==='half'?'setengah musim':'1 musim')+'.'});
});
app.post('/api/barter/npc', cekToken, (req,res)=>{
  const b=req.body||{}, u=db.users[req.nama]; akun(u);
  if(!u.save||!Array.isArray(u.save.squad)) return res.json({ok:false,pesan:'Save klub belum ada di server.'});
  const saya=cariPemainAkun(req.nama,b.pemainSayaId), asal=b.pemainDia||{};
  if(!saya) return res.json({ok:false,pesan:'Pemainmu sudah tidak ada di skuad.'});
  if(!asal.name||!asal.pos) return res.json({ok:false,pesan:'Data pemain incaran tidak lengkap.'});
  const coin=Math.floor(Number(b.coin)||0);
  const tidakAdil=barterAdil(saya,asal,coin);
  if(tidakAdil) return res.json({ok:false,pesan:(b.klubAsal||'Klubnya')+' menolak. '+tidakAdil});
  if((u.sah.coins||0)<coin) return res.json({ok:false,pesan:'Coin kamu tidak cukup.'});
  u.save.squad=u.save.squad.filter(p=>String(p.id)!==String(b.pemainSayaId));
  const pemain={...asal,id:'p-'+Date.now()+Math.floor(Math.random()*999),originId:asal.id||null,starter:false,listed:false,loan:false,loanOut:false,apps:0,clubApps:0,joinedSeason:u.save.season,joinedWeek:Math.min(u.save.week||1,22)};
  pemain.val=nilaiPemain(pemain);
  u.save.squad.push(pemain); masukPemain(u,pemain);
  if(coin) kredit(u,0,0,0,-coin);
  simpan();
  res.json({ok:true,pesan:'Barter diterima. '+saya.name+' ditukar '+asal.name+(coin?' + '+coin.toLocaleString('id-ID')+' Coin':'')+'.'});
});

// ===== PIALA DUNIA KLUB: tiap 4 musim, dari peringkat dunia musim terakhir =====
app.post('/api/liga/hadiah-piala-dunia', cekToken, (req, res) => {
  const saya = db.liga.clubs[req.nama]; if (!saya) return res.json({ belum: true });
  const musimNow = musimGrup(saya);
  const musimLalu = musimNow - 1;
  if (musimLalu < 4 || musimLalu % 4 !== 0) return res.json({ belum: true, musim: musimNow });
  const u = db.users[req.nama]; akun(u);
  if (!u.hadiahPialaDunia) u.hadiahPialaDunia = {};
  if (u.hadiahPialaDunia[musimLalu]) return res.json({ sudah: true, musim: musimLalu });
  const hasil = Object.values(db.liga.clubs).map(c => {
    const peserta = pesertaGrup(c, musimLalu);
    let poin = 0, menang = 0, seri = 0, kalah = 0;
    for (let pekan = 1; pekan <= 30; pekan++)
      hasilPekan(c, pekan, musimLalu).filter(h => h.kandang === c.slot || h.tandang === c.slot).forEach(h => {
        const lawan = peserta[h.kandang === c.slot ? h.tandang : h.kandang];
        const gf = h.kandang === c.slot ? h.skor[0] : h.skor[1];
        const ga = h.kandang === c.slot ? h.skor[1] : h.skor[0];
        const beda = (lawan.rating || 0) - (c.rating || 0);
        if (gf > ga) { menang++; poin += beda > 3 ? 15 : beda < -3 ? 6 : 10; }
        else if (gf === ga) { seri++; poin += beda > 3 ? 5 : beda < -3 ? 0 : 3; }
        else { kalah++; poin += beda > 3 ? -2 : beda < -3 ? -10 : -5; }
      });
    return { nama: c.nama, clubName: c.clubName, poin, menang, seri, kalah, rating: c.rating, saya: c.nama === req.nama };
  });
  hasil.sort((a, b) => b.poin - a.poin || b.menang - a.menang || b.rating - a.rating);
  const posisi = hasil.findIndex(x => x.saya) + 1;
  const tabel = [[300,45900000],[200,30000000],[150,22000000],[100,15000000]];
  const [gems, coins] = posisi <= 4 ? tabel[posisi - 1] : posisi <= 8 ? [50,8000000] : posisi <= 16 ? [25,4000000] : [10,1000000];
  u.hadiahPialaDunia[musimLalu] = { posisi, gems, coins, waktu: Date.now() };
  kredit(u, gems, 0, 0, coins); simpan();
  res.json({ posisi, gems, coins, musim: musimLalu, juara: hasil[0] ? hasil[0].clubName : '' });
});


// ===== EKONOMI KLUB: misi, pencapaian, gelar, sponsor, fasilitas tercatat server =====
app.post('/api/ekonomi/sinkron', cekToken, (req, res) => {
  const u = db.users[req.nama]; const b = req.body || {};
  if (!u.ekonomi) u.ekonomi = { gelar: [], claimed: {}, daily: {}, weekly: {}, sponsor: null, facilities: {} };
  const e = u.ekonomi;
  if (Array.isArray(b.gelar)) for (const g of b.gelar.slice(0, 200))
    if (typeof g === 'string' && g && !e.gelar.includes(g)) e.gelar.push(g.slice(0, 80));
  for (const k of ['claimed','daily','weekly'])
    if (b.max && b.max[k] && typeof b.max[k] === 'object')
      for (const [id, v] of Object.entries(b.max[k]).slice(0, 300)) { const kk = String(id).slice(0, 60); if (e[k][kk] === undefined) e[k][kk] = v; }
  if ((typeof b.sponsor === 'string' || b.sponsor === null) && b.sponsor === ((u.save || {}).sponsor ?? null)) e.sponsor = b.sponsor;
  if (b.facilities && typeof b.facilities === 'object')
    for (const k of ['stadium','training','academy','medical'])
      e.facilities[k] = Math.max(1, Math.min(10, (e.facilities[k] || 1) + 1, Math.floor(Number(b.facilities[k]) || e.facilities[k] || 1), Math.floor(Number(((u.save || {}).facilities || {})[k]) || 1)));
  // samakan ke save server juga
  if (u.save) {
    if (!u.save.max) u.save.max = {};
    for (const k of ['claimed','daily','weekly']) u.save.max[k] = { ...(u.save.max[k] || {}), ...e[k] };
  }
  simpan();
  res.json({ gelar: e.gelar, max: { claimed: e.claimed, daily: e.daily, weekly: e.weekly },
    sponsor: e.sponsor, facilities: e.facilities });
});
app.get('/api/ekonomi', cekToken, (req, res) => {
  const u = db.users[req.nama]; const e = u.ekonomi || { gelar: [], claimed: {}, daily: {}, weekly: {}, sponsor: null, facilities: {} };
  res.json({ gelar: e.gelar, max: { claimed: e.claimed, daily: e.daily, weekly: e.weekly },
    sponsor: e.sponsor, facilities: e.facilities });
});

// ===== PERINGKAT KLUB DUNIA: manusia + NPC, divisi jadi pengali =====
const NEGARA_RANK = [["Indonesia", ["Jakarta", "Surabaya", "Bandung", "Medan", "Semarang", "Makassar", "Palembang", "Yogyakarta", "Malang", "Solo", "Denpasar", "Balikpapan", "Pontianak", "Manado", "Padang", "Banjarmasin"]], ["Spanyol", ["Madrid", "Barcelona", "Valencia", "Sevilla", "Bilbao", "Zaragoza", "Málaga", "Murcia", "Palma", "Alicante", "Córdoba", "Valladolid", "Vigo", "Gijón", "Granada", "Oviedo"]], ["Inggris", ["London", "Manchester", "Liverpool", "Leeds", "Newcastle", "Sheffield", "Bristol", "Leicester", "Coventry", "Bradford", "Nottingham", "Hull", "Southampton", "Portsmouth", "Sunderland", "Middlesbrough"]], ["Italia", ["Roma", "Milano", "Napoli", "Torino", "Palermo", "Genova", "Bologna", "Firenze", "Bari", "Catania", "Venezia", "Verona", "Messina", "Padova", "Trieste", "Brescia"]], ["Jerman", ["Berlin", "Hamburg", "München", "Köln", "Frankfurt", "Stuttgart", "Düsseldorf", "Dortmund", "Essen", "Leipzig", "Bremen", "Dresden", "Hannover", "Nürnberg", "Duisburg", "Bochum"]], ["Prancis", ["Paris", "Marseille", "Lyon", "Toulouse", "Nice", "Nantes", "Montpellier", "Strasbourg", "Bordeaux", "Lille", "Rennes", "Reims", "Toulon", "Grenoble", "Dijon", "Angers"]], ["Portugal", ["Lisboa", "Porto", "Braga", "Coimbra", "Faro", "Aveiro", "Setúbal", "Évora", "Leiria", "Viseu", "Funchal", "Guimarães", "Santarém", "Beja", "Bragança", "Portalegre"]], ["Belanda", ["Amsterdam", "Rotterdam", "Utrecht", "Eindhoven", "Groningen", "Tilburg", "Almere", "Breda", "Nijmegen", "Apeldoorn", "Haarlem", "Arnhem", "Amersfoort", "Zwolle", "Leeuwarden", "Maastricht"]], ["Brasil", ["São Paulo", "Rio de Janeiro", "Belo Horizonte", "Porto Alegre", "Curitiba", "Salvador", "Fortaleza", "Recife", "Brasília", "Manaus", "Belém", "Goiânia", "Campinas", "Santos", "Florianópolis", "Vitória"]], ["Argentina", ["Buenos Aires", "Córdoba", "Rosario", "Mendoza", "La Plata", "Tucumán", "Mar del Plata", "Salta", "Santa Fe", "San Juan", "Resistencia", "Neuquén", "Bahía Blanca", "Posadas", "Paraná", "Formosa"]], ["Jepang", ["Tokyo", "Yokohama", "Osaka", "Nagoya", "Sapporo", "Fukuoka", "Kobe", "Kyoto", "Kawasaki", "Saitama", "Hiroshima", "Sendai", "Kitakyushu", "Chiba", "Sakai", "Niigata"]], ["Korea Selatan", ["Seoul", "Busan", "Incheon", "Daegu", "Daejeon", "Gwangju", "Suwon", "Ulsan", "Seongnam", "Jeju", "Pohang", "Jeonju", "Cheonan", "Ansan", "Anyang", "Goyang"]], ["Amerika Serikat", ["New York", "Los Angeles", "Chicago", "Houston", "Phoenix", "Philadelphia", "San Antonio", "San Diego", "Dallas", "Austin", "Jacksonville", "Columbus", "Charlotte", "Indianapolis", "San Francisco", "Seattle"]], ["Meksiko", ["Mexico City", "Guadalajara", "Monterrey", "Puebla", "Toluca", "Tijuana", "León", "Juárez", "Torreón", "Querétaro", "San Luis Potosí", "Mérida", "Aguascalientes", "Morelia", "Chihuahua", "Saltillo"]], ["Turki", ["Istanbul", "Ankara", "Izmir", "Bursa", "Antalya", "Adana", "Konya", "Gaziantep", "Mersin", "Kayseri", "Eskisehir", "Samsun", "Trabzon", "Diyarbakir", "Sakarya", "Denizli"]], ["Australia", ["Sydney", "Melbourne", "Brisbane", "Perth", "Adelaide", "Gold Coast", "Canberra", "Newcastle", "Wollongong", "Geelong", "Hobart", "Darwin", "Cairns", "Toowoomba", "Ballarat", "Bendigo"]]];
app.get('/api/peringkat-dunia', cekToken, (req,res)=>{
  const pengali=[2.2,1.9,1.65,1.4,1.2,1.1,1];
  const hitung=(peserta,semua,slot,rating)=>{
    let poin=0,menang=0,seri=0,kalah=0;
    semua.filter(h=>h.kandang===slot||h.tandang===slot).forEach(h=>{
      const lawan=peserta[h.kandang===slot?h.tandang:h.kandang];
      const gf=h.kandang===slot?h.skor[0]:h.skor[1], ga=h.kandang===slot?h.skor[1]:h.skor[0];
      const beda=((lawan&&lawan.rating)||0)-(rating||0);
      if(gf>ga){menang++;poin+=beda>3?15:beda<-3?6:10;}
      else if(gf===ga){seri++;poin+=beda>3?5:beda<-3?0:3;}
      else{kalah++;poin+=beda>3?-2:beda<-3?-10:-5;}
    });
    return {poin,menang,seri,kalah};
  };
  const hasil=[]; let pekanAcuan=3;
  // semua 16 negara x 7 divisi ikut, bukan cuma grup yang ada pemainnya
  const daftarGrup=new Map();
  for(let country=0;country<16;country++)for(let div=0;div<7;div++)
    daftarGrup.set(country+'|'+div+'|0',{country,div,group:0});
  Object.values(db.liga.clubs||{}).forEach(c=>{
    daftarGrup.set(c.country+'|'+c.div+'|'+c.group,{country:c.country,div:c.div,group:c.group});
  });
  daftarGrup.forEach(g=>{
    const peserta=pesertaGrup(g);
    const semua=hasilSampaiSekarang(g).semua;
    peserta.forEach((p,slot)=>{
      if(p.nama===req.nama) pekanAcuan=Math.max(3,Math.min(30,semua.length/8));
      const h=hitung(peserta,semua,slot,p.rating);
      hasil.push({nama:p.nama||undefined,clubName:p.clubName,short:p.short,manager:p.manager,
        country:p.country,negara:(NEGARA_RANK[p.country]||[])[0]||'',div:p.div,rating:p.rating,
        c1:p.c1,c2:p.c2,poin:Math.round(h.poin*(pengali[p.div]||1)),
        menang:h.menang,seri:h.seri,kalah:h.kalah,saya:p.nama===req.nama,npc:!p.nama});
    });
  });
  hasil.sort((x,y)=>y.poin-x.poin||y.menang-x.menang||y.rating-x.rating);
  const posisiSaya=hasil.findIndex(x=>x.saya)+1;
  let tampil=hasil.slice(0,100);
  if(posisiSaya>100) tampil=tampil.concat([Object.assign({peringkat:posisiSaya},hasil[posisiSaya-1])]);
  tampil.forEach((k,i)=>{ if(!k.peringkat) k.peringkat=i+1; });
  res.json({klub:tampil,posisiSaya,total:hasil.length});
});

// ===== KLAIM DIAMOND HARIAN FAME PASS: 1 musim 5/hari, 4 musim 7/hari =====
app.post('/api/klaim-fame', cekToken, (req,res)=>{
  const u=db.users[req.nama]; const b=req.body||{};
  akun(u);
  if(!b.aktif || u.sah.elite<=0) return res.json({aktif:false});
  const hariIni=hariWib();
  if(u.klaimFameTerakhir===hariIni) return res.json({sudah:true});
  u.klaimFameTerakhir=hariIni;
  const hadiah=(u.paketFame4 || Object.values(db.orders).some(o=>o.nama===req.nama&&o.status==='lunas'&&o.fame>=4) || (MODE_TESTER && b.paket4))?7:5;
  if(!u.save||typeof u.save!=='object')u.save={};
  kredit(u,hadiah);
  simpan();
  res.json({sudah:false,hadiah});
});


// ===== SISTEM TEMAN: harus disetujui dua-duanya =====
function temanInit(u){u.teman=u.teman||[];u.mintaMasuk=u.mintaMasuk||[];u.mintaKeluar=u.mintaKeluar||[]}
app.get('/api/teman/daftar', cekToken, (req,res)=>{
  const u=db.users[req.nama]; temanInit(u);
  const info=n=>{const t=db.users[n];const sv=(t&&t.save)||{};return{nama:n,manager:sv.manager||n,klub:sv.clubName||"",level:sv.managerLevel||1}};
  res.json({teman:u.teman.map(info),masuk:u.mintaMasuk.map(info),keluar:u.mintaKeluar.map(info)});
});
app.post('/api/teman/tambah', cekToken, (req,res)=>{
  const target=String((req.body||{}).nama||"").trim();
  const u=db.users[req.nama]; temanInit(u);
  const kunci=Object.keys(db.users).find(n=>n.toLowerCase()===target.toLowerCase()||(((db.users[n].save||{}).manager||"").toLowerCase()===target.toLowerCase()));
  if(!kunci) return res.json({ok:false,pesan:"Manager tidak ditemukan"});
  if(kunci===req.nama) return res.json({ok:false,pesan:"Itu dirimu sendiri"});
  const t=db.users[kunci]; temanInit(t);
  if(u.teman.includes(kunci)) return res.json({ok:false,pesan:"Sudah berteman"});
  if(u.mintaKeluar.includes(kunci)) return res.json({ok:false,pesan:"Permintaan sudah terkirim, tunggu disetujui"});
  u.mintaKeluar.push(kunci); t.mintaMasuk.push(req.nama); simpan();
  res.json({ok:true,pesan:"Permintaan terkirim, menunggu persetujuan"});
});
app.post('/api/teman/jawab', cekToken, (req,res)=>{
  const dari=String((req.body||{}).nama||""); const terima=!!(req.body||{}).terima;
  const u=db.users[req.nama]; temanInit(u);
  if(!u.mintaMasuk.includes(dari)) return res.json({ok:false,pesan:"Tidak ada permintaan dari manager itu"}); const t=adaUser(dari)?db.users[dari]:null; if(t)temanInit(t);
  u.mintaMasuk=u.mintaMasuk.filter(n=>n!==dari);
  if(t)t.mintaKeluar=t.mintaKeluar.filter(n=>n!==req.nama);
  if(terima&&t){ if(!u.teman.includes(dari))u.teman.push(dari); if(!t.teman.includes(req.nama))t.teman.push(req.nama); }
  simpan(); res.json({ok:true});
});




// ===== PENCARIAN KLUB & PEMAIN =====
app.get('/api/cari', cekToken, (req,res)=>{
  const q=String(req.query.q||"").trim().toLowerCase();
  if(q.length<2) return res.json({klub:[],pemain:[]});
  const klub=[],pemain=[];
  for(const n of Object.keys(db.users)){
    const sv=(db.users[n]||{}).save||{};
    const manager=sv.manager||n, namaKlub=sv.clubName||"";
    if(namaKlub.toLowerCase().includes(q)||manager.toLowerCase().includes(q))
      klub.push({manager,klub:namaKlub,level:sv.managerLevel||1});
    for(const p of (sv.squad||[])){
      if(String(p.name||"").toLowerCase().includes(q))
        pemain.push({nama:p.name,pos:p.pos||"",rating:p.rat||0,umur:p.age||0,klub:namaKlub,manager});
      if(pemain.length>=30)break;
    }
    if(klub.length>=20&&pemain.length>=30)break;
  }
  res.json({klub:klub.slice(0,20),pemain:pemain.slice(0,30)});
});

// ===== ASOSIASI =====
db.asosiasi=db.asosiasi||{};
function asoInfo(a){return{nama:a.nama,anggota:a.anggota.length,maks:a.maks,poin:a.poin||0}}
app.get('/api/asosiasi/daftar', cekToken, (req,res)=>{
  const u=db.users[req.nama];
  res.json({saya:u.asosiasi||null,diamondResmi:Number(u.diamondResmi)||0,patungan:u.asosiasi&&db.asosiasi[u.asosiasi]?{donasi:db.asosiasi[u.asosiasi].donasi||0,maks:db.asosiasi[u.asosiasi].maks,biaya:[100,150,200,250][Math.floor((db.asosiasi[u.asosiasi].maks-10)/5)]||250}:null,daftar:Object.values(db.asosiasi).map(asoInfo).sort((a,b)=>b.poin-a.poin),
    anggota:u.asosiasi&&db.asosiasi[u.asosiasi]?db.asosiasi[u.asosiasi].anggota.map(n=>{const sv=(db.users[n]||{}).save||{};return{manager:sv.manager||n,klub:sv.clubName||""}}):[],
    chat:u.asosiasi&&db.asosiasi[u.asosiasi]?(db.asosiasi[u.asosiasi].chat||[]).slice(-30):[]});
});
app.post('/api/asosiasi/buat', cekToken, (req,res)=>{
  const nama=String((req.body||{}).nama||"").trim(); const u=db.users[req.nama];
  if(!nama) return res.json({ok:false,pesan:"Nama asosiasi kosong"});
  if(u.asosiasi) return res.json({ok:false,pesan:"Sudah punya asosiasi"});
  if(db.asosiasi[nama]) return res.json({ok:false,pesan:"Nama sudah dipakai"});
  db.asosiasi[nama]={nama,anggota:[req.nama],maks:10,poin:0,chat:[],donasi:0};
  u.asosiasi=nama; simpan(); res.json({ok:true,pesan:"Asosiasi dibuat"});
});
app.post('/api/asosiasi/gabung', cekToken, (req,res)=>{
  const nama=String((req.body||{}).nama||""); const u=db.users[req.nama]; const a=db.asosiasi[nama];
  if(!a) return res.json({ok:false,pesan:"Asosiasi tidak ditemukan"});
  if(u.asosiasi) return res.json({ok:false,pesan:"Sudah punya asosiasi"});
  if(a.anggota.length>=a.maks) return res.json({ok:false,pesan:"Penuh, perlu perluasan slot"});
  a.anggota.push(req.nama); u.asosiasi=nama; simpan(); res.json({ok:true,pesan:"Bergabung"});
});
app.post('/api/asosiasi/chat', cekToken, (req,res)=>{
  const u=db.users[req.nama]; const a=u.asosiasi&&db.asosiasi[u.asosiasi];
  if(!a) return res.json({ok:false});
  const teks=String((req.body||{}).teks||"").trim().slice(0,200); if(!teks) return res.json({ok:false}); if(Date.now()-(u.chatAsoTerakhir||0)<2000) return res.json({ok:false,pesan:"Pelan-pelan, tunggu 2 detik."}); u.chatAsoTerakhir=Date.now();
  a.chat=a.chat||[]; a.chat.push({dari:(u.save||{}).manager||req.nama,teks}); a.chat=a.chat.slice(-100);
  simpan(); res.json({ok:true});
});
app.post('/api/asosiasi/perluas', cekToken, (req,res)=>{
  const u=db.users[req.nama]; const a=u.asosiasi&&db.asosiasi[u.asosiasi];
  if(!a) return res.json({ok:false,pesan:"Belum punya asosiasi"});
  if(a.maks>=30) return res.json({ok:false,pesan:"Sudah maksimal 30"});
  const biaya=[100,150,200,250][Math.floor((a.maks-10)/5)]||250;
  const resmi=Number(u.diamondResmi)||0;
  const minta=Math.floor(Number((req.body||{}).jumlah)||0);
  if(minta<=0) return res.json({ok:false,pesan:"Isi nominal patungan dulu"});
  if(resmi<=0) return res.json({ok:false,pesan:"Diamond resmimu 0. Patungan hanya dari diamond topup/login harian, bukan edit save"});
  const bayar=Math.min(biaya-(a.donasi||0),minta,resmi,akun(u).sah.gems);
  if(bayar<=0) return res.json({ok:false,pesan:"Saldo diamond tidak cukup"});
  u.diamondResmi=resmi-bayar;
  kredit(u,-bayar);
  a.donasi=(a.donasi||0)+bayar;
  a.riwayatPatungan=a.riwayatPatungan||[];a.riwayatPatungan.push({dari:(u.save||{}).manager||req.nama,jumlah:bayar,at:Date.now()});a.riwayatPatungan=a.riwayatPatungan.slice(-50);
  let pesan="Patungan masuk "+bayar+"💎 ("+a.donasi+"/"+biaya+")";
  if(a.donasi>=biaya){a.maks+=5;a.donasi=0;pesan="Slot naik jadi "+a.maks+" anggota!"}
  simpan(); res.json({ok:true,pesan});
});



// ===== CATATAN ANTI-CHEAT: YANG HARUS DICATAT SERVER =====
// Sudah: Diamond/Fame/Premium resmi, order topup, EXP harian, plafon coin harian,
//        waktu pulih + hitungan cedera parah, academy, legends, latihan reset 07.00 WIB (game).
// Belum: riwayat coin masuk-keluar, asal + kepemilikan pemain (anti duplikat),
//        skuad liga online dari catatan server, hasil pertandingan + trofi dihitung server,
//        musim/pekan resmi dikunci server.
// Batal/dihapus: spin gacha, pity GOAT.
// Diamond hasil curang yang terlanjur masuk: kurangi lewat /rahasia isi angka minus, misal -500.


// ===== PILIHAN AWAL: 3 pemain, pilih 1, sekali seumur akun =====
const PILIHAN_AWAL = [
  { kunci:'muda', label:'Anak Muda', pos:'FW', posDetail:'ST', rat:58, age:20, pot:84, val:450000 },
  { kunci:'matang', label:'Sudah Matang', pos:'MF', posDetail:'CDM', rat:65, age:26, pot:72, val:1300000 },
  { kunci:'senior', label:'Senior Berharga', pos:'DF', posDetail:'CB', rat:71, age:31, pot:71, val:2600000 }
];
const NAMA_AWAL = ['Raka','Dimas','Fajar','Bagas','Ilham','Yoga','Rizki','Ardi','Galih','Bima','Eko','Dedi','Hendra','Fikri','Aldi','Rian'];
const NAMA_BELAKANG_AWAL = ['Pratama','Saputra','Nugroho','Hidayat','Ramadhan','Firmansyah','Setiawan','Wijaya','Kurniawan','Permana','Anggara','Mahendra'];
function calonPilihanAwal(u, namaAkun) {
  if (!Array.isArray(u.pilihanAwalCalon) || u.pilihanAwalCalon.length !== 3) {
    let h = 0; for (const c of String(namaAkun)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    u.pilihanAwalCalon = PILIHAN_AWAL.map((p, i) => ({ ...p,
      name: NAMA_AWAL[(h + i * 5) % NAMA_AWAL.length] + ' ' + NAMA_BELAKANG_AWAL[(h + i * 7) % NAMA_BELAKANG_AWAL.length] }));
    simpan();
  }
  return u.pilihanAwalCalon;
}
app.get('/api/pilihan-awal', cekToken, (req, res) => {
  const u = db.users[req.nama];
  res.json({ sudah: !!u.pilihanAwal, pilihan: u.pilihanAwal ? [] : calonPilihanAwal(u, req.nama) });
});
app.post('/api/pilihan-awal', cekToken, (req, res) => {
  const u = db.users[req.nama];
  if (u.pilihanAwal) return res.json({ ok: false, sudah: true, pesan: 'Pilihan awal sudah diambil.' });
  if (!u.save || !Array.isArray(u.save.squad) || !u.save.squad.length)
    return res.json({ ok: false, pesan: 'Klub belum jadi, buat klub dulu.' });
  const calon = calonPilihanAwal(u, req.nama);
  const pilih = calon.find(p => p.kunci === (req.body || {}).kunci);
  if (!pilih) return res.json({ ok: false, pesan: 'Pilihan tidak dikenal.' });
  const contoh = u.save.squad[0];
  const pemain = { ...JSON.parse(JSON.stringify(contoh)),
    id: 'pilihan-awal-' + req.nama, name: pilih.name, pos: pilih.pos, posDetail: pilih.posDetail,
    posAlt: [], slotPos: null, benchRank: null, age: pilih.age, rat: pilih.rat, pot: pilih.pot,
    val: pilih.val, wage: Math.round(pilih.val * 0.008), stam: 92, morale: 75, inj: 0, injUntil: 0,
    starter: false, xp: 0, apps: 0, susp: 0, yellows: 0, contract: 3, loan: false, loanOut: false,
    listed: false, wait: 0, clubApps: 0, joinedSeason: u.save.season || 1, joinedWeek: u.save.week || 1,
    stats: { apps:0, goals:0, assists:0, ratingSum:0, ratingCount:0, yellows:0, reds:0 } };
  u.save.squad.push(pemain);
  u.pilihanAwal = pilih.kunci;
  if (u.validasi && u.validasi.pemain) u.validasi.pemain[pemain.id] = { rat: pilih.rat, pot: pilih.pot, sejak: Date.now(), ratDasar: pilih.rat };
  simpan();
  res.json({ ok: true, pesan: pilih.name + ' bergabung ke klubmu.' });
});

// ===== PINTU RAHASIA PEMILIK: kunci hanya di Railway Variables =====

// ===== LELANG GOAT SERVER: global, maks 2 pemain per 20 musim =====
// Pemain di-roll server, bid server, pemenang bayar coin server.
// Musim global = musim tertinggi di antara semua akun.
function musimGlobalGoat() {
  let m = 1;
  for (const u of Object.values(db.users))
    if (u && u.save) m = Math.max(m, Math.floor(angka(u.save.season, 1)));
  return m;
}
function kuotaGoat() {
  const m = musimGlobalGoat();
  const riwayat = (db.goatMusim || []).filter(x => m - x < 20);
  return { musim: m, terpakai: riwayat.length, sisa: Math.max(0, 2 - riwayat.length) };
}
const NAMA_GOAT_A = ['Rafael','Mateo','Luka','Enzo','Kai','Noah','Thiago','Marco','Felix','Jonas','Arda','Viktor'];
const NAMA_GOAT_B = ['Moreira','Kovac','Silva','Rossi','Novak','Fischer','Almeida','Petrov','Costa','Weber','Santos','Lindqvist'];
function buatLelangGoat() {
  const k = kuotaGoat();
  if (k.sisa <= 0) return { ok: false, pesan: 'Kuota GOAT habis: sudah 2 pemain dalam 20 musim terakhir (musim global ' + k.musim + ').' };
  if (db.goatLelang && db.goatLelang.status === 'jalan')
    return { ok: false, pesan: 'Lelang GOAT sedang berjalan.' };
  const pos = ['GK','DF','MF','FW'][Math.floor(Math.random() * 4)];
  const rat = 88 + Math.floor(Math.random() * 5);
  const pot = 98 + Math.floor(Math.random() * 2);
  const val = nilaiTransfer(rat, 19, pot);
  const pemain = { id: 'goat-' + Date.now(), name: NAMA_GOAT_A[Math.floor(Math.random()*12)] + ' ' + NAMA_GOAT_B[Math.floor(Math.random()*12)],
    pos, age: 19, rat, pot, val, wage: Math.max(500, Math.round(val * 0.0035 / 500) * 500),
    stam: 92, morale: 85, inj: 0, injUntil: 0, contract: 4, xp: 0, apps: 0, susp: 0, yellows: 0,
    starter: false, goatCand: true, goatEvent: true, goatLocked: false, nat: Math.floor(Math.random() * 16) };
  db.goatLelang = { id: pemain.id, musim: k.musim, status: 'jalan', pemain,
    startPrice: Math.round(val * 0.8 / 10000) * 10000, bid: 0, penawar: null,
    endsAt: Date.now() + 24 * 3600000, history: [] };
  db.goatMusim = [...(db.goatMusim || []), k.musim].slice(-10);
  simpan();
  return { ok: true, pesan: 'Lelang GOAT dibuka: ' + pemain.name + ' rating ' + rat + ' potensi ' + pot + ' (musim global ' + k.musim + ', kuota terpakai ' + (k.terpakai + 1) + '/2 per 20 musim).' };
}
function selesaikanGoat() {
  const L = db.goatLelang;
  if (!L || L.status !== 'jalan' || Date.now() < L.endsAt) return;
  L.status = 'selesai';
  if (L.penawar && db.users[L.penawar]) {
    const u = db.users[L.penawar]; akun(u);
    if ((u.sah.coins || 0) >= L.bid && u.save && Array.isArray(u.save.squad) &&
        u.save.squad.filter(p => p && !p.loanOut).length < 25) {
      kredit(u, 0, 0, 0, -L.bid);
      const p = { ...L.pemain, id: 'p-' + Date.now(), originId: L.pemain.id,
        joinedSeason: u.save.season || 1, joinedWeek: Math.min(u.save.week || 1, 22), clubApps: 0 };
      u.save.squad.push(p);
      u.goatMenang = [...(u.goatMenang || []), L.pemain.id].slice(-5);
      L.pemenang = L.penawar;
    } else L.pemenang = null;
  }
  simpan();
}
app.get('/api/goat/daftar', cekToken, (req, res) => {
  selesaikanGoat();
  const k = kuotaGoat();
  // jadwal otomatis: musim global kelipatan pola 7 dan 16 dalam 20 musim
  if ((!db.goatLelang || db.goatLelang.status !== 'jalan') &&
      [7, 16].includes(k.musim % 20) && !(db.goatMusim || []).includes(k.musim) && k.sisa > 0)
    buatLelangGoat();
  const L = db.goatLelang;
  if (!L || L.status !== 'jalan')
    return res.json({ ok: true, aktif: false, kuota: k });
  res.json({ ok: true, aktif: true, kuota: k, lelang: {
    pemain: { name: L.pemain.name, pos: L.pemain.pos, age: 19, rat: L.pemain.rat, pot: L.pemain.pot, val: L.pemain.val },
    startPrice: L.startPrice, bid: L.bid, endsAt: L.endsAt,
    memimpin: L.penawar === req.nama, adaPenawar: !!L.penawar,
    history: L.history.slice(-5) } });
});
app.post('/api/goat/tawar', cekToken, (req, res) => {
  selesaikanGoat();
  const L = db.goatLelang;
  if (!L || L.status !== 'jalan') return res.json({ ok: false, pesan: 'Tidak ada lelang GOAT berjalan.' });
  if (L.penawar === req.nama) return res.json({ ok: false, pesan: 'Kamu sedang memimpin.' });
  const u = db.users[req.nama]; akun(u);
  const step = Math.max(100000, Math.round(L.pemain.val * 0.025 / 10000) * 10000);
  const bidBaru = L.bid ? L.bid + step : L.startPrice;
  if ((u.sah.coins || 0) < bidBaru)
    return res.json({ ok: false, pesan: 'Coin tidak cukup untuk bid ' + bidBaru.toLocaleString('id-ID') + '.' });
  if (u.save && Array.isArray(u.save.squad) && u.save.squad.filter(p => p && !p.loanOut).length >= 25)
    return res.json({ ok: false, pesan: 'Skuad penuh (25). Jual pemain dulu.' });
  L.bid = bidBaru; L.penawar = req.nama;
  L.history.push({ who: 'user', amount: bidBaru, at: Date.now() });
  if (L.endsAt - Date.now() <= 300000) L.endsAt += 300000;
  // NPC bisa membalas, batas 160% nilai pasar, peluang turun dekat batas
  const capNpc = L.pemain.val * 1.6;
  let pesan = 'Kamu memimpin di ' + bidBaru.toLocaleString('id-ID') + '.';
  if (bidBaru + step <= capNpc && Math.random() < 0.55) {
    L.bid = bidBaru + step; L.penawar = 'NPC';
    L.history.push({ who: 'npc', amount: L.bid, at: Date.now() });
    pesan = 'Klub NPC membalas ke ' + L.bid.toLocaleString('id-ID') + '. Bid lagi kalau mau.';
  }
  L.history = L.history.slice(-8);
  simpan();
  res.json({ ok: true, pesan, bid: L.bid, memimpin: L.penawar === req.nama });
});

app.get('/rahasia', (req,res)=>{
  res.send(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
  <body style="font-family:sans-serif;background:#0a0f1c;color:#fff;padding:24px;max-width:380px;margin:auto">
  <h2>\u{1F510} Pintu Pemilik</h2>
  <p style="color:#94a3b8">Kata kunci tidak disimpan di mana pun, ketik sendiri tiap kali. Angka minus untuk mengurangi.</p>
  <label>Kata kunci<br><input id="k" type="password" style="width:100%;padding:12px;border-radius:10px;border:0;margin:6px 0 14px"></label>
  <label>Nama akun / manager<br><input id="n" style="width:100%;padding:12px;border-radius:10px;border:0;margin:6px 0 18px"></label>
  <button onclick="kirim('lihat')" style="width:100%;padding:14px;border:0;border-radius:999px;background:#38bdf8;font-weight:900;margin-bottom:6px">\u{1F440} LIHAT AKUN</button>
  <p id="hasil-lihat" class="hasil" style="font-weight:700;white-space:pre-wrap;line-height:1.6;margin:8px 0 4px"></p>
  <h3>\u{1F48E} Diamond</h3>
  <input id="d" type="number" value="100" style="width:100%;padding:12px;border-radius:10px;border:0;margin:0 0 10px">
  <button onclick="kirim('diamond')" style="width:100%;padding:14px;border:0;border-radius:999px;background:#f5b942;font-weight:900">KIRIM DIAMOND</button>
  <p id="hasil-diamond" class="hasil" style="font-weight:700;white-space:pre-wrap;line-height:1.6;margin:8px 0 4px"></p>
  <h3>\u{1FA99} Coin / Gold</h3>
  <input id="c" type="number" value="1000000" style="width:100%;padding:12px;border-radius:10px;border:0;margin:0 0 10px">
  <button onclick="kirim('coin')" style="width:100%;padding:14px;border:0;border-radius:999px;background:#f5b942;font-weight:900">KIRIM COIN</button>
  <p id="hasil-coin" class="hasil" style="font-weight:700;white-space:pre-wrap;line-height:1.6;margin:8px 0 4px"></p>
  <h3>\u26BD Pemain</h3>
  <label>Nama pemain<br><input id="pn" style="width:100%;padding:12px;border-radius:10px;border:0;margin:6px 0 10px"></label>
  <label>Posisi<br><select id="pp" style="width:100%;padding:12px;border-radius:10px;border:0;margin:6px 0 10px">
  <option>GK</option><option>DF</option><option selected>MF</option><option>FW</option></select></label>
  <label>Rating<br><input id="pr" type="number" value="80" min="1" max="99" style="width:100%;padding:12px;border-radius:10px;border:0;margin:6px 0 10px"></label>
  <label>Umur<br><input id="pa" type="number" value="21" min="15" max="40" style="width:100%;padding:12px;border-radius:10px;border:0;margin:6px 0 10px"></label>
  <button onclick="kirim('tambah-pemain')" style="width:100%;padding:14px;border:0;border-radius:999px;background:#34d399;font-weight:900;margin-bottom:10px">TAMBAH PEMAIN KE SKUAD</button>
  <p id="hasil-tambah-pemain" class="hasil" style="font-weight:700;white-space:pre-wrap;line-height:1.6;margin:8px 0 4px"></p>
  <button onclick="kirim('hapus-pemain')" style="width:100%;padding:14px;border:0;border-radius:999px;background:#fb7185;font-weight:900">HAPUS PEMAIN DARI KLUB</button>
  <p id="hasil-hapus-pemain" class="hasil" style="font-weight:700;white-space:pre-wrap;line-height:1.6;margin:8px 0 4px"></p>
  <h3>\u{1F338} Fame Pass / Premium</h3>
  <label>Fame Pass (musim, minus untuk cabut)<br><input id="f" type="number" value="1" style="width:100%;padding:12px;border-radius:10px;border:0;margin:6px 0 10px"></label>
  <button onclick="kirim('fame')" style="width:100%;padding:14px;border:0;border-radius:999px;background:#f5b942;font-weight:900;margin-bottom:10px">KIRIM FAME PASS</button>
  <p id="hasil-fame" class="hasil" style="font-weight:700;white-space:pre-wrap;line-height:1.6;margin:8px 0 4px"></p>
  <label>Premium (hari, minus untuk cabut)<br><input id="ph" type="number" value="30" style="width:100%;padding:12px;border-radius:10px;border:0;margin:6px 0 10px"></label>
  <button onclick="kirim('premium')" style="width:100%;padding:14px;border:0;border-radius:999px;background:#f5b942;font-weight:900">KIRIM PREMIUM</button>
  <p id="hasil-premium" class="hasil" style="font-weight:700;white-space:pre-wrap;line-height:1.6;margin:8px 0 4px"></p>
  <h3>\u{1F511} Akun</h3>
  <label>Kata sandi baru<br><input id="sb" style="width:100%;padding:12px;border-radius:10px;border:0;margin:6px 0 10px"></label>
  <button onclick="kirim('reset-sandi')" style="width:100%;padding:14px;border:0;border-radius:999px;background:#38bdf8;font-weight:900;margin-bottom:10px">RESET KATA SANDI</button>
  <p id="hasil-reset-sandi" class="hasil" style="font-weight:700;white-space:pre-wrap;line-height:1.6;margin:8px 0 4px"></p>
  <button onclick="kirim('ban')" style="width:100%;padding:14px;border:0;border-radius:999px;background:#fb7185;font-weight:900;margin-bottom:10px">BAN AKUN</button>
  <p id="hasil-ban" class="hasil" style="font-weight:700;white-space:pre-wrap;line-height:1.6;margin:8px 0 4px"></p>
  <button onclick="kirim('unban')" style="width:100%;padding:14px;border:0;border-radius:999px;background:#34d399;font-weight:900;margin-bottom:10px">UNBAN AKUN</button>
  <p id="hasil-unban" class="hasil" style="font-weight:700;white-space:pre-wrap;line-height:1.6;margin:8px 0 4px"></p>
  <button onclick="kirim('paksa-keluar')" style="width:100%;padding:14px;border:0;border-radius:999px;background:#94a3b8;font-weight:900;margin-bottom:10px">PAKSA KELUAR</button>
  <p id="hasil-paksa-keluar" class="hasil" style="font-weight:700;white-space:pre-wrap;line-height:1.6;margin:8px 0 4px"></p>
  <label>Ketik HAPUS untuk hapus akun permanen<br><input id="konf" style="width:100%;padding:12px;border-radius:10px;border:0;margin:6px 0 10px"></label>
  <button onclick="kirim('hapus-akun')" style="width:100%;padding:14px;border:0;border-radius:999px;background:#ef4444;color:#fff;font-weight:900">HAPUS AKUN PERMANEN</button>
  <p id="hasil-hapus-akun" class="hasil" style="font-weight:700;white-space:pre-wrap;line-height:1.6;margin:8px 0 4px"></p>
  <h3>\u{1F30D} Semua Pemain</h3>
  <p style="color:#94a3b8">Pakai angka Diamond dan Coin di atas untuk hadiah massal.</p>
  <button onclick="kirim('hadiah-massal')" style="width:100%;padding:14px;border:0;border-radius:999px;background:#f5b942;font-weight:900;margin-bottom:10px">HADIAH KE SEMUA AKUN</button>
  <p id="hasil-hadiah-massal" class="hasil" style="font-weight:700;white-space:pre-wrap;line-height:1.6;margin:8px 0 4px"></p>
  <label>Teks pengumuman<br><input id="teks" style="width:100%;padding:12px;border-radius:10px;border:0;margin:6px 0 10px"></label>
  <button onclick="kirim('pengumuman')" style="width:100%;padding:14px;border:0;border-radius:999px;background:#38bdf8;font-weight:900;margin-bottom:10px">KIRIM PENGUMUMAN</button>
  <p id="hasil-pengumuman" class="hasil" style="font-weight:700;white-space:pre-wrap;line-height:1.6;margin:8px 0 4px"></p>
  <label>Ketik RESET untuk semua balik Musim 1 Pekan 1<br><input id="konf2" style="width:100%;padding:12px;border-radius:10px;border:0;margin:6px 0 10px"></label>
  <button onclick="kirim('reset-musim')" style="width:100%;padding:14px;border:0;border-radius:999px;background:#fb7185;font-weight:900;margin-bottom:10px">RESET MUSIM SEMUA</button>
  <p id="hasil-reset-musim" class="hasil" style="font-weight:700;white-space:pre-wrap;line-height:1.6;margin:8px 0 4px"></p>
  <button onclick="kirim('cek-kembar')" style="width:100%;padding:14px;border:0;border-radius:999px;background:#fb7185;font-weight:900;margin-bottom:10px">\u{1F575} CEK AKUN KEMBAR + PINDAH PEMAIN</button>
  <p id="hasil-cek-kembar" class="hasil" style="font-weight:700;white-space:pre-wrap;line-height:1.6;margin:8px 0 4px"></p>
  <button onclick="backup()" style="width:100%;padding:14px;border:0;border-radius:999px;background:#34d399;font-weight:900">UNDUH BACKUP DATA</button>
  <p id="hasil-backup" class="hasil" style="font-weight:700;white-space:pre-wrap;line-height:1.6;margin:8px 0 4px"></p>
  <script>
  async function kirim(jenis){
    const v=id=>document.getElementById(id).value;
    const r=await fetch('/api/rahasia',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({kunci:v('k'),nama:v('n'),jenis:jenis,diamond:Number(v('d')),coin:Number(v('c')),
        pemain:v('pn'),pos:v('pp'),rat:Number(v('pr')),age:Number(v('pa')),fame:Number(v('f')),premiumHari:Number(v('ph')),sandiBaru:v('sb'),teks:v('teks'),konfirmasi:v('konf'),konfirmasi2:v('konf2')})});
    const j=await r.json();
    tampil(jenis,j);
  }
  function tampil(jenis,j){
    document.querySelectorAll('.hasil').forEach(el=>el.textContent='');
    const el=document.getElementById('hasil-'+jenis);
    if(!el)return;
    el.textContent=(j.ok?'\u2705 ':'\u274C ')+j.pesan;
    el.style.color=j.ok?'#34d399':'#fb7185';
    el.scrollIntoView({behavior:'smooth',block:'center'});
  }
  async function backup(){
    const r=await fetch('/api/rahasia',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({kunci:document.getElementById('k').value,jenis:'backup'})});
    const j=await r.json();
    if(!j.ok){tampil('backup',j);return;}
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([j.data],{type:'application/json'}));
    a.download='backup-famworld.json';a.click();
    tampil('backup',{ok:true,pesan:'Backup terunduh'});
  }
  </script></body>`);
});

app.post('/api/rahasia', batasi(5), (req,res)=>{
  const kunciServer=process.env.KUNCI_RAHASIA||"";
  const b=req.body||{};
  if(!kunciServer) return res.json({ok:false,pesan:"KUNCI_RAHASIA belum dipasang di Railway Variables"});
  if(!sama(b.kunci||"",kunciServer)) return res.json({ok:false,pesan:"Kata kunci salah"});
  if (b.jenis==='cek-kembar') {
    const perIp={};
    for (const n of Object.keys(db.users)) {
      const ip=db.users[n].ipTerakhir;
      if (ip) (perIp[ip]=perIp[ip]||[]).push(n);
    }
    const baris=['Akun IP sama (kemungkinan satu orang):'];
    let ada=false;
    for (const ip of Object.keys(perIp))
      if (perIp[ip].length>1) { ada=true; baris.push('- '+perIp[ip].join(', ')); }
    if (!ada) baris.push('- belum ada');
    baris.push(''); baris.push('Pemain pindah antar akun (terbaru dulu):');
    const pindah=db.pindahPemain||[];
    if (!pindah.length) baris.push('- belum ada catatan');
    for (const x of pindah.slice(0,30))
      baris.push((x.ipSama?'\u26A0 IP SAMA ':'- ')+x.pemain+' rating '+x.rat+': '+x.dari+' -> '+x.ke
        +' ('+new Date(x.waktu).toLocaleString('id-ID')+')');
    return res.json({ok:true,pesan:baris.join("\n")});
  }
  if (b.jenis==='goat') { const r=buatLelangGoat(); return res.json(r); }
  if (b.jenis==='backup') return res.json({ok:true,data:JSON.stringify(db)});
  if (b.jenis==='pengumuman') {
    const teks=String(b.teks||"").trim().slice(0,300);
    if(!teks) return res.json({ok:false,pesan:"Teks pengumuman kosong"});
    db.pengumuman={teks:teks,waktu:Date.now()};
    let nP=0;
    for (const namaU of Object.keys(db.users)) {
      const uu=db.users[namaU];
      if (uu.save && typeof uu.save==='object') { masukPengumuman(uu.save); nP++; }
    }
    simpan();
    return res.json({ok:true,pesan:"Pengumuman masuk ke Pesan "+nP+" akun: "+teks});
  }
  if (b.jenis==='hadiah-massal' || b.jenis==='reset-musim') {
    if (b.jenis==='reset-musim' && b.konfirmasi2!=='RESET')
      return res.json({ok:false,pesan:"Ketik RESET dulu untuk konfirmasi"});
    let n=0;
    for (const namaU of Object.keys(db.users)) {
      const uu=db.users[namaU]; if(!uu.save||typeof uu.save!=='object')uu.save={}; akun(uu); n++;
      if (b.jenis==='reset-musim') {
        if(!Array.isArray(uu.sesuai))uu.sesuai=[];
        uu.sesuaiNo=(uu.sesuaiNo||0)+1; uu.sesuai.push({no:uu.sesuaiNo,musim:true});
        terapkanSesuai(uu,uu.save);
      } else {
        const gd=Math.floor(Number(b.diamond)||0), gc=Math.floor(Number(b.coin)||0);
        if (gd) kredit(uu,gd);
        if (gc) { if(!Array.isArray(uu.sesuai))uu.sesuai=[];
          uu.sesuaiNo=(uu.sesuaiNo||0)+1; uu.sesuai.push({no:uu.sesuaiNo,coin:gc});
          terapkanSesuai(uu,uu.save); }
      }
    }
    simpan();
    return res.json({ok:true,pesan:b.jenis==='reset-musim'
      ? n+" akun balik Musim 1 Pekan 1"
      : "Hadiah terkirim ke "+n+" akun"});
  }
  const target=String(b.nama||"").trim();
  const kunci=Object.keys(db.users).find(n=>n.toLowerCase()===target.toLowerCase()||(((db.users[n].save||{}).manager||"").toLowerCase()===target.toLowerCase()));
  if(!kunci) return res.json({ok:false,pesan:"Akun tidak ditemukan"});
  const u0=db.users[kunci]; if(!u0.save||typeof u0.save!=='object')u0.save={};
  const antre=(a)=>{ if(!Array.isArray(u0.sesuai))u0.sesuai=[];
    u0.sesuaiNo=(u0.sesuaiNo||0)+1; a.no=u0.sesuaiNo; u0.sesuai.push(a); u0.sesuai=u0.sesuai.slice(-100);
    terapkanSesuai(u0,u0.save); simpan(); };
  if (b.jenis==='fame') {
    akun(u0);
    const jf=Math.floor(Number(b.fame)||0);
    if(!jf) return res.json({ok:false,pesan:"Jumlah Fame Pass kosong"});
    const nyataF=jf<0?-Math.min(-jf,Math.max(0,u0.sah.elite)):jf;
    if(!nyataF) return res.json({ok:false,pesan:"Fame Pass "+kunci+" sudah 0"});
    kredit(u0,0,nyataF); simpan();
    return res.json({ok:true,pesan:"Fame Pass "+kunci+" sekarang "+u0.sah.elite+" musim"});
  }
  if (b.jenis==='premium') {
    akun(u0);
    const hari=Math.floor(Number(b.premiumHari)||0);
    if(!hari) return res.json({ok:false,pesan:"Jumlah hari Premium kosong"});
    if (hari<0) u0.sah.premium=0;
    else u0.sah.premium=Math.max(Date.now(),u0.sah.premium)+hari*86400000;
    if (u0.save) tempel(u0,u0.save);
    simpan();
    return res.json({ok:true,pesan:hari<0?"Premium "+kunci+" dicabut":"Premium "+kunci+" aktif sampai "+new Date(u0.sah.premium).toLocaleDateString('id-ID')});
  }
  if (b.jenis==='reset-sandi') {
    const sb=String(b.sandiBaru||"");
    if(sb.length<4) return res.json({ok:false,pesan:"Kata sandi baru minimal 4 huruf"});
    u0.sandi=hash(sb); u0.token=tokenBaru(); simpan();
    return res.json({ok:true,pesan:"Kata sandi "+kunci+" diganti, dia harus masuk ulang pakai sandi baru"});
  }
  if (b.jenis==='ban' || b.jenis==='unban') {
    u0.ban = b.jenis==='ban'; if (u0.ban) u0.token=tokenBaru(); simpan();
    return res.json({ok:true,pesan:kunci+(u0.ban?" diban, tidak bisa masuk":" diunban, bisa masuk lagi")});
  }
  if (b.jenis==='paksa-keluar') {
    u0.token=tokenBaru(); simpan();
    return res.json({ok:true,pesan:kunci+" dipaksa keluar, harus masuk ulang"});
  }
  if (b.jenis==='hapus-akun') {
    if (b.konfirmasi!=='HAPUS') return res.json({ok:false,pesan:"Ketik HAPUS dulu untuk konfirmasi"});
    hapusAkun(kunci); simpan();
    return res.json({ok:true,pesan:"Akun "+kunci+" terhapus permanen dari server"});
  }
  if (b.jenis==='lihat') {
    akun(u0);
    const sv=u0.save||{};
    const baris=[];
    baris.push("Akun: "+kunci+(sv.manager?" ("+sv.manager+")":""));
    baris.push("Klub: "+(sv.clubName||"-")+" \u2022 Musim "+(sv.season||"-")+" Pekan "+(sv.week||"-"));
    baris.push("Diamond: "+angka(u0.sah.gems)+" \u2022 Coin: "+angka(sv.coins));
    baris.push("Fame Pass: "+angka(u0.sah.elite)+" musim \u2022 Premium: "+(angka(u0.sah.premium)>Date.now()?new Date(u0.sah.premium).toLocaleDateString('id-ID'):"tidak aktif"));
    if (u0.levelManager) baris.push("EXP manager: "+angka(u0.levelManager.exp));
    const daftar=(judul,arr)=>{
      baris.push(""); baris.push(judul+" ("+(Array.isArray(arr)?arr.length:0)+"):");
      if (Array.isArray(arr)) for (const p of arr.slice().sort((a,b)=>angka(b.rat)-angka(a.rat)))
        if (p) baris.push("- "+p.name+" "+(p.pos||"")+" "+angka(p.rat)+" umur "+angka(p.age)
          +(angka(p.inj)>0?" \u2022 cedera":"")+(angka(p.injSevere)>0?" \u2022 cedera parah "+angka(p.injSevere)+"x":""));
    };
    daftar("Skuad",sv.squad); daftar("Academy",sv.academy); daftar("Legends",sv.legends);
    return res.json({ok:true,pesan:baris.join("\n")});
  }
  if (b.jenis==='coin') {
    const jumlahCoin=Math.floor(Number(b.coin)||0);
    if(!jumlahCoin) return res.json({ok:false,pesan:"Jumlah coin kosong"});
    const nyataCoin = jumlahCoin<0 ? -Math.min(-jumlahCoin, Math.max(0,angka(u0.save.coins))) : jumlahCoin;
    if(!nyataCoin) return res.json({ok:false,pesan:"Coin "+kunci+" sudah 0"});
    antre({coin:nyataCoin});
    return res.json({ok:true,pesan:(nyataCoin<0?"Coin "+kunci+" dikurangi "+(-nyataCoin):"Coin "+nyataCoin+" masuk ke "+kunci)+". Total sekarang "+u0.save.coins});
  }
  if (b.jenis==='hapus-pemain') {
    const namaP=String(b.pemain||"").trim();
    if(!namaP) return res.json({ok:false,pesan:"Nama pemain kosong"});
    antre({hapus:namaP.toLowerCase()});
    return res.json({ok:true,pesan:"Pemain "+namaP+" dihapus dari klub "+kunci});
  }
  if (b.jenis==='tambah-pemain') {
    const namaP=String(b.pemain||"").trim();
    if(!namaP) return res.json({ok:false,pesan:"Nama pemain kosong"});
    const rat=Math.max(1,Math.min(99,Math.floor(Number(b.rat)||80)));
    const pemain={id:"rahasia-"+Date.now(),name:namaP,pos:['GK','DF','MF','FW'].includes(b.pos)?b.pos:'MF',
      age:Math.max(15,Math.min(40,Math.floor(Number(b.age)||21))),rat:rat,pot:rat,val:rat*100000,wage:rat*1000,
      nat:0,stam:100,morale:80,inj:0,injUntil:0,injSevere:0,starter:false,xp:0,apps:0,injCount:0,injWeeks:0,
      stats:{apps:0,goals:0,assists:0,ratingSum:0,ratingCount:0,yellows:0,reds:0},contract:3,
      skin:Math.floor(Math.random()*5),hair:Math.floor(Math.random()*5),hairC:Math.floor(Math.random()*4)};
    antre({tambah:pemain});
    return res.json({ok:true,pesan:"Pemain "+namaP+" rating "+rat+" masuk skuad "+kunci});
  }
  const jumlah=Math.floor(Number(b.diamond)||0);
  if(!jumlah) return res.json({ok:false,pesan:"Jumlah diamond kosong"});
  const u=db.users[kunci]; if(!u.save||typeof u.save!=='object')u.save={};
  akun(u);
  const nyata = jumlah < 0 ? -Math.min(-jumlah, Math.max(0,u.sah.gems)) : jumlah;
  if(!nyata) return res.json({ok:false,pesan:"Saldo diamond "+kunci+" sudah 0, tidak ada yang bisa dikurangi"});
  tambahDiamondResmi(u,nyata); simpan();
  res.json({ok:true,pesan: nyata<0
    ? "Berhasil, diamond "+kunci+" dikurangi "+(-nyata)+". Total sekarang "+u.save.gems
    : "Berhasil, "+nyata+" diamond masuk ke "+kunci+". Total sekarang "+u.save.gems});
});



// ===== KEBIJAKAN PRIVASI (link untuk Play Store) =====
app.get('/privasi', (req,res)=>{ res.type('html').send("<!doctype html><html lang=\"id\"><head><meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n<title>Kebijakan Privasi \u2014 FAM World</title>\n<style>body{font-family:system-ui,sans-serif;background:#0a0f1c;color:#e2e8f0;margin:0;padding:28px 20px 48px;line-height:1.65}\nmain{max-width:640px;margin:auto}h1{font-style:italic;margin:0 0 4px}.sub{color:#94a3b8;font-size:13px;font-weight:700}\nh2{color:#f5b942;font-size:16px;margin:22px 0 6px}ul{padding-left:20px}li{margin:5px 0}</style></head>\n<body><main><h1>Kebijakan Privasi</h1>\n<p class=\"sub\">FAM World \u2014 Football Arena Manager \u2022 Terakhir diperbarui 30 Desember 2026</p>\n<p>Kebijakan ini menjelaskan data apa yang dikumpulkan FAM World, untuk apa dipakai, dan hakmu atas data itu. Dengan membuat akun dan bermain, kamu menyetujui kebijakan ini.</p>\n<h2>1. Data yang kami kumpulkan</h2>\n<ul>\n<li><b>Data akun:</b> nama akun (email yang kamu pakai untuk masuk) dan kata sandi. Kata sandi tidak disimpan dalam bentuk asli, melainkan dalam bentuk hash yang tidak bisa dibaca kembali.</li>\n<li><b>Data permainan:</b> nama manager, nama klub, skuad, taktik, saldo coin dan Diamond, progres musim, pencapaian, dan pengaturanmu. Data ini disimpan di server agar save-mu bisa dibuka lagi di perangkat mana pun.</li>\n<li><b>Foto profil:</b> hanya jika kamu sendiri mengunggahnya sebagai foto manager.</li>\n<li><b>Chat:</b> pesan yang kamu kirim di chat asosiasi dan fitur sosial lain, beserta nama manager pengirimnya.</li>\n<li><b>Data pembayaran:</b> pembelian Diamond, Fame Pass, dan Premium diproses oleh Midtrans. Kami hanya menerima status pembayaran (lunas/gagal) dan jumlahnya. Kami tidak pernah menerima atau menyimpan nomor kartu, PIN, atau data perbankanmu.</li>\n<li><b>Data di perangkat:</b> game menyimpan cadangan save dan pengaturan di penyimpanan lokal perangkatmu (local storage) agar game tetap bisa dibuka saat koneksi bermasalah.</li>\n</ul>\n<p>Kami tidak mengumpulkan lokasi GPS, kontak, daftar aplikasi, atau data iklan. Game ini tidak memakai layanan analitik atau pelacak iklan pihak ketiga.</p>\n<h2>2. Untuk apa data dipakai</h2>\n<ul>\n<li>Menjalankan akun dan menyimpan progres permainanmu di server.</li>\n<li>Menampilkan klub dan manager lain di liga, klasemen, pencarian, dan asosiasi.</li>\n<li>Memproses pembelian dan memberikan Diamond/Fame Pass/Premium yang kamu beli.</li>\n<li>Mencegah kecurangan, misalnya memvalidasi save yang dikirim ke server.</li>\n</ul>\n<h2>3. Data yang terlihat pemain lain</h2>\n<p>Nama manager, nama klub, logo, foto profil (jika diunggah), level manager, dan isi chat yang kamu kirim dapat dilihat pemain lain. Jangan membagikan data pribadi seperti nomor telepon, alamat, atau kata sandi di chat maupun nama klub.</p>\n<h2>4. Berbagi data ke pihak lain</h2>\n<p>Kami tidak menjual data pribadimu. Data hanya dibagikan ke penyedia layanan yang menjalankan game ini: penyedia server tempat save disimpan, dan Midtrans untuk memproses pembayaran. Data juga dapat dibuka jika diwajibkan oleh hukum.</p>\n<h2>5. Keamanan</h2>\n<p>Kata sandi disimpan dalam bentuk hash, akses save memerlukan token akunmu, dan saldo Diamond/Fame Pass/Premium hanya dapat bertambah dari server. Meski begitu, tidak ada sistem yang 100% aman, jadi gunakan kata sandi yang tidak dipakai di layanan lain dan jangan bagikan ke siapa pun.</p>\n<h2>6. Penyimpanan dan penghapusan</h2>\n<p>Data akun dan save disimpan selama akunmu aktif. Kamu dapat meminta penghapusan akun beserta seluruh datanya dengan menghubungi pengembang lewat email <a href=\"mailto:sugafamworld@gmail.com\" style=\"color:#f5b942\">sugafamworld@gmail.com</a>. Setelah dihapus, progres permainan tidak dapat dikembalikan.</p>\n<h2>7. Anak-anak</h2>\n<p>Game ini tidak ditujukan untuk anak di bawah 13 tahun. Jika kamu orang tua dan mengetahui anakmu membuat akun, hubungi kami untuk penghapusan data.</p>\n<h2>8. Perubahan kebijakan</h2>\n<p>Kebijakan ini dapat diperbarui. Perubahan penting akan ditampilkan di dalam game, dan tanggal pembaruan di atas akan diganti.</p>\n<h2>9. Kontak</h2>\n<p>Pertanyaan soal privasi dan permintaan penghapusan data: hubungi pengembang (SUGAPAY) lewat email <a href=\"mailto:sugafamworld@gmail.com\" style=\"color:#f5b942\">sugafamworld@gmail.com</a>.</p></main></body></html>"); });

// ===== HAPUS AKUN (syarat Play Store) =====
app.post('/api/hapus-akun', cekToken, (req,res)=>{ hapusAkun(req.nama); simpan(); res.json({ok:true,pesan:'Akun dan seluruh data terhapus'}); });

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Server FAM jalan di port ' + PORT));
