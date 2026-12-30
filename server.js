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

const path = require('path');
const DATA_DIR = process.env.DATA_DIR || '.';
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) {}
const DB = path.join(DATA_DIR, 'data.json');
let db = { users: {} };
try { db = JSON.parse(fs.readFileSync(DB, 'utf8')); } catch (e) {}
if (!db.users) db.users = {};
if (!db.orders) db.orders = {};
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

// Simpan save ke server + VALIDASI: save dari HP tidak dipercaya mentah-mentah.
// Nilai yang hanya boleh bertambah dari server (Fame Pass, Premium, item premium)
// dikunci ke nilai lama di server. Diamond/coin boleh naik tapi dibatasi wajar
// per simpan, supaya edit save tidak bisa jadi jutaan sekaligus.
function validasiSave(lama, baru) {
  if (!baru || typeof baru !== 'object' || Array.isArray(baru)) return null;
  const sv = baru;
  const adaLama = lama && typeof lama === 'object' && lama.clubName;
  const angka = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  // Diamond (gems): awal 50, naik maks 6.000 per simpan (spin 10x paling besar segitu)
  const gemsLama = adaLama ? angka(lama.gems, 0) : 50;
  sv.gems = Math.max(0, Math.min(Math.floor(angka(sv.gems, gemsLama)), gemsLama + 6000));
  // Coin: awal 1,2 jt, naik maks 20 jt per simpan (hadiah musim/Fame Pass di bawah itu)
  const coinsLama = adaLama ? angka(lama.coins, 0) : 1200000;
  sv.coins = Math.max(0, Math.min(Math.floor(angka(sv.coins, coinsLama)), coinsLama + 20000000));
  // Fame Pass & Premium hanya bertambah dari pembayaran lunas di server
  sv.elite = Math.max(0, Math.min(Math.floor(angka(sv.elite, 0)), adaLama ? angka(lama.elite, 0) : 0));
  sv.premiumUntil = Math.min(angka(sv.premiumUntil, 0), adaLama ? angka(lama.premiumUntil, 0) : 0);
  sv.skin = false; // Emas Legenda sudah dihapus
  // Item premium tidak bisa bertambah dari save
  for (const k of ['premiumJerseys','premiumLogos','premiumFrames']) {
    const lamaArr = adaLama && Array.isArray(lama[k]) ? lama[k] : [];
    sv[k] = (Array.isArray(sv[k]) ? sv[k] : []).filter(x => lamaArr.includes(x));
  }
  // Pemain: rating/potensial mentok 99, umur wajar, skuad dibatasi
  if (Array.isArray(sv.squad)) {
    sv.squad = sv.squad.slice(0, 60);
    for (const p of sv.squad) {
      if (!p || typeof p !== 'object') continue;
      if ('rat' in p) p.rat = Math.max(0, Math.min(99, angka(p.rat, 0)));
      if ('pot' in p) p.pot = Math.max(0, Math.min(99, angka(p.pot, 0)));
      if ('age' in p) p.age = Math.max(14, Math.min(45, angka(p.age, 20)));
    }
  }
  return sv;
}
app.post('/api/save', cekToken, (req, res) => {
  const u = db.users[req.nama];
  const bersih = validasiSave(u.save, (req.body || {}).save);
  if (!bersih) return res.status(400).json({ error: 'Save tidak valid' });
  u.save = bersih;
  simpan();
  res.json({ ok: true, gems: bersih.gems, coins: bersih.coins });
});


// Diamond resmi: hanya bertambah dari server (topup lunas, login harian, hadiah level, pintu pemilik).
function tambahDiamondResmi(u,n){ if(!u.save||typeof u.save!=='object')u.save={};
  u.diamondResmi=(Number(u.diamondResmi)||0)+n;
  u.save.gems=(Number(u.save.gems)||0)+n; }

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
  const tanda = crypto.createHash('sha512')
    .update(String(n.order_id) + String(n.status_code) + String(n.gross_amount) + MIDTRANS_SERVER_KEY)
    .digest('hex');
  // Kabar tes dari dashboard tanda tangannya tidak cocok: balas ok supaya tes lolos,
  // tapi jangan kredit apa pun. Pembayaran asli tetap wajib tanda tangan cocok.
  if (tanda !== n.signature_key) return res.json({ ok: true, tes: true });
  const o = db.orders[n.order_id];
  if (!o) return res.json({ ok: true });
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
      if (o.fame) u.save.elite = (Number(u.save.elite) || 0) + o.fame;
      if (o.premiumHari) u.save.premiumUntil = Math.max(Date.now(), Number(u.save.premiumUntil) || 0) + o.premiumHari * 86400000;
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
  const expBaru=Math.max(u.levelManager.exp, Math.floor(Number((req.body||{}).exp)||0));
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

