import { db } from "./firebase-config.js";
import {
  collection, query, where, getDocs, doc, updateDoc, setDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  escapeHtml, formatWaktuID, formatTglSingkat, getExportListChronological
} from "./ui-utils.js";

// Pisahkan nama jabatan & jenjang tanpa duplikasi
export function splitJabatanJenjang(namaJab = "", jenjang = "") {
  const j = String(jenjang || "").trim();
  let n = String(namaJab || "").trim();
  if (n && j) {
    const escaped = j.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    n = n.replace(new RegExp(`\\s+${escaped}$`, "i"), "").trim();
  }
  return { namaJab: n, jenjang: j };
}

export function formatJabatanSkHtml(namaJab = "", jenjang = "", ak = "") {
  const { namaJab: n, jenjang: j } = splitJabatanJenjang(namaJab, jenjang);
  let main = `<span class="text-slate-400">-</span>`;
  if (n && j) {
    main = `${escapeHtml(n)} <strong class="font-bold text-[#132F5B]">${escapeHtml(j)}</strong>`;
  } else if (j) {
    main = `<strong class="font-bold text-[#132F5B]">${escapeHtml(j)}</strong>`;
  } else if (n) {
    main = escapeHtml(n);
  }

  const akClean = String(ak || "").trim();
  const akHtml = akClean
    ? `<p class="text-[11px] text-slate-500 mt-0.5">AK: <span class="font-semibold text-slate-700">${escapeHtml(akClean)}</span></p>`
    : "";

  return `<p class="leading-snug">${main}</p>${akHtml}`;
}

export function formatJabatanSkText(namaJab = "", jenjang = "", ak = "") {
  const { namaJab: n, jenjang: j } = splitJabatanJenjang(namaJab, jenjang);
  const main = [n, j].filter(Boolean).join(" ") || "-";
  const akClean = String(ak || "").trim();
  return akClean ? `${main}\nAK: ${akClean}` : main;
}

export function formatRupiah(val) {
  const digits = String(val ?? "").replace(/\D/g, "");
  if (!digits) return "-";
  return `Rp ${Number(digits).toLocaleString("id-ID")}`;
}

export function parseAngka(val) {
  const digits = String(val ?? "").replace(/\D/g, "");
  return digits ? Number(digits) : 0;
}

// Tentukan mode Rekap SK Manual: "jf" | "pelaksana" | "mutasi"
export function getSkMode(layanan) {
  if (layanan?.sk_mode) return layanan.sk_mode;
  return layanan?.sk_ubah_jabatan === false ? "mutasi" : "jf";
}

// Format Jabatan Pelaksana Baru + Badge Kelas (untuk Tabel & Kartu HP)
export function formatJabatanPelaksanaSkHtml(namaJab = "", kelas = "") {
  if (!namaJab && !kelas) return `<span class="text-slate-400 italic">-</span>`;
  return `
    <p class="font-bold text-slate-800 leading-snug">${escapeHtml(namaJab || "-")}</p>
    ${kelas ? `<span class="inline-block mt-0.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-[#132F5B] border border-indigo-200">${escapeHtml(kelas)}</span>` : ""}
  `;
}

export function formatJabatanPelaksanaSkText(namaJab = "", kelas = "") {
  if (!namaJab && !kelas) return "-";
  return namaJab ? (kelas ? `${namaJab} (${kelas})` : namaJab) : kelas;
}

