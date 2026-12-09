// =====================================================================
// farmasi.js — modul FARMASI (depo), dipisahkan dari app.js pada Sesi 4.
// Berisi: state farmasi, data loading (loadAllSchedules dkk.), daftar
// nama obat, simpanBeberapaSiklusJadwal, dan TAB 1-7 (Kalender,
// Kebutuhan Obat, Daftar Pasien, Pasien Tertunda, Dashboard, Cari Obat,
// Daftarkan Pasien) beserta event listener terkait.
// Murni pindah lokasi — tidak ada logika/query yang berubah.
//
// UPDATE: ditambahkan fitur "Input Pemakaian Obat" (mengurangi stok)
// pada TAB 2: Kebutuhan Obat — lihat state currentPemakaianRows dan
// fungsi tambahBarisPemakaianKosong / hapusBarisPemakaian /
// renderPemakaianRowsTable / submitPemakaianObat di bawah.
//
// FIX: submitPemakaianObat() diperbaiki supaya tidak lagi menyisipkan
// baris stock_entries dengan jumlah minus (yang melanggar check
// constraint "stock_entries_jumlah_check"). Sekarang fungsi ini
// menghitung stok baru, lalu mengganti seluruh baris lama obat
// tersebut dengan satu baris berisi total stok terbaru (>= 0).
//
// UPDATE 2: ditambahkan deteksi "Perlu Dijadwalkan Ulang (30 Hari ke
// Depan)" di TAB 5: Dashboard — lihat fungsi cariPasienPerluDijadwalkan30Hari()
// dan blok render terkait di renderDashboard(). Deteksi ini murni
// dihitung dari data schedules + patients.interval_hari (tidak
// bergantung pada view v_patient_summary), sehingga independen dari
// logika "Berpotensi Belum Follow-up" yang sudah ada sebelumnya.
//
// UPDATE 3: ditambahkan "hint stok otomatis" di TAB 2: Kebutuhan Obat.
// Begitu nama obat diketik/dipilih di baris "Update Stok" ATAU
// "Input Pemakaian Obat", langsung muncul teks kecil di bawah baris
// tsb berisi "Stok saat ini: X" untuk obat yang namanya cocok (case-
// insensitive) dengan data di stock_entries. Tidak ada kotak/kolom
// baru — hanya teks bantu di bawah kolom nama obat yang sudah ada.
// Lihat: stokLookupMapCache, muatStokLookupMap(), formatStokHintTeks(),
// updateStokHintElement(), serta pemanggilannya di renderStokRowsTable()
// dan renderPemakaianRowsTable().
// =====================================================================

// ---- state (depo/farmasi) ----
var tanggalAktif = new Date();
var bulanKalenderAktif = new Date();
var kalHariDataTerakhir = {};
var kalPanelDibuka = false; // true hanya setelah user memilih tanggal (klik / loncat / hari ini)
var pasienListTerakhirTanggal = [];
var tanggalTerakhirUntukTertunda = '';
var patientListDimuat = false;
var tertundaDimuat = false;
var dashboardDimuat = false;
var obatDatalistDimuat = false;
var modeGrafikPasienAktif = 'bulan';
var currentObatList = [];
var pasienListTerakhirTertunda = [];
var currentStokRows = [];
var currentPemakaianRows = [];

// ---- state khusus tab Cari Obat (farmasi) ----
var obatAllListCariObat = [];
var obatAktifCariObat = null;

// ---- state khusus tab Daftar Pasien (dulu "Riwayat") — farmasi ----
var allPatientNames = [];
var riwayatPasienAktif = null;
var pasienListTerakhirRiwayat = [];
var currentObatListRiwayat = [];

// ---- state khusus hint stok otomatis di TAB 2 (Update Stok & Pemakaian) ----
var stokLookupMapCache = null; // { 'nama obat (lowercase)': totalStokSaatIni }

// cache: seluruh jadwal farmasi (schedules + items + nama pasien)
var allSchedulesCache = null;

// cache: daftar nama obat unik (farmasi)
var daftarNamaObatSharedCache = null;

// =====================================================================
// STATUS JADWAL — penandaan harian & pasien tertunda
//
// Status disimpan di kolom schedules.status (lihat migrasi_status_jadwal.sql):
//   terjadwal | selesai | tertunda | dibatalkan
// Status yang DITAMPILKAN dihitung oleh kodeStatusJadwal() — satu-satunya
// tempat aturan status. Jadwal berstatus 'terjadwal' yang tanggalnya sudah
// lewat otomatis dibaca sebagai "Tertunda Otomatis" (pasien tidak diklik
// "Sudah Kemo" pada harinya). Ini dihitung saat data dibaca, TIDAK ditulis
// ke database.
//
// Kode status:
//   selesai    -> "Sudah Kemo"        (diklik farmasi / hasil migrasi)
//   hariini    -> "Hari Ini"          (terjadwal hari ini, belum ditandai)
//   belum      -> "Belum Kemo"        (terjadwal, tanggal akan datang)
//   tertunda   -> "Tertunda"          (ditandai manual, belum ada tanggal baru)
//   otomatis   -> "Tertunda Otomatis" (lewat tanggal, tidak ditandai)
//   arsip      -> "Tertunda Arsip"    (tertunda dari data lama sebelum go-live;
//                                      diabaikan dari perencanaan)
//   dihentikan -> "Dihentikan"        (dibatalkan, riwayat tetap ada)
// =====================================================================
var PROYEKSI_TUNDA_HARI = 3;            // pasien tertunda diproyeksikan ke hari ini + N
var PERINGATAN_UMUR_TUNDA_HARI = 14;    // peringatan dashboard bila tertunda lebih lama dari ini

var sertakanProyeksiTunda = true;       // saklar di tab Kebutuhan Obat

var LABEL_STATUS_JADWAL = {
  selesai: 'Sudah Kemo', hariini: 'Hari Ini', belum: 'Belum Kemo',
  tertunda: 'Tertunda', otomatis: 'Tertunda Otomatis', arsip: 'Tertunda Arsip', dihentikan: 'Dihentikan'
};

function hariIniDate() { return dateOnly(new Date()); }
function tambahHari(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
function selisihHari(a, b) { return Math.round((dateOnly(a).getTime() - dateOnly(b).getTime()) / 86400000); } // a - b

function kodeStatusJadwal(s) {
  var st = s.status || 'terjadwal';
  if (st === 'selesai') return 'selesai';
  if (st === 'dibatalkan') return 'dihentikan';
  if (st === 'tertunda') return (s.ditandaiOleh === 'migrasi') ? 'arsip' : 'tertunda';
  var sel = selisihHari(s.dateObj, hariIniDate());
  if (sel < 0) return 'otomatis';
  if (sel === 0) return 'hariini';
  return 'belum';
}
function labelStatusJadwal(s) { return LABEL_STATUS_JADWAL[kodeStatusJadwal(s)]; }
function tertundaAktif(kode) { return kode === 'tertunda' || kode === 'otomatis'; }

// ---- penanda di kolom keterangan (catatan) ----
function pisahSegmenKet(ket) {
  return (ket || '').split(';').map(function (x) { return x.trim(); }).filter(function (x) { return x !== ''; });
}
// Buang semua penanda tertunda dari keterangan. Format baru ("Tertunda sejak ...")
// dibuang utuh; catatan lama yang hanya memuat kata "tertunda" dibersihkan kata itu saja.
function bersihkanTandaTertunda(ket) {
  return pisahSegmenKet(ket).map(function (seg) {
    if (/^tertunda sejak/i.test(seg)) return '';
    return seg.replace(/tertunda\s*:?\s*/gi, '').trim();
  }).filter(function (x) { return x !== ''; }).join('; ');
}
// Buang segmen "Dihentikan sejak ..." (dipakai saat jadwal diaktifkan kembali)
function bersihkanTandaDihentikan(ket) {
  return pisahSegmenKet(ket).filter(function (seg) { return !/^dihentikan sejak/i.test(seg); }).join('; ');
}
function rapikanAlasan(alasan) { return (alasan || '').replace(/[;()]/g, ' ').replace(/\s+/g, ' ').trim(); }
function buatTandaTertunda(alasan) {
  var a = rapikanAlasan(alasan);
  return 'Tertunda sejak ' + formatDDMMYYYY(hariIniDate()) + (a ? ' (alasan: ' + a + ')' : '');
}
function buatTandaDihentikan(alasan, ikut) {
  var a = rapikanAlasan(alasan);
  var ekstra = [];
  if (a) ekstra.push('alasan: ' + a);
  if (ikut) ekstra.push('ikut dihentikan');
  return 'Dihentikan sejak ' + formatDDMMYYYY(hariIniDate()) + (ekstra.length ? ' (' + ekstra.join(', ') + ')' : '');
}
// Tanda baru diletakkan paling depan, catatan lain tetap dipertahankan
function gabungKet(tandaBaru, ketLama) {
  var arr = pisahSegmenKet(ketLama);
  if (tandaBaru) arr.unshift(tandaBaru);
  return arr.join('; ');
}
function tanggalTandaTertunda(ket) {
  var m = /tertunda sejak (\d{2})\/(\d{2})\/(\d{4})/i.exec(ket || '');
  return m ? new Date(parseInt(m[3], 10), parseInt(m[2], 10) - 1, parseInt(m[1], 10)) : null;
}
function alasanDariKet(ket) {
  var m = /alasan:\s*([^)]*)/i.exec(ket || '');
  return m ? m[1].replace(/,\s*ikut dihentikan\s*$/i, '').trim() : '';
}
// Umur tunda (hari): dari tanggal penandaan bila ada; kalau tidak ada
// (data lama / otomatis) dihitung dari tanggal jadwal asal.
function umurTundaHari(s) {
  var t = tanggalTandaTertunda(s.keterangan);
  var awal = t || dateOnly(s.dateObj);
  return Math.max(0, selisihHari(hariIniDate(), awal));
}
function umurTundaTeks(s) {
  var u = umurTundaHari(s);
  return u === 0 ? 'baru ditandai hari ini' : ('tertunda ' + u + ' hari');
}

function userEmailSaatIni() {
  var el = document.getElementById('headerUserEmail');
  return (el && el.textContent) ? el.textContent : '';
}
// Catatan aktivitas (best-effort: kalau tabel/kolom berbeda, diabaikan begitu saja)
function catatLogJadwal(aksi, detail) {
  try {
    sb.from('activity_log').insert({ user_email: userEmailSaatIni(), aksi: aksi, detail: detail }).then(function () {}, function () {});
  } catch (e) { /* abaikan */ }
}
function updateJadwal(id, fields) {
  return sb.from('schedules').update(fields).eq('id', id).then(function (res) {
    if (res.error) throw res.error;
    return res;
  });
}
function cariJadwalCache(id) {
  if (!allSchedulesCache) return null;
  for (var i = 0; i < allSchedulesCache.length; i++) if (allSchedulesCache[i].id === id) return allSchedulesCache[i];
  return null;
}

// ---------------------------------------------------------------------
// PROYEKSI PERENCANAAN
// Mengubah daftar jadwal menjadi daftar "kebutuhan" yang siap dihitung:
//  - terjadwal/selesai          -> pada tanggalnya, tentatif=false ("pasti")
//  - tertunda aktif (manual/otomatis, BUKAN arsip) -> dihitung pada hari ini
//    + PROYEKSI_TUNDA_HARI, tentatif=true. Tanggal ini bergeser maju tiap hari
//    sampai pasien dijadwalkan ulang atau dihentikan.
//  - jadwal berikutnya pasien yang sama ikut digeser (di hitungan saja)
//    sebesar selisih yang sama -> tentatif=true. Tanggal aslinya tidak dihitung
//    lagi supaya tidak dobel. DATA DI DATABASE TIDAK DIUBAH.
//  - arsip dan dihentikan tidak ikut perencanaan.
// ---------------------------------------------------------------------
function bangunProyeksi(list) {
  var hariIni = hariIniDate();
  var tanggalPlanTunda = tambahHari(hariIni, PROYEKSI_TUNDA_HARI);
  var tundaPerPasien = {};
  list.forEach(function (s) {
    if (tertundaAktif(kodeStatusJadwal(s))) {
      if (!tundaPerPasien[s.patient_id]) tundaPerPasien[s.patient_id] = [];
      tundaPerPasien[s.patient_id].push(s);
    }
  });

  var hasil = [];
  list.forEach(function (s) {
    var kode = kodeStatusJadwal(s);
    if (kode === 'dihentikan' || kode === 'arsip') return;
    var asal = dateOnly(s.dateObj);
    var item = {
      id: s.id, patient_id: s.patient_id, nama: s.nama, siklus: s.siklus, items: s.items,
      asal: asal, tanggalPlan: asal, tentatif: false, jenis: 'pasti', kode: kode, selesai: (kode === 'selesai')
    };
    if (tertundaAktif(kode)) {
      item.tanggalPlan = tanggalPlanTunda;
      item.tentatif = true;
      item.jenis = 'tertunda';
    } else if (kode !== 'selesai') {
      var terdekat = null;
      (tundaPerPasien[s.patient_id] || []).forEach(function (t) {
        var ta = dateOnly(t.dateObj);
        if (ta.getTime() < asal.getTime() && (!terdekat || ta.getTime() > dateOnly(terdekat.dateObj).getTime())) terdekat = t;
      });
      if (terdekat) {
        var delta = selisihHari(tanggalPlanTunda, terdekat.dateObj);
        if (delta > 0) {
          item.tanggalPlan = tambahHari(asal, delta);
          item.tentatif = true;
          item.jenis = 'digeser';
        }
      }
    }
    hasil.push(item);
  });
  return hasil;
}

// ---------------------------------------------------------------------
// PENANDA: banner "belum ditandai" (di atas semua tab) dan lencana di
// atas kalender. Elemen dibuat lewat JS supaya index.html tidak berubah.
// ---------------------------------------------------------------------
function perbaruiPenandaTertunda(list) {
  var jumlahOtomatis = 0, jumlahAktif = 0;
  list.forEach(function (s) {
    var k = kodeStatusJadwal(s);
    if (k === 'otomatis') jumlahOtomatis++;
    if (tertundaAktif(k)) jumlahAktif++;
  });

  var inner = document.querySelector('.main-content-inner');
  if (inner) {
    var banner = document.getElementById('bannerBelumDitandai');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'bannerBelumDitandai';
      banner.style.display = 'none';
      inner.insertBefore(banner, inner.firstChild);
    }
    if (jumlahOtomatis > 0) {
      banner.style.cssText = 'display:block; margin-bottom:12px; padding:10px 12px; border-radius:10px; border-left:4px solid var(--danger); background:var(--surface-2); font-size:13px; cursor:pointer;';
      banner.innerHTML = '<i class="ti ti-alert-triangle" aria-hidden="true" style="color:var(--danger); vertical-align:-2px;"></i> ' +
        jumlahOtomatis + ' pasien dari hari sebelumnya belum ditandai &mdash; otomatis tertunda. <u>Tinjau di tab Tertunda</u>';
      banner.onclick = function () { if (typeof switchTab === 'function') switchTab('tertunda'); };
    } else {
      banner.style.display = 'none';
    }
  }

  var nav = document.querySelector('#tabKalender .kal-nav');
  if (nav && nav.parentNode) {
    var lencana = document.getElementById('kalLencanaTertunda');
    if (!lencana) {
      lencana = document.createElement('div');
      lencana.id = 'kalLencanaTertunda';
      lencana.style.display = 'none';
      nav.parentNode.insertBefore(lencana, nav);
    }
    if (jumlahAktif > 0) {
      lencana.style.cssText = 'display:inline-block; margin-bottom:10px; padding:4px 12px; border-radius:12px; border:1px solid var(--danger); color:var(--danger); font-size:12px; font-weight:600; cursor:pointer;';
      lencana.innerHTML = '<i class="ti ti-clock-pause" aria-hidden="true"></i> ' + jumlahAktif + ' pasien tertunda belum ada tanggal';
      lencana.onclick = function () { if (typeof switchTab === 'function') switchTab('tertunda'); };
    } else {
      lencana.style.display = 'none';
    }
  }
}

// =====================================================================
// DATA LOADING (FARMASI) — satu query besar, dipakai ulang oleh semua tab
// =====================================================================
function loadAllSchedules(forceReload) {
  if (allSchedulesCache && !forceReload) return Promise.resolve(allSchedulesCache);

  return sb.from('schedules')
    .select('id, patient_id, tanggal, siklus, keterangan, status, ditandai_oleh, tanggal_ditandai, patients(nama), schedule_items(id, obat, jumlah)')
    .then(function (res) {
      if (res.error) {
        if (/status|ditandai/i.test(res.error.message || '')) {
          throw new Error('Kolom status jadwal belum ada di database. Jalankan migrasi_status_jadwal.sql di Supabase (SQL Editor) lebih dulu.');
        }
        throw res.error;
      }
      var list = (res.data || []).map(function (row) {
        var parts = row.tanggal.split('-'); // yyyy-mm-dd dari Postgres
        var d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
        return {
          id: row.id,
          patient_id: row.patient_id,
          nama: row.patients ? row.patients.nama : '(tanpa nama)',
          dateObj: d,
          tanggal: formatDDMMYYYY(d),
          siklus: row.siklus || '',
          keterangan: row.keterangan || '',
          status: row.status || 'terjadwal',
          ditandaiOleh: row.ditandai_oleh || '',
          tanggalDitandai: row.tanggal_ditandai || null,
          items: (row.schedule_items || []).map(function (it) { return { obat: it.obat, jumlah: Number(it.jumlah) || 0 }; })
        };
      });
      allSchedulesCache = list;
      try { perbaruiPenandaTertunda(list); } catch (e) { /* penanda hanya tampilan */ }
      return list;
    });
}

function invalidateCacheAndReload() {
  allSchedulesCache = null;
  daftarNamaObatSharedCache = null;
  stokLookupMapCache = null;
  patientListDimuat = false;
  tertundaDimuat = false;
  dashboardDimuat = false;
  obatDatalistDimuat = false;
}

// =====================================================================
// DAFTAR NAMA OBAT — sumber tunggal untuk semua datalist obat (farmasi)
// =====================================================================
function muatDaftarNamaObat(forceReload) {
  if (daftarNamaObatSharedCache && !forceReload) return Promise.resolve(daftarNamaObatSharedCache);
  return Promise.all([
    loadAllSchedules(),
    sb.from('stock_entries').select('obat')
  ]).then(function (results) {
    var list = results[0];
    var stokRes = results[1];
    var namaObatSet = {};
    list.forEach(function (s) {
      s.items.forEach(function (it) { if (it.obat) namaObatSet[it.obat] = true; });
    });
    if (stokRes && !stokRes.error && stokRes.data) {
      stokRes.data.forEach(function (row) { if (row.obat) namaObatSet[row.obat] = true; });
    }
    var sorted = Object.keys(namaObatSet).sort();
    daftarNamaObatSharedCache = sorted;
    return sorted;
  });
}

function isiDatalistObat(idDatalist) {
  return muatDaftarNamaObat().then(function (namaList) {
    var dl = document.getElementById(idDatalist);
    if (!dl) return;
    dl.innerHTML = '';
    namaList.forEach(function (o) {
      var opt = document.createElement('option');
      opt.value = o;
      dl.appendChild(opt);
    });
  });
}

// =====================================================================
// TAMBAHAN: HINT STOK OTOMATIS (TAB 2 — Update Stok & Input Pemakaian)
// =====================================================================
// muatStokLookupMap(): memuat total stok tiap obat dari stock_entries,
// dijadikan map { 'nama obat lowercase': totalJumlah } supaya lookup-nya
// instan tiap kali user mengetik di kolom "Nama obat". Di-cache seperti
// cache lain di file ini, dan diinvalidasi lewat invalidateCacheAndReload().
function muatStokLookupMap(forceReload) {
  if (stokLookupMapCache && !forceReload) return Promise.resolve(stokLookupMapCache);
  return sb.from('stock_entries').select('obat, jumlah').then(function (res) {
    var map = {};
    if (!res.error && res.data) {
      res.data.forEach(function (row) {
        var key = (row.obat || '').trim().toLowerCase();
        if (!key) return;
        map[key] = (map[key] || 0) + Number(row.jumlah || 0);
      });
    }
    stokLookupMapCache = map;
    return map;
  }).catch(function () {
    // kalau gagal memuat, jangan sampai mengganggu form — anggap kosong
    stokLookupMapCache = stokLookupMapCache || {};
    return stokLookupMapCache;
  });
}

