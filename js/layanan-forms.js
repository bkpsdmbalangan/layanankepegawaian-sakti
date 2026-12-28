export const GAS_GDRIVE_URL = "https://script.google.com/macros/s/AKfycbx1gRtwQY5tUIRAgD9N-BpKeueYwM0QVd9C1yoYC7_VeybpoUAri_NfsSvnrTq6rGdg/exec";

export const DEFAULT_LAYANAN = [
  {
    kode: "kp",
    nama: "Usul Kenaikan Pangkat",
    nama_singkat: "Kenaikan Pangkat",
    ikon: "fa-angles-up",
    aktif: true,
    status_dev: "ready",
    allowed_status: ["PNS"],
    allowed_jabatan: ["Pelaksana", "Struktural", "Fungsional"],
    jadwal_doc: "kp_periode",
    jadwal_field: "periode_kp",
    jadwal_label: "Periode KP",
    jadwal_placeholder: "Cth: 1 Juni 2027",
    tampilkan_rentang_jadwal: false,
    pakai_batas_lokal: true,
    ada_rekap_sk: true,
    rekap_sk_mode: "siasn",
    perlu_tpk: false,
    perlu_rencana_penempatan: false,
    konflik_dengan: ["jenjang_jf", "angkat_jf", "mutasi_unor", "kelas_pelaksana"],
    kolom_target: {
      header: "Gol. Tujuan",
      field: "golongan_tujuan",
      sub_field: "jenis_kp",
      filter_type: "golongan",
      filter_placeholder: "Semua Gol. Tujuan"
    },
    fields: [
      { id: "periode_kp", label: "Periode Kenaikan Pangkat", type: "jadwal", required: true },
      {
        id: "jenis_kp",
        label: "Jenis Kenaikan Pangkat",
        type: "select",
        options: [
          "Reguler – Pelaksana",
          "Pilihan – Struktural",
          "Pilihan – Fungsional",
          "Pilihan – Penyesuaian Ijazah",
          "Pilihan – Kenaikan Pangkat Luar Biasa"
        ],
        required: true
      },
      { id: "golongan_tujuan", label: "Golongan Tujuan", type: "golongan_tujuan", required: true },
      { id: "pangkat_tujuan", label: "Pangkat Tujuan (Otomatis)", type: "readonly", required: true },
      { id: "nama_atasan", label: "Nama Atasan Langsung Saat Ini", type: "text", placeholder: "Masukkan nama lengkap beserta gelar", required: true },
      { id: "nip_atasan", label: "NIP Atasan Langsung", type: "nip_atasan", placeholder: "18 digit angka tanpa spasi", required: false }
    ]
  },
  {
    kode: "jenjang_jf",
    nama: "Usul Kenaikan Jenjang JF",
    nama_singkat: "Kenaikan Jenjang JF",
    ikon: "fa-stairs",
    aktif: true,
    status_dev: "ready",
    allowed_status: ["PNS"],
    allowed_jabatan: ["Fungsional"],
    jadwal_doc: "jadwal_jenjang_jf",
    jadwal_field: "kelompok_usulan",
    jadwal_label: "Gelombang Usulan",
    jadwal_placeholder: "Cth: Kelompok I 2027",
    tampilkan_rentang_jadwal: true,
    pakai_batas_lokal: false,
    ada_rekap_sk: true,
    rekap_sk_mode: "manual",
    perlu_tpk: true,
    perlu_rencana_penempatan: true,
    konflik_dengan: ["kp", "angkat_jf", "mutasi_unor", "kelas_pelaksana"],
    kolom_target: {
      header: "Jenjang Tujuan",
      field: "jenjang_tujuan",
      sub_field: "jenis_usulan",
      filter_type: "jenjang",
      filter_placeholder: "Semua Jenjang Tujuan"
    },
    fields: [
      { id: "kelompok_usulan", label: "Gelombang Usulan", type: "jadwal", required: true },
      {
        id: "jenis_usulan",
        label: "Jenis Usulan",
        type: "select",
        options: [
          "Kenaikan Jenjang",
          "Alih Jenjang/Kategori"
        ],
        required: true
      },
      { id: "jenjang_tujuan", label: "Jenjang Tujuan", type: "jenjang_tujuan", required: true },
      { id: "no_sertifikat_ukom", label: "Nomor Sertifikat Uji Kompetensi", type: "text", placeholder: "Masukkan nomor sertifikat", required: true },
      { id: "tgl_sertifikat_ukom", label: "Tanggal Sertifikat", type: "date", required: true }
    ]
  },
    {
    kode: "angkat_jf",
    nama: "Usul Pengangkatan JF",
    nama_singkat: "Pengangkatan JF",
    ikon: "fa-user-plus",
    aktif: true,
    status_dev: "ready",
    allowed_status: ["PNS"],
    allowed_jabatan: ["Pelaksana", "Struktural", "Fungsional"],
    jadwal_doc: "jadwal_angkat_jf",
    jadwal_field: "kelompok_usulan",
    jadwal_label: "Gelombang Usulan",
    jadwal_placeholder: "Cth: Gelombang I 2027",
    tampilkan_rentang_jadwal: true,
    pakai_batas_lokal: false,
    ada_rekap_sk: true,
    rekap_sk_mode: "manual",
    perlu_tpk: true,
    perlu_rencana_penempatan: true,
    konflik_dengan: [
      "kp", "jenjang_jf", "henti_jf", "angkat_kembali_jf",
      "mutasi_unor", "kelas_pelaksana", "pmk"
    ],
    kolom_target: {
      header: "JF & Jenjang Tujuan",
      field: "jenjang_tujuan",
      jabatan_field: "jabatan_tujuan",
      sub_field: "jenis_usulan",
      filter_type: "jenjang",
      filter_placeholder: "Semua Jenjang Tujuan"
    },
    fields: [
      { id: "kelompok_usulan", label: "Gelombang Usulan", type: "jadwal", required: true },
      {
        id: "jenis_usulan",
        label: "Jenis Usulan",
        type: "select",
        options: [
          { value: "Pengangkatan Pertama", label: "Pengangkatan Pertama (Dalam Pengembangan)", disabled: true },
          "Perpindahan dari Jabatan Lain",
          "Penyesuaian/Inpassing",
          { value: "Promosi", label: "Promosi (Dalam Pengembangan)", disabled: true }
        ],
        required: true
      },
      {
        id: "jabatan_tujuan",
        label: "Jabatan Fungsional Tujuan",
        type: "jabatan_fungsional",
        required: true
      },
      { id: "jenjang_tujuan", label: "Jenjang Tujuan", type: "jenjang_tujuan", required: true },
      {
        id: "no_sertifikat_ukom",
        label: "Nomor Sertifikat Uji Kompetensi / Rekomendasi Instansi Pembina",
        type: "text",
        placeholder: "Masukkan nomor sertifikat atau rekomendasi",
        required: true
      },
      {
        id: "tgl_sertifikat_ukom",
        label: "Tanggal Sertifikat / Rekomendasi",
        type: "date",
        required: true
      }
    ]
  },
  {
    kode: "henti_jf",
    nama: "Usul Pemberhentian JF",
    nama_singkat: "Pemberhentian JF",
    ikon: "fa-user-minus",
    aktif: true,
    status_dev: "dev",
    allowed_status: ["PNS"],
    allowed_jabatan: ["Fungsional"],
    fields: []
  },
  {
    kode: "angkat_kembali_jf",
    nama: "Usul Pengangkatan Kembali JF",
    nama_singkat: "Pengangkatan Kembali JF",
    ikon: "fa-rotate-left",
    aktif: true,
    status_dev: "dev",
    allowed_status: ["PNS"],
    allowed_jabatan: ["Pelaksana", "Struktural", "Fungsional"],
    fields: []
  },
  {
    kode: "mutasi_unor",
    nama: "Usul Mutasi Unit Organisasi",
    nama_singkat: "Mutasi Unor",
    ikon: "fa-right-left",
    aktif: true,
    status_dev: "ready",
    allowed_status: ["PNS"],
    allowed_jabatan: ["Pelaksana", "Fungsional"],
    jadwal_doc: "jadwal_mutasi_unor",
    jadwal_field: "kelompok_usulan",
    jadwal_label: "Gelombang Usulan",
    jadwal_placeholder: "Cth: Gelombang I 2027",
    tampilkan_rentang_jadwal: true,
    pakai_batas_lokal: false,
    ada_rekap_sk: true,
    rekap_sk_mode: "manual",
    sk_ubah_jabatan: false,
    perlu_tpk: true,
    perlu_rencana_penempatan: true,
    penempatan_mode_mutasi: true,
    konflik_dengan: [
      "kp", "jenjang_jf", "angkat_jf", "henti_jf",
      "angkat_kembali_jf", "kelas_pelaksana", "pmk"
    ],
    kolom_target: {
      header: "Unit Tujuan",
      field: "unor_induk_tujuan",
      unit_field: "nama_unit_tujuan",
      sub_field: "jenis_mutasi",
      filter_type: "jenis_mutasi",
      filter_field: "jenis_mutasi",
      filter_options: ["Mutasi Internal SKPD", "Mutasi Antar SKPD"],
      filter_placeholder: "Semua Jenis Mutasi"
    },
    fields: [
      { id: "kelompok_usulan", label: "Gelombang Usulan", type: "jadwal", required: true },
      {
        id: "jenis_mutasi",
        label: "Jenis Mutasi",
        type: "jenis_mutasi",
        options: ["Mutasi Internal SKPD", "Mutasi Antar SKPD"],
        required: true
      },
      { id: "unor_induk_tujuan", label: "SKPD / Unor Induk Tujuan", type: "unor_induk_tujuan", required: true },
      {
        id: "jenis_unit_tujuan",
        label: "Jenis Unit Kerja Tujuan",
        type: "jenis_unit_tujuan",
        options: ["Unor Induk", "Unit Kerja di Bawah Unor Induk"],
        required: true
      },
      {
        id: "nama_unit_tujuan",
        label: "Nama Unit Kerja Tujuan",
        type: "nama_unit_tujuan",
        placeholder: "Cth: SDN 2 Paringin / UPTD Puskesmas ... / Bidang ...",
        required: false
      },
      {
        id: "alasan_mutasi",
        label: "Alasan Mutasi (Opsional)",
        type: "textarea",
        placeholder: "Cth: Kebutuhan organisasi, domisili/keluarga, kesehatan, dll. (boleh dikosongkan)",
        required: false
      }
    ]
  },
  {
    kode: "kelas_pelaksana",
    nama: "Usul Kenaikan Kelas Pelaksana",
    nama_singkat: "Kenaikan Kelas",
    ikon: "fa-layer-group",
    aktif: true,
    status_dev: "ready",
    allowed_status: ["PNS"],
    allowed_jabatan: ["Pelaksana"],
    jadwal_doc: "jadwal_kelas_pelaksana",
    jadwal_field: "kelompok_usulan",
    jadwal_label: "Gelombang Usulan",
    jadwal_placeholder: "Cth: Gelombang I 2027",
    tampilkan_rentang_jadwal: true,
    pakai_batas_lokal: false,
    ada_rekap_sk: true,
    rekap_sk_mode: "manual",
    sk_mode: "pelaksana",
    sk_ubah_jabatan: true,
    perlu_tpk: true,
    perlu_rencana_penempatan: true,
    penempatan_mode_mutasi: true,
    konflik_dengan: [
      "kp", "jenjang_jf", "angkat_jf", "mutasi_unor",
      "henti_jf", "angkat_kembali_jf", "pmk"
    ],
    kolom_target: {
      header: "Jabatan & Kelas Tujuan",
      field: "kelas_jabatan_tujuan",
      jabatan_field: "jabatan_tujuan",
      sub_field: "jenis_penempatan",
      filter_type: "kelas_jabatan",
      filter_field: "kelas_jabatan_tujuan",
      filter_options: ["Kelas 3", "Kelas 5", "Kelas 6", "Kelas 7"],
      filter_placeholder: "Semua Kelas Tujuan"
    },
    fields: [
      { id: "kelompok_usulan", label: "Gelombang Usulan", type: "jadwal", required: true },
      { id: "jabatan_tujuan", label: "Jabatan Pelaksana Tujuan", type: "jabatan_pelaksana", required: true },
      {
        id: "kelas_jabatan_tujuan",
        label: "Kelas Jabatan Tujuan",
        type: "select",
        options: ["Kelas 3", "Kelas 5", "Kelas 6", "Kelas 7"],
        required: true
      },
      {
        id: "jenis_penempatan",
        label: "Pilihan Penempatan",
        type: "jenis_mutasi",
        options: [
          "Tetap di Unit Kerja Asal",
          "Pindah Unit Kerja (Internal SKPD)",
          "Pindah SKPD (Antar SKPD)"
        ],
        required: true
      },
      { id: "unor_induk_tujuan", label: "SKPD / Unor Induk Tujuan", type: "unor_induk_tujuan", required: true },
      {
        id: "jenis_unit_tujuan",
        label: "Jenis Unit Kerja Tujuan",
        type: "jenis_unit_tujuan",
        options: ["Unor Induk", "Unit Kerja di Bawah Unor Induk"],
        required: true
      },
      {
        id: "nama_unit_tujuan",
        label: "Nama Unit Kerja Tujuan",
        type: "nama_unit_tujuan",
        placeholder: "Cth: Bidang ... / Seksi ... / UPTD ... / SDN ...",
        required: false
      }
    ]
  },
  {
    kode: "pmk",
    nama: "Usul Peninjauan Masa Kerja",
    nama_singkat: "PMK",
    ikon: "fa-clock-rotate-left",
    aktif: true,
    status_dev: "dev",
    allowed_status: ["PNS"],
    allowed_jabatan: ["Pelaksana", "Struktural", "Fungsional"],
    fields: []
  }
];