// Ambil rincian SK yang efektif (data_sk -> rencana_penempatan [khusus Verifikator] -> tujuan -> asal)
export function getSkSnapshotRow(u, { useRencanaPenempatan = false } = {}) {
  const sp = u.snapshot_profil || {};
  const ds = u.data_spesifik || {};
  const sk = u.data_sk || {};
  const rp = (useRencanaPenempatan && u.rencana_penempatan?.mode) ? u.rencana_penempatan : null;
  const lengkap = Boolean(sk.no_sk && sk.tmt_jabatan_baru);

  const unorAsal = u.unor_induk || sp.unor_induk || "";
  const rawJenisAsal = sp.jenis_unit_kerja || "Unor Induk";
  const isAsalUnorInduk = String(rawJenisAsal).trim().toLowerCase() === "unor induk";
  const jenisUnitAsal = isAsalUnorInduk ? "Unor Induk" : "Unit Kerja di Bawah Unor Induk";
  const namaUnitAsal = isAsalUnorInduk ? "" : (sp.nama_unit_kerja || "");

  const hasTujuanMutasi = Boolean(ds.unor_induk_tujuan);
  const unorBaru = sk.unor_induk_baru || rp?.unor_induk || ds.unor_induk_tujuan || u.unor_induk || "";
  const rawJenis = sk.jenis_unit_baru
    || rp?.jenis_unit_kerja
    || (hasTujuanMutasi ? (ds.jenis_unit_tujuan || "Unor Induk") : (sp.jenis_unit_kerja || "Unor Induk"));
  const isUnorInduk = String(rawJenis).trim().toLowerCase() === "unor induk";
  const jenisUnitBaru = isUnorInduk ? "Unor Induk" : "Unit Kerja di Bawah Unor Induk";
  const namaUnitBaru = isUnorInduk
    ? ""
    : (sk.nama_unit_baru !== undefined
        ? sk.nama_unit_baru
        : (rp
            ? (rp.nama_unit_kerja || "")
            : (hasTujuanMutasi ? (ds.nama_unit_tujuan || "") : (sp.nama_unit_kerja || ""))));

  return {
    lengkap,
    unorAsal,
    jenisUnitAsal,
    namaUnitAsal,
    unorBaru,
    jenisUnitBaru,
    namaUnitBaru,
    namaJabBaru: sk.nama_jabatan_baru || ds.jabatan_tujuan || sp.nama_jabatan || "",
    jenjangBaru: sk.jenjang_baru || ds.jenjang_tujuan || sp.jenjang_jf || "",
    kelasBaru: sk.kelas_jabatan_baru || ds.kelas_jabatan_tujuan || "",
    angkaKredit: String(sk.angka_kredit ?? "").trim(),
    tmtBaru: sk.tmt_jabatan_baru || "",
    tunjangan: sk.tunjangan_jabatan ?? "",
    noSk: sk.no_sk || "",
    tglSk: sk.tgl_sk || "",
    skUrl: (u.sk_url || "").trim(),
    profilTersinkron: Boolean(sk.profil_tersinkron),
    rilisRiwayat: Boolean(sk.rilis_riwayat || u.rilis_riwayat)
  };
}

// Format Unit Kerja / SKPD Baru: bila Unor Induk, tampil SKPD saja
export function formatUnitSkHtml(skRow, { unorShortMap = null } = {}) {
  const shortOf = (nama) => (unorShortMap && unorShortMap[nama]) ? unorShortMap[nama] : (nama || "-");
  if (skRow.jenisUnitBaru === "Unor Induk" || !skRow.namaUnitBaru) {
    return `<p class="font-semibold text-slate-800 leading-snug" title="${escapeHtml(skRow.unorBaru)}">${escapeHtml(shortOf(skRow.unorBaru))}</p>`;
  }
  return `
    <p class="font-semibold text-slate-800 leading-snug">${escapeHtml(skRow.namaUnitBaru)}</p>
    <p class="text-[11px] text-slate-500 mt-0.5" title="${escapeHtml(skRow.unorBaru)}">${escapeHtml(shortOf(skRow.unorBaru))}</p>
  `;
}