// updateStokHintElement(): mengisi teks bantu di bawah satu baris input
// obat berdasarkan nilai yang sedang diketik/dipilih. Kalau cache stok
// belum ada, dimuat dulu lalu otomatis dipanggil ulang.
function updateStokHintElement(elId, obatValue) {
  var el = document.getElementById(elId);
  if (!el) return;
  var nama = (obatValue || '').toString().trim();
  if (!nama) { el.innerHTML = ''; return; }

  if (!stokLookupMapCache) {
    el.innerHTML = '<span style="color:var(--muted);">Memuat info stok...</span>';
    muatStokLookupMap().then(function () { updateStokHintElement(elId, obatValue); });
    return;
  }

  var key = nama.toLowerCase();
  var adaData = Object.prototype.hasOwnProperty.call(stokLookupMapCache, key);
  var stokNilai = adaData ? stokLookupMapCache[key] : 0;

  if (adaData) {
    el.innerHTML = '<i class="ti ti-info-circle" aria-hidden="true"></i> Stok saat ini: <strong>' + stokNilai + '</strong>';
  } else {
    el.innerHTML = '<i class="ti ti-info-circle" aria-hidden="true"></i> Belum ada data stok untuk obat ini (dianggap 0).';
  }
}

// =====================================================================
// Simpan beberapa siklus jadwal sekaligus (farmasi) — dipakai bersama
// oleh tab "Daftarkan Pasien" dan form Tambah Jadwal Baru di "Daftar Pasien"
// =====================================================================
// Konfirmasi bila ada siklus bertanggal lampau pada input jadwal baru
function konfirmasiSiklusLampau(tanggalAwalObj, totalSiklus, interval) {
  var lampau = 0;
  for (var c = 0; c < totalSiklus; c++) {
    var tgl = new Date(tanggalAwalObj.getTime() + c * (interval || 0) * 86400000);
    if (selisihHari(tgl, hariIniDate()) < 0) lampau++;
  }
  if (lampau === 0) return true;
  return window.confirm(lampau + ' siklus bertanggal sebelum hari ini akan dicatat sebagai SUDAH KEMO (data historis).\n\nLanjutkan?');
}

function simpanBeberapaSiklusJadwal(patientId, tanggalAwalObj, siklusAwal, siklusAkhir, interval, obatValid) {
  var siklusAwalNum = parseInt(siklusAwal, 10);
  var siklusAkhirNum = parseInt(siklusAkhir, 10);
  var totalSiklus = (!isNaN(siklusAwalNum) && !isNaN(siklusAkhirNum)) ? (siklusAkhirNum - siklusAwalNum + 1) : 1;
  if (totalSiklus < 1) totalSiklus = 1;

  var scheduleInserts = [];
  for (var c = 0; c < totalSiklus; c++) {
    var tglSiklus = new Date(tanggalAwalObj.getTime() + c * (interval || 0) * 86400000);
    var siklusLabel = isNaN(siklusAwalNum) ? siklusAwal : String(siklusAwalNum + c);
    // Semua baris WAJIB punya kolom yang sama: pada insert massal, kolom yang hilang
    // di sebagian baris dikirim sebagai NULL dan melanggar not-null pada kolom status.
    var barisJadwal = {
      patient_id: patientId, tanggal: toIsoDate(tglSiklus), siklus: siklusLabel,
      status: 'terjadwal', ditandai_oleh: null, tanggal_ditandai: null
    };
    // siklus bertanggal lampau (input data historis) langsung dicatat selesai,
    // supaya tidak otomatis terbaca "Tertunda Otomatis"
    if (selisihHari(tglSiklus, hariIniDate()) < 0) {
      barisJadwal.status = 'selesai';
      barisJadwal.ditandai_oleh = 'input';
      barisJadwal.tanggal_ditandai = new Date().toISOString();
    }
    scheduleInserts.push(barisJadwal);
  }

  return sb.from('schedules').insert(scheduleInserts).select('id').then(function (res) {
    if (res.error) throw res.error;
    var scheduleIds = res.data.map(function (r) { return r.id; });
    var itemRows = [];
    scheduleIds.forEach(function (sid) {
      obatValid.forEach(function (o) {
        itemRows.push({ schedule_id: sid, obat: o.obat.trim(), jumlah: o.jumlah === '' ? null : Number(o.jumlah) });
      });
    });
    return sb.from('schedule_items').insert(itemRows).then(function (r2) {
      if (r2.error) throw r2.error;
      return scheduleIds.length;
    });
  });
}

// =====================================================================
// TAB 1: KALENDER (FARMASI)
// =====================================================================
function kalKeHariIni() {
  tanggalAktif = new Date();
  bulanKalenderAktif = new Date();
  document.getElementById('kalTanggalJump').value = toIsoDate(tanggalAktif);
  muatKalender();
  muatDetailTanggal();
}
document.getElementById('kalTanggalJump').addEventListener('change', function () {
  var iso = this.value;
  if (!iso) return;
  var parts = iso.split('-');
  tanggalAktif = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
  bulanKalenderAktif = new Date(tanggalAktif.getFullYear(), tanggalAktif.getMonth(), 1);
  muatKalender();
  muatDetailTanggal();
});

function gantiBulanKalender(delta) {
  bulanKalenderAktif.setMonth(bulanKalenderAktif.getMonth() + delta);
  muatKalender();
}

function muatKalender() {
  var tahun = bulanKalenderAktif.getFullYear();
  var bulan = bulanKalenderAktif.getMonth() + 1;
  document.getElementById('kalBulanLabel').innerText = NAMA_BULAN[bulan - 1] + ' ' + tahun;
  setLoading('loadingKalender', true, 'kalender');

  loadAllSchedules().then(function (list) {
    setLoading('loadingKalender', false);
    var hariData = {};
    list.forEach(function (s) {
      if (s.dateObj.getFullYear() !== tahun || (s.dateObj.getMonth() + 1) !== bulan) return;
      var hari = s.dateObj.getDate();
      if (!hariData[hari]) hariData[hari] = { entriMap: {} };
      var teks = (s.siklus && s.siklus !== '-') ? (s.nama + ' ' + s.siklus) : s.nama;
      var isTertunda = tertundaAktif(kodeStatusJadwal(s));
      // kalau nama+siklus yang sama muncul lebih dari sekali, tandai tertunda kalau salah satunya tertunda
      hariData[hari].entriMap[teks] = (hariData[hari].entriMap[teks] || false) || isTertunda;
    });
    var hasil = {};
    Object.keys(hariData).forEach(function (h) {
      var teksList = Object.keys(hariData[h].entriMap).sort();
      hasil[h] = { daftarPasien: teksList.map(function (teks) { return { teks: teks, tertunda: hariData[h].entriMap[teks] }; }) };
    });
    kalHariDataTerakhir = hasil;
    renderKalenderGrid(tahun, bulan, hasil);
  }).catch(function (err) {
    document.getElementById('loadingKalender').innerText = 'Gagal memuat: ' + err.message;
  });
}

function renderKalenderGrid(tahun, bulan, hariData) {
  document.getElementById('kalHariLabelRow').innerHTML = HARI_SINGKAT.map(function (h) { return '<div class="kal-hari-label">' + h + '</div>'; }).join('');

  var jumlahHari = new Date(tahun, bulan, 0).getDate();
  var hariPertama = new Date(tahun, bulan - 1, 1).getDay();
  var hariIni = new Date();
  var isBulanIni = (hariIni.getFullYear() === tahun && (hariIni.getMonth() + 1) === bulan);
  var isBulanTerpilih = kalPanelDibuka && (tanggalAktif.getFullYear() === tahun && (tanggalAktif.getMonth() + 1) === bulan);

  var html = '';
  for (var i = 0; i < hariPertama; i++) html += '<div class="kal-cell kosong"></div>';
  for (var tgl = 1; tgl <= jumlahHari; tgl++) {
    var info = hariData[tgl];
    var kelas = 'kal-cell';
    if (info) kelas += ' ada-jadwal';
    if (isBulanIni && hariIni.getDate() === tgl) kelas += ' hari-ini';
    if (isBulanTerpilih && tanggalAktif.getDate() === tgl) kelas += ' terpilih';

    html += '<div class="' + kelas + '" onclick="pilihTanggalKalender(' + tgl + ')"><div class="kal-tgl-num">' + tgl + '</div>';
    if (info) info.daftarPasien.forEach(function (entri) {
      html += '<div class="kal-entri">' + escapeHtml(entri.teks) + (entri.tertunda ? '<span class="kal-entri-titik-tertunda"></span>' : '') + '</div>';
    });
    html += '</div>';
  }
  document.getElementById('kalGrid').innerHTML = html;
}