export function getLayananByKode(kode) {
  return DEFAULT_LAYANAN.find((l) => l.kode === kode) || DEFAULT_LAYANAN[0];
}

export function getReadyLayanan() {
  return DEFAULT_LAYANAN.filter((l) => l.aktif && l.status_dev === "ready");
}

// Format tampilan kolom Tujuan (Golongan, Jenjang, JF + Jenjang, Pelaksana + Kelas, dan Unit Tujuan Mutasi)
export function formatTargetUsulanText(usulan, layanan, getUnorPendek = null) {
  const ds = usulan?.data_spesifik || {};
  const kt = layanan?.kolom_target || {};

  if (kt.unit_field) {
    const unorRaw = ds[kt.field] || "";
    const unorLabel = getUnorPendek ? getUnorPendek(unorRaw) : (unorRaw || "-");
    const isSub = ds.jenis_unit_tujuan && String(ds.jenis_unit_tujuan).trim().toLowerCase() !== "unor induk";
    const unitNama = isSub ? (ds[kt.unit_field] || "").trim() : "";
    if (unitNama && unorLabel && unorLabel !== "-") return `${unitNama} — ${unorLabel}`;
    return unitNama || unorLabel || "-";
  }

  if (kt.jabatan_field) {
    if (kt.field === "kelas_jabatan_tujuan") {
      const jab = ds[kt.jabatan_field] || "";
      const kls = ds[kt.field] || "";
      return jab ? (kls ? `${jab} (${kls})` : jab) : (kls || "-");
    }
    return [ds[kt.jabatan_field], ds[kt.field]].filter(Boolean).join(" — ") || "-";
  }

  return ds[kt.field] || "-";
}