// Format Unit Kerja / SKPD Asal (dipakai pada Rekap SK Mutasi)
export function formatUnitAsalSkHtml(skRow, { unorShortMap = null } = {}) {
  const shortOf = (nama) => (unorShortMap && unorShortMap[nama]) ? unorShortMap[nama] : (nama || "-");
  if (skRow.jenisUnitAsal === "Unor Induk" || !skRow.namaUnitAsal) {
    return `<p class="text-slate-700 leading-snug" title="${escapeHtml(skRow.unorAsal)}">${escapeHtml(shortOf(skRow.unorAsal))}</p>`;
  }
  return `
    <p class="text-slate-700 leading-snug">${escapeHtml(skRow.namaUnitAsal)}</p>
    <p class="text-[11px] text-slate-500 mt-0.5" title="${escapeHtml(skRow.unorAsal)}">${escapeHtml(shortOf(skRow.unorAsal))}</p>
  `;
}

export function formatUnitSkText(skRow) {
  if (skRow.jenisUnitBaru === "Unor Induk" || !skRow.namaUnitBaru) {
    return skRow.unorBaru || "-";
  }
  return `${skRow.namaUnitBaru} — ${skRow.unorBaru}`;
}

export function formatUnitAsalSkText(skRow) {
  if (skRow.jenisUnitAsal === "Unor Induk" || !skRow.namaUnitAsal) {
    return skRow.unorAsal || "-";
  }
  return `${skRow.namaUnitAsal} — ${skRow.unorAsal}`;
}

