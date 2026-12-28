import { db } from "./firebase-config.js";
import {
  collection, query, where, getDocs, doc, updateDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  escapeHtml, formatWaktuID, getExportListChronological
} from "./ui-utils.js";
import { formatTargetUsulanText } from "./layanan-forms.js";

let cachedAnggotaTpk = null;

// Muat seluruh akun TPK aktif, urut sesuai urutan protokoler (1 = Ketua TPK, dst.)
export async function loadAnggotaTpk(forceReload = false) {
  if (!forceReload && Array.isArray(cachedAnggotaTpk)) return cachedAnggotaTpk;
  try {
    const q = query(collection(db, "users"), where("role", "==", "tpk"));
    const snap = await getDocs(q);
    cachedAnggotaTpk = snap.docs
      .map((d) => ({ uid: d.id, ...d.data() }))
      .filter((u) => u.aktif !== false)
      .sort((a, b) => {
        const ua = Number(a.urutan_tpk || 99);
        const ub = Number(b.urutan_tpk || 99);
        if (ua !== ub) return ua - ub;
        return (a.nama || "").localeCompare(b.nama || "");
      });
  } catch (err) {
    console.error("Gagal memuat daftar anggota TPK:", err);
    cachedAnggotaTpk = [];
  }
  return cachedAnggotaTpk;
}

export function clearAnggotaTpkCache() {
  cachedAnggotaTpk = null;
}

export function getKeputusanBadgeClass(keputusan) {
  if (keputusan === "Setuju") return "bg-emerald-100 text-emerald-800 border border-emerald-200";
  if (keputusan === "Tunda") return "bg-amber-100 text-amber-800 border border-amber-200";
  if (keputusan === "Tolak") return "bg-rose-100 text-rose-800 border border-rose-200";
  return "bg-slate-100 text-slate-500 border border-slate-200";
}

export function getRekomendasiBadgeClass(rekom) {
  if (rekom === "Dapat Dipertimbangkan") return "bg-emerald-100 text-emerald-800 border border-emerald-200";
  if (rekom === "Perlu Pertimbangan Khusus") return "bg-amber-100 text-amber-800 border border-amber-200";
  if (rekom === "Tidak Dapat Dipertimbangkan") return "bg-rose-100 text-rose-800 border border-rose-200";
  return "bg-slate-100 text-slate-600 border border-slate-200";
}

export function formatRencanaPenempatanText(usulan, getUnorPendek) {
  const rp = usulan?.rencana_penempatan;
  if (!rp || !rp.mode) return "";
  if (rp.mode === "tetap") return "Tetap di Unit Kerja Asal";
  if (rp.mode === "sesuai_usulan") return "Sesuai Tujuan Usulan";

  const unorLabel = getUnorPendek ? getUnorPendek(rp.unor_induk) : (rp.unor_induk || "-");
  const isSub = rp.jenis_unit_kerja && String(rp.jenis_unit_kerja).trim().toLowerCase() !== "unor induk";
  const tujuan = isSub && rp.nama_unit_kerja
    ? `${rp.nama_unit_kerja} — ${unorLabel}`
    : unorLabel;
  const isModeAlih = usulan?.kode_layanan === "mutasi_unor" || usulan?.kode_layanan === "kelas_pelaksana";
  const prefix = isModeAlih ? "Dialihkan" : "Pindah";
  return `${prefix}: ${tujuan}`;
}

