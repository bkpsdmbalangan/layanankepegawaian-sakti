import { auth, db } from "./firebase-config.js";
import {
  collection, query, where, getDocs, getDoc, doc, updateDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { DEFAULT_LAYANAN, getLayananByKode, formatTargetUsulanText, formatTargetSubText } from "./layanan-forms.js";
import {
  setLoading, escapeHtml, formatWaktuID, formatTglSingkat, getExportListChronological
} from "./ui-utils.js";
import { loadJadwalLayanan, formatLabelJadwal } from "./jadwal-helper.js";
import {
  loadAnggotaTpk, summarizePenilaianTpk, buildMusyawarahTpkHtml,
  getKeputusanBadgeClass, getRekomendasiBadgeClass, toggleKunciSidangTpk,
  exportRisalahTpkExcel, exportRisalahTpkPdf,
  formatRencanaPenempatanHtml, formatRencanaPenempatanText
} from "./tpk-helper.js";

let activeKodeLayanan = "jenjang_jf";
let activeJadwalAktif = [];
let allTpkRawList = [];
let layananJadwalList = [];
let lastFilteredList = [];
let anggotaTpkList = [];
let unorShortMap = {};
let activeModalItem = null;

function getActiveLayanan() {
  return getLayananByKode(activeKodeLayanan);
}

function getTpkLayananAll() {
  return DEFAULT_LAYANAN.filter((l) => l.aktif && l.perlu_tpk);
}

function getTpkLayananReady() {
  return DEFAULT_LAYANAN.filter((l) => l.aktif && l.perlu_tpk && l.status_dev !== "dev");
}

function getUnorPendek(namaLengkap = "") {
  return unorShortMap[namaLengkap] || namaLengkap || "-";
}

function getSelectedJadwal() {
  const el = document.getElementById("tpk-filter-periode");
  if (el && el.value) return el.value;
  return activeJadwalAktif[0]?.nama || "";
}

function getJadwalValue(u, layanan) {
  const ds = u?.data_spesifik || {};
  return ds[layanan.jadwal_field] || ds.kelompok_usulan || ds.periode_kp || "";
}

function getMyUid() {
  return auth.currentUser?.uid || window.CURRENT_USER?.uid || "";
}

function getMyKeputusan(u) {
  const uid = getMyUid();
  return (uid && u?.penilaian_tpk?.[uid]?.keputusan) || "";
}

function isKetuaTpkUser() {
  return Boolean(window.CURRENT_USER?.is_ketua_tpk);
}

function setMobTpkState(inWorkspace) {
  const btn = document.getElementById("mob-tpk-portal");
  if (!btn) return;
  btn.innerHTML = inWorkspace
    ? `<i class="fa-solid fa-arrow-left text-base"></i><span>Semua Layanan</span>`
    : `<i class="fa-solid fa-table-cells-large text-base"></i><span>Layanan TPK</span>`;
  btn.classList.add("text-[#132F5B]");
  btn.classList.remove("text-slate-500");
}

async function loadUnorMap() {
  if (Object.keys(unorShortMap).length > 0) return;
  try {
    const snap = await getDoc(doc(db, "ref_master", "unor_induk"));
    if (snap.exists() && snap.data().singkatan_map) {
      unorShortMap = { ...snap.data().singkatan_map };
    }
  } catch (e) {
    console.error("Gagal memuat master unor_induk:", e);
  }
}

// Render Portal Layanan Khusus TPK (0 Firestore reads)
function renderPortalTpk() {
  const container = document.getElementById("tpk-grid-layanan");
  if (!container) return;

  container.innerHTML = getTpkLayananAll().map((l) => {
    const isDev = l.status_dev === "dev";
    return `
      <button type="button" data-tpk-open-layanan="${l.kode}"
        class="text-left bg-white border rounded-2xl p-4 transition flex items-start gap-3.5 group ${
          isDev ? "border-slate-200 opacity-70 hover:opacity-90" : "border-slate-200 hover:border-[#132F5B] hover:shadow-md"
        }">
        <div class="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition ${
          isDev ? "bg-slate-100 text-slate-400" : "bg-teal-50 text-teal-800 group-hover:bg-[#132F5B] group-hover:text-white"
        }">
          <i class="fa-solid ${l.ikon} text-lg"></i>
        </div>
        <div class="min-w-0">
          <h4 class="text-sm font-bold ${isDev ? "text-slate-600" : "text-slate-800 group-hover:text-[#132F5B]"}">${escapeHtml(l.nama)}</h4>
          ${isDev
            ? `<span class="inline-block mt-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-700">Dalam Pengembangan</span>`
            : `<span class="inline-block mt-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200"><i class="fa-solid fa-gavel mr-1"></i>Buka Meja Sidang</span>`
          }
        </div>
      </button>
    `;
  }).join("");

  container.querySelectorAll("[data-tpk-open-layanan]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const layanan = getLayananByKode(btn.dataset.tpkOpenLayanan);
      if (layanan.status_dev === "dev") {
        return Swal.fire({
          title: layanan.nama,
          text: "Modul layanan ini sedang dalam tahap pengembangan dan akan segera diaktifkan di SAKTI.",
          icon: "info",
          confirmButtonText: "Mengerti",
          confirmButtonColor: "#132F5B"
        });
      }
      enterTpkWorkspace(layanan.kode);
    });
  });
}