// Simpan data_sk pada usulan (reguler/rahasia) + opsional sinkron profil & rilis riwayat bersih
export async function simpanDataSkManual({
  usulan,
  formData,
  actorTag,
  syncProfil = true,
  ubahJabatan = true,
  skMode = null
}) {
  const mode = skMode || (ubahJabatan ? "jf" : "mutasi");
  const colName = usulan._koleksi || "usulan";
  const isRahasia = colName === "usulan_rahasia" || Boolean(usulan.is_rahasia);
  const unorBaru = formData.unor_induk_baru;
  const isUnorInduk = formData.jenis_unit_baru === "Unor Induk";

  const dataSkObj = {
    unor_induk_baru: unorBaru,
    jenis_unit_baru: formData.jenis_unit_baru,
    nama_unit_baru: isUnorInduk ? "" : formData.nama_unit_baru,
    nama_jabatan_baru: mode === "mutasi" ? (usulan.snapshot_profil?.nama_jabatan || "") : formData.nama_jabatan_baru,
    jenjang_baru: mode === "jf" ? formData.jenjang_baru : (mode === "mutasi" ? (usulan.snapshot_profil?.jenjang_jf || "") : ""),
    kelas_jabatan_baru: mode === "pelaksana" ? (formData.kelas_jabatan_baru || "") : "",
    angka_kredit: mode === "jf" ? String(formData.angka_kredit || "").trim() : "",
    tmt_jabatan_baru: formData.tmt_jabatan_baru,
    tunjangan_jabatan: mode === "jf" ? parseAngka(formData.tunjangan_jabatan) : 0,
    no_sk: formData.no_sk,
    tgl_sk: formData.tgl_sk,
    profil_tersinkron: syncProfil ? true : Boolean(usulan.data_sk?.profil_tersinkron),
    ...(isRahasia ? { rilis_riwayat: syncProfil ? true : Boolean(usulan.data_sk?.rilis_riwayat || usulan.rilis_riwayat) } : {}),
    diisi_oleh: actorTag,
    diisi_at: new Date().toISOString()
  };

  const updatePayload = {
    data_sk: dataSkObj,
    sk_url: formData.sk_url || usulan.sk_url || "",
    updated_at: serverTimestamp()
  };
  if (isRahasia && syncProfil) {
    updatePayload.rilis_riwayat = true;
    updatePayload.rilis_at = serverTimestamp();
  }

  await updateDoc(doc(db, colName, usulan.id), updatePayload);

  // Sinkronisasi profil pegawai (profil_titipan + akun users jika sudah mendaftar)
  let syncedUserAccount = false;
  let releasedToHistory = false;
  let targetUserUid = "";

  if (syncProfil && usulan.nip) {
    const oldJenis = String(usulan.snapshot_profil?.jenis_unit_kerja || "").trim();
    const sameUnit =
      unorBaru === (usulan.unor_induk || "") &&
      formData.nama_unit_baru === (usulan.snapshot_profil?.nama_unit_kerja || "");
    const syncedJenisUnit = isUnorInduk
      ? "Unor Induk"
      : (sameUnit && oldJenis && oldJenis.toLowerCase() !== "unor induk" ? oldJenis : formData.jenis_unit_baru);

    let profilPatch;
    if (mode === "jf") {
      profilPatch = {
        unor_induk: unorBaru,
        jenis_unit_kerja: syncedJenisUnit,
        nama_unit_kerja: isUnorInduk ? "" : formData.nama_unit_baru,
        jenis_jabatan: "Fungsional",
        nama_jabatan: formData.nama_jabatan_baru,
        jenjang_jf: formData.jenjang_baru,
        tmt_jabatan: formData.tmt_jabatan_baru,
        updated_at: serverTimestamp()
      };
    } else if (mode === "pelaksana") {
      profilPatch = {
        unor_induk: unorBaru,
        jenis_unit_kerja: syncedJenisUnit,
        nama_unit_kerja: isUnorInduk ? "" : formData.nama_unit_baru,
        jenis_jabatan: "Pelaksana",
        nama_jabatan: formData.nama_jabatan_baru,
        jenjang_jf: "",
        tmt_jabatan: formData.tmt_jabatan_baru,
        updated_at: serverTimestamp()
      };
    } else {
      profilPatch = {
        unor_induk: unorBaru,
        jenis_unit_kerja: syncedJenisUnit,
        nama_unit_kerja: isUnorInduk ? "" : formData.nama_unit_baru,
        updated_at: serverTimestamp()
      };
    }

    await setDoc(doc(db, "profil_titipan", usulan.nip), {
      ...profilPatch,
      nip: usulan.nip,
      nama: usulan.nama
    }, { merge: true });

    const uSnap = await getDocs(query(collection(db, "users"), where("nip", "==", usulan.nip)));
    if (!uSnap.empty) {
      const targetDoc = uSnap.docs.find((d) => d.data().role === "pengusul") || uSnap.docs[0];
      if (targetDoc && targetDoc.data().role === "pengusul") {
        targetUserUid = targetDoc.id;
        await updateDoc(doc(db, "users", targetDoc.id), profilPatch);
        syncedUserAccount = true;
      }
    }

    // RILIS SALINAN BERSIH KE KOLEKSI `usulan` (khusus Mutasi Rahasia)
    if (isRahasia) {
      const dsAsli = usulan.data_spesifik || {};
      const cleanDataSpesifik = {
        kelompok_usulan: dsAsli.kelompok_usulan || "",
        jenis_mutasi: unorBaru === (usulan.unor_induk || "") ? "Mutasi Internal SKPD" : "Mutasi Antar SKPD",
        unor_induk_tujuan: unorBaru,
        jenis_unit_tujuan: formData.jenis_unit_baru,
        nama_unit_tujuan: isUnorInduk ? "" : formData.nama_unit_baru,
        alasan_mutasi: ""
      };

      const cleanSkObj = { ...dataSkObj };
      delete cleanSkObj.rilis_riwayat;

      await setDoc(doc(db, "usulan", `rilis_${usulan.id}`), {
        kode_layanan: usulan.kode_layanan || "mutasi_unor",
        nama_layanan: usulan.nama_layanan || "Usul Mutasi Unit Organisasi",
        tahun: usulan.tahun || new Date().getFullYear(),
        uid_pengusul: targetUserUid,
        dibuat_oleh_pengelola: "",
        dari_mutasi_khusus: true,
        sumber_rahasia_id: usulan.id,
        nip: usulan.nip,
        nama: usulan.nama,
        unor_induk: usulan.unor_induk || "",
        snapshot_profil: { ...(usulan.snapshot_profil || {}) },
        data_spesifik: cleanDataSpesifik,
        data_sk: cleanSkObj,
        folder_gdrive_url: "",
        sk_url: formData.sk_url || usulan.sk_url || "",
        masuk_tpk: false,
        status_skpd: "ACC – Profil/Berkas Sesuai",
        status_bkpsdm: "Selesai – Terbit SK",
        catatan_pengelola: "",
        catatan_verifikator: "SK Mutasi telah diterbitkan oleh BKPSDM.",
        tanggapan_pengusul: "",
        created_at: usulan.created_at || serverTimestamp(),
        updated_at: serverTimestamp()
      }, { merge: true });

      releasedToHistory = true;
    }
  }

  return { dataSkObj, syncedUserAccount, releasedToHistory };
}