// ===== LIGA ONLINE + CUP (pemain vs pemain, otomatis ikut jam) =====
if (!db.liga) db.liga = { clubs: {}, hasil: {}, grupMulai: {} };
if (!db.liga.grupMulai) db.liga.grupMulai = {};
if (!db.liga.hasil) db.liga.hasil = {};
const KAPASITAS_GRUP = 16;
const JARAK_TANDING_MS = (24 * 60 / 5) * 60 * 1000; // 24 jam dibagi 5 = 4 jam 48 menit
const PEKAN_CUP = [7, 14, 21, 28];
const NAMA_BABAK = ['16 Besar', '8 Besar', 'Semifinal', 'Final'];
const NAMA_BOT = ['Garuda Muda','Banteng Timur','Elang Pesisir','Macan Selatan','Rajawali FC','Bintang Utara','Singa Baruna','Kuda Hitam','Pantai Biru','Gunung Api','Sungai Emas','Harimau Kecil','Cakra Buana','Tunas Bangsa','Wijaya Kusuma','Arunika FC'];
const MGR_BOT = ['Budi Santoso','Agus Wijaya','Rudi Hartono','Dedi Supriadi','Hendra Gunawan','Fajar Ramadhan','Yusuf Maulana','Rizky Pratama','Andi Kurniawan','Bambang Sutrisno','Eko Purnomo','Dimas Aditya','Galih Permana','Ilham Saputra','Joko Prasetyo','Wahyu Hidayat'];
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
function kunciGrup(c) { return c.country + '|' + c.div + '|' + c.group + '|' + c.season; }
function jadwalGrup(c) {
  const k = kunciGrup(c);
  if (!db.liga.grupMulai[k]) { db.liga.grupMulai[k] = Date.now(); simpan(); }
  const mulai = new Date(db.liga.grupMulai[k]); mulai.setHours(0, 0, 0, 0);
  const jadwal = [];
  for (let i = 0; i < 30; i++) jadwal.push(mulai.getTime() + i * JARAK_TANDING_MS);
  return jadwal;
}
function lawanSlot(slot, pekan) {
  const putaran = pekan <= 15 ? pekan - 1 : pekan - 16;
  const urutan = [0]; for (let i = 1; i < 16; i++) urutan.push(((i + putaran - 1) % 15) + 1);
  return urutan[15 - urutan.indexOf(slot)];
}
function klubBot(saya, slot, mainMaks) {
  const rnd = acakTetap(saya.country + '|' + saya.div + '|' + saya.group + '|' + slot + '|' + saya.season);
  const rating = Math.max(38, 82 - saya.div * 5 + Math.floor(rnd() * 9) - 4);
  let menang = 0, seri = 0, gf = 0, ga = 0;
  for (let w = 0; w < mainMaks; w++) {
    const r = rnd();
    if (r < 0.38) { menang++; gf += 1 + Math.floor(rnd() * 3); ga += Math.floor(rnd() * 2); }
    else if (r < 0.62) { seri++; const g = Math.floor(rnd() * 3); gf += g; ga += g; }
    else { gf += Math.floor(rnd() * 2); ga += 1 + Math.floor(rnd() * 3); }
  }
  const warna = WARNA_BOT[slot % WARNA_BOT.length];
  return { clubName: NAMA_BOT[(slot + saya.group * 3) % NAMA_BOT.length], short: 'FC',
    manager: MGR_BOT[(slot * 5 + saya.group) % MGR_BOT.length], c1: warna[0], c2: warna[1],
    rating, slot, main: mainMaks, menang, seri, kalah: mainMaks - menang - seri,
    gf, ga, poin: menang * 3 + seri, saya: false, onlineBaru: false };
}
function skorOtomatis(ratingSaya, ratingLawan, benih) {
  const rnd = acakTetap(benih);
  const selisih = (ratingSaya - ratingLawan) / 10;
  return [Math.max(0, Math.round(1.3 + selisih + (rnd() * 2.4 - 1.2))),
          Math.max(0, Math.round(1.1 - selisih + (rnd() * 2.4 - 1.2)))];
}
function pesertaGrup(saya) {
  const peserta = [];
  for (let slot = 0; slot < 16; slot++) {
    const asli = Object.values(db.liga.clubs).find(c => c.country === saya.country && c.div === saya.div && c.group === saya.group && c.slot === slot);
    peserta.push(asli ? { ...asli, saya: asli.nama === saya.nama } : klubBot(saya, slot, 0));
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
  const gaya=String((c.tactics&&c.tactics.style)||'');
  if(/serang|attack/i.test(gaya)){serang+=2;bertahan-=1.5;}
  if(/bertahan|defen/i.test(gaya)){bertahan+=2;serang-=1.5;}
  return{serang,bertahan};
}
function hasilPekan(saya,pekan){
  const kunci=kunciGrup(saya)+'|pekan'+pekan;
  if(db.liga.hasil[kunci])return db.liga.hasil[kunci];
  const peserta=pesertaGrup(saya),hasil=[],sudah=new Set();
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
function hasilSampaiSekarang(saya){
  const jadwal=jadwalGrup(saya),semua=[];
  jadwal.forEach((t,i)=>{if(t<=Date.now())semua.push(...hasilPekan(saya,i+1));});
  return{jadwal,semua};
}
app.post('/api/liga/sinkron', cekToken, (req, res) => {
  const b = req.body || {};
  if (!b.clubName || !b.country) return res.status(400).json({ error: 'Profil klub belum lengkap' });
  const div = Number(b.div) || 0;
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
    c1: b.c1 || '#f5b942', c2: b.c2 || '#111827', rating: Number(b.rating) || 0,
    formation: b.formation || '4-3-3', pattern: b.pattern || 'polos', tactics: b.tactics || {},
    squad: Array.isArray(b.squad) ? b.squad.slice(0, 25) : [],
    season: Number(b.season) || 1, week: Number(b.week) || 1, online: Date.now()
  };
  simpan();
  res.json({ ok: true, group, slot });
});
app.get('/api/liga/klasemen', cekToken, (req, res) => {
  const saya = db.liga.clubs[req.nama];
  if (!saya) return res.json({ clubs: [], group: 0, kapasitas: KAPASITAS_GRUP });
  const { jadwal, semua } = hasilSampaiSekarang(saya);
  const clubs = pesertaGrup(saya).map(c => ({ ...c, onlineBaru: !!(c.nama && Date.now() - (c.online || 0) < 5 * 60 * 1000),
    main: 0, menang: 0, seri: 0, kalah: 0, gf: 0, ga: 0, poin: 0 }));
  semua.forEach(h => {
    const A = clubs[h.kandang], B = clubs[h.tandang];
    A.main++; B.main++; A.gf += h.skor[0]; A.ga += h.skor[1]; B.gf += h.skor[1]; B.ga += h.skor[0];
    if (h.skor[0] > h.skor[1]) { A.menang++; B.kalah++; A.poin += 3; }
    else if (h.skor[0] < h.skor[1]) { B.menang++; A.kalah++; B.poin += 3; }
    else { A.seri++; B.seri++; A.poin++; B.poin++; }
  });
  clubs.sort((a, b) => b.poin - a.poin || (b.gf - b.ga) - (a.gf - a.ga) || b.gf - a.gf);
  const berikut = jadwal.findIndex(t => t > Date.now());
  const peserta = pesertaGrup(saya);
  const lawanBerikut = berikut >= 0 ? peserta[lawanSlot(saya.slot, berikut + 1)] : null;
  const hasilSaya = semua.filter(h => h.kandang === saya.slot || h.tandang === saya.slot);
  res.json({ clubs, group: saya.group, kapasitas: KAPASITAS_GRUP, country: saya.country,
    div: saya.div, season: saya.season, slotSaya: saya.slot,
    tandingBerikut: berikut >= 0 ? { pekan: berikut + 1, jam: jadwal[berikut],
      lawan: lawanBerikut.clubName, lawanAsli: !!lawanBerikut.nama,
      kandang: (berikut + 1) % 2 === 1 } : null,
    hasilTerakhir: hasilSaya.length ? hasilSaya[hasilSaya.length - 1] : null });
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


// ===== PERINGKAT KLUB DUNIA: menang +10, seri +3, kalah -5 =====
// Lawan lebih kuat (beda rating >3): +15/+5/-2. Lawan lebih lemah: +6/0/-10.
app.get('/api/peringkat-dunia', cekToken, (req,res)=>{
  const semua=Object.values(db.liga.clubs||{});
  const hasil=semua.map(c=>{
    const jadwal=jadwalGrup(c);
    const peserta=pesertaGrup(c);
    let poin=0,menang=0,seri=0,kalah=0;
    hasilSampaiSekarang(c).semua.filter(h=>h.kandang===c.slot||h.tandang===c.slot).forEach(h=>{
      const lawan=peserta[h.kandang===c.slot?h.tandang:h.kandang];
      const gf=h.kandang===c.slot?h.skor[0]:h.skor[1], ga=h.kandang===c.slot?h.skor[1]:h.skor[0];
      const beda=(lawan.rating||0)-(c.rating||0);
      if(gf>ga){menang++;poin+=beda>3?15:beda<-3?6:10;}
      else if(gf===ga){seri++;poin+=beda>3?5:beda<-3?0:3;}
      else{kalah++;poin+=beda>3?-2:beda<-3?-10:-5;}
    });
    return {nama:c.nama,clubName:c.clubName,short:c.short,manager:c.manager,country:c.country,div:c.div,rating:c.rating,c1:c.c1,c2:c.c2,poin,menang,seri,kalah,saya:c.nama===req.nama};
  });
  hasil.sort((a,b)=>b.poin-a.poin||b.menang-a.menang||b.rating-a.rating);
  const posisiSaya=hasil.findIndex(x=>x.saya)+1;
  res.json({klub:hasil.slice(0,100),posisiSaya,total:hasil.length});
});

// ===== KLAIM DIAMOND HARIAN FAME PASS: 1 musim 5/hari, 4 musim 7/hari =====
app.post('/api/klaim-fame', cekToken, (req,res)=>{
  const u=db.users[req.nama]; const b=req.body||{};
  if(!b.aktif) return res.json({aktif:false});
  const hariIni=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta'}).format(new Date());
  if(u.klaimFameTerakhir===hariIni) return res.json({sudah:true});
  u.klaimFameTerakhir=hariIni;
  const hadiah=b.paket4?7:5;
  if(!u.save||typeof u.save!=='object')u.save={};
  u.save.gems=(Number(u.save.gems)||0)+hadiah;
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
  const t=db.users[dari]; if(t)temanInit(t);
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
  const teks=String((req.body||{}).teks||"").slice(0,200); if(!teks) return res.json({ok:false});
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
  const bayar=Math.min(biaya-(a.donasi||0),minta,resmi);
  u.diamondResmi=resmi-bayar;
  if(u.save)u.save.gems=Math.max(0,(Number(u.save.gems)||0)-bayar);
  a.donasi=(a.donasi||0)+bayar;
  a.riwayatPatungan=a.riwayatPatungan||[];a.riwayatPatungan.push({dari:(u.save||{}).manager||req.nama,jumlah:bayar,at:Date.now()});a.riwayatPatungan=a.riwayatPatungan.slice(-50);
  let pesan="Patungan masuk "+bayar+"💎 ("+a.donasi+"/"+biaya+")";
  if(a.donasi>=biaya){a.maks+=5;a.donasi=0;pesan="Slot naik jadi "+a.maks+" anggota!"}
  simpan(); res.json({ok:true,pesan});
});



// ===== PINTU RAHASIA PEMILIK: kunci hanya di Railway Variables =====
app.get('/rahasia', (req,res)=>{
  res.send(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
  <body style="font-family:sans-serif;background:#0a0f1c;color:#fff;padding:24px;max-width:380px;margin:auto">
  <h2>🔐 Pintu Pemilik</h2>
  <p style="color:#94a3b8">Kata kunci tidak disimpan di mana pun, ketik sendiri tiap kali.</p>
  <label>Kata kunci<br><input id="k" type="password" style="width:100%;padding:12px;border-radius:10px;border:0;margin:6px 0 14px"></label>
  <label>Nama akun / manager<br><input id="n" style="width:100%;padding:12px;border-radius:10px;border:0;margin:6px 0 14px"></label>
  <label>Jumlah diamond<br><input id="d" type="number" value="100" style="width:100%;padding:12px;border-radius:10px;border:0;margin:6px 0 18px"></label>
  <button onclick="kirim()" style="width:100%;padding:14px;border:0;border-radius:999px;background:#f5b942;font-weight:900;font-size:16px">KIRIM DIAMOND</button>
  <p id="hasil" style="font-weight:700"></p>
  <script>
  async function kirim(){
    const r=await fetch('/api/rahasia',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({kunci:document.getElementById('k').value,nama:document.getElementById('n').value,diamond:Number(document.getElementById('d').value)})});
    const j=await r.json();
    document.getElementById('hasil').textContent=j.pesan;
  }
  </script></body>`);
});
app.post('/api/rahasia', (req,res)=>{
  const kunciServer=process.env.KUNCI_RAHASIA||"";
  const b=req.body||{};
  if(!kunciServer) return res.json({ok:false,pesan:"KUNCI_RAHASIA belum dipasang di Railway Variables"});
  if(String(b.kunci||"")!==kunciServer) return res.json({ok:false,pesan:"Kata kunci salah"});
  const target=String(b.nama||"").trim();
  const kunci=Object.keys(db.users).find(n=>n.toLowerCase()===target.toLowerCase()||(((db.users[n].save||{}).manager||"").toLowerCase()===target.toLowerCase()));
  if(!kunci) return res.json({ok:false,pesan:"Akun tidak ditemukan"});
  const jumlah=Math.floor(Number(b.diamond)||0);
  if(!jumlah) return res.json({ok:false,pesan:"Jumlah diamond kosong"});
  const u=db.users[kunci]; if(!u.save||typeof u.save!=='object')u.save={};
  tambahDiamondResmi(u,jumlah); simpan();
  res.json({ok:true,pesan:"Berhasil, "+jumlah+" diamond masuk ke "+kunci+". Total sekarang "+u.save.gems});
});



// ===== KEBIJAKAN PRIVASI (link untuk Play Store) =====
app.get('/privasi', (req,res)=>{ res.type('html').send("<!doctype html><html lang=\"id\"><head><meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n<title>Kebijakan Privasi \u2014 FAM World</title>\n<style>body{font-family:system-ui,sans-serif;background:#0a0f1c;color:#e2e8f0;margin:0;padding:28px 20px 48px;line-height:1.65}\nmain{max-width:640px;margin:auto}h1{font-style:italic;margin:0 0 4px}.sub{color:#94a3b8;font-size:13px;font-weight:700}\nh2{color:#f5b942;font-size:16px;margin:22px 0 6px}ul{padding-left:20px}li{margin:5px 0}</style></head>\n<body><main><h1>Kebijakan Privasi</h1>\n<p class=\"sub\">FAM World \u2014 Football Arena Manager \u2022 Terakhir diperbarui 30 Desember 2026</p>\n<p>Kebijakan ini menjelaskan data apa yang dikumpulkan FAM World, untuk apa dipakai, dan hakmu atas data itu. Dengan membuat akun dan bermain, kamu menyetujui kebijakan ini.</p>\n<h2>1. Data yang kami kumpulkan</h2>\n<ul>\n<li><b>Data akun:</b> nama akun (email yang kamu pakai untuk masuk) dan kata sandi. Kata sandi tidak disimpan dalam bentuk asli, melainkan dalam bentuk hash yang tidak bisa dibaca kembali.</li>\n<li><b>Data permainan:</b> nama manager, nama klub, skuad, taktik, saldo coin dan Diamond, progres musim, pencapaian, dan pengaturanmu. Data ini disimpan di server agar save-mu bisa dibuka lagi di perangkat mana pun.</li>\n<li><b>Foto profil:</b> hanya jika kamu sendiri mengunggahnya sebagai foto manager.</li>\n<li><b>Chat:</b> pesan yang kamu kirim di chat asosiasi dan fitur sosial lain, beserta nama manager pengirimnya.</li>\n<li><b>Data pembayaran:</b> pembelian Diamond, Fame Pass, dan Premium diproses oleh Midtrans. Kami hanya menerima status pembayaran (lunas/gagal) dan jumlahnya. Kami tidak pernah menerima atau menyimpan nomor kartu, PIN, atau data perbankanmu.</li>\n<li><b>Data di perangkat:</b> game menyimpan cadangan save dan pengaturan di penyimpanan lokal perangkatmu (local storage) agar game tetap bisa dibuka saat koneksi bermasalah.</li>\n</ul>\n<p>Kami tidak mengumpulkan lokasi GPS, kontak, daftar aplikasi, atau data iklan. Game ini tidak memakai layanan analitik atau pelacak iklan pihak ketiga.</p>\n<h2>2. Untuk apa data dipakai</h2>\n<ul>\n<li>Menjalankan akun dan menyimpan progres permainanmu di server.</li>\n<li>Menampilkan klub dan manager lain di liga, klasemen, pencarian, dan asosiasi.</li>\n<li>Memproses pembelian dan memberikan Diamond/Fame Pass/Premium yang kamu beli.</li>\n<li>Mencegah kecurangan, misalnya memvalidasi save yang dikirim ke server.</li>\n</ul>\n<h2>3. Data yang terlihat pemain lain</h2>\n<p>Nama manager, nama klub, logo, foto profil (jika diunggah), level manager, dan isi chat yang kamu kirim dapat dilihat pemain lain. Jangan membagikan data pribadi seperti nomor telepon, alamat, atau kata sandi di chat maupun nama klub.</p>\n<h2>4. Berbagi data ke pihak lain</h2>\n<p>Kami tidak menjual data pribadimu. Data hanya dibagikan ke penyedia layanan yang menjalankan game ini: penyedia server tempat save disimpan, dan Midtrans untuk memproses pembayaran. Data juga dapat dibuka jika diwajibkan oleh hukum.</p>\n<h2>5. Keamanan</h2>\n<p>Kata sandi disimpan dalam bentuk hash, akses save memerlukan token akunmu, dan saldo Diamond/Fame Pass/Premium hanya dapat bertambah dari server. Meski begitu, tidak ada sistem yang 100% aman, jadi gunakan kata sandi yang tidak dipakai di layanan lain dan jangan bagikan ke siapa pun.</p>\n<h2>6. Penyimpanan dan penghapusan</h2>\n<p>Data akun dan save disimpan selama akunmu aktif. Kamu dapat meminta penghapusan akun beserta seluruh datanya dengan menghubungi pengembang lewat email <a href=\"mailto:sugafamworld@gmail.com\" style=\"color:#f5b942\">sugafamworld@gmail.com</a>. Setelah dihapus, progres permainan tidak dapat dikembalikan.</p>\n<h2>7. Anak-anak</h2>\n<p>Game ini tidak ditujukan untuk anak di bawah 13 tahun. Jika kamu orang tua dan mengetahui anakmu membuat akun, hubungi kami untuk penghapusan data.</p>\n<h2>8. Perubahan kebijakan</h2>\n<p>Kebijakan ini dapat diperbarui. Perubahan penting akan ditampilkan di dalam game, dan tanggal pembaruan di atas akan diganti.</p>\n<h2>9. Kontak</h2>\n<p>Pertanyaan soal privasi dan permintaan penghapusan data: hubungi pengembang (SUGAPAY) lewat email <a href=\"mailto:sugafamworld@gmail.com\" style=\"color:#f5b942\">sugafamworld@gmail.com</a>.</p></main></body></html>"); });

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Server FAM jalan di port ' + PORT));