function pilihTanggalKalender(tgl) {
  tanggalAktif = new Date(bulanKalenderAktif.getFullYear(), bulanKalenderAktif.getMonth(), tgl);
  renderKalenderGrid(bulanKalenderAktif.getFullYear(), bulanKalenderAktif.getMonth() + 1, kalHariDataTerakhir);
  muatDetailTanggal();
  // Layout bertumpuk (layar sempit): geser otomatis ke daftar jadwal.
  // Layout 2 kolom: panel sudah terlihat di samping, tidak perlu scroll.
  var rp = document.getElementById('kalRightPanel');
  if (rp && getComputedStyle(rp).position !== 'sticky') rp.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function infoStatusTeks(s, kode) {
  if (tertundaAktif(kode) || kode === 'arsip') {
    var a = alasanDariKet(s.keterangan);
    return umurTundaTeks(s) + (a ? ' · alasan: ' + a : '');
  }
  if (kode === 'dihentikan') {
    var a2 = alasanDariKet(s.keterangan);
    return 'dihentikan' + (a2 ? ' · alasan: ' + a2 : '');
  }
  return '';
}

// Buka/tutup panel daftar pasien di samping kalender.
function aturPanelKalender(buka) {
  kalPanelDibuka = !!buka;
  var lay = document.querySelector('#tabKalender .kal-layout');
  if (lay) lay.classList.toggle('ada-detail', kalPanelDibuka);
}
function tutupPanelKalender() {
  aturPanelKalender(false);
  renderKalenderGrid(bulanKalenderAktif.getFullYear(), bulanKalenderAktif.getMonth() + 1, kalHariDataTerakhir);
}

function muatDetailTanggal() {
  aturPanelKalender(true);
  document.getElementById('kalTanggalJump').value = toIsoDate(tanggalAktif);
  document.getElementById('kalDetailLabel').innerText = formatTampilan(tanggalAktif);
  setLoading('loadingKalDetail', true, 'list');
  document.getElementById('loadingKalDetail').innerText = 'Memuat jadwal...';
  document.getElementById('kalDetailContainer').innerHTML = '';

  loadAllSchedules().then(function (list) {
    setLoading('loadingKalDetail', false);
    var target = dateOnly(tanggalAktif).getTime();
    var matches = list.filter(function (s) { return dateOnly(s.dateObj).getTime() === target; });
    var totalGroups = {};
    matches.forEach(function (s) {
      var k = kodeStatusJadwal(s);
      // pasien tertunda / arsip / dihentikan tidak dihitung sebagai kebutuhan di tanggal ini
      if (tertundaAktif(k) || k === 'arsip' || k === 'dihentikan') return;
      s.items.forEach(function (it) {
        var key = it.obat.toLowerCase();
        if (!totalGroups[key]) totalGroups[key] = { obat: it.obat, totalJumlah: 0 };
        totalGroups[key].totalJumlah += it.jumlah;
      });
    });
    var totalObat = Object.keys(totalGroups).map(function (k) { return totalGroups[k]; }).sort(function (a, b) { return a.obat.localeCompare(b.obat); });
    var pasienList = matches.map(function (s) {
      var kode = kodeStatusJadwal(s);
      return { id: s.id, nama: s.nama, siklus: s.siklus, obatList: s.items, kode: kode, status: LABEL_STATUS_JADWAL[kode], info: infoStatusTeks(s, kode), dateObj: s.dateObj };
    });
    renderJadwalTanggal({ tanggal: formatDDMMYYYY(tanggalAktif), pasienList: pasienList, totalObat: totalObat });
  }).catch(function (err) {
    document.getElementById('loadingKalDetail').innerText = 'Gagal memuat: ' + err.message;
  });
}

// Tombol aksi sesuai status (dipakai di Kalender detail dan tab Tertunda).
// handler = nama fungsi global bertanda tangan (index, jenis).
function renderTombolAksiStatus(kode, tglObj, handler, i) {
  var gaya = 'flex:1; min-width:84px;';
  var h = '';
  var tglLewat = selisihHari(tglObj, hariIniDate()) < 0;
  if (kode === 'hariini') {
    h += renderIkonBtn('ti-check', 'Sudah Kemo', 'btn-primary', handler + '(' + i + ',\'selesai\')', gaya);
    h += renderIkonBtn('ti-clock-pause', 'Tunda', 'btn-danger', handler + '(' + i + ',\'tunda\')', gaya);
  } else if (kode === 'belum') {
    h += renderIkonBtn('ti-clock-pause', 'Tunda', 'btn-danger', handler + '(' + i + ',\'tunda\')', gaya);
  } else if (kode === 'otomatis' || kode === 'tertunda' || kode === 'arsip') {
    h += renderIkonBtn('ti-check', 'Sudah Kemo', 'btn-primary', handler + '(' + i + ',\'selesai\')', gaya);
    if (kode !== 'otomatis' && !tglLewat) h += renderIkonBtn('ti-rotate', 'Batalkan Tunda', 'btn-neutral', handler + '(' + i + ',\'batalTunda\')', gaya);
    h += renderIkonBtn('ti-player-stop', 'Hentikan', 'btn-neutral', handler + '(' + i + ',\'hentikan\')', gaya);
  } else if (kode === 'selesai') {
    h += renderIkonBtn('ti-rotate', 'Batalkan Selesai', 'btn-neutral', handler + '(' + i + ',\'batalSelesai\')', gaya);
  } else if (kode === 'dihentikan') {
    h += renderIkonBtn('ti-player-play', 'Aktifkan Kembali', 'btn-accent', handler + '(' + i + ',\'aktifkan\')', gaya);
  }
  return h;
}

function renderJadwalTanggal(detail) {
  pasienListTerakhirTanggal = detail.pasienList;
  tanggalTerakhirUntukTertunda = detail.tanggal;

  if (!detail.pasienList || detail.pasienList.length === 0) {
    document.getElementById('kalDetailContainer').innerHTML = '<div class="empty"><i class="ti ti-folder" aria-hidden="true"></i>Tidak ada jadwal kemoterapi pada tanggal ini.</div>';
    return;
  }

  var html = '<div class="ringkasan-jumlah">' + detail.pasienList.length + ' pasien terjadwal</div>';
  detail.pasienList.forEach(function (p, i) {
    var warnaBorder = warnaStatus(p.status);
    html += '<div class="card" style="border-left:4px solid ' + warnaBorder + ';">';
    html += '<div class="nama-row">' + renderAvatarInisial(p.nama, p.status) +
      '<div class="nama-info"><div class="nama">' + escapeHtml(p.nama) + '</div>' +
      '<div class="sub-info">Siklus ' + escapeHtml(p.siklus || '-') + (p.info ? ' &middot; ' + escapeHtml(p.info) : '') + '</div></div>' +
      renderBadge(p.status) + '</div>';

    p.obatList.forEach(function (o) {
      html += '<div class="obat-item obat-link-item"><span><i class="ti ti-link" aria-hidden="true"></i> ' + escapeHtml(o.obat) + '</span><span class="obat-jumlah">' + o.jumlah + '</span></div>';
    });

    html += '<div style="display:flex; gap:6px; margin-top:8px; align-items:stretch; flex-wrap:wrap;">';
    html += renderTombolAksiStatus(p.kode, p.dateObj, 'kalAksi', i);
    if (p.kode !== 'dihentikan') {
      html += renderIkonBtn('ti-pencil', 'Ubah', 'btn-accent', 'toggleUbahTanggalForm(' + i + ')', 'flex:1; min-width:84px;');
    }
    html += renderIkonBtnBulat('ti-trash', 'hapusJadwalTanggal(' + i + ')', 'Hapus Jadwal (hanya untuk salah input)');
    html += '</div>';

    if (p.kode === 'hariini' || p.kode === 'belum') html += renderPanelAlasanTunda(i);

    html += '<div id="ubahTanggalForm' + i + '" style="display:none; margin-top:8px; background:var(--surface-2); border-radius:8px; padding:8px;">';
    html += '<label style="font-size:11px; font-weight:600; display:block; margin-bottom:3px;">Tanggal Baru</label>';
    html += '<input type="date" id="tanggalBaruInput' + i + '"' + (p.kode !== 'selesai' ? ' min="' + toIsoDate(hariIniDate()) + '"' : '') + ' style="width:100%; padding:8px; border-radius:6px; border:1px solid var(--border-strong); font-size:13px; margin-bottom:8px;">';
    html += '<label style="display:flex; align-items:center; gap:6px; font-size:11px;">';
    html += '<input type="checkbox" id="geserBerikutnyaCek' + i + '" checked style="width:auto; margin:0;"> Geser juga jadwal berikutnya (selisih hari sama)';
    html += '</label>';
    html += '<button type="button" onclick="simpanUbahTanggal(' + i + ')" style="margin-top:8px; width:100%; background:var(--success); color:#fff; border:none; border-radius:16px; padding:8px; font-size:12px; font-weight:600;">Simpan Tanggal Baru</button>';
    html += '</div>';
    html += '</div>';
  });

  html += '<div class="total-section"><h2>Total Kebutuhan Obat</h2>';
  html += '<div style="font-size:11px; color:var(--muted); margin-bottom:6px;">Tidak termasuk pasien tertunda / dihentikan.</div>';
  detail.totalObat.forEach(function (t) { html += '<div class="total-item"><span>' + escapeHtml(t.obat) + '</span><span>' + t.totalJumlah + '</span></div>'; });
  html += '</div>';

  document.getElementById('kalDetailContainer').innerHTML = html;
}

// ---------------------------------------------------------------------
// ALASAN TUNDA CEPAT — pilihan yang bisa diklik langsung DI DALAM kartu pasien
// (tanpa jendela pop-up). Klik "Tunda" membuka panel kecil di kartu itu;
// klik salah satu alasan = langsung tersimpan sebagai tertunda.
// "Lainnya" membuka kolom ketik singkat.
// ---------------------------------------------------------------------
var ALASAN_TUNDA_CEPAT = [
  { teks: 'Pasien tidak datang', ikon: 'ti-user-x' },
  { teks: 'Menunggu lab / lab belum memenuhi syarat', ikon: 'ti-flask' },
  { teks: 'Perbaikan KU', ikon: 'ti-heartbeat' },
  { teks: 'Obat kosong', ikon: 'ti-pill' }
];

function renderPanelAlasanTunda(i) {
  var chip = 'border:1px solid var(--border-strong); background:var(--surface); color:var(--text); border-radius:16px; padding:6px 12px; font-size:12px; cursor:pointer; display:inline-flex; align-items:center; gap:5px;';
  var h = '<div id="alasanTundaPanel' + i + '" style="display:none; margin-top:8px; background:var(--surface-2); border-radius:8px; padding:8px;">';
  h += '<div style="font-size:11px; font-weight:600; margin-bottom:6px;">Pilih alasan tertunda <span style="font-weight:400; color:var(--muted);">(klik = langsung tersimpan)</span></div>';
  h += '<div style="display:flex; flex-wrap:wrap; gap:6px;">';
  ALASAN_TUNDA_CEPAT.forEach(function (a, k) {
    h += '<button type="button" onclick="kalTundaPilih(' + i + ',' + k + ')" style="' + chip + '"><i class="ti ' + a.ikon + '" aria-hidden="true"></i> ' + escapeHtml(a.teks) + '</button>';
  });
  h += '<button type="button" onclick="kalTundaLainnya(' + i + ')" style="' + chip + ' border-style:dashed;"><i class="ti ti-pencil" aria-hidden="true"></i> Lainnya</button>';
  h += '</div>';
  h += '<div id="alasanLainnyaWrap' + i + '" style="display:none; margin-top:8px;">' +
    '<input type="text" id="alasanLainnyaInput' + i + '" maxlength="120" placeholder="Tulis alasan singkat" onkeydown="if(event.key===\'Enter\'){kalTundaSimpanLainnya(' + i + ');}" style="width:100%; padding:8px; border-radius:6px; border:1px solid var(--border-strong); font-size:13px; margin-bottom:6px;">' +
    '<button type="button" class="btn-danger" onclick="kalTundaSimpanLainnya(' + i + ')" style="padding:8px 12px;">Simpan Tertunda</button></div>';
  h += '</div>';
  return h;
}

function toggleAlasanTundaPanel(i) {
  var el = document.getElementById('alasanTundaPanel' + i);
  if (!el) return;
  var buka = (el.style.display === 'none');
  el.style.display = buka ? 'block' : 'none';
  if (buka) {
    var ubah = document.getElementById('ubahTanggalForm' + i);
    if (ubah) ubah.style.display = 'none';
  }
}

function kalTundaPilih(i, k) {
  var p = pasienListTerakhirTanggal[i];
  var a = ALASAN_TUNDA_CEPAT[k];
  if (!p || !a) return;
  jalankanAksiJadwal('tunda', p.id, { loadingId: 'loadingKalDetail', ulang: function () { muatKalender(); muatDetailTanggal(); } }, a.teks);
}

function kalTundaLainnya(i) {
  var wrap = document.getElementById('alasanLainnyaWrap' + i);
  if (wrap) wrap.style.display = 'block';
  var inp = document.getElementById('alasanLainnyaInput' + i);
  if (inp && inp.focus) inp.focus();
}

function kalTundaSimpanLainnya(i) {
  var inp = document.getElementById('alasanLainnyaInput' + i);
  var v = inp ? (inp.value || '').trim() : '';
  if (!v) { if (inp && inp.focus) inp.focus(); return; }
  var p = pasienListTerakhirTanggal[i];
  if (!p) return;
  jalankanAksiJadwal('tunda', p.id, { loadingId: 'loadingKalDetail', ulang: function () { muatKalender(); muatDetailTanggal(); } }, v);
}

// ---------------------------------------------------------------------
// AKSI STATUS JADWAL (dipakai Kalender detail & tab Tertunda)
// jenis: selesai | tunda | batalTunda | batalSelesai | hentikan | aktifkan
// ui: { loadingId: id elemen loading, ulang: fungsi muat ulang tampilan }
// alasanTerpilih: alasan untuk aksi 'tunda' (dari panel alasan cepat di kartu)
// Tidak ada baris yang dihapus; semua perubahan hanya mengubah status/catatan.
// ---------------------------------------------------------------------
function jalankanAksiJadwal(jenis, id, ui, alasanTerpilih) {
  var s = cariJadwalCache(id);
  if (!s) { alert('Jadwal tidak ditemukan. Muat ulang halaman.'); return; }
  var kode = kodeStatusJadwal(s);
  var hariIni = hariIniDate();
  var email = userEmailSaatIni();
  var sekarang = new Date().toISOString();
  var judul = s.nama + ' (Siklus ' + (s.siklus || '-') + ', jadwal ' + s.tanggal + ')';
  var rencana = null;
  var logAksi = '';
  var teksLoading = 'Menyimpan...';
  var alasan, ikut;

  if (jenis === 'selesai') {
    if (selisihHari(s.dateObj, hariIni) > 0) { alert('Jadwal ini belum waktunya, belum bisa ditandai Sudah Kemo.'); return; }
    if (kode === 'selesai') return;
    if (kode !== 'hariini') {
      if (!window.confirm('Tandai ' + judul + ' SUDAH KEMO?\n\nStatus tertunda dihapus; tanggal jadwal tetap ' + s.tanggal + '.')) return;
    }
    rencana = [{ id: s.id, fields: { status: 'selesai', keterangan: bersihkanTandaTertunda(s.keterangan), ditandai_oleh: email, tanggal_ditandai: sekarang } }];
    logAksi = 'jadwal_selesai';
    teksLoading = 'Menandai sudah kemo...';

  } else if (jenis === 'tunda') {
    if (kode !== 'hariini' && kode !== 'belum') return;
    alasan = alasanTerpilih;
    if (alasan === undefined) {
      // cadangan: normalnya alasan dipilih lewat panel di kartu (kalTundaPilih / kalTundaSimpanLainnya)
      alasan = window.prompt('Alasan tertunda (boleh dikosongkan):\n' + judul, '');
      if (alasan === null) return;
    }
    rencana = [{ id: s.id, fields: { status: 'tertunda', keterangan: gabungKet(buatTandaTertunda(alasan), bersihkanTandaTertunda(s.keterangan)), ditandai_oleh: email, tanggal_ditandai: sekarang } }];
    logAksi = 'jadwal_tunda';
    teksLoading = 'Menandai tertunda...';

  } else if (jenis === 'batalTunda') {
    if (kode !== 'tertunda' && kode !== 'arsip') return;
    if (selisihHari(s.dateObj, hariIni) < 0) {
      alert('Tanggal jadwal asal (' + s.tanggal + ') sudah lewat. Gunakan Ubah untuk memilih tanggal baru, atau Sudah Kemo bila pasien sudah kemo.');
      return;
    }
    rencana = [{ id: s.id, fields: { status: 'terjadwal', keterangan: bersihkanTandaTertunda(s.keterangan), ditandai_oleh: null, tanggal_ditandai: null } }];
    logAksi = 'jadwal_batal_tunda';
    teksLoading = 'Membatalkan tanda...';

  } else if (jenis === 'batalSelesai') {
    if (kode !== 'selesai') return;
    var peringatan = selisihHari(s.dateObj, hariIni) < 0 ? '\n\nKarena tanggalnya sudah lewat, jadwal ini akan terbaca "Tertunda Otomatis" sampai ditandai lagi.' : '';
    if (!window.confirm('Batalkan tanda SUDAH KEMO untuk ' + judul + '?' + peringatan)) return;
    rencana = [{ id: s.id, fields: { status: 'terjadwal', ditandai_oleh: null, tanggal_ditandai: null } }];
    logAksi = 'jadwal_batal_selesai';
    teksLoading = 'Membatalkan tanda selesai...';

  } else if (jenis === 'hentikan') {
    if (kode === 'dihentikan') return;
    alasan = window.prompt('Hentikan pasien ini? Riwayat tetap tersimpan dan tidak ikut perencanaan.\n' + judul + '\n\nAlasan (boleh dikosongkan):', '');
    if (alasan === null) return;
    var berikutnya = allSchedulesCache.filter(function (r) {
      return r.id !== s.id && r.patient_id === s.patient_id && selisihHari(r.dateObj, s.dateObj) > 0 && (r.status === 'terjadwal' || r.status === 'tertunda');
    });
    ikut = berikutnya.length > 0 && window.confirm('Ada ' + berikutnya.length + ' jadwal berikutnya milik ' + s.nama + '.\n\nOK = hentikan juga jadwal berikutnya\nCancel = hanya jadwal ini');
    rencana = [{ id: s.id, fields: { status: 'dibatalkan', keterangan: gabungKet(buatTandaDihentikan(alasan, false), bersihkanTandaTertunda(s.keterangan)), ditandai_oleh: email, tanggal_ditandai: sekarang } }];
    if (ikut) berikutnya.forEach(function (r) {
      rencana.push({ id: r.id, fields: { status: 'dibatalkan', keterangan: gabungKet(buatTandaDihentikan(alasan, true), bersihkanTandaTertunda(r.keterangan)), ditandai_oleh: email, tanggal_ditandai: sekarang } });
    });
    logAksi = 'jadwal_dihentikan';
    teksLoading = 'Menghentikan...';

  } else if (jenis === 'aktifkan') {
    if (kode !== 'dihentikan') return;
    var ikutan = allSchedulesCache.filter(function (r) {
      return r.id !== s.id && r.patient_id === s.patient_id && selisihHari(r.dateObj, s.dateObj) > 0 && r.status === 'dibatalkan' && /ikut dihentikan/i.test(r.keterangan);
    });
    var aktifLagiIkut = ikutan.length > 0 && window.confirm('Ada ' + ikutan.length + ' jadwal berikutnya yang ikut dihentikan.\n\nOK = aktifkan juga\nCancel = hanya jadwal ini');
    var susunKembali = function (r) {
      var lewat = selisihHari(r.dateObj, hariIni) < 0;
      var ketDasar = bersihkanTandaDihentikan(r.keterangan);
      return lewat
        ? { status: 'tertunda', keterangan: gabungKet(buatTandaTertunda(''), ketDasar), ditandai_oleh: email, tanggal_ditandai: sekarang }
        : { status: 'terjadwal', keterangan: ketDasar, ditandai_oleh: null, tanggal_ditandai: null };
    };
    rencana = [{ id: s.id, fields: susunKembali(s) }];
    if (aktifLagiIkut) ikutan.forEach(function (r) { rencana.push({ id: r.id, fields: susunKembali(r) }); });
    logAksi = 'jadwal_diaktifkan';
    teksLoading = 'Mengaktifkan kembali...';
  }

  if (!rencana) return;
  if (ui && ui.loadingId) {
    setLoading(ui.loadingId, true);
    document.getElementById(ui.loadingId).innerText = teksLoading;
  }
  Promise.all(rencana.map(function (r) { return updateJadwal(r.id, r.fields); })).then(function () {
    catatLogJadwal(logAksi, judul + (rencana.length > 1 ? ' (+' + (rencana.length - 1) + ' jadwal berikutnya)' : ''));
    invalidateCacheAndReload();
    if (ui && ui.ulang) ui.ulang();
  }).catch(function (err) {
    if (ui && ui.loadingId) setLoading(ui.loadingId, false);
    alert('Gagal: ' + err.message);
  });
}

function kalAksi(i, jenis) {
  var p = pasienListTerakhirTanggal[i];
  if (!p) return;
  if (jenis === 'tunda') { toggleAlasanTundaPanel(i); return; } // alasan dipilih di dalam kartu
  jalankanAksiJadwal(jenis, p.id, { loadingId: 'loadingKalDetail', ulang: function () { muatKalender(); muatDetailTanggal(); } });
}

// ---------------------------------------------------------------------
// UBAH TANGGAL (dipakai Kalender detail, Daftar Pasien, dan tab Tertunda)
// - jadwal Tertunda / Tertunda Otomatis / Arsip yang diberi tanggal baru
//   otomatis kembali berstatus "terjadwal", tanda tertunda dibuang, dan
//   ditambah catatan "Dijadwal ulang dari dd/mm/yyyy".
// - tanggal baru tidak boleh sudah lewat (kecuali jadwal berstatus selesai).
// - "geser berikutnya": jadwal berikutnya pasien yang sama (yang belum
//   selesai/dihentikan) ikut bergeser dengan selisih hari yang sama.
// ---------------------------------------------------------------------
function terapkanUbahTanggal(id, iso, geser) {
  var s = cariJadwalCache(id);
  if (!s) return Promise.reject(new Error('Jadwal tidak ditemukan. Muat ulang halaman.'));
  var kode = kodeStatusJadwal(s);
  if (kode === 'dihentikan') return Promise.reject(new Error('Jadwal ini berstatus Dihentikan. Aktifkan kembali dulu sebelum mengubah tanggal.'));
  var p = iso.split('-');
  var tglBaru = new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10));
  if (kode !== 'selesai' && selisihHari(tglBaru, hariIniDate()) < 0) {
    return Promise.reject(new Error('Tanggal baru sudah lewat. Untuk mencatat kemo yang sudah dilakukan, gunakan tombol Sudah Kemo.'));
  }
  var delta = selisihHari(tglBaru, s.dateObj);
  var fields = { tanggal: iso };
  if (kode === 'tertunda' || kode === 'arsip' || kode === 'otomatis') {
    fields.status = 'terjadwal';
    fields.keterangan = gabungKet('Dijadwal ulang dari ' + s.tanggal, bersihkanTandaTertunda(s.keterangan));
    fields.ditandai_oleh = null;
    fields.tanggal_ditandai = null;
  }
  var updates = [updateJadwal(s.id, fields)];
  var jumlahGeser = 0;
  if (geser && delta !== 0) {
    allSchedulesCache.forEach(function (row) {
      if (row.id === s.id || row.patient_id !== s.patient_id) return;
      if (selisihHari(row.dateObj, s.dateObj) <= 0) return;
      if (row.status !== 'terjadwal' && row.status !== 'tertunda') return;
      updates.push(updateJadwal(row.id, { tanggal: toIsoDate(tambahHari(row.dateObj, delta)) }));
      jumlahGeser++;
    });
  }
  return Promise.all(updates).then(function () {
    catatLogJadwal('jadwal_diubah', s.nama + ' (Siklus ' + (s.siklus || '-') + ') ' + s.tanggal + ' -> ' + formatDDMMYYYY(tglBaru) + (jumlahGeser ? ' (+' + jumlahGeser + ' jadwal berikutnya digeser)' : ''));
    invalidateCacheAndReload();
  });
}

function toggleUbahTanggalForm(i) {
  var el = document.getElementById('ubahTanggalForm' + i);
  var buka = (el.style.display === 'none');
  el.style.display = buka ? 'block' : 'none';
  if (buka) {
    var panel = document.getElementById('alasanTundaPanel' + i);
    if (panel) panel.style.display = 'none';
  }
}

function simpanUbahTanggal(i) {
  var p = pasienListTerakhirTanggal[i];
  if (!p) return;
  var iso = document.getElementById('tanggalBaruInput' + i).value;
  if (!iso) { alert('Pilih tanggal baru terlebih dahulu.'); return; }
  var geser = document.getElementById('geserBerikutnyaCek' + i).checked;

  setLoading('loadingKalDetail', true);
  document.getElementById('loadingKalDetail').innerText = 'Menyimpan perubahan tanggal...';

  terapkanUbahTanggal(p.id, iso, geser).then(function () {
    muatKalender();
    muatDetailTanggal();
  }).catch(function (err) {
    setLoading('loadingKalDetail', false);
    alert('Gagal: ' + err.message);
  });
}

function hapusJadwalTanggal(i) {
  var p = pasienListTerakhirTanggal[i];
  if (!p) return;
  var konfirmasi = window.confirm('Yakin mau MENGHAPUS jadwal ' + p.nama + ' (Siklus ' + p.siklus + ') pada ' + tanggalTerakhirUntukTertunda + '?\n\nHapus hanya untuk salah input dan menghilangkan riwayat. Jika pasien tidak melanjutkan kemo, gunakan tombol Hentikan.\n\nTindakan ini tidak bisa dibatalkan.');
  if (!konfirmasi) return;

  setLoading('loadingKalDetail', true);
  document.getElementById('loadingKalDetail').innerText = 'Menghapus...';

  sb.from('schedules').delete().eq('id', p.id).then(function (res) {
    if (res.error) throw res.error;
    catatLogJadwal('jadwal_dihapus', p.nama + ' (Siklus ' + (p.siklus || '-') + ') jadwal ' + tanggalTerakhirUntukTertunda);
    invalidateCacheAndReload();
    muatDetailTanggal();
  }).catch(function (err) {
    setLoading('loadingKalDetail', false);
    alert('Gagal: ' + err.message);
  });
}

// =====================================================================
// TAB 2: KEBUTUHAN OBAT (FARMASI)
// =====================================================================
var lastRentangDetail = null; // simpan hasil rekap terakhir supaya bisa di-export ke Excel

function muatKebutuhanRentang() {
  var isoMulai = document.getElementById('rentangMulai').value;
  var isoAkhir = document.getElementById('rentangAkhir').value;
  if (!isoMulai || !isoAkhir) {
    document.getElementById('ringkasanRentang').innerText = 'Isi kedua tanggal terlebih dahulu.';
    return;
  }
  setLoading('loadingRentang', true, 'tabel');
  document.getElementById('ringkasanRentang').innerHTML = '';
  document.getElementById('contentRentang').innerHTML = '';
  lastRentangDetail = null;

  Promise.all([
    loadAllSchedules(),
    sb.from('stock_entries').select('obat, jumlah')
  ]).then(function (results) {
    var list = results[0];
    var stokRes = results[1];
    setLoading('loadingRentang', false);
    var mulai = new Date(isoMulai + 'T00:00:00');
    var akhir = new Date(isoAkhir + 'T00:00:00');
    var groups = {};
    var pasienPastiSet = {};
    var pasienProyeksiSet = {};
    var tanggalSet = {};

    // Kebutuhan dihitung dari proyeksi perencanaan (lihat bangunProyeksi):
    // jadwal pasti pada tanggalnya; pasien tertunda (tanpa tanggal) pada
    // hari ini + PROYEKSI_TUNDA_HARI; arsip & dihentikan tidak dihitung.
    bangunProyeksi(list).forEach(function (it) {
      var t = it.tanggalPlan.getTime();
      if (t < mulai.getTime() || t > akhir.getTime()) return;
      if (it.tentatif) {
        pasienProyeksiSet[it.nama] = true;
      } else {
        pasienPastiSet[it.nama] = true;
        tanggalSet[formatDDMMYYYY(it.tanggalPlan)] = true;
      }
      it.items.forEach(function (o) {
        var key = o.obat.toLowerCase();
        if (!groups[key]) groups[key] = { obat: o.obat, pasti: 0, proyeksi: 0, pasienPasti: {}, pasienProyeksi: {} };
        if (it.tentatif) {
          groups[key].proyeksi += o.jumlah;
          groups[key].pasienProyeksi[it.nama] = true;
        } else {
          groups[key].pasti += o.jumlah;
          groups[key].pasienPasti[it.nama] = true;
        }
      });
    });

    var stokMap = {};
    var stokNamaAsli = {};
    if (stokRes && !stokRes.error && stokRes.data) {
      stokRes.data.forEach(function (row) {
        var key = (row.obat || '').toLowerCase();
        stokMap[key] = (stokMap[key] || 0) + Number(row.jumlah || 0);
        if (!stokNamaAsli[key]) stokNamaAsli[key] = row.obat;
      });
    }

    // Obat yang sudah ada catatan stoknya tapi belum dipakai di jadwal rentang ini
    // tetap dimasukkan, supaya stok yang baru diinput tidak "hilang" dari daftar.
    Object.keys(stokMap).forEach(function (k) {
      if (!groups[k]) groups[k] = { obat: stokNamaAsli[k], pasti: 0, proyeksi: 0, pasienPasti: {}, pasienProyeksi: {} };
    });

    var items = Object.keys(groups).map(function (k) {
      var g = groups[k];
      return {
        obat: g.obat,
        pasti: g.pasti,
        proyeksi: g.proyeksi,
        pasienPasti: Object.keys(g.pasienPasti),
        pasienProyeksi: Object.keys(g.pasienProyeksi),
        stok: stokMap[k] || 0
      };
    }).sort(function (a, b) { return a.obat.localeCompare(b.obat); });

    renderRentang({
      isoMulai: isoMulai, isoAkhir: isoAkhir,
      tanggalMulai: formatDDMMYYYY(mulai), tanggalAkhir: formatDDMMYYYY(akhir),
      items: items,
      totalPasien: Object.keys(pasienPastiSet).length,
      totalPasienProyeksi: Object.keys(pasienProyeksiSet).length,
      totalHariAdaJadwal: Object.keys(tanggalSet).length
    });
  }).catch(function (err) {
    setLoading('loadingRentang', false);
    document.getElementById('ringkasanRentang').innerText = 'Gagal memuat: ' + err.message;
  });
}

// Kebutuhan sebuah obat memperhitungkan saklar "Sertakan proyeksi tertunda"
function hitungKebutuhanItem(item) {
  var butuh = item.pasti + (sertakanProyeksiTunda ? item.proyeksi : 0);
  return { butuh: butuh, selisih: item.stok - butuh };
}

function ubahSaklarProyeksiTunda(nilai) {
  sertakanProyeksiTunda = !!nilai;
  if (lastRentangDetail) renderRentang(lastRentangDetail);
}