// Ekspor Rekap SK Manual ke Excel (.xlsx)
export function exportRekapSkManualExcel({
  list,
  layanan,
  jadwal,
  filePrefix
}) {
  const ordered = getExportListChronological(list);
  const mode = getSkMode(layanan);

  const rows = ordered.map((u, idx) => {
    const sk = getSkSnapshotRow(u);

    if (mode === "mutasi") {
      const sp = u.snapshot_profil || {};
      return {
        No: idx + 1,
        NIP: u.nip,
        Nama: u.nama,
        Jabatan: sp.nama_jabatan ? `${sp.nama_jabatan}${sp.jenjang_jf ? ` (${sp.jenjang_jf})` : ""}` : "-",
        "Unit Kerja Asal": formatUnitAsalSkText(sk),
        "Unit Kerja Baru": formatUnitSkText(sk),
        "TMT Mutasi": formatTglSingkat(sk.tmtBaru) || "-",
        "Nomor SK": sk.noSk || "-",
        "Tanggal SK": formatTglSingkat(sk.tglSk) || "-",
        "URL SK": sk.skUrl || "-"
      };
    }

    if (mode === "pelaksana") {
      return {
        No: idx + 1,
        NIP: u.nip,
        Nama: u.nama,
        "Unit Kerja / SKPD": formatUnitSkText(sk),
        "Jabatan Baru (Kelas)": formatJabatanPelaksanaSkText(sk.namaJabBaru, sk.kelasBaru),
        TMT: formatTglSingkat(sk.tmtBaru) || "-",
        "Nomor SK": sk.noSk || "-",
        "Tanggal SK": formatTglSingkat(sk.tglSk) || "-",
        "URL SK": sk.skUrl || "-"
      };
    }

    return {
      No: idx + 1,
      NIP: u.nip,
      Nama: u.nama,
      "Unit Kerja / SKPD": formatUnitSkText(sk),
      "Jabatan Baru": formatJabatanSkText(sk.namaJabBaru, sk.jenjangBaru),
      "Angka Kredit": sk.angkaKredit || "-",
      TMT: formatTglSingkat(sk.tmtBaru) || "-",
      "Tunjangan Jabatan": sk.tunjangan ? Number(sk.tunjangan) : "-",
      "Nomor SK": sk.noSk || "-",
      "Tanggal SK": formatTglSingkat(sk.tglSk) || "-",
      "URL SK": sk.skUrl || "-"
    };
  });

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Rekap SK Terbit");
  XLSX.writeFile(wb, `Rekap_SK_${layanan.kode.toUpperCase()}_${filePrefix}_${jadwal.replace(/\s+/g, "_")}.xlsx`);
}