// Format sub-teks kolom Tujuan (khusus Kenaikan Kelas Pelaksana yang pindah, tampilkan juga lokasi tujuannya)
export function formatTargetSubText(usulan, layanan, getUnorPendek = null) {
  const ds = usulan?.data_spesifik || {};
  const kt = layanan?.kolom_target || {};
  const baseSub = ds[kt.sub_field] || "-";

  if (layanan?.kode === "kelas_pelaksana" && ds.unor_induk_tujuan) {
    const unorLabel = getUnorPendek ? getUnorPendek(ds.unor_induk_tujuan) : ds.unor_induk_tujuan;
    const isSub = ds.jenis_unit_tujuan && String(ds.jenis_unit_tujuan).trim().toLowerCase() !== "unor induk";
    const unitNama = isSub ? (ds.nama_unit_tujuan || "").trim() : "";
    const tujuan = unitNama ? `${unitNama} — ${unorLabel}` : unorLabel;
    return `${baseSub} • ${tujuan}`;
  }

  return baseSub;
}

// Format teks penempatan yang diminta pengusul (dipakai di info "Sesuai Tujuan Usulan" Modal Verval)
export function formatPenempatanUsulanText(usulan, getUnorPendek = null) {
  const ds = usulan?.data_spesifik || {};
  const sp = usulan?.snapshot_profil || {};

  if (ds.unor_induk_tujuan) {
    const unorLabel = getUnorPendek ? getUnorPendek(ds.unor_induk_tujuan) : ds.unor_induk_tujuan;
    const isSub = ds.jenis_unit_tujuan && String(ds.jenis_unit_tujuan).trim().toLowerCase() !== "unor induk";
    const unitNama = isSub ? (ds.nama_unit_tujuan || "").trim() : "";
    return unitNama ? `${unitNama} — ${unorLabel}` : unorLabel;
  }

  const unorAsalRaw = usulan?.unor_induk || sp.unor_induk || "";
  const unorAsal = getUnorPendek ? getUnorPendek(unorAsalRaw) : (unorAsalRaw || "-");
  const isSubAsal = sp.jenis_unit_kerja && String(sp.jenis_unit_kerja).trim().toLowerCase() !== "unor induk";
  const unitAsal = isSubAsal && sp.nama_unit_kerja ? `${sp.nama_unit_kerja} — ${unorAsal}` : unorAsal;
  return `Tetap di Unit Kerja Asal (${unitAsal})`;
}