function renderRentang(detail) {
  lastRentangDetail = detail; // simpan supaya tombol Export Excel bisa memakainya
  if (!detail.items || detail.items.length === 0) {
    document.getElementById('ringkasanRentang').innerHTML = 'Tidak ada jadwal kemoterapi dari ' + detail.tanggalMulai + ' sampai ' + detail.tanggalAkhir + '.';
    document.getElementById('contentRentang').innerHTML = '';
    return;
  }
  var ringkas = detail.tanggalMulai + ' &ndash; ' + detail.tanggalAkhir + ': ' + detail.totalPasien + ' pasien, ' + detail.totalHariAdaJadwal + ' hari ada jadwal';
  if (detail.totalPasienProyeksi > 0) ringkas += ' &middot; + ' + detail.totalPasienProyeksi + ' pasien tertunda (proyeksi)';
  document.getElementById('ringkasanRentang').innerHTML = ringkas;

  var html = '<label style="display:flex; align-items:center; gap:6px; font-size:12px; margin-bottom:10px;">' +
    '<input type="checkbox" id="cekProyeksiTunda"' + (sertakanProyeksiTunda ? ' checked' : '') + ' onchange="ubahSaklarProyeksiTunda(this.checked)" style="width:auto; margin:0;"> ' +
    'Sertakan proyeksi pasien tertunda (dihitung pada hari ini + ' + PROYEKSI_TUNDA_HARI + ' hari, bergeser maju tiap hari sampai dijadwalkan)</label>';

  html += '<div class="total-section"><h2>Kebutuhan Obat vs Stok</h2>';
  detail.items.forEach(function (item) {
    var h = hitungKebutuhanItem(item);
    var kurang = h.selisih < 0;
    var warna = kurang ? 'var(--danger)' : 'var(--success)';
    html += '<div style="padding:8px 0; border-top:1px solid var(--border);">' +
      '<div class="total-item" style="padding:0 0 6px;"><span>' + escapeHtml(item.obat) + '</span>' +
      '<span style="color:' + warna + '; font-weight:700;">' +
      (kurang ? ('Kurang ' + Math.abs(h.selisih) + ' (pesan)') : ('Sisa +' + h.selisih)) +
      '</span></div>' +
      renderProgressBarStok(item.stok, h.butuh);
    if (item.proyeksi > 0) {
      html += '<div style="font-size:11px; color:var(--muted); margin-top:3px;">Pasti ' + item.pasti + ' + Proyeksi tertunda ' + item.proyeksi +
        (sertakanProyeksiTunda ? '' : ' (tidak disertakan)') + '</div>';
    }
    html += '</div>';
  });
  html += '</div><div style="margin-top:16px;">';
  detail.items.forEach(function (item) {
    html += '<div class="card"><div class="nama" style="font-size:14px;">' + escapeHtml(item.obat) + '</div>' +
      '<div style="font-size:12px; color:var(--muted);">Dipakai oleh: ' + escapeHtml(item.pasienPasti.length ? item.pasienPasti.join(', ') : '-') + '</div>';
    if (item.pasienProyeksi.length > 0) {
      html += '<div style="font-size:12px; color:var(--muted);">Proyeksi tertunda: ' + escapeHtml(item.pasienProyeksi.join(', ')) + '</div>';
    }
    html += '</div>';
  });
  html += '</div>';
  document.getElementById('contentRentang').innerHTML = html;
}

// ---------------------------------------------------------------------
// EXPORT EXCEL — TAB 2: KEBUTUHAN OBAT
// Mengambil hasil rekap terakhir (lastRentangDetail) yang sudah dihitung
// oleh muatKebutuhanRentang() untuk rentang tanggal yang dipilih user,
// lalu men-generate file .xlsx (pakai library SheetJS / XLSX) berisi
// HANYA obat yang stoknya kurang (perlu dipesan), dengan kolom:
// nama obat, stok saat ini, kebutuhan, dan jumlah yang harus dipesan.
// Nama file otomatis memuat rentang tanggal yang dipilih.
// ---------------------------------------------------------------------
function exportKebutuhanRentangExcel() {
  if (!lastRentangDetail || !lastRentangDetail.items || lastRentangDetail.items.length === 0) {
    alert('Belum ada data rekap untuk di-export. Klik "Tampilkan Rekap" dulu untuk rentang tanggal yang diinginkan.');
    return;
  }
  if (typeof XLSX === 'undefined') {
    alert('Gagal export: library Excel (XLSX) belum termuat. Pastikan koneksi internet aktif lalu muat ulang halaman.');
    return;
  }

  var detail = lastRentangDetail;
  var perluDipesan = detail.items.filter(function (item) { return hitungKebutuhanItem(item).selisih < 0; });

  if (perluDipesan.length === 0) {
    alert('Tidak ada obat yang perlu dipesan untuk periode ' + detail.tanggalMulai + ' s/d ' + detail.tanggalAkhir + ' (semua stok mencukupi).');
    return;
  }

  var header = ['Nama Obat', 'Stok Saat Ini', 'Kebutuhan Pasti', 'Proyeksi Tertunda', 'Total Kebutuhan', 'Jumlah Harus Dipesan'];
  var rows = perluDipesan
    .sort(function (a, b) { return hitungKebutuhanItem(a).selisih - hitungKebutuhanItem(b).selisih; }) // paling kurang di atas
    .map(function (item) {
      var h = hitungKebutuhanItem(item);
      return [item.obat, item.stok, item.pasti, sertakanProyeksiTunda ? item.proyeksi : 0, h.butuh, Math.abs(h.selisih)];
    });

  var aoa = [
    ['Daftar Obat Perlu Dipesan'],
    ['Periode: ' + detail.tanggalMulai + ' s/d ' + detail.tanggalAkhir],
    [sertakanProyeksiTunda
      ? ('Termasuk proyeksi pasien tertunda (hari ini + ' + PROYEKSI_TUNDA_HARI + ' hari)')
      : 'Tidak termasuk proyeksi pasien tertunda'],
    [],
    header
  ].concat(rows);

  var ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [
    { wch: 28 }, // Nama Obat
    { wch: 14 }, // Stok Saat Ini
    { wch: 16 }, // Kebutuhan Pasti
    { wch: 18 }, // Proyeksi Tertunda
    { wch: 16 }, // Total Kebutuhan
    { wch: 20 }  // Jumlah Harus Dipesan
  ];

  var wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Perlu Dipesan');

  var namaFile = 'Obat_Perlu_Dipesan_' + detail.isoMulai + '_sampai_' + detail.isoAkhir + '.xlsx';
  XLSX.writeFile(wb, namaFile);
}

// ---------------------------------------------------------------------
// Update Stok — sekarang tiap baris menampilkan hint "Stok saat ini: X"
// di bawah kolom Nama obat, otomatis diperbarui saat diketik/dipilih.
// ---------------------------------------------------------------------
function tambahBarisStokKosong() {
  currentStokRows.push({ obat: '', jumlah: '' });
  renderStokRowsTable();
}
function hapusBarisStok(i) {
  currentStokRows.splice(i, 1);
  renderStokRowsTable();
}
function renderStokRowsTable() {
  var container = document.getElementById('stokRowsContainer');
  if (!container) return;
  var html = '';
  currentStokRows.forEach(function (item, i) {
    html += '<div class="obat-row">' +
      '<input list="daftarObatDatalistTambah" data-i="' + i + '" data-f="obat" placeholder="Nama obat" value="' + escapeHtml(item.obat || '') + '">' +
      '<input type="number" data-i="' + i + '" data-f="jumlah" placeholder="Stok saat ini" value="' + escapeHtml(item.jumlah != null ? String(item.jumlah) : '') + '">' +
      '<button type="button" onclick="hapusBarisStok(' + i + ')">×</button></div>' +
      '<div class="stok-hint-baris" id="stokHintUpdateStok' + i + '" style="font-size:11px; color:var(--muted); margin:-6px 0 10px 2px;"></div>';
  });
  container.innerHTML = html;
  container.querySelectorAll('.obat-row input').forEach(function (inp) {
    var handler = function () {
      var i = parseInt(this.getAttribute('data-i'), 10);
      var f = this.getAttribute('data-f');
      currentStokRows[i][f] = this.value;
      if (f === 'obat') updateStokHintElement('stokHintUpdateStok' + i, this.value);
    };
    inp.addEventListener('input', handler);
    inp.addEventListener('change', handler);
  });
  // isi hint awal untuk baris yang sudah punya nilai (mis. saat form direset ulang)
  currentStokRows.forEach(function (item, i) {
    updateStokHintElement('stokHintUpdateStok' + i, item.obat);
  });
}

function submitUpdateStok() {
  var statusEl = document.getElementById('stokMasukStatus');
  statusEl.className = 'status-msg';
  statusEl.textContent = '';

  var valid = currentStokRows.filter(function (r) {
    return (r.obat || '').trim() !== '' && r.jumlah !== '' && !isNaN(Number(r.jumlah)) && Number(r.jumlah) >= 0;
  });
  if (valid.length === 0) {
    statusEl.className = 'status-msg error';
    statusEl.textContent = 'Isi minimal satu baris (obat, jumlah stok saat ini) dengan benar.';
    return;
  }

  document.getElementById('stokMasukSubmitBtn').disabled = true;
  statusEl.textContent = 'Menyimpan...';

  var tanggalOtomatis = toIsoDate(new Date());

  var deletePromises = valid.map(function (r) {
    return sb.from('stock_entries').delete().ilike('obat', r.obat.trim());
  });

  Promise.all(deletePromises).then(function (delResults) {
    var failedDelete = delResults.find(function (r) { return r.error; });
    if (failedDelete) throw failedDelete.error;

    var rows = valid.map(function (r) { return { obat: r.obat.trim(), tanggal: tanggalOtomatis, jumlah: Number(r.jumlah) }; });
    return sb.from('stock_entries').insert(rows);
  }).then(function (res) {
    document.getElementById('stokMasukSubmitBtn').disabled = false;
    if (res.error) { statusEl.className = 'status-msg error'; statusEl.textContent = 'Gagal: ' + res.error.message; return; }
    statusEl.className = 'status-msg ok';
    statusEl.textContent = 'Stok berhasil diupdate.';
    catatLogJadwal('stok_update', valid.map(function (r) { return r.obat.trim() + ' = ' + r.jumlah; }).join('; '));
    currentStokRows = [{ obat: '', jumlah: '' }];
    renderStokRowsTable();
    invalidateCacheAndReload();
    isiDatalistObat('daftarObatDatalistTambah');
    muatStokLookupMap(true).then(function () {
      renderStokRowsTable();
      renderPemakaianRowsTable();
    });
    if (document.getElementById('rentangMulai').value && document.getElementById('rentangAkhir').value) muatKebutuhanRentang();
  }).catch(function (err) {
    document.getElementById('stokMasukSubmitBtn').disabled = false;
    statusEl.className = 'status-msg error';
    statusEl.textContent = 'Gagal: ' + err.message;
  });
}

// =====================================================================
// TAMBAHAN: INPUT PEMAKAIAN OBAT (mengurangi stok) — TAB 2: KEBUTUHAN OBAT
// Sama seperti Update Stok, tiap baris juga menampilkan hint stok
// otomatis di bawah kolom Nama obat.
// =====================================================================
function tambahBarisPemakaianKosong() {
  currentPemakaianRows.push({ obat: '', jumlah: '' });
  renderPemakaianRowsTable();
}

function hapusBarisPemakaian(i) {
  currentPemakaianRows.splice(i, 1);
  renderPemakaianRowsTable();
}

function renderPemakaianRowsTable() {
  var container = document.getElementById('pemakaianRowsContainer');
  if (!container) return;
  var html = '';
  currentPemakaianRows.forEach(function (item, i) {
    html += '<div class="obat-row">' +
      '<input list="daftarObatDatalistTambah" data-i="' + i + '" data-f="obat" placeholder="Nama obat" value="' + escapeHtml(item.obat || '') + '">' +
      '<input type="number" min="0" data-i="' + i + '" data-f="jumlah" placeholder="Jumlah dipakai" value="' + escapeHtml(item.jumlah != null ? String(item.jumlah) : '') + '">' +
      '<button type="button" onclick="hapusBarisPemakaian(' + i + ')">×</button></div>' +
      '<div class="stok-hint-baris" id="stokHintPemakaian' + i + '" style="font-size:11px; color:var(--muted); margin:-6px 0 10px 2px;"></div>';
  });
  container.innerHTML = html;
  container.querySelectorAll('.obat-row input').forEach(function (inp) {
    var handler = function () {
      var i = parseInt(this.getAttribute('data-i'), 10);
      var f = this.getAttribute('data-f');
      currentPemakaianRows[i][f] = this.value;
      if (f === 'obat') updateStokHintElement('stokHintPemakaian' + i, this.value);
    };
    inp.addEventListener('input', handler);
    inp.addEventListener('change', handler);
  });
  // isi hint awal untuk baris yang sudah punya nilai
  currentPemakaianRows.forEach(function (item, i) {
    updateStokHintElement('stokHintPemakaian' + i, item.obat);
  });
}

function submitPemakaianObat() {
  var statusEl = document.getElementById('pemakaianStatus');
  statusEl.className = 'status-msg';
  statusEl.textContent = '';

  var valid = currentPemakaianRows.filter(function (r) {
    return (r.obat || '').trim() !== '' && r.jumlah !== '' && !isNaN(Number(r.jumlah)) && Number(r.jumlah) > 0;
  });
  if (valid.length === 0) {
    statusEl.className = 'status-msg error';
    statusEl.textContent = 'Isi minimal satu baris (obat, jumlah pemakaian) dengan benar.';
    return;
  }

  document.getElementById('pemakaianSubmitBtn').disabled = true;
  statusEl.textContent = 'Memeriksa stok...';

  var dibatalkan = false;

  sb.from('stock_entries').select('obat, jumlah').then(function (stokRes) {
    if (stokRes.error) throw stokRes.error;
    var stokMap = {};
    var namaAsliMap = {};
    (stokRes.data || []).forEach(function (row) {
      var key = (row.obat || '').toLowerCase();
      stokMap[key] = (stokMap[key] || 0) + Number(row.jumlah || 0);
      if (!namaAsliMap[key]) namaAsliMap[key] = row.obat;
    });

    var kurang = [];
    var updates = []; // { obat, key, stokBaru, namaAsli }
    valid.forEach(function (r) {
      var key = r.obat.trim().toLowerCase();
      var stokSaatIni = stokMap[key] || 0;
      var stokBaru = stokSaatIni - Number(r.jumlah);
      if (stokBaru < 0) {
        kurang.push(r.obat.trim() + ' (stok ' + stokSaatIni + ', dipakai ' + r.jumlah + ')');
      }
      updates.push({ obat: r.obat.trim(), key: key, stokBaru: stokBaru, namaAsli: namaAsliMap[key] || r.obat.trim() });
    });

    if (kurang.length > 0) {
      var lanjut = window.confirm(
        'Stok tidak cukup untuk: ' + kurang.join(', ') + '.\n\n' +
        'Database tidak mengizinkan stok minus, jadi kalau dilanjutkan, stok obat tersebut akan diset menjadi 0 (bukan minus). Tetap lanjutkan?'
      );
      if (!lanjut) {
        dibatalkan = true;
        return null;
      }
    }

    statusEl.textContent = 'Menyimpan pemakaian...';

    // Hapus dulu semua entri stok lama utk obat-obat yang diupdate,
    // lalu insert satu baris baru berisi TOTAL stok terbaru (selalu >= 0),
    // supaya tidak melanggar check constraint stock_entries_jumlah_check.
    var deletePromises = updates.map(function (u) {
      return sb.from('stock_entries').delete().ilike('obat', u.obat);
    });

    return Promise.all(deletePromises).then(function (delResults) {
      var failedDelete = delResults.find(function (r) { return r.error; });
      if (failedDelete) throw failedDelete.error;

      var tanggalOtomatis = toIsoDate(new Date());
      var rows = updates.map(function (u) {
        return { obat: u.namaAsli, tanggal: tanggalOtomatis, jumlah: Math.max(0, u.stokBaru) };
      });
      return sb.from('stock_entries').insert(rows);
    });
  }).then(function (res) {
    document.getElementById('pemakaianSubmitBtn').disabled = false;
    if (dibatalkan) { statusEl.textContent = ''; return; }
    if (res && res.error) { statusEl.className = 'status-msg error'; statusEl.textContent = 'Gagal: ' + res.error.message; return; }
    statusEl.className = 'status-msg ok';
    statusEl.textContent = 'Pemakaian berhasil dicatat, stok terupdate.';
    catatLogJadwal('stok_pemakaian', valid.map(function (r) { return r.obat.trim() + ' -' + r.jumlah; }).join('; '));
    currentPemakaianRows = [{ obat: '', jumlah: '' }];
    renderPemakaianRowsTable();
    invalidateCacheAndReload();
    isiDatalistObat('daftarObatDatalistTambah');
    muatStokLookupMap(true).then(function () {
      renderStokRowsTable();
      renderPemakaianRowsTable();
    });
    if (document.getElementById('rentangMulai').value && document.getElementById('rentangAkhir').value) muatKebutuhanRentang();
  }).catch(function (err) {
    document.getElementById('pemakaianSubmitBtn').disabled = false;
    statusEl.className = 'status-msg error';
    statusEl.textContent = 'Gagal: ' + err.message;
  });
}

// =====================================================================
// TAB 3: DAFTAR PASIEN (FARMASI)
// =====================================================================
function muatDaftarPasien() {
  setLoading('loadingRiwayatList', true, 'list');
  sb.from('patients').select('nama').order('nama').then(function (res) {
    setLoading('loadingRiwayatList', false);
    if (res.error) {
      document.getElementById('daftarPasienRiwayat').innerHTML = 'Gagal memuat: ' + escapeHtml(res.error.message);
      return;
    }
    patientListDimuat = true;
    allPatientNames = res.data.map(function (row) { return row.nama; });
    renderDaftarPasienRiwayat(document.getElementById('riwayatSearchInput').value);
  });
}

function renderDaftarPasienRiwayat(filter) {
  var container = document.getElementById('daftarPasienRiwayat');
  if (!container) return;
  var f = (filter || '').trim().toLowerCase();
  var filtered = allPatientNames.filter(function (n) { return n.toLowerCase().indexOf(f) !== -1; });

  if (filtered.length === 0) {
    container.innerHTML = '<div class="empty"><i class="ti ti-folder" aria-hidden="true"></i>Tidak ada pasien yang cocok.</div>';
    return;
  }

  var html = '<div class="pasien-card-list">';
  filtered.forEach(function (nama, idx) {
    html += '<div class="card card-pasien-row" data-idx="' + idx + '">' + renderAvatarInisial(nama, 'Belum Kemo') +
      '<div class="nama-info"><div class="nama" style="margin-bottom:0;">' + escapeHtml(nama) + '</div></div>' +
      '<i class="ti ti-chevron-right" aria-hidden="true" style="color:var(--muted); font-size:18px; flex-shrink:0;"></i></div>';
  });
  html += '</div>';
  container.innerHTML = html;

  container.querySelectorAll('.card-pasien-row').forEach(function (el) {
    el.addEventListener('click', function () {
      var idx = parseInt(this.getAttribute('data-idx'), 10);
      pilihPasienRiwayat(filtered[idx]);
    });
  });
}

document.getElementById('riwayatSearchInput').addEventListener('input', function () {
  renderDaftarPasienRiwayat(this.value);
});

function pilihPasienRiwayat(nama) {
  riwayatPasienAktif = nama;
  document.getElementById('riwayatListWrap').style.display = 'none';
  document.getElementById('riwayatDetailWrap').style.display = 'block';
  document.getElementById('riwayatDetailNama').textContent = nama;
  muatRiwayatPasienDetail(nama);
}

function kembaliKeDaftarPasien() {
  riwayatPasienAktif = null;
  document.getElementById('riwayatDetailWrap').style.display = 'none';
  document.getElementById('riwayatListWrap').style.display = 'block';
}

function muatRiwayatPasienDetail(nama) {
  document.getElementById('contentRiwayat').innerHTML = '';
  document.getElementById('ringkasanRiwayat').innerHTML = '';
  setLoading('loadingRiwayat', true, 'riwayat');
  document.getElementById('loadingRiwayat').innerText = 'Memuat riwayat...';

  loadAllSchedules().then(function (list) {
    setLoading('loadingRiwayat', false);
    var mine = list.filter(function (s) { return s.nama.toLowerCase() === nama.toLowerCase(); });
    mine.sort(function (a, b) { return a.dateObj.getTime() - b.dateObj.getTime(); });

    pasienListTerakhirRiwayat = mine.map(function (s) {
      return { id: s.id, patient_id: s.patient_id, tanggal: s.tanggal, dateObj: s.dateObj, siklus: s.siklus, items: s.items, status: labelStatusJadwal(s), kode: kodeStatusJadwal(s) };
    });

    renderRiwayat(nama, pasienListTerakhirRiwayat);
    siapkanFormTambahRiwayat(nama, mine);
  }).catch(function (err) {
    document.getElementById('loadingRiwayat').innerText = 'Gagal memuat: ' + err.message;
  });
}