// Ekspor Rekap SK Manual ke PDF Lanskap (dengan tautan klik aktif "Buka File SK")
export function exportRekapSkManualPdf({
  list,
  layanan,
  jadwal,
  subHeader,
  filePrefix
}) {
  const ordered = getExportListChronological(list);
  const mode = getSkMode(layanan);
  const { jsPDF } = window.jspdf;
  const docPdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  docPdf.setFontSize(13);
  docPdf.text(`REKAP SK TERBIT — ${layanan.nama.toUpperCase()} (${jadwal.toUpperCase()})`, 14, 15);
  docPdf.setFontSize(9);
  docPdf.text(`${subHeader}  |  Dicetak: ${formatWaktuID(new Date())}`, 14, 21);

  const head = mode === "jf"
    ? [["No", "Nama / NIP", "Unit Kerja / SKPD", "Jabatan Baru / AK", "TMT", "Tunjangan Jabatan", "No / Tgl SK", "URL SK"]]
    : mode === "pelaksana"
      ? [["No", "Nama / NIP", "Unit Kerja / SKPD", "Jabatan Baru (Kelas)", "TMT", "No / Tgl SK", "URL SK"]]
      : [["No", "Nama / NIP & Jabatan", "Unit Kerja Asal", "Unit Kerja Baru", "TMT Mutasi", "No / Tgl SK", "URL SK"]];

  const body = ordered.map((u, i) => {
    const sk = getSkSnapshotRow(u);
    const skInfo = [sk.noSk, formatTglSingkat(sk.tglSk)].filter(Boolean).join("\n") || "-";

    if (mode === "mutasi") {
      const sp = u.snapshot_profil || {};
      const jabTxt = sp.nama_jabatan ? `${sp.nama_jabatan}${sp.jenjang_jf ? ` (${sp.jenjang_jf})` : ""}` : "-";
      return [
        i + 1,
        `${u.nama}\n${u.nip}\n${jabTxt}`,
        formatUnitAsalSkText(sk),
        formatUnitSkText(sk),
        formatTglSingkat(sk.tmtBaru) || "-",
        skInfo,
        sk.skUrl ? "Buka File SK" : "-"
      ];
    }

    if (mode === "pelaksana") {
      return [
        i + 1,
        `${u.nama}\n${u.nip}`,
        formatUnitSkText(sk),
        formatJabatanPelaksanaSkText(sk.namaJabBaru, sk.kelasBaru),
        formatTglSingkat(sk.tmtBaru) || "-",
        skInfo,
        sk.skUrl ? "Buka File SK" : "-"
      ];
    }

    return [
      i + 1,
      `${u.nama}\n${u.nip}`,
      formatUnitSkText(sk),
      formatJabatanSkText(sk.namaJabBaru, sk.jenjangBaru, sk.angkaKredit),
      formatTglSingkat(sk.tmtBaru) || "-",
      formatRupiah(sk.tunjangan),
      skInfo,
      sk.skUrl ? "Buka File SK" : "-"
    ];
  });

  const urlColIndex = mode === "jf" ? 7 : 6;

  docPdf.autoTable({
    startY: 25,
    head,
    body,
    styles: { fontSize: 7.5, cellPadding: 2.2, overflow: "linebreak", valign: "top" },
    headStyles: { fillColor: [19, 47, 91] },
    columnStyles: mode === "jf"
      ? {
          0: { cellWidth: 10, halign: "center" },
          4: { cellWidth: 22, halign: "center" },
          5: { halign: "right" },
          7: { textColor: [29, 78, 216], fontStyle: "bold" }
        }
      : {
          0: { cellWidth: 10, halign: "center" },
          4: { cellWidth: 24, halign: "center" },
          6: { textColor: [29, 78, 216], fontStyle: "bold" }
        },
    didDrawCell: (data) => {
      if (data.section === "body" && data.column.index === urlColIndex) {
        const url = (ordered[data.row.index]?.sk_url || "").trim();
        if (/^https?:\/\//i.test(url)) {
          docPdf.link(data.cell.x, data.cell.y, data.cell.width, data.cell.height, { url });
        }
      }
    }
  });

  docPdf.save(`Rekap_SK_${layanan.kode.toUpperCase()}_${filePrefix}_${jadwal.replace(/\s+/g, "_")}.pdf`);
}