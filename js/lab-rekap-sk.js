import { db } from "./firebase-config.js";
import {
  collection, doc, setDoc, updateDoc, getDocs, query, where, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const LINK_COL = "Link File SK";
const COLLECTION_LAB_SK = "rekap_sk_kp";

export function slugifyUnor(unor = "") {
  return String(unor || "umum")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80) || "umum";
}

function normalizeText(v) {
  return String(v ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Membaca file Excel nominatif SIASN (termasuk header bertingkat & baris nomor kolom)
 * lalu mengelompokkan baris valid ber-NIP 18 digit berdasarkan UNIT ORGANISASI INDUK.
 */
export async function parseNominatifSiasnExcel(file) {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array" });
  const firstSheet = wb.Sheets[wb.SheetNames[0]];
  const matrix = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: "" });

  const headerIdx = matrix.findIndex((row) => {
    const upper = row.map((c) => normalizeText(c).toUpperCase());
    return upper.includes("NIP") && upper.includes("NAMA");
  });

  if (headerIdx === -1) {
    throw new Error("Header 'NIP' dan 'NAMA' tidak ditemukan pada file Excel.");
  }

  const hMain = matrix[headerIdx] || [];
  const hSub = matrix[headerIdx + 1] || [];
  const hNum = matrix[headerIdx + 2] || [];

  const hasNumRow =
    hNum.length > 0 &&
    hNum.filter((v) => normalizeText(v) !== "").length >= 3 &&
    hNum.every((v) => normalizeText(v) === "" || /^\d+$/.test(normalizeText(v)));

  const startDataIdx = headerIdx + (hasNumRow ? 3 : 2);

  let groupTitle = "";
  const headers = hMain.map((val, idx) => {
    const main = normalizeText(val);
    const sub = normalizeText(hSub[idx]);
    if (main && sub) {
      groupTitle = main;
      return `${main} - ${sub}`;
    }
    if (main && !sub && idx + 1 < hSub.length && normalizeText(hSub[idx + 1])) {
      groupTitle = main;
      return `${main} - Kolom ${idx + 1}`;
    }
    if (!main && sub && groupTitle) {
      return `${groupTitle} - ${sub}`;
    }
    if (!main) groupTitle = "";
    return main || sub || `COL_${idx + 1}`;
  });

  const nipIdx = headers.findIndex((h) => h.toUpperCase() === "NIP");
  const unorIndukIdx = headers.findIndex((h) => h.toUpperCase().includes("UNIT ORGANISASI INDUK"));

  const mapByUnor = new Map();
  let totalValid = 0;

  for (let r = startDataIdx; r < matrix.length; r++) {
    const row = matrix[r] || [];
    const nip = nipIdx >= 0 ? String(row[nipIdx] || "").replace(/\D/g, "").trim() : "";
    if (nip.length !== 18) continue;

    const record = {};
    headers.forEach((colName, cIdx) => {
      if (!colName || colName.startsWith("COL_")) return;
      record[colName] = normalizeText(row[cIdx]);
    });
    record["NIP"] = nip;
    record[LINK_COL] = normalizeText(record[LINK_COL] || "");

    const unorInduk =
      unorIndukIdx >= 0 && normalizeText(row[unorIndukIdx])
        ? normalizeText(row[unorIndukIdx])
        : "TANPA UNIT ORGANISASI INDUK";

    if (!mapByUnor.has(unorInduk)) mapByUnor.set(unorInduk, []);
    mapByUnor.get(unorInduk).push(record);
    totalValid++;
  }

  return { mapByUnor, totalValid };
}

/**
 * Menyimpan hasil pemecahan per UNIT ORGANISASI INDUK ke koleksi Lab Firestore.
 */
export async function simpanRekapSkLabPerUnor({ periode, mapByUnor, actor }) {
  const entries = Array.from(mapByUnor.entries());
  for (const [unorInduk, rows] of entries) {
    const docId = `${slugifyUnor(periode)}__${slugifyUnor(unorInduk)}`;
    await setDoc(doc(db, COLLECTION_LAB_SK, docId), {
      periode,
      unor_induk: unorInduk,              // <-- TAMBAHKAN BARIS INI
      unit_organisasi_induk: unorInduk,
      unor_slug: slugifyUnor(unorInduk),
      jumlah_pegawai: rows.length,
      rows,
      updated_by: actor || "superadmin",
      updated_at: serverTimestamp()
    }, { merge: true });
  }
}

/**
 * Memuat rekap SK Lab untuk satu UNIT ORGANISASI INDUK dan periode.
 */
export async function muatRekapSkLabUnit(unorInduk, periode) {
  const q = query(
    collection(db, COLLECTION_LAB_SK),
    where("unor_induk", "==", unorInduk),
    where("periode", "==", periode)
  );
  const snap = await getDocs(q);
  if (snap.empty) return { docId: `${slugifyUnor(periode)}__${slugifyUnor(unorInduk)}`, rows: [] };
  const first = snap.docs[0];
  return { docId: first.id, rows: Array.isArray(first.data().rows) ? first.data().rows : [] };
}

/**
 * Memperbarui baris rows (termasuk Link File SK) pada dokumen Lab unit.
 */
export async function simpanLinkSkLabUnit(docId, rows, actor) {
  await updateDoc(doc(db, COLLECTION_LAB_SK, docId), {
    rows,
    updated_by: actor || "pengelola",
    updated_at: serverTimestamp()
  });
}

/**
 * Mengunduh file .xlsx untuk Bendahara dengan "Link File SK" di kolom paling kanan (ujung).
 */
export function unduhRekapSkBendaharaXlsx(unorInduk, rows, periode) {
  if (!Array.isArray(rows) || rows.length === 0) return;

  const baseCols = [];
  rows.forEach((row) => {
    Object.keys(row).forEach((k) => {
      if (k !== LINK_COL && !baseCols.includes(k)) {
        baseCols.push(k);
      }
    });
  });

  const finalHeaders = [...baseCols, LINK_COL];
  const sheetRows = rows.map((row) => {
    const out = {};
    baseCols.forEach((c) => { out[c] = row[c] ?? ""; });
    out[LINK_COL] = normalizeText(row[LINK_COL] || "");
    return out;
  });

  const ws = XLSX.utils.json_to_sheet(sheetRows, { header: finalHeaders });
  const linkIdx = finalHeaders.indexOf(LINK_COL);

  if (linkIdx >= 0) {
    rows.forEach((row, rIdx) => {
      const url = normalizeText(row[LINK_COL] || "");
      if (/^https?:\/\//i.test(url)) {
        const ref = XLSX.utils.encode_cell({ r: rIdx + 1, c: linkIdx });
        ws[ref] = { t: "s", v: url, l: { Target: url, Tooltip: "Buka File SK" } };
      }
    });
  }

  ws["!cols"] = finalHeaders.map((h) => ({
    wch: h === LINK_COL ? 48 : Math.max(h.length + 4, 15)
  }));

  const wb = XLSX.utils.book_new();
  const sheetName = String(unorInduk || "Rekap SK").replace(/[\\/?*[\]:]/g, "").slice(0, 31);
  XLSX.utils.book_append_sheet(wb, ws, sheetName);

  const safeUnor = slugifyUnor(unorInduk) || "skpd";
  const safePer = slugifyUnor(periode) || "kp";
  XLSX.writeFile(wb, `Rekap_SK_Bendahara_${safeUnor}_${safePer}.xlsx`);
}