// Logika pintar penempatan: mendukung 2 opsi (Mutasi Unor) & 3 opsi (Kenaikan Kelas Pelaksana)
export function bindSmartMutasiFields(containerEl, unorAsal = "") {
  if (!containerEl) return;
  const selJenisMut = containerEl.querySelector("[data-mut-jenis]");
  const wrapUnor = containerEl.querySelector("[data-mut-wrap-unor]");
  const selUnorTujuan = containerEl.querySelector("[data-mut-unor]");
  const wrapJenisUnit = containerEl.querySelector("[data-mut-wrap-jenis-unit]");
  const selJenisUnit = containerEl.querySelector("[data-mut-jenis-unit]");
  const wrapNamaUnit = containerEl.querySelector("[data-mut-wrap-nama-unit]");
  const inpNamaUnit = containerEl.querySelector("[data-mut-nama-unit]");

  const hasTetapOpt = selJenisMut
    ? Array.from(selJenisMut.options).some((o) => o.value === "Tetap di Unit Kerja Asal")
    : false;

  const syncNamaUnit = (hideAll = false) => {
    if (!selJenisUnit || !wrapNamaUnit || !inpNamaUnit) return;
    if (hideAll) {
      wrapNamaUnit.classList.add("hidden");
      inpNamaUnit.required = false;
      inpNamaUnit.value = "";
      return;
    }
    const isSub = selJenisUnit.value !== "" && selJenisUnit.value !== "Unor Induk";
    wrapNamaUnit.classList.toggle("hidden", !isSub);
    inpNamaUnit.required = isSub;
    if (selJenisUnit.value === "Unor Induk") inpNamaUnit.value = "";
  };

  const syncUnorByJenis = () => {
    if (!selJenisMut || !selUnorTujuan) return;
    const jenis = selJenisMut.value;
    const isTetap = jenis === "Tetap di Unit Kerja Asal";
    const hideTujuan = isTetap || (hasTetapOpt && !jenis);

    if (wrapUnor) wrapUnor.classList.toggle("hidden", hideTujuan);
    if (wrapJenisUnit) wrapJenisUnit.classList.toggle("hidden", hideTujuan);

    if (hideTujuan) {
      selUnorTujuan.required = false;
      selUnorTujuan.value = "";
      if (selJenisUnit) {
        selJenisUnit.required = false;
        selJenisUnit.value = "";
      }
      syncNamaUnit(true);
      return;
    }

    selUnorTujuan.required = true;
    if (selJenisUnit) selJenisUnit.required = true;

    const opts = Array.from(selUnorTujuan.options);
    const isInternal = jenis === "Mutasi Internal SKPD" || jenis === "Pindah Unit Kerja (Internal SKPD)";
    const isAntar = jenis === "Mutasi Antar SKPD" || jenis === "Pindah SKPD (Antar SKPD)";

    if (isInternal) {
      if (unorAsal && !opts.some((o) => o.value === unorAsal)) {
        const opt = document.createElement("option");
        opt.value = unorAsal;
        opt.textContent = unorAsal;
        selUnorTujuan.insertBefore(opt, selUnorTujuan.options[1] || null);
      }
      Array.from(selUnorTujuan.options).forEach((o) => {
        if (!o.value) { o.disabled = true; return; }
        o.disabled = Boolean(unorAsal) && o.value !== unorAsal;
      });
      if (unorAsal) selUnorTujuan.value = unorAsal;
    } else if (isAntar) {
      Array.from(selUnorTujuan.options).forEach((o) => {
        if (!o.value) { o.disabled = false; return; }
        o.disabled = Boolean(unorAsal) && o.value === unorAsal;
      });
      if (unorAsal && selUnorTujuan.value === unorAsal) {
        selUnorTujuan.value = "";
      }
    } else {
      Array.from(selUnorTujuan.options).forEach((o) => { o.disabled = false; });
    }

    syncNamaUnit(false);
  };

  if (selJenisMut) {
    selJenisMut.addEventListener("change", syncUnorByJenis);
    syncUnorByJenis();
  }
  if (selJenisUnit) {
    selJenisUnit.addEventListener("change", () => syncNamaUnit(false));
    if (!selJenisMut) syncNamaUnit(false);
  }
}