function showTpkPortal() {
  document.getElementById("tpk-sub-portal")?.classList.remove("hidden");
  document.getElementById("tpk-sub-workspace")?.classList.add("hidden");
  document.getElementById("btn-tpk-portal")?.classList.add("text-amber-300", "bg-white/10");
  setMobTpkState(false);
}

// Entry Point Panel TPK (Dipanggil dari auth.js)
export async function showTpkView(userData, mode = "portal") {
  allTpkRawList = [];
  layananJadwalList = [];
  document.getElementById("view-profil")?.classList.add("hidden");
  document.getElementById("view-beranda")?.classList.add("hidden");
  document.getElementById("view-pengelola")?.classList.add("hidden");
  document.getElementById("view-verifikator")?.classList.add("hidden");
  document.getElementById("view-tpk")?.classList.remove("hidden");

  const jabTpk = userData.jabatan_tpk || "Anggota Tim Penilai Kinerja";
  const isKetua = Boolean(userData.is_ketua_tpk);

  document.getElementById("tpk-portal-jabatan").textContent = jabTpk;
  document.getElementById("tpk-portal-akun").textContent = `Login sebagai: ${userData.nama || "-"}`;
  document.getElementById("tpk-portal-ketua-badge")?.classList.toggle("hidden", !isKetua);

  const roleBadge = document.getElementById("tpk-ws-role-badge");
  if (roleBadge) {
    roleBadge.innerHTML = isKetua
      ? `<i class="fa-solid fa-star text-amber-500 mr-1.5"></i>${escapeHtml(jabTpk)} (Hak Kunci)`
      : `<i class="fa-solid fa-gavel mr-1.5"></i>${escapeHtml(jabTpk)}`;
  }

  renderPortalTpk();
  if (mode === "portal") {
    showTpkPortal();
  } else {
    await enterTpkWorkspace(activeKodeLayanan);
  }
}

async function enterTpkWorkspace(kodeLayanan) {
  activeKodeLayanan = kodeLayanan;
  const layanan = getActiveLayanan();
  const kt = layanan.kolom_target || {};

  document.getElementById("tpk-sub-portal")?.classList.add("hidden");
  document.getElementById("tpk-sub-workspace")?.classList.remove("hidden");
  document.getElementById("btn-tpk-portal")?.classList.add("text-amber-300", "bg-white/10");
  setMobTpkState(true);

  const selWs = document.getElementById("tpk-ws-layanan");
  if (selWs) {
    selWs.innerHTML = getTpkLayananReady()
      .map((l) => `<option value="${l.kode}">${escapeHtml(l.nama)}</option>`)
      .join("");
    selWs.value = activeKodeLayanan;
  }

  document.getElementById("tpk-ws-judul").textContent = `Meja Sidang TPK — ${layanan.nama}`;
  document.getElementById("tpk-th-target").textContent = kt.header || "Tujuan";

  await loadUnorMap();
  anggotaTpkList = await loadAnggotaTpk();
  await loadJadwalTpk();
  await loadUsulanMasukTpk(allTpkRawList.length === 0);
}

async function loadJadwalTpk(forceRefresh = false) {
  const layanan = getActiveLayanan();
  const { daftar, aktif } = await loadJadwalLayanan(layanan, forceRefresh);
  activeJadwalAktif = aktif.length > 0 ? aktif : daftar;

  const sel = document.getElementById("tpk-filter-periode");
  if (!sel) return;

  const prev = sel.value;
  const optsHtml = activeJadwalAktif.length > 0
    ? activeJadwalAktif.map((item) => {
        const label = formatLabelJadwal(item, Boolean(layanan.tampilkan_rentang_jadwal));
        return `<option value="${escapeHtml(item.nama)}">${escapeHtml(label)}</option>`;
      }).join("")
    : `<option value="">-- Belum ada ${escapeHtml(layanan.jadwal_label || "jadwal")} aktif --</option>`;

  sel.innerHTML = optsHtml;
  const names = activeJadwalAktif.map((x) => x.nama);
  sel.value = (prev && names.includes(prev)) ? prev : (names[0] || "");
}