function renderRiwayat(nama, list) {
  if (!list || list.length === 0) {
    document.getElementById('ringkasanRiwayat').innerHTML = 'Belum ada riwayat kemo untuk ' + escapeHtml(nama) + '.';
    document.getElementById('contentRiwayat').innerHTML = '';
    return;
  }
  document.getElementById('ringkasanRiwayat').innerHTML = 'Total ' + list.length + ' kali jadwal (dari paling lama ke paling baru)';

  var html = '';
  list.forEach(function (item, i) {
    var isTerakhir = (i === list.length - 1);
    var obatRingkas = item.items.map(function (it) { return it.obat + (it.jumlah !== '' && it.jumlah != null ? ' (' + it.jumlah + ')' : ''); }).join(', ');

    html += '<div class="timeline-item' + (isTerakhir ? ' terakhir' : '') + '">' +
      '<div class="timeline-tanggal" style="display:flex; justify-content:space-between; align-items:center;">' +
      '<span>' + item.tanggal + (isTerakhir ? ' (Terakhir)' : '') + '</span>' + renderBadge(item.status) + '</div>' +
      '<div class="timeline-siklus">Siklus ' + escapeHtml(item.siklus) + '</div>' +
      '<div class="timeline-obat">' + escapeHtml(obatRingkas) + '</div>';

    html += '<div style="display:flex; gap:6px; margin-top:8px;">';
    html += renderIkonBtn('ti-pencil', 'Ubah Tanggal', 'btn-accent', 'toggleUbahTanggalRiwayat(' + i + ')', 'flex:1;');
    html += renderIkonBtn('ti-trash', 'Hapus Jadwal', 'btn-danger', 'hapusJadwalRiwayat(' + i + ')', 'flex:1;');
    html += '</div>';

    html += '<div id="ubahTanggalRiwayat' + i + '" style="display:none; margin-top:8px; background:var(--surface-2); border-radius:8px; padding:8px;">';
    html += '<label style="font-size:11px; font-weight:600; display:block; margin-bottom:3px;">Tanggal Baru</label>';
    html += '<input type="date" id="tanggalBaruRiwayat' + i + '" style="width:100%; padding:8px; border-radius:6px; border:1px solid var(--border-strong); font-size:13px; margin-bottom:8px;">';
    html += '<label style="display:flex; align-items:center; gap:6px; font-size:11px; margin-bottom:8px;">';
    html += '<input type="checkbox" id="geserBerikutnyaRiwayat' + i + '" checked style="width:auto; margin:0;"> Geser juga jadwal berikutnya (selisih hari sama, jadwal sebelumnya tidak berubah)';
    html += '</label>';
    html += '<button type="button" onclick="simpanUbahTanggalRiwayat(' + i + ')" class="btn-primary" style="margin-bottom:0;">Simpan Tanggal Baru</button>';
    html += '</div>';

    html += '</div>';
  });

  document.getElementById('contentRiwayat').innerHTML = html;
}

function toggleUbahTanggalRiwayat(i) {
  var el = document.getElementById('ubahTanggalRiwayat' + i);
  el.style.display = (el.style.display === 'none') ? 'block' : 'none';
}

function simpanUbahTanggalRiwayat(i) {
  var p = pasienListTerakhirRiwayat[i];
  if (!p) return;
  var iso = document.getElementById('tanggalBaruRiwayat' + i).value;
  if (!iso) { alert('Pilih tanggal baru terlebih dahulu.'); return; }
  var geser = document.getElementById('geserBerikutnyaRiwayat' + i).checked;

  setLoading('loadingRiwayat', true);
  document.getElementById('loadingRiwayat').innerText = 'Menyimpan perubahan tanggal...';

  terapkanUbahTanggal(p.id, iso, geser).then(function () {
    muatRiwayatPasienDetail(riwayatPasienAktif);
  }).catch(function (err) {
    setLoading('loadingRiwayat', false);
    alert('Gagal: ' + err.message);
  });
}

function hapusJadwalRiwayat(i) {
  var p = pasienListTerakhirRiwayat[i];
  if (!p) return;
  var konfirmasi = window.confirm('Yakin mau MENGHAPUS jadwal (Siklus ' + p.siklus + ') pada ' + p.tanggal + '?\n\nHapus hanya untuk salah input dan menghilangkan riwayat. Jika pasien tidak melanjutkan kemo, gunakan Hentikan di tab Tertunda.\n\nTindakan ini tidak bisa dibatalkan.');
  if (!konfirmasi) return;

  setLoading('loadingRiwayat', true);
  document.getElementById('loadingRiwayat').innerText = 'Menghapus...';

  sb.from('schedules').delete().eq('id', p.id).then(function (res) {
    if (res.error) throw res.error;
    catatLogJadwal('jadwal_dihapus', riwayatPasienAktif + ' (Siklus ' + (p.siklus || '-') + ') jadwal ' + p.tanggal);
    invalidateCacheAndReload();
    muatRiwayatPasienDetail(riwayatPasienAktif);
  }).catch(function (err) {
    setLoading('loadingRiwayat', false);
    alert('Gagal: ' + err.message);
  });
}

function siapkanFormTambahRiwayat(nama, mineSortedAsc) {
  document.getElementById('riwayatTambahStatus').className = 'status-msg';
  document.getElementById('riwayatTambahStatus').textContent = '';
  document.getElementById('riwayatTambahTanggal').value = '';
  document.getElementById('riwayatTambahSiklusAkhir').value = '';
  document.getElementById('riwayatTambahInterval').value = '';
  isiDatalistObat('daftarObatDatalistTambah');

  if (!mineSortedAsc || mineSortedAsc.length === 0) {
    document.getElementById('riwayatTambahSiklusAwal').value = '1';
    currentObatListRiwayat = [{ obat: '', jumlah: '' }];
    renderObatTableRiwayat(currentObatListRiwayat);
    return;
  }

  var last = mineSortedAsc[mineSortedAsc.length - 1];
  var siklusNum = parseInt(last.siklus, 10);
  document.getElementById('riwayatTambahSiklusAwal').value = isNaN(siklusNum) ? '' : (siklusNum + 1);
  currentObatListRiwayat = last.items.map(function (it) { return { obat: it.obat, jumlah: it.jumlah }; });
  if (currentObatListRiwayat.length === 0) currentObatListRiwayat = [{ obat: '', jumlah: '' }];
  renderObatTableRiwayat(currentObatListRiwayat);

  sb.from('patients').select('interval_hari').ilike('nama', nama).maybeSingle().then(function (res) {
    if (res.data && res.data.interval_hari) document.getElementById('riwayatTambahInterval').value = res.data.interval_hari;
  });
}

function tambahBarisObatRiwayatKosong() {
  currentObatListRiwayat.push({ obat: '', jumlah: '' });
  renderObatTableRiwayat(currentObatListRiwayat);
}
function hapusBarisObatRiwayat(i) {
  currentObatListRiwayat.splice(i, 1);
  renderObatTableRiwayat(currentObatListRiwayat);
}
function renderObatTableRiwayat(list) {
  var html = '';
  list.forEach(function (item, i) {
    html += '<div class="obat-row">' +
      '<input list="daftarObatDatalistTambah" data-i="' + i + '" data-f="obat" placeholder="Nama obat" value="' + escapeHtml(item.obat || '') + '">' +
      '<input type="number" data-i="' + i + '" data-f="jumlah" placeholder="Jumlah" value="' + escapeHtml(item.jumlah != null ? String(item.jumlah) : '') + '">' +
      '<button type="button" onclick="hapusBarisObatRiwayat(' + i + ')">×</button></div>';
  });
  document.getElementById('riwayatObatContainer').innerHTML = html;
  document.querySelectorAll('#riwayatObatContainer .obat-row input').forEach(function (inp) {
    inp.addEventListener('input', function () {
      var i = parseInt(this.getAttribute('data-i'), 10);
      var f = this.getAttribute('data-f');
      currentObatListRiwayat[i][f] = this.value;
    });
  });
}

function submitTambahJadwalRiwayat() {
  var nama = riwayatPasienAktif;
  if (!nama) return;

  var isoTanggal = document.getElementById('riwayatTambahTanggal').value;
  var siklusAwal = document.getElementById('riwayatTambahSiklusAwal').value.trim() || '1';
  var siklusAkhir = document.getElementById('riwayatTambahSiklusAkhir').value.trim() || siklusAwal;
  var interval = parseInt(document.getElementById('riwayatTambahInterval').value, 10);
  var statusEl = document.getElementById('riwayatTambahStatus');
  statusEl.className = 'status-msg';
  statusEl.textContent = '';

  if (!isoTanggal) { statusEl.className = 'status-msg error'; statusEl.textContent = 'Tanggal wajib diisi.'; return; }
  var obatValid = currentObatListRiwayat.filter(function (o) { return (o.obat || '').toString().trim() !== ''; });
  if (obatValid.length === 0) { statusEl.className = 'status-msg error'; statusEl.textContent = 'Isi minimal satu obat terlebih dahulu.'; return; }

  var siklusAwalNum = parseInt(siklusAwal, 10);
  var siklusAkhirNum = parseInt(siklusAkhir, 10);
  var totalSiklusCek = (!isNaN(siklusAwalNum) && !isNaN(siklusAkhirNum)) ? (siklusAkhirNum - siklusAwalNum + 1) : 1;
  if (totalSiklusCek > 1 && (!interval || interval < 1)) {
    statusEl.className = 'status-msg error';
    statusEl.textContent = 'Interval (hari) wajib diisi untuk membuat lebih dari 1 siklus sekaligus.';
    return;
  }

  if (!konfirmasiSiklusLampau(new Date(isoTanggal + 'T00:00:00'), totalSiklusCek, interval)) return;

  document.getElementById('riwayatTambahSubmitBtn').disabled = true;
  statusEl.textContent = 'Menyimpan...';

  var tanggalAwalObj = new Date(isoTanggal + 'T00:00:00');

  sb.from('patients').select('id').ilike('nama', nama).maybeSingle().then(function (res) {
    if (!res.data) throw new Error('Data pasien tidak ditemukan.');
    var patientId = res.data.id;
    if (interval) sb.from('patients').update({ interval_hari: interval }).eq('id', patientId).then(function () {});
    return simpanBeberapaSiklusJadwal(patientId, tanggalAwalObj, siklusAwal, siklusAkhir, interval, obatValid);
  }).then(function (jumlahSiklusDibuat) {
    document.getElementById('riwayatTambahSubmitBtn').disabled = false;
    statusEl.className = 'status-msg ok';
    statusEl.textContent = 'Berhasil! ' + jumlahSiklusDibuat + ' siklus tersimpan.';
    catatLogJadwal('jadwal_ditambah', nama + ' (Siklus ' + siklusAwal + (siklusAkhir !== siklusAwal ? '-' + siklusAkhir : '') + ') mulai ' + isoTanggal);
    invalidateCacheAndReload();
    document.getElementById('riwayatTambahSiklusAkhir').value = '';
    muatRiwayatPasienDetail(nama);
  }).catch(function (err) {
    document.getElementById('riwayatTambahSubmitBtn').disabled = false;
    statusEl.className = 'status-msg error';
    statusEl.textContent = 'Gagal: ' + err.message;
  });
}

// =====================================================================
// TAB 4: PASIEN TERTUNDA (FARMASI)
// =====================================================================
function muatPasienTertunda() {
  setLoading('loadingTertunda', true, 'kartu');
  document.getElementById('ringkasanTertunda').innerHTML = '';
  document.getElementById('contentTertunda').innerHTML = '';

  loadAllSchedules().then(function (list) {
    tertundaDimuat = true;
    setLoading('loadingTertunda', false);
    var aktif = [], arsip = [], henti = [];
    list.forEach(function (s) {
      var kode = kodeStatusJadwal(s);
      var o = {
        id: s.id, patient_id: s.patient_id, nama: s.nama, tanggalAsal: s.tanggal, dateObj: s.dateObj, siklus: s.siklus,
        obatList: s.items, kode: kode, info: infoStatusTeks(s, kode), umur: umurTundaHari(s)
      };
      if (tertundaAktif(kode)) aktif.push(o);
      else if (kode === 'arsip') arsip.push(o);
      else if (kode === 'dihentikan') henti.push(o);
    });
    // paling lama tertunda di atas
    aktif.sort(function (a, b) { return (b.umur - a.umur) || (a.dateObj.getTime() - b.dateObj.getTime()); });
    arsip.sort(function (a, b) { return b.dateObj.getTime() - a.dateObj.getTime(); });
    henti.sort(function (a, b) { return b.dateObj.getTime() - a.dateObj.getTime(); });

    var totalGroups = {};
    aktif.forEach(function (p) {
      p.obatList.forEach(function (it) {
        var key = it.obat.toLowerCase();
        if (!totalGroups[key]) totalGroups[key] = { obat: it.obat, totalJumlah: 0 };
        totalGroups[key].totalJumlah += it.jumlah;
      });
    });
    var totalObat = Object.keys(totalGroups).map(function (k) { return totalGroups[k]; }).sort(function (a, b) { return a.obat.localeCompare(b.obat); });

    renderTertunda({ aktif: aktif, arsip: arsip, henti: henti, totalObat: totalObat });
  }).catch(function (err) {
    setLoading('loadingTertunda', false);
    document.getElementById('ringkasanTertunda').innerText = 'Gagal memuat: ' + err.message;
  });
}

function kartuTertunda(p, i) {
  var label = LABEL_STATUS_JADWAL[p.kode];
  var html = '<div class="card" style="border-left:4px solid ' + warnaStatus(label) + ';">';
  html += '<div class="nama-row">' + renderAvatarInisial(p.nama, label) +
    '<div class="nama-info"><div class="nama">' + escapeHtml(p.nama) + '</div>' +
    '<div class="sub-info">Siklus ' + escapeHtml(p.siklus || '-') + ' &middot; Jadwal asal ' + p.tanggalAsal +
    (p.info ? ' &middot; ' + escapeHtml(p.info) : '') + '</div></div>' +
    renderBadge(label) + '</div>';

  p.obatList.forEach(function (o) {
    html += '<div class="obat-item obat-link-item"><span><i class="ti ti-link" aria-hidden="true"></i> ' + escapeHtml(o.obat) + '</span><span class="obat-jumlah">' + o.jumlah + '</span></div>';
  });

  html += '<div style="display:flex; gap:6px; margin-top:8px; align-items:stretch; flex-wrap:wrap;">';
  html += renderTombolAksiStatus(p.kode, p.dateObj, 'tundaAksi', i);
  if (p.kode !== 'dihentikan') {
    html += renderIkonBtn('ti-pencil', 'Ubah', 'btn-accent', 'toggleUbahTanggalTertunda(' + i + ')', 'flex:1; min-width:84px;');
  }
  html += renderIkonBtnBulat('ti-trash', 'hapusJadwalTertunda(' + i + ')', 'Hapus Jadwal (hanya untuk salah input)');
  html += '</div>';

  if (p.kode !== 'dihentikan') {
    // Panel "Sudah Kemo": minta tanggal kemo sebenarnya (karena pasien bisa lupa diklik pada harinya)
    var tglAsalIso = toIsoDate(p.dateObj);
    var hariIniIso = toIsoDate(hariIniDate());
    var defIso = (tglAsalIso <= hariIniIso) ? tglAsalIso : hariIniIso;
    html += '<div id="selesaiTertunda' + i + '" style="display:none; margin-top:8px; background:var(--surface-2); border-radius:8px; padding:8px;">';
    html += '<div style="font-size:11px; font-weight:600; margin-bottom:6px;">Kapan pasien menjalani kemoterapi?</div>';
    html += '<label style="font-size:11px; font-weight:600; display:block; margin-bottom:3px;">Tanggal Kemo (sebenarnya)</label>';
    html += '<input type="date" id="tanggalSelesaiTertunda' + i + '" value="' + defIso + '" max="' + hariIniIso + '" style="width:100%; padding:8px; border-radius:6px; border:1px solid var(--border-strong); font-size:13px; margin-bottom:6px;">';
    html += '<div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:8px;">';
    html += '<button type="button" class="btn-neutral" onclick="isiTanggalSelesaiTertunda(' + i + ',\'asal\')" style="flex:1; min-width:90px; padding:6px;">Sesuai jadwal</button>';
    html += '<button type="button" class="btn-neutral" onclick="isiTanggalSelesaiTertunda(' + i + ',0)" style="flex:1; min-width:70px; padding:6px;">Hari ini</button>';
    html += '<button type="button" class="btn-neutral" onclick="isiTanggalSelesaiTertunda(' + i + ',-1)" style="flex:1; min-width:70px; padding:6px;">Kemarin</button>';
    html += '</div>';
    html += '<label style="display:flex; align-items:center; gap:6px; font-size:11px;">';
    html += '<input type="checkbox" id="geserSelesaiTertunda' + i + '" checked style="width:auto; margin:0;"> Geser juga jadwal berikutnya jika tanggal kemo berbeda dari jadwal asal (' + p.tanggalAsal + ')';
    html += '</label>';
    html += '<button type="button" onclick="simpanSelesaiTertunda(' + i + ')" class="btn-primary" style="margin-top:8px;">Simpan Sudah Kemo</button>';
    html += '</div>';

    html += '<div id="ubahTanggalTertunda' + i + '" style="display:none; margin-top:8px; background:var(--surface-2); border-radius:8px; padding:8px;">';
    html += '<label style="font-size:11px; font-weight:600; display:block; margin-bottom:3px;">Tanggal Baru</label>';
    html += '<input type="date" id="tanggalBaruTertunda' + i + '" min="' + toIsoDate(hariIniDate()) + '" style="width:100%; padding:8px; border-radius:6px; border:1px solid var(--border-strong); font-size:13px; margin-bottom:6px;">';
    html += '<div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:8px;">';
    [3, 7, 14].forEach(function (n) {
      html += '<button type="button" class="btn-neutral" onclick="isiTanggalCepatTertunda(' + i + ',' + n + ')" style="flex:1; min-width:70px; padding:6px;">+' + n + ' hari</button>';
    });
    html += '<button type="button" class="btn-neutral" onclick="isiTanggalCepatTertunda(' + i + ',\'senin\')" style="flex:1; min-width:90px; padding:6px;">Senin depan</button>';
    html += '</div>';
    html += '<label style="display:flex; align-items:center; gap:6px; font-size:11px;">';
    html += '<input type="checkbox" id="geserBerikutnyaTertunda' + i + '" checked style="width:auto; margin:0;"> Geser juga jadwal berikutnya (selisih hari sama, jadwal sebelumnya tidak berubah)';
    html += '</label>';
    html += '<button type="button" onclick="simpanUbahTanggalTertunda(' + i + ')" class="btn-primary" style="margin-top:8px;">Simpan Tanggal Baru</button>';
    html += '</div>';
  }
  html += '</div>';
  return html;
}

function renderTertunda(detail) {
  var semua = detail.aktif.concat(detail.arsip, detail.henti);
  pasienListTerakhirTertunda = semua;

  var ringkas;
  if (detail.aktif.length === 0) {
    ringkas = 'Tidak ada pasien tertunda saat ini. <i class="ti ti-circle-check" aria-hidden="true" style="color:var(--success); vertical-align:-2px;"></i>';
  } else {
    ringkas = detail.aktif.length + ' pasien tertunda, belum ada tanggal &middot; diproyeksikan ke perencanaan pada hari ini + ' + PROYEKSI_TUNDA_HARI + ' hari';
  }
  if (detail.arsip.length > 0) ringkas += ' &middot; ' + detail.arsip.length + ' arsip belum ditinjau';
  document.getElementById('ringkasanTertunda').innerHTML = ringkas;

  var html = '';
  detail.aktif.forEach(function (p, idx) { html += kartuTertunda(p, idx); });

  if (detail.aktif.length > 0) {
    html += '<div class="total-section"><h2>Total Kebutuhan Obat (Jika Semua Dijadwalkan Ulang)</h2>';
    detail.totalObat.forEach(function (t) { html += '<div class="total-item"><span>' + escapeHtml(t.obat) + '</span><span>' + t.totalJumlah + '</span></div>'; });
    html += '</div>';
  }

  var offset = detail.aktif.length;
  if (detail.arsip.length > 0) {
    html += '<details style="margin-top:16px;"><summary style="cursor:pointer; font-weight:600; font-size:13px;">Tertunda sebelum go-live (arsip) &mdash; ' + detail.arsip.length +
      ' &middot; tidak ikut perencanaan</summary><div style="margin-top:10px;">';
    detail.arsip.forEach(function (p, idx) { html += kartuTertunda(p, offset + idx); });
    html += '</div></details>';
  }
  offset += detail.arsip.length;
  if (detail.henti.length > 0) {
    html += '<details style="margin-top:16px;"><summary style="cursor:pointer; font-weight:600; font-size:13px;">Dihentikan &mdash; ' + detail.henti.length +
      ' &middot; riwayat tetap tersimpan</summary><div style="margin-top:10px;">';
    detail.henti.forEach(function (p, idx) { html += kartuTertunda(p, offset + idx); });
    html += '</div></details>';
  }
  document.getElementById('contentTertunda').innerHTML = html;
}