export function formatRencanaPenempatanHtml(usulan, getUnorPendek) {
  const rp = usulan?.rencana_penempatan;
  if (!rp || !rp.mode) return "";

  if (rp.mode === "tetap") {
    return `
      <p class="text-[10px] text-slate-500 mt-1.5 leading-snug">
        <i class="fa-solid fa-location-dot mr-1 text-slate-400"></i>Penempatan: <span class="font-semibold text-slate-700">Tetap</span>
      </p>
    `;
  }

  if (rp.mode === "sesuai_usulan") {
    return `
      <p class="text-[10px] text-emerald-700 mt-1.5 leading-snug">
        <i class="fa-solid fa-circle-check mr-1 text-emerald-600"></i>Penempatan: <span class="font-semibold">Sesuai Tujuan Usulan</span>
      </p>
    `;
  }

  const unorLabel = getUnorPendek ? getUnorPendek(rp.unor_induk) : (rp.unor_induk || "-");
  const isSub = rp.jenis_unit_kerja && String(rp.jenis_unit_kerja).trim().toLowerCase() !== "unor induk";
  const tujuan = isSub && rp.nama_unit_kerja
    ? `${rp.nama_unit_kerja} — ${unorLabel}`
    : unorLabel;
  const isModeAlih = usulan?.kode_layanan === "mutasi_unor" || usulan?.kode_layanan === "kelas_pelaksana";
  const judul = isModeAlih ? "Dialihkan ke:" : "Rencana Pindah:";

  return `
    <div class="mt-1.5 px-2 py-1 rounded-lg bg-amber-50 border border-amber-200 text-[10px] leading-snug">
      <span class="font-bold text-amber-800 block"><i class="fa-solid fa-route mr-1"></i>${judul}</span>
      <span class="font-semibold text-slate-800" title="${escapeHtml(rp.unor_induk || "")}">${escapeHtml(tujuan)}</span>
    </div>
  `;
}

// Gabungkan daftar anggota TPK aktif + data suara yang tersimpan di usulan.penilaian_tpk
export function summarizePenilaianTpk(usulan, anggotaList = []) {
  const mapSuara = (usulan?.penilaian_tpk && typeof usulan.penilaian_tpk === "object")
    ? usulan.penilaian_tpk
    : {};

  const items = [];
  const seenUid = new Set();

  // 1. Seluruh anggota TPK aktif (yang belum menilai muncul sebagai "Belum Menilai")
  anggotaList.forEach((a) => {
    seenUid.add(a.uid);
    const suara = mapSuara[a.uid];
    items.push({
      uid: a.uid,
      nama: suara?.nama || a.nama || "-",
      jabatan_tpk: suara?.jabatan_tpk || a.jabatan_tpk || "Anggota TPK",
      urutan_tpk: Number(a.urutan_tpk || suara?.urutan_tpk || 99),
      is_ketua_tpk: Boolean(a.is_ketua_tpk),
      keputusan: suara?.keputusan || "Belum Menilai",
      alasan: suara?.alasan || "",
      updated_at: suara?.updated_at || ""
    });
  });

  // 2. Anggota historis yang pernah menilai tetapi akunnya sudah nonaktif/berubah
  Object.entries(mapSuara).forEach(([uid, suara]) => {
    if (seenUid.has(uid) || !suara) return;
    items.push({
      uid,
      nama: suara.nama || "-",
      jabatan_tpk: suara.jabatan_tpk || "Anggota TPK",
      urutan_tpk: Number(suara.urutan_tpk || 99),
      is_ketua_tpk: Boolean(suara.is_ketua_tpk),
      keputusan: suara.keputusan || "Belum Menilai",
      alasan: suara.alasan || "",
      updated_at: suara.updated_at || ""
    });
  });

  items.sort((a, b) => a.urutan_tpk - b.urutan_tpk || a.nama.localeCompare(b.nama));

  const setuju = items.filter((x) => x.keputusan === "Setuju").length;
  const tunda = items.filter((x) => x.keputusan === "Tunda").length;
  const tolak = items.filter((x) => x.keputusan === "Tolak").length;
  const belum = items.filter((x) => x.keputusan === "Belum Menilai").length;
  const sudah = setuju + tunda + tolak;

  return {
    items,
    total: items.length,
    sudah,
    belum,
    setuju,
    tunda,
    tolak
  };
}