// Single-field query hemat kuota Spark & 0 composite index (Reguler + Rahasia yg masuk TPK)
async function loadUsulanMasukTpk(forceFetch = true) {
  if (forceFetch) {
    setLoading(true);
    try {
      const qReg = query(collection(db, "usulan"), where("masuk_tpk", "==", true));
      const qRah = query(collection(db, "usulan_rahasia"), where("masuk_tpk", "==", true));

      const [snapReg, snapRah] = await Promise.all([
        getDocs(qReg),
        getDocs(qRah).catch((e) => {
          console.warn("Gagal memuat usulan_rahasia TPK:", e);
          return { docs: [] };
        })
      ]);

      const regList = snapReg.docs.map((d) => ({ id: d.id, _koleksi: "usulan", ...d.data() }));
      const rahList = snapRah.docs.map((d) => ({ id: d.id, _koleksi: "usulan_rahasia", is_rahasia: true, ...d.data() }));
      allTpkRawList = [...regList, ...rahList];
    } catch (err) {
      console.error(err);
      Swal.fire("Gagal Memuat Data Sidang", err.message, "error");
    } finally {
      setLoading(false);
    }
  }

  applyLayananAndJadwalFilter();
}

function applyLayananAndJadwalFilter() {
  const layanan = getActiveLayanan();
  const selectedJadwal = getSelectedJadwal();

  layananJadwalList = getExportListChronological(
    allTpkRawList.filter((u) =>
      (u.kode_layanan || "kp") === layanan.kode &&
      (!selectedJadwal || getJadwalValue(u, layanan) === selectedJadwal)
    )
  );

  updateStatistikTpk();
  populateUnorFilterTpk();
  renderDaftarTpk();
}

function updateStatistikTpk() {
  const total = layananJadwalList.length;
  const sudah = layananJadwalList.filter((u) => Boolean(getMyKeputusan(u))).length;
  const menunggu = layananJadwalList.filter((u) => !getMyKeputusan(u) && !u.tpk_terkunci).length;
  const terkunci = layananJadwalList.filter((u) => Boolean(u.tpk_terkunci)).length;

  document.getElementById("stat-tpk-total").textContent = total;
  document.getElementById("stat-tpk-menunggu").textContent = menunggu;
  document.getElementById("stat-tpk-sudah").textContent = sudah;
  document.getElementById("stat-tpk-terkunci").textContent = terkunci;
}

function populateUnorFilterTpk() {
  const sel = document.getElementById("tpk-filter-unor");
  if (!sel) return;
  const prev = sel.value;
  const uniqueUnor = Array.from(new Set(layananJadwalList.map((u) => u.unor_induk).filter(Boolean))).sort();
  sel.innerHTML = `<option value="">Semua SKPD (${uniqueUnor.length})</option>` +
    uniqueUnor.map((un) => `<option value="${escapeHtml(un)}">${escapeHtml(getUnorPendek(un))}</option>`).join("");
  if (prev && uniqueUnor.includes(prev)) sel.value = prev;
}