function tundaAksi(i, jenis) {
  var p = pasienListTerakhirTertunda[i];
  if (!p) return;
  // "Sudah Kemo" di tab Tertunda: minta tanggal kemo sebenarnya dulu (lihat toggleSelesaiTertunda)
  if (jenis === 'selesai') { toggleSelesaiTertunda(i); return; }
  jalankanAksiJadwal(jenis, p.id, { loadingId: 'loadingTertunda', ulang: muatPasienTertunda });
}

function toggleUbahTanggalTertunda(i) {
  var el = document.getElementById('ubahTanggalTertunda' + i);
  var buka = (el.style.display === 'none');
  el.style.display = buka ? 'block' : 'none';
  var ps = document.getElementById('selesaiTertunda' + i);
  if (buka && ps) ps.style.display = 'none';
}

function toggleSelesaiTertunda(i) {
  var el = document.getElementById('selesaiTertunda' + i);
  if (!el) return;
  var buka = (el.style.display === 'none');
  el.style.display = buka ? 'block' : 'none';
  var pu = document.getElementById('ubahTanggalTertunda' + i);
  if (buka && pu) pu.style.display = 'none';
}

// Tombol tanggal cepat panel "Sudah Kemo": 'asal' = tanggal jadwal asal, angka = hari ini + n
function isiTanggalSelesaiTertunda(i, n) {
  var p = pasienListTerakhirTertunda[i];
  if (!p) return;
  var tgl = (n === 'asal') ? p.dateObj : tambahHari(hariIniDate(), n);
  if (selisihHari(tgl, hariIniDate()) > 0) tgl = hariIniDate();
  document.getElementById('tanggalSelesaiTertunda' + i).value = toIsoDate(tgl);
}

// Tandai jadwal tertunda sebagai SUDAH KEMO dengan tanggal kemo yang sebenarnya.
// - tanggal jadwal diganti ke tanggal kemo sebenarnya (tanggal asal dicatat di keterangan)
// - opsional: jadwal berikutnya pasien yang sama ikut bergeser dengan selisih hari yang sama
function terapkanSelesaiDenganTanggal(id, iso, geser) {
  var s = cariJadwalCache(id);
  if (!s) return Promise.reject(new Error('Jadwal tidak ditemukan. Muat ulang halaman.'));
  var kode = kodeStatusJadwal(s);
  if (kode === 'dihentikan') return Promise.reject(new Error('Jadwal ini berstatus Dihentikan. Aktifkan kembali dulu.'));
  var pr = iso.split('-');
  var tglBaru = new Date(parseInt(pr[0], 10), parseInt(pr[1], 10) - 1, parseInt(pr[2], 10));
  if (selisihHari(tglBaru, hariIniDate()) > 0) {
    return Promise.reject(new Error('Tanggal kemo tidak boleh di masa depan.'));
  }
  var delta = selisihHari(tglBaru, s.dateObj);
  var ket = bersihkanTandaTertunda(s.keterangan);
  if (delta !== 0) ket = gabungKet('Jadwal asal ' + s.tanggal + ', kemo dilakukan ' + formatDDMMYYYY(tglBaru), ket);
  var email = userEmailSaatIni();
  var sekarang = new Date().toISOString();
  var jumlahGeser = 0;

  // Langkah 1: pindahkan tanggal (+ geser jadwal berikutnya) — pola yang sama dengan tombol Ubah.
  // Langkah 2: tandai selesai — pola yang sama dengan tombol Sudah Kemo biasa.
  // Dipisah supaya tiap update hanya memakai kombinasi kolom yang sudah terbukti jalan.
  var langkah1 = [];
  if (delta !== 0) {
    langkah1.push(updateJadwal(s.id, { tanggal: iso }));
    if (geser) {
      allSchedulesCache.forEach(function (row) {
        if (row.id === s.id || row.patient_id !== s.patient_id) return;
        if (selisihHari(row.dateObj, s.dateObj) <= 0) return;
        if (row.status !== 'terjadwal' && row.status !== 'tertunda') return;
        langkah1.push(updateJadwal(row.id, { tanggal: toIsoDate(tambahHari(row.dateObj, delta)) }));
        jumlahGeser++;
      });
    }
  }
  return Promise.all(langkah1).then(function () {
    return updateJadwal(s.id, { status: 'selesai', keterangan: ket, ditandai_oleh: email, tanggal_ditandai: sekarang });
  }).then(function () {
    catatLogJadwal('jadwal_selesai', s.nama + ' (Siklus ' + (s.siklus || '-') + ') jadwal ' + s.tanggal + ', kemo ' + formatDDMMYYYY(tglBaru) + (jumlahGeser ? ' (+' + jumlahGeser + ' jadwal berikutnya digeser)' : ''));
    invalidateCacheAndReload();
  });
}

function simpanSelesaiTertunda(i) {
  var p = pasienListTerakhirTertunda[i];
  if (!p) return;
  var iso = document.getElementById('tanggalSelesaiTertunda' + i).value;
  if (!iso) { alert('Isi tanggal kemoterapi terlebih dahulu.'); return; }
  var geser = document.getElementById('geserSelesaiTertunda' + i).checked;

  setLoading('loadingTertunda', true);
  document.getElementById('loadingTertunda').innerText = 'Menyimpan tanggal kemo...';

  terapkanSelesaiDenganTanggal(p.id, iso, geser).then(function () {
    muatPasienTertunda();
  }).catch(function (err) {
    setLoading('loadingTertunda', false);
    alert('Gagal: ' + err.message);
  });
}

// Tombol tanggal cepat (dihitung dari HARI INI): +3, +7, +14 hari, atau Senin depan
function isiTanggalCepatTertunda(i, hari) {
  var tgl;
  if (hari === 'senin') {
    var h = hariIniDate();
    var tambah = ((1 - h.getDay() + 7) % 7) || 7;
    tgl = tambahHari(h, tambah);
  } else {
    tgl = tambahHari(hariIniDate(), hari);
  }
  document.getElementById('tanggalBaruTertunda' + i).value = toIsoDate(tgl);
}

function simpanUbahTanggalTertunda(i) {
  var p = pasienListTerakhirTertunda[i];
  if (!p) return;
  var iso = document.getElementById('tanggalBaruTertunda' + i).value;
  if (!iso) { alert('Pilih tanggal baru terlebih dahulu.'); return; }
  var geser = document.getElementById('geserBerikutnyaTertunda' + i).checked;

  setLoading('loadingTertunda', true);
  document.getElementById('loadingTertunda').innerText = 'Menyimpan perubahan...';

  terapkanUbahTanggal(p.id, iso, geser).then(function () {
    muatPasienTertunda();
  }).catch(function (err) {
    setLoading('loadingTertunda', false);
    alert('Gagal: ' + err.message);
  });
}

function hapusJadwalTertunda(i) {
  var p = pasienListTerakhirTertunda[i];
  if (!p) return;
  var konfirmasi = window.confirm('Yakin mau MENGHAPUS jadwal ' + p.nama + ' (Siklus ' + p.siklus + ') pada ' + p.tanggalAsal + '?\n\nHapus hanya untuk salah input dan menghilangkan riwayat. Jika pasien tidak melanjutkan kemo, gunakan tombol Hentikan.\n\nTindakan ini tidak bisa dibatalkan.');
  if (!konfirmasi) return;

  setLoading('loadingTertunda', true);
  document.getElementById('loadingTertunda').innerText = 'Menghapus...';

  sb.from('schedules').delete().eq('id', p.id).then(function (res) {
    if (res.error) throw res.error;
    catatLogJadwal('jadwal_dihapus', p.nama + ' (Siklus ' + (p.siklus || '-') + ') jadwal ' + p.tanggalAsal);
    invalidateCacheAndReload();
    muatPasienTertunda();
  }).catch(function (err) {
    setLoading('loadingTertunda', false);
    alert('Gagal: ' + err.message);
  });
}

// =====================================================================
// TAB 5: DASHBOARD (FARMASI)
// =====================================================================

// ---------------------------------------------------------------------
// TAMBAHAN: Deteksi pasien yang belum dijadwalkan ulang setelah siklus
// terakhirnya, KHUSUS untuk perkiraan jadwal berikutnya yang jatuh dalam
// 30 hari ke depan (hari ini s/d +30 hari).
//
// Dihitung murni dari: jadwal terakhir tiap pasien (allSchedulesCache)
// + patients.interval_hari. TIDAK bergantung pada view v_patient_summary,
// sehingga independen dari logika "Berpotensi Belum Follow-up" yang sudah
// ada sebelumnya (yang mendeteksi kasus yang SUDAH lewat/terlambat).
//
// Ada 2 kategori pasien yang masuk daftar ini:
// 1) Punya interval_hari, dan perkiraan jadwal berikutnya (tanggal terakhir
//    + interval) jatuh dalam 30 hari ke depan, tapi belum ada jadwal baru.
// 2) Total jadwalnya HANYA SATU KALI SAJA (belum pernah dijadwalkan lagi
//    sama sekali sejak kemo pertama & satu-satunya), jadwal itu sudah
//    lewat, dan tidak ada jadwal lain dalam 30 hari ke depan. Kategori ini
//    tetap dimasukkan walau interval_hari belum diisi, karena justru
//    itulah kasus yang paling rawan "terlewat" tanpa follow-up.
// ---------------------------------------------------------------------
function cariPasienPerluDijadwalkan30Hari() {
  return Promise.all([
    loadAllSchedules(),
    sb.from('patients').select('id, nama, interval_hari')
  ]).then(function (results) {
    var list = results[0];
    var patientsRes = results[1];
    if (patientsRes.error) throw patientsRes.error;

    var hariIni = dateOnly(new Date());
    var batasAkhir = new Date(hariIni.getTime() + 30 * 86400000);

    // jadwal terakhir + jumlah total jadwal per pasien (berdasarkan patient_id)
    var terakhirPerPasien = {};
    var jumlahJadwalPerPasien = {};
    var tundaAktifPasien = {}; // pasien yang punya jadwal tertunda aktif (sudah tampil di tab Tertunda)
    list.forEach(function (s) {
      var key = s.patient_id;
      if (tertundaAktif(kodeStatusJadwal(s))) tundaAktifPasien[key] = true;
      jumlahJadwalPerPasien[key] = (jumlahJadwalPerPasien[key] || 0) + 1;
      if (!terakhirPerPasien[key] || s.dateObj.getTime() > terakhirPerPasien[key].dateObj.getTime()) {
        terakhirPerPasien[key] = s;
      }
    });

    var hasil = [];
    var sudahMasuk = {}; // supaya tidak dobel antara kategori 1 & 2

    (patientsRes.data || []).forEach(function (p) {
      var last = terakhirPerPasien[p.id];
      if (!last) return; // belum pernah kemo sama sekali, di luar cakupan fitur ini
      // pasien tertunda aktif, arsip, atau dihentikan tidak perlu diingatkan di sini
      var kodeLast = kodeStatusJadwal(last);
      if (tundaAktifPasien[p.id] || kodeLast === 'arsip' || kodeLast === 'dihentikan') return;

      var sudahAdaJadwalBaru = list.some(function (s) {
        return s.patient_id === p.id && s.dateObj.getTime() > last.dateObj.getTime();
      });
      if (sudahAdaJadwalBaru) return; // sudah dijadwalkan ulang

      // ----- Kategori 1: berdasarkan interval_hari -----
      if (p.interval_hari) {
        var perkiraan = new Date(last.dateObj.getTime() + p.interval_hari * 86400000);
        var perkiraanD = dateOnly(perkiraan);
        if (perkiraanD.getTime() >= hariIni.getTime() && perkiraanD.getTime() <= batasAkhir.getTime()) {
          var sisaHari = Math.round((perkiraanD.getTime() - hariIni.getTime()) / 86400000);
          hasil.push({
            nama: p.nama,
            patientId: p.id,
            tanggalTerakhir: last.tanggal,
            perkiraanBerikutnya: formatDDMMYYYY(perkiraanD),
            sisaHari: sisaHari,
            catatan: null
          });
          sudahMasuk[p.id] = true;
        }
      }

      // ----- Kategori 2: total jadwal cuma 1x, sudah lewat, tanpa follow-up -----
      if (!sudahMasuk[p.id] && jumlahJadwalPerPasien[p.id] === 1 && dateOnly(last.dateObj).getTime() < hariIni.getTime()) {
        hasil.push({
          nama: p.nama,
          patientId: p.id,
          tanggalTerakhir: last.tanggal,
          perkiraanBerikutnya: '-',
          sisaHari: null,
          catatan: 'Baru 1x kemo tercatat, belum ada jadwal lanjutan'
        });
        sudahMasuk[p.id] = true;
      }
    });

    // urutkan: yang punya sisaHari (kategori 1) naik dulu (paling dekat di atas),
    // lalu kategori 2 (tanpa perkiraan) di bagian bawah.
    hasil.sort(function (a, b) {
      if (a.sisaHari == null && b.sisaHari == null) return 0;
      if (a.sisaHari == null) return 1;
      if (b.sisaHari == null) return -1;
      return a.sisaHari - b.sisaHari;
    });
    return hasil;
  });
}

function muatDashboard() {
  setLoading('loadingDashboard', true, 'dashboard');
  document.getElementById('contentDashboard').innerHTML = '';

  Promise.all([
    loadAllSchedules(),
    sb.from('v_patient_summary').select('nama, perkiraan_kemo_berikutnya'),
    sb.from('stock_entries').select('obat, jumlah'),
    cariPasienPerluDijadwalkan30Hari()
  ]).then(function (results) {
    var list = results[0];
    var summaryRes = results[1];
    var stokRes = results[2];
    var perluDijadwalkan30Hari = results[3];
    dashboardDimuat = true;
    setLoading('loadingDashboard', false);

    var hariIni = dateOnly(new Date());
    var besok = new Date(hariIni.getTime() + 86400000);
    var akhir7Hari = new Date(hariIni.getTime() + 6 * 86400000);
    var awalMinggu = new Date(hariIni.getTime() - 6 * 86400000);
    var awalBulan = new Date(hariIni.getFullYear(), hariIni.getMonth(), 1);
    var akhirBulan = new Date(hariIni.getFullYear(), hariIni.getMonth() + 1, 0);

    var pasienMinggu = {}, pasienBulan = {}, tertundaSet = {};
    var kebutuhan7Hari = {};
    var tertundaLama = [];
    var jumlahArsip = 0;
    var adaProyeksi7Hari = false;
    var terakhirPerPasienDash = {};
    list.forEach(function (s) {
      var d = dateOnly(s.dateObj);
      var kode = kodeStatusJadwal(s);
      // jumlah pasien kemo dihitung dari jadwal yang sudah ditandai Sudah Kemo
      if (kode === 'selesai') {
        if (d.getTime() >= awalMinggu.getTime() && d.getTime() <= hariIni.getTime()) pasienMinggu[s.nama] = true;
        if (d.getTime() >= awalBulan.getTime() && d.getTime() <= akhirBulan.getTime()) pasienBulan[s.nama] = true;
      }
      if (tertundaAktif(kode)) {
        tertundaSet[s.id] = true;
        var umur = umurTundaHari(s);
        if (umur > PERINGATAN_UMUR_TUNDA_HARI) tertundaLama.push({ nama: s.nama, siklus: s.siklus, umur: umur });
      }
      if (kode === 'arsip') jumlahArsip++;
      var lastD = terakhirPerPasienDash[s.patient_id];
      if (!lastD || s.dateObj.getTime() > lastD.dateObj.getTime()) terakhirPerPasienDash[s.patient_id] = s;
    });
    tertundaLama.sort(function (a, b) { return b.umur - a.umur; });

    // pasien yang jadwal terakhirnya tertunda / arsip / dihentikan tidak ditandai "berpotensi hilang"
    var pasienDiabaikanNama = {};
    Object.keys(terakhirPerPasienDash).forEach(function (pid) {
      var sl = terakhirPerPasienDash[pid];
      var kl = kodeStatusJadwal(sl);
      if (tertundaAktif(kl) || kl === 'arsip' || kl === 'dihentikan') pasienDiabaikanNama[sl.nama.toLowerCase()] = true;
    });

    // Kebutuhan obat 7 hari ke depan (hari ini s/d +6 hari) untuk cek stok kritis,
    // berdasarkan proyeksi perencanaan (termasuk pasien tertunda: hari ini + N hari)
    var proyeksiDash = bangunProyeksi(list);
    proyeksiDash.forEach(function (pr) {
      var dp = pr.tanggalPlan;
      if (dp.getTime() >= hariIni.getTime() && dp.getTime() <= akhir7Hari.getTime()) {
        if (pr.tentatif) adaProyeksi7Hari = true;
        pr.items.forEach(function (it) {
          var key = it.obat.toLowerCase();
          if (!kebutuhan7Hari[key]) kebutuhan7Hari[key] = { obat: it.obat, totalJumlah: 0 };
          kebutuhan7Hari[key].totalJumlah += it.jumlah;
        });
      }
    });

    // Stok kritis: obat yang stok saat ini < kebutuhan 7 hari ke depan
    var stokMap = {};
    if (stokRes && !stokRes.error && stokRes.data) {
      stokRes.data.forEach(function (row) {
        var key = (row.obat || '').toLowerCase();
        stokMap[key] = (stokMap[key] || 0) + Number(row.jumlah || 0);
      });
    }
    var stokKritis = Object.keys(kebutuhan7Hari).map(function (k) {
      var butuh = kebutuhan7Hari[k].totalJumlah;
      var stok = stokMap[k] || 0;
      return { obat: kebutuhan7Hari[k].obat, butuh: butuh, stok: stok, kurang: stok - butuh };
    }).filter(function (item) { return item.kurang < 0; })
      .sort(function (a, b) { return a.kurang - b.kurang; }); // paling kritis (paling negatif) di atas

    // Ringkasan jadwal hari ini & besok
    function ringkasJadwalTanggal(target) {
      // hanya jadwal pasti (bukan proyeksi tertunda) pada tanggal tsb
      var arr = proyeksiDash.filter(function (pr) { return !pr.tentatif && pr.tanggalPlan.getTime() === target.getTime(); });
      var totalObat = {};
      arr.forEach(function (s) {
        s.items.forEach(function (it) {
          var key = it.obat.toLowerCase();
          if (!totalObat[key]) totalObat[key] = { obat: it.obat, totalJumlah: 0 };
          totalObat[key].totalJumlah += it.jumlah;
        });
      });
      return {
        jumlahPasien: arr.length,
        totalObat: Object.keys(totalObat).map(function (k) { return totalObat[k]; }).sort(function (a, b) { return a.obat.localeCompare(b.obat); })
      };
    }
    var ringkasanHariIni = ringkasJadwalTanggal(hariIni);
    var ringkasanBesok = ringkasJadwalTanggal(besok);

    var pasienBerpotensiHilang = [];
    if (!summaryRes.error && summaryRes.data) {
      summaryRes.data.forEach(function (row) {
        if (!row.perkiraan_kemo_berikutnya) return;
        var perkiraanD = new Date(row.perkiraan_kemo_berikutnya + 'T00:00:00');
        var selisihHari = Math.floor((hariIni.getTime() - perkiraanD.getTime()) / 86400000);
        if (selisihHari > 7) {
          var adaJadwalAkanDatang = list.some(function (s) { return s.nama.toLowerCase() === row.nama.toLowerCase() && dateOnly(s.dateObj).getTime() >= hariIni.getTime(); });
          if (!adaJadwalAkanDatang && !pasienDiabaikanNama[row.nama.toLowerCase()]) pasienBerpotensiHilang.push({ nama: row.nama, terlambatHari: selisihHari });
        }
      });
      pasienBerpotensiHilang.sort(function (a, b) { return b.terlambatHari - a.terlambatHari; });
    }

    renderDashboard({
      totalPasienMingguIni: Object.keys(pasienMinggu).length,
      totalPasienBulanIni: Object.keys(pasienBulan).length,
      totalTertunda: Object.keys(tertundaSet).length,
      tertundaLama: tertundaLama,
      jumlahArsip: jumlahArsip,
      adaProyeksi7Hari: adaProyeksi7Hari,
      stokKritis: stokKritis,
      ringkasanHariIni: ringkasanHariIni,
      ringkasanBesok: ringkasanBesok,
      pasienBerpotensiHilang: pasienBerpotensiHilang,
      perluDijadwalkan30Hari: perluDijadwalkan30Hari
    });
    muatGrafikPasien(modeGrafikPasienAktif);
  }).catch(function (err) {
    setLoading('loadingDashboard', false);
    document.getElementById('contentDashboard').innerHTML = 'Gagal memuat: ' + escapeHtml(err.message);
  });
}