// Render panel Musyawarah TPK (dipakai di Modal Verifikator maupun Modal TPK)
export function buildMusyawarahTpkHtml(usulan, anggotaList = [], currentUid = "") {
  const sum = summarizePenilaianTpk(usulan, anggotaList);
  if (sum.items.length === 0) {
    return `<p class="text-xs text-slate-400 italic py-3 text-center">Belum ada akun anggota Tim Penilai Kinerja (TPK) yang terdaftar.</p>`;
  }

  return `
    <div class="space-y-2">
      ${sum.items.map((item) => {
        const isMe = currentUid && item.uid === currentUid;
        const badgeCls = getKeputusanBadgeClass(item.keputusan);
        const tgl = item.updated_at ? formatWaktuID(item.updated_at) : "";
        return `
          <div class="p-3 rounded-xl border ${isMe ? "border-indigo-300 bg-indigo-50/40" : "border-slate-200 bg-white"} text-xs space-y-1">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div class="min-w-0">
                <p class="font-bold text-slate-800 leading-snug">
                  ${escapeHtml(item.jabatan_tpk)}
                  ${item.is_ketua_tpk ? `<span class="ml-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-extrabold">★ Ketua</span>` : ""}
                  ${isMe ? `<span class="ml-1 px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-bold">Anda</span>` : ""}
                </p>
                <p class="text-[11px] text-slate-500">${escapeHtml(item.nama)}</p>
              </div>
              <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${badgeCls}">
                ${escapeHtml(item.keputusan)}
              </span>
            </div>
            ${item.alasan
              ? `<p class="text-slate-700 whitespace-pre-line leading-snug pt-1 border-t border-slate-100">${escapeHtml(item.alasan)}</p>`
              : (item.keputusan !== "Belum Menilai"
                  ? `<p class="text-[11px] text-slate-400 italic pt-0.5">Tanpa catatan tambahan.</p>`
                  : "")
            }
            ${tgl ? `<p class="text-[10px] text-slate-400"><i class="fa-regular fa-clock mr-1"></i>${tgl}</p>` : ""}
          </div>
        `;
      }).join("")}
    </div>
  `;
}

// Kunci atau buka kunci penilaian TPK pada 1 dokumen usulan (reguler maupun rahasia)
export async function toggleKunciSidangTpk(usulanId, targetLock, actorLabel, collectionName = "usulan") {
  await updateDoc(doc(db, collectionName, usulanId), {
    tpk_terkunci: Boolean(targetLock),
    tpk_dikunci_oleh: targetLock ? actorLabel : "",
    tpk_dikunci_at: targetLock ? serverTimestamp() : null,
    updated_at: serverTimestamp()
  });
}

// Ekspor Risalah / Rekap Hasil Sidang TPK ke Excel (.xlsx)
export function exportRisalahTpkExcel({ list, layanan, jadwal, anggotaList, getUnorPendek }) {
  const ordered = getExportListChronological(list);
  const kt = layanan.kolom_target || {};
  const rows = ordered.map((u, idx) => {
  const sp = u.snapshot_profil || {};
  const ds = u.data_spesifik || {};
  const sum = summarizePenilaianTpk(u, anggotaList);

  const targetDisplay = formatTargetUsulanText(u, layanan, getUnorPendek);

  const row = {
      No: idx + 1,
      NIP: u.nip,
      Nama: u.nama,
      SKPD: getUnorPendek ? getUnorPendek(u.unor_induk) : (u.unor_induk || "-"),
      "Jabatan Saat Ini": sp.nama_jabatan ? `${sp.nama_jabatan}${sp.jenjang_jf ? ` (${sp.jenjang_jf})` : ""}` : "-",
      [kt.header || "Tujuan"]: targetDisplay,
      "Jenis Usulan": ds[kt.sub_field] || "-",
      ...(u.is_rahasia
        ? { Jalur: `Rahasia (${u.sumber_instruksi || "Arahan Pimpinan"})` }
        : (layanan.kode === "mutasi_unor" ? { Jalur: "Reguler" } : {})),
      ...(layanan.perlu_rencana_penempatan
        ? { "Rencana Penempatan": formatRencanaPenempatanText(u, getUnorPendek) || "Belum Ditentukan" }
        : {}),
      "Rekomendasi BKPSDM": u.rekomendasi_verifikator_tpk || "-",
      "Catatan Pertimbangan BKPSDM": u.catatan_pertimbangan_tpk || "-",
      "Ringkasan Suara": `Setuju: ${sum.setuju}, Tunda: ${sum.tunda}, Tolak: ${sum.tolak}, Belum: ${sum.belum}`,
      "Status Sidang": u.tpk_terkunci ? "Terkunci" : "Terbuka"
    };

    sum.items.forEach((item, i) => {
      const colName = `${i + 1}. ${item.jabatan_tpk}`;
      row[colName] = item.alasan ? `${item.keputusan} — ${item.alasan}` : item.keputusan;
    });

    return row;
  });

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Risalah Sidang TPK");
  XLSX.writeFile(wb, `Risalah_TPK_${layanan.kode.toUpperCase()}_${jadwal.replace(/\s+/g, "_")}.xlsx`);
}