function renderDaftarTpk() {
  const tbody = document.getElementById("tbody-tpk-panel");
  const cardsEl = document.getElementById("cards-tpk-panel");
  if (!tbody) return;

  const layanan = getActiveLayanan();
  const kt = layanan.kolom_target || {};
  const statusSaya = document.getElementById("tpk-filter-keputusan")?.value || "";
  const unorFilter = document.getElementById("tpk-filter-unor")?.value || "";
  const keyword = (document.getElementById("tpk-search")?.value || "").trim().toLowerCase();

  const filtered = layananJadwalList.filter((u) => {
    const myKep = getMyKeputusan(u);
    let matchKep = true;
    if (statusSaya === "belum") matchKep = !myKep && !u.tpk_terkunci;
    else if (statusSaya === "sudah") matchKep = Boolean(myKep);
    else if (statusSaya === "terkunci") matchKep = Boolean(u.tpk_terkunci);

    const matchUnor = !unorFilter || u.unor_induk === unorFilter;
    const matchText = !keyword ||
      (u.nama || "").toLowerCase().includes(keyword) ||
      (u.nip || "").includes(keyword) ||
      (u.data_spesifik?.jabatan_tujuan || "").toLowerCase().includes(keyword) ||
      (u.data_spesifik?.nama_unit_tujuan || "").toLowerCase().includes(keyword) ||
      (u.data_spesifik?.[kt.field] || "").toLowerCase().includes(keyword);

    return matchKep && matchUnor && matchText;
  });

  lastFilteredList = filtered;

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="px-4 py-10 text-center text-slate-400">Tidak ada usulan sidang TPK pada jadwal &amp; filter ini.</td></tr>`;
    if (cardsEl) {
      cardsEl.innerHTML = `<div class="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs text-slate-400">Tidak ada usulan sidang TPK pada jadwal &amp; filter ini.</div>`;
    }
    return;
  }

  // 1. Render Tabel Desktop / Tablet
  tbody.innerHTML = filtered.map((u, i) => {
    const sp = u.snapshot_profil || {};
    const ds = u.data_spesifik || {};
    const targetMain = formatTargetUsulanText(u, layanan, getUnorPendek);
    const sum = summarizePenilaianTpk(u, anggotaTpkList);
    const rekom = u.rekomendasi_verifikator_tpk || "";
    const myKep = getMyKeputusan(u);

    const btnLabel = u.tpk_terkunci
      ? `<i class="fa-solid fa-lock mr-1"></i>Lihat`
      : myKep
        ? `<i class="fa-solid fa-pen mr-1"></i>Ubah`
        : `<i class="fa-solid fa-gavel mr-1"></i>Beri Pertimbangan`;
    const btnCls = u.tpk_terkunci
      ? "bg-slate-700 hover:bg-slate-800 text-white"
      : myKep
        ? "bg-[#132F5B] hover:bg-[#0B1D3A] text-white"
        : "bg-amber-400 hover:bg-amber-300 text-slate-900";

    return `
      <tr class="hover:bg-slate-50/80 transition ${!myKep && !u.tpk_terkunci ? "bg-amber-50/25" : ""}">
        <td class="px-3.5 py-3">${i + 1}</td>
        <td class="px-3.5 py-3">
          <p class="font-bold text-slate-900 leading-snug">${escapeHtml(u.nama)}</p>
          <p class="text-[11px] font-mono text-slate-500">${escapeHtml(u.nip)}</p>
          <p class="text-[11px] text-slate-600 mt-0.5">${escapeHtml(sp.nama_jabatan || "-")}${sp.jenjang_jf ? ` • ${escapeHtml(sp.jenjang_jf)}` : ""}</p>
          <p class="text-[11px] font-semibold text-[#132F5B] mt-0.5" title="${escapeHtml(u.unor_induk || "")}">${escapeHtml(getUnorPendek(u.unor_induk))}</p>
          ${u.is_rahasia
            ? `<span class="inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200"><i class="fa-solid fa-lock mr-1"></i>Rahasia • ${escapeHtml(u.sumber_instruksi || "Arahan Pimpinan")}</span>`
            : ""}
        </td>
        <td class="px-3.5 py-3">
          <p class="font-bold text-slate-800">${escapeHtml(targetMain)}</p>
          <p class="text-[11px] text-slate-500 mt-0.5">(${escapeHtml(formatTargetSubText(u, layanan, getUnorPendek))})</p>
          ${layanan.perlu_rencana_penempatan ? formatRencanaPenempatanHtml(u, getUnorPendek) : ""}
        </td>
        <td class="px-3.5 py-3 space-y-1">
          ${rekom ? `<span class="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${getRekomendasiBadgeClass(rekom)}">${escapeHtml(rekom)}</span>` : ""}
          <p class="text-[11px] text-slate-700 whitespace-pre-line leading-snug">${escapeHtml(u.catatan_pertimbangan_tpk || "-")}</p>
        </td>
        <td class="px-3.5 py-3 space-y-1.5">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-[10px] text-slate-500 font-semibold">Saya:</span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${getKeputusanBadgeClass(myKep || "Belum Menilai")}">
              ${escapeHtml(myKep || "Belum Menilai")}
            </span>
            ${u.tpk_terkunci ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-white"><i class="fa-solid fa-lock mr-1"></i>Terkunci</span>` : ""}
          </div>
          <p class="text-[11px] text-slate-600 font-medium">${sum.sudah}/${sum.total} Tim (${sum.setuju} Setuju • ${sum.tunda} Tunda • ${sum.tolak} Tolak)</p>
        </td>
        <td class="px-3.5 py-3 text-right whitespace-nowrap">
          <div class="inline-flex items-center gap-1.5">
            ${u.folder_gdrive_url
              ? `<a href="${u.folder_gdrive_url}" target="_blank" title="Buka Berkas Usul"
                   class="px-2.5 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-800 font-semibold transition">
                   <i class="fa-brands fa-google-drive"></i>
                 </a>`
              : ""}
            <button type="button" data-tpk-nilai-id="${u.id}"
              class="px-3 py-1.5 rounded-lg font-bold transition ${btnCls}">
              ${btnLabel}
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join("");

  // 2. Render Kartu Nyaman untuk Layar HP / PWA
  if (cardsEl) {
    cardsEl.innerHTML = filtered.map((u) => {
      const sp = u.snapshot_profil || {};
      const ds = u.data_spesifik || {};
      const targetMain = formatTargetUsulanText(u, layanan, getUnorPendek);
      const sum = summarizePenilaianTpk(u, anggotaTpkList);
      const rekom = u.rekomendasi_verifikator_tpk || "";
      const myKep = getMyKeputusan(u);

      const btnLabel = u.tpk_terkunci
        ? `<i class="fa-solid fa-lock mr-1.5"></i>Lihat Hasil Sidang`
        : myKep
          ? `<i class="fa-solid fa-pen mr-1.5"></i>Ubah Keputusan Saya`
          : `<i class="fa-solid fa-gavel mr-1.5"></i>Beri Pertimbangan`;
      const btnCls = u.tpk_terkunci
        ? "bg-slate-700 hover:bg-slate-800 text-white"
        : myKep
          ? "bg-[#132F5B] hover:bg-[#0B1D3A] text-white"
          : "bg-amber-400 hover:bg-amber-300 text-slate-900";

      return `
        <div class="bg-white rounded-2xl border ${!myKep && !u.tpk_terkunci ? "border-amber-300" : "border-slate-200"} p-4 shadow-sm space-y-3 text-xs">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <p class="font-bold text-slate-900 text-sm leading-snug">${escapeHtml(u.nama)}</p>
              <p class="text-[11px] font-mono text-slate-500">${escapeHtml(u.nip)}</p>
              <p class="text-[11px] font-semibold text-[#132F5B] mt-0.5">${escapeHtml(getUnorPendek(u.unor_induk))}</p>
              ${u.is_rahasia
                ? `<span class="inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200"><i class="fa-solid fa-lock mr-1"></i>Rahasia • ${escapeHtml(u.sumber_instruksi || "Arahan Pimpinan")}</span>`
                : ""}
            </div>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${getKeputusanBadgeClass(myKep || "Belum Menilai")}">
              ${escapeHtml(myKep || "Belum Menilai")}
            </span>
          </div>

          <div class="grid grid-cols-2 gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-100 text-[11px]">
            <div>
              <span class="text-slate-400 block">Jabatan Saat Ini</span>
              <strong class="text-slate-800">${escapeHtml(sp.nama_jabatan || "-")}${sp.jenjang_jf ? ` (${escapeHtml(sp.jenjang_jf)})` : ""}</strong>
            </div>
            <div>
              <span class="text-slate-400 block">${escapeHtml(kt.header || "Tujuan")}</span>
              <strong class="text-[#132F5B]">${escapeHtml(targetMain)}</strong>
              <span class="block text-[10px] text-slate-500">${escapeHtml(formatTargetSubText(u, layanan, getUnorPendek))}</span>
            </div>
          </div>

          ${layanan.perlu_rencana_penempatan && u.rencana_penempatan?.mode
            ? `<div>${formatRencanaPenempatanHtml(u, getUnorPendek)}</div>`
            : ""}

          <div class="p-2.5 rounded-xl bg-teal-50/70 border border-teal-200/80 space-y-1">
            <div class="flex flex-wrap items-center justify-between gap-1">
              <span class="text-[10px] font-bold text-teal-900 uppercase">Pertimbangan BKPSDM</span>
              ${rekom ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${getRekomendasiBadgeClass(rekom)}">${escapeHtml(rekom)}</span>` : ""}
            </div>
            <p class="text-[11px] text-slate-700 whitespace-pre-line leading-snug">${escapeHtml(u.catatan_pertimbangan_tpk || "-")}</p>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
            <span><strong>${sum.sudah}/${sum.total}</strong> Tim (${sum.setuju} Setuju • ${sum.tunda} Tunda • ${sum.tolak} Tolak)</span>
            ${u.tpk_terkunci ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-white"><i class="fa-solid fa-lock mr-1"></i>Terkunci</span>` : ""}
          </div>

          <div class="flex items-center gap-2 pt-1">
            ${u.folder_gdrive_url
              ? `<a href="${u.folder_gdrive_url}" target="_blank"
                   class="px-3 py-2.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold transition shrink-0">
                   <i class="fa-brands fa-google-drive mr-1"></i>Berkas
                 </a>`
              : ""}
            <button type="button" data-tpk-nilai-id="${u.id}"
              class="flex-1 py-2.5 px-3 rounded-xl font-bold transition text-center ${btnCls}">
              ${btnLabel}
            </button>
          </div>
        </div>
      `;
    }).join("");
  }

  document.querySelectorAll("[data-tpk-nilai-id]").forEach((btn) => {
    btn.addEventListener("click", () => openModalNilaiTpk(btn.dataset.tpkNilaiId));
  });
}

// ================= MODAL PERTIMBANGAN & KEPUTUSAN TPK =================
function buildRingkasanUsulanTpkHtml(u, layanan) {
  const sp = u.snapshot_profil || {};
  const ds = u.data_spesifik || {};
  const unitLengkap = sp.nama_unit_kerja ? `${sp.nama_unit_kerja} — ${u.unor_induk}` : (u.unor_induk || "-");

  const specFields = layanan.fields
    .filter((f) => {
      if (f.type === "jadwal" || f.type === "periode_kp" || f.id === "pangkat_tujuan" || f.id === "nip_atasan") return false;
      if (ds.jenis_penempatan === "Tetap di Unit Kerja Asal" && ["unor_induk_tujuan", "jenis_unit_tujuan", "nama_unit_tujuan"].includes(f.id)) return false;
      return true;
    })
    .map((f) => {
      let val = escapeHtml(ds[f.id] || "-");
      if (
        f.id === "jenjang_tujuan" ||
        f.id === "golongan_tujuan" ||
        f.id === "jabatan_tujuan" ||
        f.id === "kelas_jabatan_tujuan" ||
        f.id === "unor_induk_tujuan" ||
        f.id === "nama_unit_tujuan"
      ) {
        val = `<span class="font-bold text-[#132F5B]">${val}</span>`;
      } else if (f.type === "date") {
        val = escapeHtml(formatTglSingkat(ds[f.id]) || "-");
      }
      const spanCls = f.id === "alasan_mutasi" ? "sm:col-span-2" : "";
      return `
        <div class="${spanCls}">
          <p class="text-[10px] text-slate-400 font-medium">${escapeHtml(f.label)}</p>
          <p class="font-semibold text-slate-800 mt-0.5 whitespace-pre-line">${val}</p>
        </div>
      `;
    }).join("");

  return `
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
    ${u.is_rahasia
        ? `<div class="sm:col-span-2 p-2.5 rounded-xl bg-rose-50 border border-rose-200 space-y-1">
             <p class="text-[10px] text-rose-800 font-extrabold uppercase"><i class="fa-solid fa-lock mr-1"></i>Mutasi Khusus / Rahasia — ${escapeHtml(u.sumber_instruksi || "Arahan Pimpinan")}</p>
             ${u.catatan_instruksi ? `<p class="text-xs text-slate-700 whitespace-pre-line">${escapeHtml(u.catatan_instruksi)}</p>` : ""}
           </div>`
        : ""}
      <div class="sm:col-span-2">
        <p class="text-[10px] text-slate-400 font-medium">Unit Kerja / SKPD</p>
        <p class="font-semibold text-slate-800 mt-0.5">${escapeHtml(unitLengkap)}</p>
      </div>
      <div>
        <p class="text-[10px] text-slate-400 font-medium">Jabatan Saat Ini</p>
        <p class="font-semibold text-slate-800 mt-0.5">
          ${escapeHtml(sp.nama_jabatan || "-")}${sp.jenjang_jf ? ` • ${escapeHtml(sp.jenjang_jf)}` : ""}${sp.tmt_jabatan ? ` (TMT ${escapeHtml(formatTglSingkat(sp.tmt_jabatan))})` : ""}
        </p>
      </div>
      <div>
        <p class="text-[10px] text-slate-400 font-medium">Golongan / Pangkat</p>
        <p class="font-semibold text-slate-800 mt-0.5">${escapeHtml(sp.golongan || "-")}${sp.pangkat ? ` (${escapeHtml(sp.pangkat)})` : ""}</p>
      </div>
      <div class="sm:col-span-2 border-t border-slate-200/80 pt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5">
        ${specFields}
      </div>
      ${layanan.perlu_rencana_penempatan
        ? `<div class="sm:col-span-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200">
              <p class="text-[10px] text-amber-800 font-bold uppercase"><i class="fa-solid fa-route mr-1"></i>Rencana Penempatan (Usulan BKPSDM)</p>
              <p class="font-bold text-slate-900 mt-0.5">${escapeHtml(formatRencanaPenempatanText(u, getUnorPendek) || "Belum ditentukan")}</p>
            </div>`
        : ""}

      ${u.folder_gdrive_url
        ? `<div class="sm:col-span-2 pt-2 border-t border-slate-200/80 flex justify-end">
             <a href="${u.folder_gdrive_url}" target="_blank"
               class="inline-flex items-center px-3.5 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-bold transition">
               <i class="fa-brands fa-google-drive mr-1.5"></i>Buka Berkas Usul (Google Drive)
             </a>
           </div>`
        : ""
      }
    </div>
  `;
}

function setPilihanKeputusanUI(keputusan) {
  document.getElementById("tpkn-keputusan").value = keputusan || "";

  document.querySelectorAll(".tpkn-opt-btn").forEach((btn) => {
    const val = btn.dataset.tpknPilih;
    const isSel = val === keputusan;
    btn.className = "tpkn-opt-btn py-2.5 px-3 rounded-xl border-2 font-bold transition flex items-center justify-center gap-1.5 ";

    if (isSel && val === "Setuju") {
      btn.className += "border-emerald-600 bg-emerald-50 text-emerald-900 shadow-xs";
    } else if (isSel && val === "Tunda") {
      btn.className += "border-amber-500 bg-amber-50 text-amber-900 shadow-xs";
    } else if (isSel && val === "Tolak") {
      btn.className += "border-rose-600 bg-rose-50 text-rose-900 shadow-xs";
    } else {
      btn.className += "border-slate-200 bg-white hover:border-slate-300 text-slate-700";
    }
  });

  const hintEl = document.getElementById("tpkn-alasan-hint");
  if (hintEl) {
    if (keputusan === "Tunda" || keputusan === "Tolak") {
      hintEl.className = "font-bold text-rose-600";
      hintEl.textContent = "(Wajib diisi untuk keputusan " + keputusan + ")";
    } else if (keputusan === "Setuju") {
      hintEl.className = "font-normal text-slate-400";
      hintEl.textContent = "(Opsional untuk keputusan Setuju)";
    } else {
      hintEl.className = "font-normal text-slate-400";
      hintEl.textContent = "(Wajib diisi jika memilih Tunda atau Tolak)";
    }
  }
}

async function openModalNilaiTpk(id) {
  const u = allTpkRawList.find((x) => x.id === id);
  if (!u) return;
  activeModalItem = u;

  anggotaTpkList = await loadAnggotaTpk();
  const layanan = getLayananByKode(u.kode_layanan || activeKodeLayanan);
  const jadwalVal = getJadwalValue(u, layanan);
  const myUid = getMyUid();
  const myData = (myUid && u.penilaian_tpk?.[myUid]) || null;

  document.getElementById("tpkn-title").textContent = `Pertimbangan Sidang TPK — ${layanan.nama_singkat || layanan.nama}`;
  document.getElementById("tpkn-subtitle").textContent = `${u.nama} / ${u.nip}${jadwalVal ? ` • ${jadwalVal}` : ""}`;

  document.getElementById("tpkn-info-box").innerHTML = buildRingkasanUsulanTpkHtml(u, layanan);

  const rekom = u.rekomendasi_verifikator_tpk || "Belum Ditentukan";
  const badgeEl = document.getElementById("tpkn-rekom-badge");
  badgeEl.textContent = rekom;
  badgeEl.className = `px-2 py-0.5 rounded-full text-[10px] font-bold ${getRekomendasiBadgeClass(u.rekomendasi_verifikator_tpk)}`;
  document.getElementById("tpkn-catatan-bkpsdm").textContent = u.catatan_pertimbangan_tpk || "Tidak ada catatan pertimbangan.";

  document.getElementById("tpkn-lock-info").textContent = u.tpk_terkunci
    ? `Terkunci oleh ${u.tpk_dikunci_oleh || "-"}`
    : "Sidang terbuka";
  document.getElementById("tpkn-musyawarah-box").innerHTML = buildMusyawarahTpkHtml(u, anggotaTpkList, myUid);

  const isLocked = Boolean(u.tpk_terkunci);
  document.getElementById("tpkn-locked-banner")?.classList.toggle("hidden", !isLocked);
  document.getElementById("form-tpk-nilai")?.classList.toggle("hidden", isLocked);

  setPilihanKeputusanUI(myData?.keputusan || "");
  document.getElementById("tpkn-alasan").value = myData?.alasan || "";

  // Tombol Kunci / Buka Kunci khusus Ketua TPK
  const btnLock = document.getElementById("btn-tpkn-toggle-lock");
  const isKetua = isKetuaTpkUser();
  btnLock.classList.toggle("hidden", !isKetua);
  if (isKetua) {
    if (isLocked) {
      btnLock.className = "px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-900 font-bold transition";
      btnLock.innerHTML = `<i class="fa-solid fa-lock-open mr-1.5"></i>Buka Kunci Sidang`;
    } else {
      btnLock.className = "px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white font-bold transition";
      btnLock.innerHTML = `<i class="fa-solid fa-lock mr-1.5"></i>Kunci Hasil Sidang TPK`;
    }
  }

  document.getElementById("modal-tpk-nilai").classList.remove("hidden");
}

// ================= EVENT LISTENERS PANEL TPK =================
document.querySelectorAll(".tpkn-opt-btn").forEach((btn) => {
  btn.addEventListener("click", () => setPilihanKeputusanUI(btn.dataset.tpknPilih));
});

document.getElementById("form-tpk-nilai")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activeModalItem) return;

  const keputusan = document.getElementById("tpkn-keputusan").value;
  const alasan = document.getElementById("tpkn-alasan").value.trim();

  if (!keputusan) {
    return Swal.fire("Pilih Keputusan", "Silakan pilih Setuju, Tunda, atau Tolak terlebih dahulu.", "warning");
  }
  if ((keputusan === "Tunda" || keputusan === "Tolak") && !alasan) {
    return Swal.fire("Alasan Wajib Diisi", `Untuk keputusan "${keputusan}", mohon tuliskan alasan atau catatan pertimbangan Anda.`, "warning");
  }

  const user = window.CURRENT_USER || {};
  const myUid = getMyUid();
  if (!myUid) return;

  setLoading(true);
  try {
    const entry = {
      nama: user.nama || "-",
      jabatan_tpk: user.jabatan_tpk || "Anggota TPK",
      urutan_tpk: Number(user.urutan_tpk || 99),
      is_ketua_tpk: Boolean(user.is_ketua_tpk),
      keputusan,
      alasan,
      updated_at: new Date().toISOString()
    };

    const colName = activeModalItem._koleksi || "usulan";
    await updateDoc(doc(db, colName, activeModalItem.id), {
      [`penilaian_tpk.${myUid}`]: entry,
      updated_at: serverTimestamp()
    });

    document.getElementById("modal-tpk-nilai").classList.add("hidden");
    await loadUsulanMasukTpk(true);
    Swal.fire("Keputusan Tersimpan", `Keputusan "${keputusan}" Anda telah tercatat dalam panel musyawarah TPK.`, "success");
  } catch (err) {
    console.error(err);
    Swal.fire("Gagal Menyimpan", err.message, "error");
  } finally {
    setLoading(false);
  }
});

document.getElementById("btn-tpkn-toggle-lock")?.addEventListener("click", async () => {
  if (!activeModalItem || !isKetuaTpkUser()) return;
  const targetLock = !activeModalItem.tpk_terkunci;

  const ok = await Swal.fire({
    title: targetLock ? "Kunci Hasil Sidang TPK?" : "Buka Kembali Sidang TPK?",
    text: targetLock
      ? "Setelah dikunci, seluruh anggota TPK tidak dapat lagi mengubah keputusan pada usulan ini."
      : "Anggota TPK akan kembali dapat mengisi atau memperbarui keputusannya.",
    icon: "question",
    showCancelButton: true,
    reverseButtons: true,
    cancelButtonText: "Batal",
    confirmButtonText: targetLock ? "Ya, Kunci Sekarang" : "Ya, Buka Kunci",
    confirmButtonColor: targetLock ? "#132F5B" : "#d97706"
  });
  if (!ok.isConfirmed) return;

  setLoading(true);
  try {
    const user = window.CURRENT_USER || {};
    const actor = `${user.nama || "Ketua TPK"} (${user.jabatan_tpk || "Ketua TPK"})`;
    await toggleKunciSidangTpk(activeModalItem.id, targetLock, actor, activeModalItem._koleksi || "usulan");
    await loadUsulanMasukTpk(true);
    await openModalNilaiTpk(activeModalItem.id);
    Swal.fire("Berhasil", targetLock ? "Hasil sidang TPK telah dikunci." : "Kunci sidang TPK berhasil dibuka.", "success");
  } catch (err) {
    Swal.fire("Gagal", err.message, "error");
  } finally {
    setLoading(false);
  }
});

document.getElementById("btn-tpk-portal")?.addEventListener("click", showTpkPortal);
document.getElementById("btn-tpk-back-portal")?.addEventListener("click", showTpkPortal);
document.getElementById("tpk-ws-layanan")?.addEventListener("change", (e) => enterTpkWorkspace(e.target.value));

document.getElementById("card-stat-tpk-menunggu")?.addEventListener("click", () => {
  const sel = document.getElementById("tpk-filter-keputusan");
  if (sel) {
    sel.value = sel.value === "belum" ? "" : "belum";
    renderDaftarTpk();
  }
});

document.getElementById("tpk-filter-periode")?.addEventListener("change", () => applyLayananAndJadwalFilter());
document.getElementById("tpk-filter-keputusan")?.addEventListener("change", () => renderDaftarTpk());
document.getElementById("tpk-filter-unor")?.addEventListener("change", () => renderDaftarTpk());
document.getElementById("tpk-search")?.addEventListener("input", () => renderDaftarTpk());
document.getElementById("btn-tpk-refresh")?.addEventListener("click", () => loadUsulanMasukTpk(true));

document.getElementById("btn-close-tpkn")?.addEventListener("click", () => document.getElementById("modal-tpk-nilai").classList.add("hidden"));
document.getElementById("btn-batal-tpkn")?.addEventListener("click", () => document.getElementById("modal-tpk-nilai").classList.add("hidden"));

document.getElementById("btn-tpk-xlsx")?.addEventListener("click", () => {
  if (lastFilteredList.length === 0) return Swal.fire("Data Kosong", "Tidak ada data sidang untuk diunduh.", "info");
  exportRisalahTpkExcel({
    list: lastFilteredList,
    layanan: getActiveLayanan(),
    jadwal: getSelectedJadwal(),
    anggotaList: anggotaTpkList,
    getUnorPendek
  });
});

document.getElementById("btn-tpk-pdf")?.addEventListener("click", () => {
  if (lastFilteredList.length === 0) return Swal.fire("Data Kosong", "Tidak ada data sidang untuk diunduh.", "info");
  exportRisalahTpkPdf({
    list: lastFilteredList,
    layanan: getActiveLayanan(),
    jadwal: getSelectedJadwal(),
    anggotaList: anggotaTpkList,
    getUnorPendek
  });
});