function renderDashboard(r) {
  var html = '<div style="display:flex; gap:10px; margin-bottom:14px;">';
  html += '<div class="card" style="flex:1; text-align:center;"><div style="font-size:26px; font-weight:700; color:var(--accent-dim); font-family:var(--font-mono);">' + r.totalPasienMingguIni + '</div><div style="font-size:12px; color:var(--muted);">Pasien Minggu Ini</div></div>';
  html += '<div class="card" style="flex:1; text-align:center;"><div style="font-size:26px; font-weight:700; color:var(--success); font-family:var(--font-mono);">' + r.totalPasienBulanIni + '</div><div style="font-size:12px; color:var(--muted);">Pasien Bulan Ini</div></div>';
  html += '<div class="card" style="flex:1; text-align:center;"><div style="font-size:26px; font-weight:700; color:var(--danger); font-family:var(--font-mono);">' + r.totalTertunda + '</div><div style="font-size:12px; color:var(--muted);">Tertunda</div></div>';
  html += '</div>';

  // ===== Peringatan: pasien tertunda terlalu lama (belum ada tanggal baru) =====
  if (r.tertundaLama && r.tertundaLama.length > 0) {
    html += '<div class="card" style="margin-bottom:14px; border-left:4px solid var(--danger);">';
    html += '<div class="nama" style="font-size:14px;"><i class="ti ti-clock-pause" aria-hidden="true" style="color:var(--danger); vertical-align:-2px;"></i> Tertunda Lebih dari ' + PERINGATAN_UMUR_TUNDA_HARI + ' Hari (' + r.tertundaLama.length + ')</div>';
    html += '<div style="font-size:12px; color:var(--muted); margin-bottom:8px;">Belum ada tanggal baru. Jadwalkan ulang atau hentikan di tab Tertunda.</div>';
    r.tertundaLama.forEach(function (p) {
      html += '<div class="obat-item"><span>' + escapeHtml(p.nama) + (p.siklus ? ' &middot; Siklus ' + escapeHtml(p.siklus) : '') + '</span><span style="color:var(--danger); font-weight:600;">' + p.umur + ' hari</span></div>';
    });
    html += '</div>';
  }

  // ===== Ringkasan Jadwal Hari Ini & Besok =====
  html += '<div style="display:flex; gap:10px; margin-bottom:14px;">';
  html += '<div class="card" style="flex:1; margin-bottom:0;">';
  html += '<div class="nama" style="font-size:14px; display:flex; justify-content:space-between; align-items:center;"><span>Jadwal Hari Ini</span><span style="font-family:var(--font-mono); color:var(--accent-dim); font-weight:700;">' + r.ringkasanHariIni.jumlahPasien + ' pasien</span></div>';
  if (r.ringkasanHariIni.totalObat.length === 0) {
    html += '<div style="font-size:12px; color:var(--muted);">Tidak ada jadwal.</div>';
  } else {
    r.ringkasanHariIni.totalObat.forEach(function (t) {
      html += '<div class="obat-item"><span>' + escapeHtml(t.obat) + '</span><span class="obat-jumlah">' + t.totalJumlah + '</span></div>';
    });
  }
  html += '</div>';

  html += '<div class="card" style="flex:1; margin-bottom:0;">';
  html += '<div class="nama" style="font-size:14px; display:flex; justify-content:space-between; align-items:center;"><span>Jadwal Besok</span><span style="font-family:var(--font-mono); color:var(--accent-dim); font-weight:700;">' + r.ringkasanBesok.jumlahPasien + ' pasien</span></div>';
  if (r.ringkasanBesok.totalObat.length === 0) {
    html += '<div style="font-size:12px; color:var(--muted);">Tidak ada jadwal.</div>';
  } else {
    r.ringkasanBesok.totalObat.forEach(function (t) {
      html += '<div class="obat-item"><span>' + escapeHtml(t.obat) + '</span><span class="obat-jumlah">' + t.totalJumlah + '</span></div>';
    });
  }
  html += '</div>';
  html += '</div>';

  // ===== Stok Obat Kritis (7 Hari ke Depan) =====
  if (r.stokKritis.length > 0) {
    html += '<div class="card" style="margin-bottom:14px; border-left:4px solid var(--danger);">';
    html += '<div class="nama" style="font-size:14px;"><i class="ti ti-alert-triangle" aria-hidden="true" style="color:var(--danger); vertical-align:-2px;"></i> Stok Obat Kritis (' + r.stokKritis.length + ')</div>';
    html += '<div style="font-size:12px; color:var(--muted); margin-bottom:8px;">Stok saat ini tidak cukup untuk kebutuhan 7 hari ke depan' + (r.adaProyeksi7Hari ? ' (termasuk proyeksi pasien tertunda)' : '') + ' &mdash; segera pesan.</div>';
    r.stokKritis.forEach(function (item) {
      html += '<div style="padding:8px 0; border-top:1px solid var(--border);">' +
        '<div class="total-item" style="padding:0 0 4px;"><span>' + escapeHtml(item.obat) + '</span></div>' +
        renderProgressBarStok(item.stok, item.butuh) +
        '</div>';
    });
    html += '</div>';
  } else {
    html += '<div class="card" style="margin-bottom:14px; border-left:4px solid var(--success);">';
    html += '<div class="nama" style="font-size:14px;"><i class="ti ti-circle-check" aria-hidden="true" style="color:var(--success); vertical-align:-2px;"></i> Stok Obat Aman</div>';
    html += '<div style="font-size:12px; color:var(--muted);">Stok saat ini mencukupi kebutuhan 7 hari ke depan.</div>';
    html += '</div>';
  }

  // ===== TAMBAHAN: Perlu Dijadwalkan Ulang (30 Hari ke Depan) =====
  // Warna KUNING/ORANYE (--warning, fallback ke --accent) dipakai supaya
  // beda urgensi dengan "Berpotensi Belum Follow-up" (merah, sudah lewat).
  // Kuning = perkiraan jadwal berikutnya masih akan datang dalam 30 hari,
  // jadi sifatnya perencanaan, bukan darurat.
  if (r.perluDijadwalkan30Hari && r.perluDijadwalkan30Hari.length > 0) {
    html += '<div class="card" style="margin-bottom:14px; border-left:4px solid var(--warning, var(--accent));">';
    html += '<div class="nama" style="font-size:14px;"><i class="ti ti-calendar-due" aria-hidden="true" style="color:var(--warning, var(--accent)); vertical-align:-2px;"></i> Perlu Dijadwalkan Ulang &ndash; 30 Hari ke Depan (' + r.perluDijadwalkan30Hari.length + ')</div>';
    html += '<div style="font-size:12px; color:var(--muted); margin-bottom:8px;">Perkiraan jadwal berikutnya jatuh dalam 30 hari ke depan (atau baru 1x kemo & belum ada jadwal lanjutan), tapi belum ada jadwal baru. Klik nama pasien untuk membuka detailnya.</div>';
    r.perluDijadwalkan30Hari.forEach(function (p, i) {
      var kananHtml = (p.sisaHari != null)
        ? ('<span style="color:var(--warning, var(--accent)); font-weight:700;">' + p.sisaHari + ' hari lagi</span>')
        : ('<span style="color:var(--warning, var(--accent)); font-weight:700; font-size:11px;">Belum ada perkiraan</span>');
      var subInfo = p.catatan
        ? ('Kemo (satu-satunya): ' + p.tanggalTerakhir + ' &middot; ' + escapeHtml(p.catatan))
        : ('Kemo terakhir: ' + p.tanggalTerakhir + ' &middot; Perkiraan berikutnya: ' + p.perkiraanBerikutnya);
      html += '<div class="dash-pasien-link" data-idx="' + i + '" style="padding:8px 0; border-top:1px solid var(--border); cursor:pointer;">' +
        '<div class="total-item" style="padding:0;"><span style="color:var(--accent-dim); text-decoration:underline;">' + escapeHtml(p.nama) + '</span>' +
        kananHtml + '</div>' +
        '<div style="font-size:11px; color:var(--muted); margin-top:2px;">' + subInfo + '</div>' +
        '</div>';
    });
    html += '</div>';
  }

  html += '<div class="total-section"><h2>Jumlah Pasien Kemo</h2>';
  html += '<div style="display:flex; gap:8px; margin-bottom:12px;">';
  html += '<button onclick="muatGrafikPasien(\'bulan\')" id="btnGrafikBulan" style="flex:1; border:none; border-radius:16px; padding:8px; font-size:12px; font-weight:600;">Per Bulan</button>';
  html += '<button onclick="muatGrafikPasien(\'minggu\')" id="btnGrafikMinggu" style="flex:1; border:none; border-radius:16px; padding:8px; font-size:12px; font-weight:600;">Per Minggu</button>';
  html += '</div>';
  html += '<div id="loadingGrafikPasien" style="text-align:center; color:var(--muted); font-size:12px; padding:10px; display:none;">Memuat...</div>';
  html += '<div id="loadingGrafikPasienSkeleton" class="skel-container" style="display:none;"></div>';
  html += '<div id="grafikPasienContainer"></div></div>';

  if (r.pasienBerpotensiHilang.length > 0) {
    html += '<div class="card" style="margin-top:14px; border-left:4px solid var(--danger);">';
    html += '<div class="nama" style="font-size:14px;"><i class="ti ti-alert-triangle" aria-hidden="true" style="color:var(--danger); vertical-align:-2px;"></i> Berpotensi Belum Follow-up (' + r.pasienBerpotensiHilang.length + ')</div>';
    html += '<div style="font-size:12px; color:var(--muted); margin-bottom:8px;">Perkiraan jadwal berikutnya sudah lewat &gt;7 hari, belum ada jadwal baru</div>';
    r.pasienBerpotensiHilang.forEach(function (p) {
      html += '<div class="obat-item"><span>' + escapeHtml(p.nama) + '</span><span style="color:var(--danger); font-weight:600;">' + p.terlambatHari + ' hari</span></div>';
    });
    html += '</div>';
  }

  document.getElementById('contentDashboard').innerHTML = html;
  setActiveGrafikButton();

  // pasang klik untuk baris "Perlu Dijadwalkan Ulang" -> buka Daftar Pasien
  document.querySelectorAll('#contentDashboard .dash-pasien-link').forEach(function (el) {
    el.addEventListener('click', function () {
      var idx = parseInt(this.getAttribute('data-idx'), 10);
      var p = r.perluDijadwalkan30Hari[idx];
      if (p) bukaPasienDariDashboard(p.nama);
    });
  });
}

// ---------------------------------------------------------------------
// TAMBAHAN: navigasi dari Dashboard -> tab "Daftar Pasien" -> langsung
// buka detail riwayat pasien yang bersangkutan.
// ---------------------------------------------------------------------
function bukaPasienDariDashboard(nama) {
  if (typeof switchTab === 'function') switchTab('riwayat');
  // beri jeda singkat supaya elemen tab Daftar Pasien sudah tampil
  // sebelum kita paksa masuk ke tampilan detail.
  setTimeout(function () { pilihPasienRiwayat(nama); }, 50);
}

function setActiveGrafikButton() {
  var btnBulan = document.getElementById('btnGrafikBulan');
  var btnMinggu = document.getElementById('btnGrafikMinggu');
  if (!btnBulan || !btnMinggu) return;
  btnBulan.style.background = (modeGrafikPasienAktif === 'bulan') ? 'var(--accent)' : 'var(--surface-2)';
  btnBulan.style.color = (modeGrafikPasienAktif === 'bulan') ? 'var(--accent-contrast)' : 'var(--label)';
  btnMinggu.style.background = (modeGrafikPasienAktif === 'minggu') ? 'var(--accent)' : 'var(--surface-2)';
  btnMinggu.style.color = (modeGrafikPasienAktif === 'minggu') ? 'var(--accent-contrast)' : 'var(--label)';
}

function muatGrafikPasien(mode) {
  modeGrafikPasienAktif = mode;
  setActiveGrafikButton();
  var loadingEl = document.getElementById('loadingGrafikPasien');
  var containerEl = document.getElementById('grafikPasienContainer');
  if (!loadingEl || !containerEl) return;
  setLoading('loadingGrafikPasien', true, 'grafik');
  containerEl.innerHTML = '';

  loadAllSchedules().then(function (list) {
    setLoading('loadingGrafikPasien', false);
    var hariIni = dateOnly(new Date());
    var labels = [], values = [];

    if (mode === 'minggu') {
      var jumlahPeriode = 8;
      var buckets = [];
      for (var i = jumlahPeriode - 1; i >= 0; i--) {
        var akhir = new Date(hariIni.getTime() - i * 7 * 86400000);
        var mulai = new Date(akhir.getTime() - 6 * 86400000);
        buckets.push({ mulai: mulai, akhir: akhir, pasienSet: {} });
      }
      list.forEach(function (s) {
        if (kodeStatusJadwal(s) !== 'selesai') return;
        var d = dateOnly(s.dateObj);
        for (var b = 0; b < buckets.length; b++) {
          if (d.getTime() >= buckets[b].mulai.getTime() && d.getTime() <= buckets[b].akhir.getTime()) { buckets[b].pasienSet[s.nama] = true; break; }
        }
      });
      labels = buckets.map(function (b) { return pad2(b.mulai.getDate()) + '/' + pad2(b.mulai.getMonth() + 1) + '-' + pad2(b.akhir.getDate()) + '/' + pad2(b.akhir.getMonth() + 1); });
      values = buckets.map(function (b) { return Object.keys(b.pasienSet).length; });
    } else {
      var jumlahPeriode2 = 6;
      var bBuckets = [];
      for (var i2 = jumlahPeriode2 - 1; i2 >= 0; i2--) {
        var d2 = new Date(hariIni.getFullYear(), hariIni.getMonth() - i2, 1);
        bBuckets.push({ tahun: d2.getFullYear(), bulan: d2.getMonth() + 1, pasienSet: {} });
      }
      list.forEach(function (s) {
        if (kodeStatusJadwal(s) !== 'selesai') return;
        for (var b2 = 0; b2 < bBuckets.length; b2++) {
          if (s.dateObj.getFullYear() === bBuckets[b2].tahun && (s.dateObj.getMonth() + 1) === bBuckets[b2].bulan) { bBuckets[b2].pasienSet[s.nama] = true; break; }
        }
      });
      labels = bBuckets.map(function (b) { return NAMA_BULAN_SINGKAT[b.bulan - 1] + ' ' + b.tahun; });
      values = bBuckets.map(function (b) { return Object.keys(b.pasienSet).length; });
    }
    renderGrafikPasien({ labels: labels, values: values });
  });
}

function renderGrafikPasien(data) {
  var containerEl = document.getElementById('grafikPasienContainer');
  if (!containerEl) return;
  if (!data.values || data.values.length === 0) {
    containerEl.innerHTML = '<div style="text-align:center; color:var(--muted); font-size:12px; padding:10px;">Belum ada data.</div>';
    return;
  }
  var maxVal = Math.max.apply(null, data.values.concat([1]));
  var html = '<div style="display:flex; align-items:flex-end; gap:6px; height:140px;">';
  data.values.forEach(function (v) {
    var tinggiPersen = (v / maxVal) * 100;
    html += '<div style="flex:1; display:flex; flex-direction:column; align-items:center; justify-content:flex-end; height:100%;">' +
      '<div style="font-size:11px; font-weight:600; margin-bottom:2px;">' + v + '</div>' +
      '<div style="width:100%; background:linear-gradient(180deg, var(--accent), var(--accent-dim)); border-radius:4px 4px 0 0; height:' + tinggiPersen + '%; min-height:2px; box-shadow:0 2px 6px rgba(14,148,136,0.25);"></div></div>';
  });
  html += '</div><div style="display:flex; gap:6px; margin-top:6px;">';
  data.labels.forEach(function (l) { html += '<div style="flex:1; text-align:center; font-size:9px; color:var(--muted);">' + escapeHtml(l) + '</div>'; });
  html += '</div>';
  containerEl.innerHTML = html;
}

// =====================================================================
// TAB 6: CARI OBAT (FARMASI)
// Begitu tab dibuka: langsung tampil daftar semua nama obat + stok saat
// ini (list, bisa langsung difilter dengan mengetik — tanpa perlu Enter).
// Klik salah satu obat untuk melihat detail: jadwal pemakaian TERDEKAT
// (dari hari ini ke depan, diurutkan naik supaya yang paling dekat
// selalu tampil paling atas) beserta total kebutuhannya, lalu riwayat
// pemakaian yang sudah lewat.
// =====================================================================
function muatDaftarObatUntukPencarian() {
  setLoading('loadingCariObatList', true, 'list');
  document.getElementById('daftarObatCariObat').innerHTML = '';

  Promise.all([
    muatDaftarNamaObat(),
    sb.from('stock_entries').select('obat, jumlah')
  ]).then(function (results) {
    var namaList = results[0];
    var stokRes = results[1];
    setLoading('loadingCariObatList', false);
    obatDatalistDimuat = true;

    var stokMap = {};
    if (stokRes && !stokRes.error && stokRes.data) {
      stokRes.data.forEach(function (row) {
        var key = (row.obat || '').toLowerCase();
        stokMap[key] = (stokMap[key] || 0) + Number(row.jumlah || 0);
      });
    }

    obatAllListCariObat = namaList.map(function (nama) {
      return { obat: nama, stok: stokMap[nama.toLowerCase()] || 0 };
    });

    renderDaftarObatCariObat(document.getElementById('obatSearchInput').value);
  }).catch(function (err) {
    setLoading('loadingCariObatList', false);
    document.getElementById('daftarObatCariObat').innerHTML = 'Gagal memuat: ' + escapeHtml(err.message);
  });
}

function renderDaftarObatCariObat(filter) {
  var container = document.getElementById('daftarObatCariObat');
  if (!container) return;
  var f = (filter || '').trim().toLowerCase();
  var filtered = obatAllListCariObat.filter(function (o) { return o.obat.toLowerCase().indexOf(f) !== -1; });

  if (filtered.length === 0) {
    container.innerHTML = '<div class="empty"><i class="ti ti-folder" aria-hidden="true"></i>Tidak ada obat yang cocok.</div>';
    return;
  }

  var html = '<div class="pasien-list-card">';
  filtered.forEach(function (o, idx) {
    html += '<div class="pasien-item" data-idx="' + idx + '"><span><i class="ti ti-pill" aria-hidden="true" style="color:var(--accent); margin-right:6px;"></i>' + escapeHtml(o.obat) + '</span>' +
      '<span class="obat-jumlah" style="font-size:13px;">Stok ' + o.stok + '</span></div>';
  });
  html += '</div>';
  container.innerHTML = html;

  container.querySelectorAll('.pasien-item').forEach(function (el) {
    el.addEventListener('click', function () {
      var idx = parseInt(this.getAttribute('data-idx'), 10);
      pilihObatCariObat(filtered[idx].obat);
    });
  });
}

document.getElementById('obatSearchInput').addEventListener('input', function () {
  renderDaftarObatCariObat(this.value);
});

function pilihObatCariObat(obat) {
  obatAktifCariObat = obat;
  document.getElementById('cariObatListWrap').style.display = 'none';
  document.getElementById('cariObatDetailWrap').style.display = 'block';
  document.getElementById('cariObatDetailNama').textContent = obat;
  muatDetailObatCariObat(obat);
}

function kembaliKeDaftarObat() {
  obatAktifCariObat = null;
  document.getElementById('cariObatDetailWrap').style.display = 'none';
  document.getElementById('cariObatListWrap').style.display = 'block';
}