// Ekspor Risalah / Rekap Hasil Sidang TPK ke PDF Lanskap
export function exportRisalahTpkPdf({ list, layanan, jadwal, anggotaList, getUnorPendek }) {
  const ordered = getExportListChronological(list);
  const kt = layanan.kolom_target || {};
  const { jsPDF } = window.jspdf;
  const docPdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  docPdf.setFontSize(13);
  docPdf.text(`RISALAH PERTIMBANGAN TIM PENILAI KINERJA — ${layanan.nama.toUpperCase()}`, 14, 15);
  docPdf.setFontSize(9);
  docPdf.text(`Jadwal: ${jadwal}  |  Pemerintah Kabupaten Balangan  |  Dicetak: ${formatWaktuID(new Date())}`, 14, 21);

  const body = ordered.map((u, i) => {
    const sp = u.snapshot_profil || {};
    const ds = u.data_spesifik || {};
    const sum = summarizePenilaianTpk(u, anggotaList);
    const unorLabel = getUnorPendek ? getUnorPendek(u.unor_induk) : (u.unor_induk || "-");

    const pertimbanganBkpsdm = [
      u.is_rahasia ? `[RAHASIA — ${u.sumber_instruksi || "Arahan Pimpinan"}]` : "",
      u.rekomendasi_verifikator_tpk ? `[${u.rekomendasi_verifikator_tpk}]` : "",
      u.catatan_pertimbangan_tpk || "-"
    ].filter(Boolean).join("\n");

    const rincianSuara = sum.items.map((item) => {
      const prefix = `${item.jabatan_tpk}: ${item.keputusan}`;
      return item.alasan ? `${prefix} (${item.alasan})` : prefix;
    }).join("\n");

    const ringkasan = `Setuju: ${sum.setuju}\nTunda: ${sum.tunda}\nTolak: ${sum.tolak}\nBelum: ${sum.belum}\n(${u.tpk_terkunci ? "Terkunci" : "Terbuka"})`;

    const targetDisplay = formatTargetUsulanText(u, layanan, getUnorPendek);
    const rpTxt = layanan.perlu_rencana_penempatan ? formatRencanaPenempatanText(u, getUnorPendek) : "";

    return [
      i + 1,
      `${u.nama}\n${u.nip}\n${sp.nama_jabatan || "-"}${sp.jenjang_jf ? ` (${sp.jenjang_jf})` : ""}\n${unorLabel}`,
      `${targetDisplay}\n(${ds[kt.sub_field] || "-"})${rpTxt ? `\n[${rpTxt}]` : ""}`,
      pertimbanganBkpsdm,
      rincianSuara || "-",
      ringkasan
    ];
  });

  docPdf.autoTable({
    startY: 25,
    head: [["No", "Pegawai & SKPD", kt.header || "Tujuan", "Pertimbangan BKPSDM", "Keputusan & Alasan Anggota TPK", "Ringkasan"]],
    body,
    styles: { fontSize: 7.5, cellPadding: 2.2, overflow: "linebreak", valign: "top" },
    headStyles: { fillColor: [19, 47, 91] },
    columnStyles: {
      0: { cellWidth: 10, halign: "center" },
      4: { cellWidth: 85 },
      5: { cellWidth: 26 }
    }
  });

  docPdf.save(`Risalah_TPK_${layanan.kode.toUpperCase()}_${jadwal.replace(/\s+/g, "_")}.pdf`);
}