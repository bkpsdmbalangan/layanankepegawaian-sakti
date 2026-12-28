import { db } from "./firebase-config.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { parseWitaDate, formatWaktuID } from "./ui-utils.js";

const cacheJadwal = new Map();
const cacheBatasLokal = new Map();

export function getJadwalDocId(layanan) {
  if (!layanan) return "kp_periode";
  return layanan.jadwal_doc || (layanan.kode === "kp" ? "kp_periode" : `jadwal_${layanan.kode}`);
}

export function getDocIdBatasLokal(unor = "") {
  return `lokal_${String(unor).replace(/[^a-zA-Z0-9]/g, "_").toLowerCase()}`;
}

export function clearJadwalCache(docId = null) {
  if (docId) {
    cacheJadwal.delete(docId);
  } else {
    cacheJadwal.clear();
  }
}

export function clearBatasLokalCache(unor = null) {
  if (unor) {
    cacheBatasLokal.delete(unor);
  } else {
    cacheBatasLokal.clear();
  }
}

// Muat daftar jadwal (Periode KP / Kelompok Usulan) dengan cache hemat kuota Spark
export async function loadJadwalLayanan(layanan, forceRefresh = false) {
  const docId = getJadwalDocId(layanan);
  if (!forceRefresh && cacheJadwal.has(docId)) {
    return cacheJadwal.get(docId);
  }

  let daftar = [];
  try {
    const snap = await getDoc(doc(db, "settings", docId));
    if (snap.exists() && Array.isArray(snap.data().daftar)) {
      daftar = snap.data().daftar;
    }
  } catch (e) {
    console.warn(`Gagal memuat jadwal ${docId}:`, e);
  }

  const result = {
    docId,
    daftar,
    aktif: daftar.filter((item) => item.aktif)
  };
  cacheJadwal.set(docId, result);
  return result;
}

// Muat batas lokal SKPD (khusus layanan yang pakai_batas_lokal === true, seperti KP)
export async function loadBatasLokalSkpd(unorInduk, forceRefresh = false) {
  if (!unorInduk) return {};
  if (!forceRefresh && cacheBatasLokal.has(unorInduk)) {
    return cacheBatasLokal.get(unorInduk);
  }

  let map = {};
  try {
    const snap = await getDoc(doc(db, "settings", getDocIdBatasLokal(unorInduk)));
    if (snap.exists()) {
      map = snap.data().per_periode || {};
    }
  } catch (e) {
    console.warn("Gagal memuat batas lokal SKPD:", e);
  }

  cacheBatasLokal.set(unorInduk, map);
  return map;
}

// Format rentang tanggal singkat untuk tampilan dropdown: "15 Des – 31 Des 2026"
export function formatRentangSingkatWita(mulaiWita, selesaiWita) {
  const d1 = parseWitaDate(mulaiWita);
  const d2 = parseWitaDate(selesaiWita);
  if (!d1 && !d2) return "";

  const tz = "Asia/Makassar";
  const fmtPenuh = (d) => d.toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric", timeZone: tz });
  const fmtTanpaTahun = (d) => d.toLocaleDateString("id-ID", { day: "2-digit", month: "short", timeZone: tz });
  const getTahun = (d) => d.toLocaleDateString("id-ID", { year: "numeric", timeZone: tz });

  if (d1 && d2) {
    const samaTahun = getTahun(d1) === getTahun(d2);
    return `${samaTahun ? fmtTanpaTahun(d1) : fmtPenuh(d1)} – ${fmtPenuh(d2)}`;
  }
  if (d1) return `Mulai ${fmtPenuh(d1)}`;
  return `s.d. ${fmtPenuh(d2)}`;
}

// Format teks yang tampil pada <option> (value tetap item.nama agar aman jika jadwal diperpanjang)
export function formatLabelJadwal(item, tampilkanRentang = false) {
  const nama = item?.nama || "-";
  if (!tampilkanRentang) return nama;
  const rentang = formatRentangSingkatWita(item?.mulai_wita, item?.selesai_wita);
  return rentang ? `${nama} (${rentang})` : nama;
}

// Validasi apakah suatu jadwal sedang dibuka (global + opsional lokal SKPD)
export function cekStatusBukaJadwal(item, batasLokal = null, labelJadwal = "jadwal") {
  const nama = item?.nama || "-";
  const now = new Date();

  const gMulai = parseWitaDate(item?.mulai_wita);
  const gSelesai = parseWitaDate(item?.selesai_wita);
  if (gMulai && now < gMulai) {
    return { ok: false, pesan: `Masa pengusulan ${labelJadwal} ${nama} baru dibuka pada ${formatWaktuID(gMulai)}.` };
  }
  if (gSelesai && now > gSelesai) {
    return { ok: false, pesan: `Masa pengusulan ${labelJadwal} ${nama} telah ditutup pada ${formatWaktuID(gSelesai)}.` };
  }

  if (batasLokal) {
    const lMulai = parseWitaDate(batasLokal?.mulai_wita);
    const lSelesai = parseWitaDate(batasLokal?.selesai_wita);
    if (lMulai && now < lMulai) {
      return { ok: false, pesan: `Masa pengusulan lokal SKPD Anda untuk ${labelJadwal} ${nama} baru dibuka pada ${formatWaktuID(lMulai)}.` };
    }
    if (lSelesai && now > lSelesai) {
      return { ok: false, pesan: `Masa pengusulan lokal SKPD Anda untuk ${labelJadwal} ${nama} telah ditutup pada ${formatWaktuID(lSelesai)}.` };
    }
  }

  return { ok: true };
}

// Helper seragam cek status usulan masih aktif (belum Selesai & belum TMS)
export function isUsulanAktif(u) {
  if (!u) return false;
  const isTms = u.status_skpd === "TMS – Ditunda/Batal" || u.status_bkpsdm === "TMS – Ditunda/Batal";
  const isSelesai = u.status_bkpsdm === "Selesai – Terbit SK";
  return !isTms && !isSelesai;
}

// Cek bentrok layanan sendiri maupun layanan konflik silang (contoh: KP <-> Kenaikan Jenjang)
export function cekKonflikUsulan(usulanList = [], layanan) {
  if (!layanan) return { konflik: false };
  const kodeDicek = [layanan.kode, ...(layanan.konflik_dengan || [])];
  const bentrok = usulanList.find((u) => kodeDicek.includes(u.kode_layanan) && isUsulanAktif(u));

  if (!bentrok) return { konflik: false };
  return {
    konflik: true,
    samaLayanan: bentrok.kode_layanan === layanan.kode,
    usulan: bentrok
  };
}

// Helper cek hak akses Verifikator per layanan
export function canVervalLayanan(user, kodeLayanan) {
  if (!user) return false;
  if (user.role === "superadmin") return true;
  if (user.role !== "verifikator") return false;
  return Array.isArray(user.akses_layanan) && user.akses_layanan.includes(kodeLayanan);
}

export function isKoordinatorLayananUser(user, kodeLayanan) {
  if (!user) return false;
  if (user.role === "superadmin") return true;
  if (user.role !== "verifikator") return false;
  return Array.isArray(user.koordinator_layanan) && user.koordinator_layanan.includes(kodeLayanan);
}

export function hasAnyKoordinatorRole(user) {
  if (!user) return false;
  if (user.role === "superadmin") return true;
  return user.role === "verifikator" && Array.isArray(user.koordinator_layanan) && user.koordinator_layanan.length > 0;
}