function muatDetailObatCariObat(obat) {
  document.getElementById('contentCariObat').innerHTML = '';
  document.getElementById('ringkasanCariObat').innerHTML = '';
  setLoading('loadingCariObat', true, 'riwayat');
  document.getElementById('loadingCariObat').innerText = 'Memuat detail...';

  Promise.all([
    loadAllSchedules(),
    sb.from('stock_entries').select('jumlah').ilike('obat', obat)
  ]).then(function (results) {
    var list = results[0];
    var stokRes = results[1];
    setLoading('loadingCariObat', false);

    var stokSaatIni = 0;
    if (stokRes && !stokRes.error && stokRes.data) {
      stokRes.data.forEach(function (row) { stokSaatIni += Number(row.jumlah || 0); });
    }

    var hariIni = dateOnly(new Date());
    var daftarPemakaian = [];
    // dari proyeksi perencanaan: pasien tertunda muncul sebagai "proyeksi" (hari ini + N hari)
    bangunProyeksi(list).forEach(function (pr) {
      pr.items.forEach(function (it) {
        if (it.obat.toLowerCase() !== obat.toLowerCase()) return;
        daftarPemakaian.push({ nama: pr.nama, siklus: pr.siklus, tanggal: formatDDMMYYYY(pr.tanggalPlan), jumlah: it.jumlah, dateObj: pr.tanggalPlan, selesai: pr.selesai, tentatif: pr.tentatif });
      });
    });

    // Pisahkan jadwal yang akan datang (>= hari ini) dari yang sudah lewat,
    // supaya jadwal PALING DEKAT dengan hari ini selalu tampil paling atas —
    // bukan sekadar jadwal yang paling baru diinput/terjadi.
    var akanDatang = daftarPemakaian.filter(function (d) { return !d.selesai && dateOnly(d.dateObj).getTime() >= hariIni.getTime(); });
    var sudahLewat = daftarPemakaian.filter(function (d) { return d.selesai; });

    akanDatang.sort(function (a, b) { return a.dateObj.getTime() - b.dateObj.getTime(); }); // naik: paling dekat di atas
    sudahLewat.sort(function (a, b) { return b.dateObj.getTime() - a.dateObj.getTime(); }); // turun: riwayat terbaru di atas

    var totalKebutuhanAkanDatang = akanDatang.reduce(function (sum, d) { return sum + d.jumlah; }, 0);

    renderDetailObatCariObat({
      obat: obat,
      stok: stokSaatIni,
      akanDatang: akanDatang,
      sudahLewat: sudahLewat,
      totalKebutuhanAkanDatang: totalKebutuhanAkanDatang
    });
  }).catch(function (err) {
    setLoading('loadingCariObat', false);
    document.getElementById('ringkasanCariObat').innerText = 'Gagal memuat: ' + err.message;
  });
}

function renderDetailObatCariObat(res) {
  var ringkasanHtml = 'Stok saat ini: <strong>' + res.stok + '</strong>';
  if (res.akanDatang.length > 0) {
    ringkasanHtml += ' &middot; Pemakaian terdekat: <strong>' + res.akanDatang[0].tanggal + '</strong> (butuh ' + res.akanDatang[0].jumlah + ')';
  } else {
    ringkasanHtml += ' &middot; Tidak ada jadwal pemakaian akan datang';
  }
  document.getElementById('ringkasanCariObat').innerHTML = ringkasanHtml;

  var html = '';

  if (res.akanDatang.length > 0) {
    html += '<div class="total-section"><h2>Jadwal Pemakaian Akan Datang (' + res.akanDatang.length + ')</h2>';
    html += '<div class="total-item" style="font-weight:700;"><span>Total kebutuhan (akan datang)</span><span>' + res.totalKebutuhanAkanDatang + '</span></div>';
    html += '</div>';

    html += '<div style="margin-top:12px;">';
    res.akanDatang.forEach(function (item, i) {
      var label = (i === 0) ? '<span style="font-size:11px; font-weight:700; color:var(--accent-dim); text-transform:uppercase; letter-spacing:0.3px;">Terdekat</span>' : '';
      html += '<div class="card">' +
        '<div class="nama" style="display:flex; justify-content:space-between; align-items:center;">' +
        '<span>' + escapeHtml(item.nama) + '</span>' + label + '</div>' +
        '<div style="font-size:12px; color:var(--muted); margin-bottom:4px;">Siklus ' + escapeHtml(item.siklus) + (item.tentatif ? ' &middot; proyeksi tertunda' : '') + '</div>' +
        '<div class="obat-item"><span>' + item.tanggal + '</span><span class="obat-jumlah">' + item.jumlah + '</span></div></div>';
    });
    html += '</div>';
  } else {
    html += '<div class="empty"><i class="ti ti-folder" aria-hidden="true"></i>Tidak ada jadwal pemakaian akan datang untuk obat ini.</div>';
  }

  if (res.sudahLewat.length > 0) {
    html += '<div class="total-section" style="margin-top:16px;"><h2>Riwayat Pemakaian (Sudah Lewat)</h2></div>';
    html += '<div style="margin-top:12px;">';
    res.sudahLewat.forEach(function (item) {
      html += '<div class="card"><div class="nama" style="font-size:14px;">' + escapeHtml(item.nama) +
        ' <span style="font-size:12px; color:var(--muted); font-weight:normal;">Siklus ' + escapeHtml(item.siklus) + '</span></div>' +
        '<div class="obat-item"><span>' + item.tanggal + '</span><span class="obat-jumlah">' + item.jumlah + '</span></div></div>';
    });
    html += '</div>';
  }

  document.getElementById('contentCariObat').innerHTML = html;
}

// =====================================================================
// TAB 7: DAFTARKAN PASIEN (FARMASI)
// =====================================================================
function muatDataUntukTambah() {
  sb.from('patients').select('nama').order('nama').then(function (res) {
    if (res.error) return;
    var dl = document.getElementById('patientDatalistTambah');
    dl.innerHTML = '';
    res.data.forEach(function (row) {
      var opt = document.createElement('option');
      opt.value = row.nama;
      dl.appendChild(opt);
    });
  });
  isiDatalistObat('daftarObatDatalistTambah');
  if (currentObatList.length === 0) {
    currentObatList = [{ obat: '', jumlah: '' }];
    renderObatTable(currentObatList);
  }
}

document.getElementById('tambahPatientSelect').addEventListener('change', function () {
  var nama = this.value.trim();
  var infoEl = document.getElementById('regimenInfo');
  infoEl.innerHTML = '';
  document.getElementById('tambahSiklusAkhir').value = '';
  if (!nama) return;

  Promise.all([
    sb.from('patients').select('interval_hari').ilike('nama', nama).maybeSingle(),
    loadAllSchedules()
  ]).then(function (results) {
    var patientRow = results[0].data;
    if (patientRow && patientRow.interval_hari) document.getElementById('tambahInterval').value = patientRow.interval_hari;

    var list = results[1];
    var mine = list.filter(function (s) { return s.nama.toLowerCase() === nama.toLowerCase(); });
    if (mine.length === 0) {
      infoEl.innerHTML = 'Belum ada histori kemo untuk pasien ini (pasien baru). Silakan isi obat secara manual di bawah.';
      document.getElementById('tambahSiklusAwal').value = '1';
      currentObatList = [{ obat: '', jumlah: '' }];
      renderObatTable(currentObatList);
      return;
    }
    mine.sort(function (a, b) { return b.dateObj.getTime() - a.dateObj.getTime(); });
    var last = mine[0];
    infoEl.innerHTML = 'Kemo terakhir: ' + last.tanggal + ' (Siklus ' + escapeHtml(last.siklus) + '). Regimen di bawah otomatis dipindahkan, tinggal atur tanggal & siklus lalu simpan.';
    var siklusNum = parseInt(last.siklus, 10);
    document.getElementById('tambahSiklusAwal').value = isNaN(siklusNum) ? '' : (siklusNum + 1);
    currentObatList = last.items.map(function (it) { return { obat: it.obat, jumlah: it.jumlah }; });
    if (currentObatList.length === 0) currentObatList = [{ obat: '', jumlah: '' }];
    renderObatTable(currentObatList);
  });
});

document.getElementById('tambahTanggal').addEventListener('change', function () {
  var nama = document.getElementById('tambahPatientSelect').value.trim();
  var warnDiv = document.getElementById('intervalWarning');
  warnDiv.style.display = 'none';
  warnDiv.innerText = '';
  if (!nama || !this.value) return;

  var tanggalBaruObj = new Date(this.value + 'T00:00:00');
  loadAllSchedules().then(function (list) {
    var mine = list.filter(function (s) { return s.nama.toLowerCase() === nama.toLowerCase(); });
    if (mine.length === 0) return;
    mine.sort(function (a, b) { return b.dateObj.getTime() - a.dateObj.getTime(); });
    var last = mine[0];
    var selisih = Math.round((tanggalBaruObj.getTime() - last.dateObj.getTime()) / 86400000);
    return sb.from('patients').select('interval_hari').ilike('nama', nama).maybeSingle().then(function (res) {
      var interval = res.data ? res.data.interval_hari : null;
      if (interval && selisih !== interval && selisih > 0) {
        warnDiv.innerText = 'Interval biasanya ' + interval + ' hari untuk pasien ini, tapi jadwal ini berselisih ' + selisih + ' hari dari kemo terakhir (' + last.tanggal + '). Cek kembali kalau ini tidak disengaja.';
        warnDiv.style.display = 'block';
      }
    });
  });
});

function tambahBarisObatKosong() {
  currentObatList.push({ obat: '', jumlah: '' });
  renderObatTable(currentObatList);
}
function hapusBarisObat(i) {
  currentObatList.splice(i, 1);
  renderObatTable(currentObatList);
}
function renderObatTable(list) {
  var html = '';
  list.forEach(function (item, i) {
    html += '<div class="obat-row">' +
      '<input list="daftarObatDatalistTambah" data-i="' + i + '" data-f="obat" placeholder="Nama obat" value="' + escapeHtml(item.obat || '') + '">' +
      '<input type="number" data-i="' + i + '" data-f="jumlah" placeholder="Jumlah" value="' + escapeHtml(item.jumlah != null ? String(item.jumlah) : '') + '">' +
      '<button type="button" onclick="hapusBarisObat(' + i + ')">×</button></div>';
  });
  document.getElementById('obatContainer').innerHTML = html;
  document.querySelectorAll('#obatContainer .obat-row input').forEach(function (inp) {
    inp.addEventListener('input', function () {
      var i = parseInt(this.getAttribute('data-i'), 10);
      var f = this.getAttribute('data-f');
      currentObatList[i][f] = this.value;
    });
  });
}

function submitTambahJadwal() {
  var nama = document.getElementById('tambahPatientSelect').value.trim();
  var isoTanggal = document.getElementById('tambahTanggal').value;
  var siklusAwal = document.getElementById('tambahSiklusAwal').value.trim() || '1';
  var siklusAkhir = document.getElementById('tambahSiklusAkhir').value.trim() || siklusAwal;
  var interval = parseInt(document.getElementById('tambahInterval').value, 10);
  var statusEl = document.getElementById('tambahStatus');
  statusEl.className = 'status-msg';
  statusEl.textContent = '';

  if (!nama || !isoTanggal) { statusEl.className = 'status-msg error'; statusEl.textContent = 'Nama pasien dan tanggal wajib diisi.'; return; }
  var obatValid = currentObatList.filter(function (o) { return (o.obat || '').toString().trim() !== ''; });
  if (obatValid.length === 0) { statusEl.className = 'status-msg error'; statusEl.textContent = 'Isi minimal satu obat terlebih dahulu.'; return; }

  var siklusAwalNum = parseInt(siklusAwal, 10);
  var siklusAkhirNum = parseInt(siklusAkhir, 10);
  var totalSiklus = (!isNaN(siklusAwalNum) && !isNaN(siklusAkhirNum)) ? (siklusAkhirNum - siklusAwalNum + 1) : 1;
  if (totalSiklus > 1 && (!interval || interval < 1)) {
    statusEl.className = 'status-msg error'; statusEl.textContent = 'Interval (hari) wajib diisi untuk membuat lebih dari 1 siklus sekaligus.'; return;
  }

  if (!konfirmasiSiklusLampau(new Date(isoTanggal + 'T00:00:00'), totalSiklus, interval)) return;

  document.getElementById('tambahSubmitBtn').disabled = true;
  statusEl.textContent = 'Menyimpan...';

  var tanggalAwalObj = new Date(isoTanggal + 'T00:00:00');

  sb.from('patients').select('id').ilike('nama', nama).maybeSingle().then(function (res) {
    if (res.data) return res.data.id;
    return sb.from('patients').insert({ nama: nama, interval_hari: interval || null }).select('id').single().then(function (r) {
      if (r.error) throw r.error;
      return r.data.id;
    });
  }).then(function (patientId) {
    if (interval) sb.from('patients').update({ interval_hari: interval }).eq('id', patientId).then(function () {});
    return simpanBeberapaSiklusJadwal(patientId, tanggalAwalObj, siklusAwal, siklusAkhir, interval, obatValid);
  }).then(function (jumlahSiklusDibuat) {
    document.getElementById('tambahSubmitBtn').disabled = false;
    statusEl.className = 'status-msg ok';
    statusEl.textContent = 'Berhasil! ' + jumlahSiklusDibuat + ' siklus tersimpan.';
    catatLogJadwal('jadwal_ditambah', nama + ' (Siklus ' + siklusAwal + (siklusAkhir !== siklusAwal ? '-' + siklusAkhir : '') + ') mulai ' + isoTanggal);
    invalidateCacheAndReload();
    document.getElementById('tambahSiklusAkhir').value = '';
  }).catch(function (err) {
    document.getElementById('tambahSubmitBtn').disabled = false;
    statusEl.className = 'status-msg error';
    statusEl.textContent = 'Gagal: ' + err.message;
  });
}

// =====================================================================
// TAMBAHAN: muat map lookup stok begitu halaman selesai diparse, supaya
// hint stok di baris Update Stok / Input Pemakaian sudah siap dipakai
// tanpa jeda saat pertama kali tab "Kebutuhan Obat" dibuka.
// =====================================================================
muatStokLookupMap();


// =====================================================================
// TAB LOG AKTIVITAS (FARMASI)
// Membaca tabel activity_log (diisi oleh catatLogJadwal). Tanggal difilter
// di server; jenis aksi + kata kunci difilter di browser dari data yang
// sudah termuat, jadi mengetik di kolom cari langsung memperbarui daftar.
// =====================================================================
var LOG_LIMIT = 1000;
var logDataTerakhir = [];
var logSudahInit = false;

var LABEL_AKSI_LOG = {
  jadwal_selesai:      { teks: 'Ditandai Sudah Kemo',  warna: 'var(--success)' },
  jadwal_batal_selesai:{ teks: 'Batal Sudah Kemo',     warna: 'var(--muted)' },
  jadwal_tunda:        { teks: 'Ditunda',              warna: 'var(--danger)' },
  jadwal_batal_tunda:  { teks: 'Batal Tunda',          warna: 'var(--muted)' },
  jadwal_dihentikan:   { teks: 'Dihentikan',           warna: 'var(--danger)' },
  jadwal_diaktifkan:   { teks: 'Diaktifkan Kembali',   warna: 'var(--success)' },
  jadwal_diubah:       { teks: 'Tanggal Diubah',       warna: 'var(--accent-dim)' },
  jadwal_ditambah:     { teks: 'Jadwal Ditambah',      warna: 'var(--success)' },
  jadwal_dihapus:      { teks: 'Jadwal Dihapus',       warna: 'var(--danger)' },
  stok_update:         { teks: 'Update Stok',          warna: 'var(--accent-dim)' },
  stok_pemakaian:      { teks: 'Pemakaian Obat',       warna: 'var(--accent-dim)' }
};
function infoAksiLog(kode) {
  if (LABEL_AKSI_LOG[kode]) return LABEL_AKSI_LOG[kode];
  var teks = String(kode || '-').replace(/_/g, ' ');
  return { teks: teks.charAt(0).toUpperCase() + teks.slice(1), warna: 'var(--muted)' };
}

function inisialisasiLog() {
  if (!logSudahInit) {
    logSudahInit = true;
    logRentangCepat(6);
    document.getElementById('logMulai').addEventListener('change', muatLog);
    document.getElementById('logAkhir').addEventListener('change', muatLog);
    document.getElementById('logFilterAksi').addEventListener('change', renderLog);
    document.getElementById('logCari').addEventListener('input', renderLog);
    return;
  }
  muatLog(); // selalu ambil data terbaru saat tab dibuka lagi
}

function logRentangCepat(jumlahHariMundur) {
  var akhir = new Date();
  var mulai = new Date();
  mulai.setDate(mulai.getDate() - jumlahHariMundur);
  document.getElementById('logMulai').value = toIsoDate(mulai);
  document.getElementById('logAkhir').value = toIsoDate(akhir);
  muatLog();
}

function muatLog() {
  var mulaiIso = document.getElementById('logMulai').value;
  var akhirIso = document.getElementById('logAkhir').value;
  if (!mulaiIso || !akhirIso) return;
  if (mulaiIso > akhirIso) {
    document.getElementById('logRingkasan').textContent = '';
    document.getElementById('logContainer').innerHTML = '<div class="empty"><i class="ti ti-calendar-off" aria-hidden="true"></i>Tanggal "Dari" tidak boleh lebih besar dari "Sampai".</div>';
    return;
  }

  // 'T00:00:00' tanpa zona = waktu lokal perangkat -> diubah ke UTC agar cocok dengan kolom timestamptz
  var awal = new Date(mulaiIso + 'T00:00:00').toISOString();
  var akhir = new Date(akhirIso + 'T23:59:59.999').toISOString();

  setLoading('loadingLog', true, 'list');
  document.getElementById('logContainer').innerHTML = '';
  document.getElementById('logRingkasan').textContent = '';

  sb.from('activity_log').select('*')
    .gte('waktu', awal).lte('waktu', akhir)
    .order('waktu', { ascending: false }).limit(LOG_LIMIT)
    .then(function (res) {
      setLoading('loadingLog', false);
      if (res.error) throw res.error;
      logDataTerakhir = res.data || [];
      isiPilihanAksiLog();
      renderLog();
    }).catch(function (err) {
      setLoading('loadingLog', false);
      document.getElementById('logContainer').innerHTML = '<div class="empty"><i class="ti ti-alert-triangle" aria-hidden="true"></i>Gagal memuat log: ' + escapeHtml(err.message || String(err)) + '</div>';
    });
}

// Isi dropdown "Jenis Aksi" dari aksi yang benar-benar ada di data (nilai terpilih dipertahankan)
function isiPilihanAksiLog() {
  var sel = document.getElementById('logFilterAksi');
  var terpilih = sel.value;
  var ada = {};
  logDataTerakhir.forEach(function (r) { if (r.aksi) ada[r.aksi] = true; });
  var kodeList = Object.keys(ada).sort(function (a, b) { return infoAksiLog(a).teks.localeCompare(infoAksiLog(b).teks); });
  var html = '<option value="">Semua aksi</option>';
  kodeList.forEach(function (k) {
    html += '<option value="' + escapeHtml(k) + '">' + escapeHtml(infoAksiLog(k).teks) + '</option>';
  });
  sel.innerHTML = html;
  sel.value = ada[terpilih] ? terpilih : '';
}

function renderLog() {
  var aksi = document.getElementById('logFilterAksi').value;
  var kata = document.getElementById('logCari').value.trim().toLowerCase();

  var tampil = logDataTerakhir.filter(function (r) {
    if (aksi && r.aksi !== aksi) return false;
    if (kata) {
      var gabung = ((r.user_email || '') + ' ' + (r.detail || '') + ' ' + infoAksiLog(r.aksi).teks).toLowerCase();
      if (gabung.indexOf(kata) === -1) return false;
    }
    return true;
  });

  var ringkas = tampil.length + ' aktivitas';
  if (tampil.length !== logDataTerakhir.length) ringkas += ' (dari ' + logDataTerakhir.length + ' pada rentang ini)';
  if (logDataTerakhir.length >= LOG_LIMIT) ringkas += ' · hanya ' + LOG_LIMIT + ' terbaru yang ditampilkan, persempit rentang tanggal untuk melihat yang lebih lama';
  document.getElementById('logRingkasan').textContent = ringkas;

  if (tampil.length === 0) {
    document.getElementById('logContainer').innerHTML = '<div class="empty"><i class="ti ti-history" aria-hidden="true"></i>Tidak ada aktivitas yang cocok.</div>';
    return;
  }

  var html = '';
  var hariSebelumnya = '';
  tampil.forEach(function (r) {
    var d = new Date(r.waktu);
    var hariIso = toIsoDate(d);
    if (hariIso !== hariSebelumnya) {
      html += '<div class="log-hari">' + formatTampilan(d) + '</div>';
      hariSebelumnya = hariIso;
    }
    var info = infoAksiLog(r.aksi);
    html += '<div class="log-item" style="border-left-color:' + info.warna + ';">' +
      '<div class="log-waktu">' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + '</div>' +
      '<div class="log-isi">' +
        '<div class="log-aksi" style="color:' + info.warna + ';">' + escapeHtml(info.teks) + '</div>' +
        (r.detail ? '<div class="log-detail">' + escapeHtml(r.detail) + '</div>' : '') +
        '<div class="log-user"><i class="ti ti-user" aria-hidden="true"></i> ' + escapeHtml(r.user_email || 'tidak diketahui') + '</div>' +
      '</div></div>';
  });
  document.getElementById('logContainer').innerHTML = html;
}
