import { auth, db } from "./firebase-config.js";
import {
  collection, query, where, getDocs, getDoc, doc, addDoc, updateDoc, deleteDoc, serverTimestamp, arrayUnion
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  DEFAULT_LAYANAN, GAS_GDRIVE_URL, getLayananByKode, getReadyLayanan,
  formatTargetUsulanText, formatTargetSubText, formatPenempatanUsulanText, bindSmartMutasiFields
} from "./layanan-forms.js";
import { REF_GOLONGAN_PNS, REF_JENJANG_JF, getStatusBadgeClass } from "./referensi-statis.js";
import {
  setLoading, escapeHtml, formatWaktuID, formatTglSingkat,
  getTahunDariPeriode, renderSmartPagination, getExportListChronological
} from "./ui-utils.js";
import {
  loadJadwalLayanan, formatLabelJadwal, cekKonflikUsulan,
  canVervalLayanan, isKoordinatorLayananUser
} from "./jadwal-helper.js";
import {
  openPengaturanKhususLayanan, openPengaturanSistem, setPengaturanCallbacks
} from "./panel-pengaturan.js";
import {
  getSkMode, formatJabatanSkHtml, formatJabatanPelaksanaSkHtml, formatRupiah,
  getSkSnapshotRow, formatUnitSkHtml, formatUnitAsalSkHtml, simpanDataSkManual,
  exportRekapSkManualExcel, exportRekapSkManualPdf
} from "./rekap-sk-manual.js";
import {
  loadAnggotaTpk, summarizePenilaianTpk, buildMusyawarahTpkHtml,
  getRekomendasiBadgeClass, toggleKunciSidangTpk,
  exportRisalahTpkExcel, exportRisalahTpkPdf,
  formatRencanaPenempatanHtml, formatRencanaPenempatanText
} from "./tpk-helper.js";
import { getMasterList } from "./profil.js";

let activeKodeLayanan = "kp";
let activeWorkspaceTab = "beranda";
let activeJadwalAktif = [];
let allUsulanList = [];
let lastFilteredList = [];
let admCurrentPage = 1;
let admPageSize = 10;
let activeVervalItem = null;
let unorShortMap = {};

let unorMasterList = [];
let activeSkModalItem = null;
let lastFilteredSkList = [];
let anggotaTpkList = [];
let lastFilteredTpkList = [];
let activeTpkDetailItem = null;

function getActiveLayanan() {
  return getLayananByKode(activeKodeLayanan);
}

function getVerifikatorTag() {
  const email = auth.currentUser?.email || "";
  if (email.includes("@")) return email.split("@")[0];
  return (window.CURRENT_USER?.nama || "verifikator").split(" ")[0].toLowerCase();
}

function getUnorPendek(namaLengkap = "") {
  return unorShortMap[namaLengkap] || namaLengkap || "-";
}

function getSelectedJadwal(id) {
  const el = document.getElementById(id);
  if (el && el.value) return el.value;
  return activeJadwalAktif[0]?.nama || "";
}

function getJadwalValue(u, layanan) {
  const ds = u?.data_spesifik || {};
  return ds[layanan.jadwal_field] || ds.periode_kp || ds.kelompok_usulan || "";
}

function isReadOnlyMode() {
  return !canVervalLayanan(window.CURRENT_USER, activeKodeLayanan);
}

function canAccessMutasiRahasia() {
  const user = window.CURRENT_USER;
  if (!user || activeKodeLayanan !== "mutasi_unor") return false;
  return user.role === "superadmin" || user.role === "pemantau" || canVervalLayanan(user, "mutasi_unor");
}

function canCreateMutasiRahasia() {
  const user = window.CURRENT_USER;
  if (!user || activeKodeLayanan !== "mutasi_unor") return false;
  return canVervalLayanan(user, "mutasi_unor");
}

function setHeaderAdminActive(activeBtnId) {
  ["btn-adm-portal", "btn-adm-pengaturan"].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    const isAct = id === activeBtnId;
    el.classList.toggle("text-amber-300", isAct);
    el.classList.toggle("bg-white/10", isAct);
  });
}

function setMobAdminState(mode, activeMobId) {
  const user = window.CURRENT_USER;
  const inWorkspace = mode === "workspace";
  const isSuperAdmin = user?.role === "superadmin";
  const isKoor = inWorkspace && isKoordinatorLayananUser(user, activeKodeLayanan);
  const hasTpk = inWorkspace && Boolean(getActiveLayanan().perlu_tpk);
  const hasManualSk = inWorkspace && getActiveLayanan().rekap_sk_mode === "manual";
  
  document.getElementById("mob-adm-sk")?.classList.toggle("hidden", !hasManualSk);
  document.getElementById("mob-adm-beranda")?.classList.toggle("hidden", !inWorkspace);
  document.getElementById("mob-adm-rekap")?.classList.toggle("hidden", !inWorkspace);
  document.getElementById("mob-adm-khusus")?.classList.toggle("hidden", !isKoor);
  document.getElementById("mob-btn-pengaturan")?.classList.toggle("hidden", inWorkspace || !isSuperAdmin);
  document.getElementById("mob-adm-tpk")?.classList.toggle("hidden", !hasTpk);

  const portalBtn = document.getElementById("mob-adm-portal");
  if (portalBtn) {
    portalBtn.innerHTML = inWorkspace
      ? `<i class="fa-solid fa-arrow-left text-base"></i><span>Layanan</span>`
      : `<i class="fa-solid fa-table-cells-large text-base"></i><span>Layanan</span>`;
  }

  document.querySelectorAll("#mob-nav-admin .mob-nav-item").forEach((b) => {
    const isAct = b.id === activeMobId;
    b.classList.toggle("text-[#132F5B]", isAct);
    b.classList.toggle("text-slate-500", !isAct);
  });
}

// Render Grid Kartu Layanan di Portal Verifikator / Pemantau / Super Admin (0 Firestore reads)
function renderPortalVerifikator(userData) {
  const container = document.getElementById("adm-grid-layanan");
  if (!container) return;

  container.innerHTML = DEFAULT_LAYANAN.filter((l) => l.aktif).map((l) => {
    const isDev = l.status_dev === "dev";
    let badgeHtml = "";

    if (isDev) {
      badgeHtml = `<span class="inline-block mt-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-700">Dalam Pengembangan</span>`;
    } else if (userData.role === "superadmin") {
      badgeHtml = `<span class="inline-block mt-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-200">Super Admin • Akses Penuh</span>`;
    } else if (isKoordinatorLayananUser(userData, l.kode)) {
      badgeHtml = `<span class="inline-block mt-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-200">★ Koordinator Layanan</span>`;
    } else if (canVervalLayanan(userData, l.kode)) {
      badgeHtml = `<span class="inline-block mt-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-800 border border-indigo-200">Verifikator</span>`;
    } else {
      badgeHtml = `<span class="inline-block mt-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200"><i class="fa-regular fa-eye mr-1"></i>Mode Pemantau</span>`;
    }

    return `
      <button type="button" data-adm-open-layanan="${l.kode}"
        class="text-left bg-white border rounded-2xl p-4 transition flex items-start gap-3.5 group ${
          isDev ? "border-slate-200 opacity-70 hover:opacity-90" : "border-slate-200 hover:border-[#132F5B] hover:shadow-md"
        }">
        <div class="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition ${
          isDev ? "bg-slate-100 text-slate-400" : "bg-indigo-50 text-[#132F5B] group-hover:bg-[#132F5B] group-hover:text-white"
        }">
          <i class="fa-solid ${l.ikon} text-lg"></i>
        </div>
        <div class="min-w-0">
          <h4 class="text-sm font-bold ${isDev ? "text-slate-600" : "text-slate-800 group-hover:text-[#132F5B]"}">${escapeHtml(l.nama)}</h4>
          ${badgeHtml}
        </div>
      </button>
    `;
  }).join("");

  container.querySelectorAll("[data-adm-open-layanan]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const layanan = getLayananByKode(btn.dataset.admOpenLayanan);
      if (layanan.status_dev === "dev") {
        return Swal.fire({
          title: layanan.nama,
          text: "Modul layanan ini sedang dalam tahap pengembangan dan akan segera diaktifkan di SAKTI.",
          icon: "info",
          confirmButtonText: "Mengerti",
          confirmButtonColor: "#132F5B"
        });
      }
      enterVerifikatorWorkspace(layanan.kode, "beranda");
    });
  });
}

function showAdminPortal() {
  document.getElementById("adm-sub-portal")?.classList.remove("hidden");
  document.getElementById("adm-sub-workspace")?.classList.add("hidden");
  document.getElementById("adm-sub-pengaturan")?.classList.add("hidden");
  setHeaderAdminActive("btn-adm-portal");
  setMobAdminState("portal", "mob-adm-portal");
}

async function showAdminPengaturanSistem() {
  if (window.CURRENT_USER?.role !== "superadmin") return;
  document.getElementById("adm-sub-portal")?.classList.add("hidden");
  document.getElementById("adm-sub-workspace")?.classList.add("hidden");
  document.getElementById("adm-sub-pengaturan")?.classList.remove("hidden");
  setHeaderAdminActive("btn-adm-pengaturan");
  setMobAdminState("pengaturan", "mob-btn-pengaturan");
  await openPengaturanSistem();
}

async function enterVerifikatorWorkspace(kodeLayanan, tab = "beranda") {
  activeKodeLayanan = kodeLayanan;
  admCurrentPage = 1;
  const user = window.CURRENT_USER;
  const isKoor = isKoordinatorLayananUser(user, activeKodeLayanan);
  const hasTpk = Boolean(getActiveLayanan().perlu_tpk);
  const hasManualSk = getActiveLayanan().rekap_sk_mode === "manual";

  document.getElementById("adm-sub-portal")?.classList.add("hidden");
  document.getElementById("adm-sub-pengaturan")?.classList.add("hidden");
  document.getElementById("adm-sub-workspace")?.classList.remove("hidden");
  document.getElementById("btn-adm-tpk")?.classList.toggle("hidden", !hasTpk);
  setHeaderAdminActive("btn-adm-portal");

  const selWs = document.getElementById("adm-ws-layanan");
  if (selWs) {
    selWs.innerHTML = getReadyLayanan()
      .map((l) => `<option value="${escapeHtml(l.nama ? l.kode : l.kode)}">${escapeHtml(l.nama)}</option>`)
      .join("");
    selWs.value = activeKodeLayanan;
  }

  document.getElementById("btn-adm-sk")?.classList.toggle("hidden", !hasManualSk);
  document.getElementById("btn-adm-khusus")?.classList.toggle("hidden", !isKoor);

  let targetTab = tab;
  if (targetTab === "sk" && !hasManualSk) targetTab = "beranda";
  if (targetTab === "khusus" && !isKoor) targetTab = "beranda";
  if (targetTab === "tpk" && !hasTpk) targetTab = "beranda";

  updateLayananHeaderAndFilters();
  switchWorkspaceTab(targetTab);

  await loadUnorMap();
  await loadJadwalActiveLayanan();
  if (hasTpk) anggotaTpkList = await loadAnggotaTpk();
  await loadInstansiUsulan();

  if (targetTab === "khusus") {
    await openPengaturanKhususLayanan(user, activeKodeLayanan);
  }
}

function switchWorkspaceTab(tab) {
  activeWorkspaceTab = tab;
  ["beranda", "rekap", "tpk", "sk", "khusus"].forEach((t) => {
    const panel = document.getElementById(`adm-sub-${t}`);
    if (panel) panel.classList.toggle("hidden", t !== tab);
    const btn = document.getElementById(`btn-adm-${t}`);
    if (btn) {
      const isAct = t === tab;
      btn.classList.toggle("bg-[#132F5B]", isAct);
      btn.classList.toggle("text-white", isAct);
      btn.classList.toggle("bg-slate-100", !isAct);
      btn.classList.toggle("text-slate-700", !isAct);
      btn.classList.toggle("hover:bg-slate-200", !isAct);
    }
  });
  setMobAdminState("workspace", `mob-adm-${tab}`);
  if (tab === "khusus") {
    openPengaturanKhususLayanan(window.CURRENT_USER, activeKodeLayanan);
  }
  if (tab === "sk") {
    renderRekapSkVerifikator();
  }
  if (tab === "tpk") { renderSidangTpkVerifikator(); 
  }
}

async function renderSpecificEditFields(containerEl, layanan, ds = {}, unorAsal = "") {
  const adaFieldJf = layanan.fields.some((f) => f.type === "jabatan_fungsional");
  const listJf = adaFieldJf ? await getMasterList("jabatan_fungsional") : [];
  const adaFieldUnor = layanan.fields.some((f) => f.type === "unor_induk_tujuan");
  const listUnor = adaFieldUnor ? await getMasterList("unor_induk") : [];
  const adaFieldPel = layanan.fields.some((f) => f.type === "jabatan_pelaksana");
  const listPelaksana = adaFieldPel ? await getMasterList("jabatan_pelaksana") : [];
  const inputClass = "w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white";
  const readonlyClass = "w-full px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-slate-700";

  containerEl.innerHTML = layanan.fields.map((f) => {
    const val = ds[f.id] || "";

    if (f.type === "jadwal" || f.type === "periode_kp") {
      const hasVal = val && activeJadwalAktif.some((x) => x.nama === val);
      const opts = activeJadwalAktif.map((item) => {
        const label = formatLabelJadwal(item, Boolean(layanan.tampilkan_rentang_jadwal));
        return `<option value="${escapeHtml(item.nama)}" ${item.nama === val ? "selected" : ""}>${escapeHtml(label)}</option>`;
      });
      if (val && !hasVal) opts.unshift(`<option value="${escapeHtml(val)}" selected>${escapeHtml(val)}</option>`);
      return `<div>
        <label class="block font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <select name="${f.id}" required class="${inputClass}">${opts.join("")}</select>
      </div>`;
    }

    if (f.type === "golongan_tujuan") {
      return `<div>
        <label class="block font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <select name="${f.id}" data-gol-tujuan required class="${inputClass}">
          <option value="">-- Pilih --</option>
          ${REF_GOLONGAN_PNS.map((g) => `<option value="${g.gol}" ${g.gol === val ? "selected" : ""}>${g.gol} - ${g.pangkat}</option>`).join("")}
        </select>
      </div>`;
    }

    if (f.type === "jabatan_fungsional") {
      const opts = [...listJf];
      if (val && !opts.includes(val)) opts.unshift(val);
      return `<div>
        <label class="block font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <select name="${f.id}" required class="${inputClass}">
          <option value="">-- Pilih Jabatan Fungsional --</option>
          ${opts.map((j) => `<option value="${escapeHtml(j)}" ${j === val ? "selected" : ""}>${escapeHtml(j)}</option>`).join("")}
        </select>
      </div>`;
    }

    if (f.type === "jabatan_pelaksana") {
      const opts = [...listPelaksana];
      if (val && !opts.includes(val)) opts.unshift(val);
      return `<div class="sm:col-span-2">
        <label class="block font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <select name="${f.id}" required class="${inputClass}">
          <option value="">-- Pilih Jabatan Pelaksana --</option>
          ${opts.map((j) => `<option value="${escapeHtml(j)}" ${j === val ? "selected" : ""}>${escapeHtml(j)}</option>`).join("")}
        </select>
      </div>`;
    }

    if (f.type === "jenjang_tujuan") {
      return `<div>
        <label class="block font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <select name="${f.id}" required class="${inputClass}">
          <option value="">-- Pilih Jenjang --</option>
          ${REF_JENJANG_JF.map((j) => `<option value="${escapeHtml(j)}" ${j === val ? "selected" : ""}>${escapeHtml(j)}</option>`).join("")}
        </select>
      </div>`;
    }

    if (f.type === "readonly") {
      return `<div>
        <label class="block font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <input type="text" name="${f.id}" data-pangkat-tujuan value="${escapeHtml(val)}" readonly class="${readonlyClass}" />
      </div>`;
    }

    if (f.type === "nip_atasan") {
      return `<div class="sm:col-span-2">
        <label class="block font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <input type="text" name="${f.id}" data-nip-atasan value="${escapeHtml(val)}" maxlength="18" inputmode="numeric" class="${inputClass} font-mono" />
      </div>`;
    }

    if (f.type === "jenis_mutasi") {
      return `<div>
        <label class="block font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <select name="${f.id}" data-mut-jenis required class="${inputClass}">
          <option value="">-- Pilih --</option>
          ${(f.options || []).map((o) => `<option value="${escapeHtml(o)}" ${o === val ? "selected" : ""}>${escapeHtml(o)}</option>`).join("")}
        </select>
      </div>`;
    }

    if (f.type === "unor_induk_tujuan") {
      const opts = [...listUnor];
      if (val && !opts.includes(val)) opts.unshift(val);
      return `<div data-mut-wrap-unor class="sm:col-span-2">
        <label class="block font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <select name="${f.id}" data-mut-unor required class="${inputClass}">
          <option value="">-- Pilih SKPD Tujuan --</option>
          ${opts.map((u) => `<option value="${escapeHtml(u)}" ${u === val ? "selected" : ""}>${escapeHtml(u)}</option>`).join("")}
        </select>
      </div>`;
    }

    if (f.type === "jenis_unit_tujuan") {
      return `<div data-mut-wrap-jenis-unit>
        <label class="block font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <select name="${f.id}" data-mut-jenis-unit required class="${inputClass}">
          <option value="">-- Pilih Jenis Unit Tujuan --</option>
          ${(f.options || []).map((o) => `<option value="${escapeHtml(o)}" ${o === val ? "selected" : ""}>${escapeHtml(o)}</option>`).join("")}
        </select>
      </div>`;
    }

    if (f.type === "nama_unit_tujuan") {
      return `<div data-mut-wrap-nama-unit class="hidden">
        <label class="block font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <input type="text" name="${f.id}" data-mut-nama-unit value="${escapeHtml(val)}" placeholder="${escapeHtml(f.placeholder || "")}" class="${inputClass}" />
      </div>`;
    }

    if (f.type === "textarea") {
      return `<div class="sm:col-span-2">
        <label class="block font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <textarea name="${f.id}" rows="2" ${f.required ? "required" : ""} placeholder="${escapeHtml(f.placeholder || "")}" class="${inputClass}">${escapeHtml(val)}</textarea>
      </div>`;
    }

    if (f.type === "select") {
      const optsHtml = (f.options || []).map((o) => {
        const optVal = typeof o === "object" ? o.value : o;
        const optLbl = typeof o === "object" ? (o.label || o.value) : o;
        const isDis = typeof o === "object" && Boolean(o.disabled) && optVal !== val;
        return `<option value="${escapeHtml(optVal)}" ${optVal === val ? "selected" : ""} ${isDis ? "disabled" : ""}>${escapeHtml(optLbl)}</option>`;
      }).join("");
      return `<div>
        <label class="block font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <select name="${f.id}" ${f.required ? "required" : ""} class="${inputClass}">
          <option value="">-- Pilih --</option>
          ${optsHtml}
        </select>
      </div>`;
    }

    return `<div>
      <label class="block font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
      <input type="${f.type || "text"}" name="${f.id}" value="${escapeHtml(val)}" ${f.required ? "required" : ""} class="${inputClass}" />
    </div>`;
  }).join("");

  const selGol = containerEl.querySelector("[data-gol-tujuan]");
  const inpPangkat = containerEl.querySelector("[data-pangkat-tujuan]");
  if (selGol && inpPangkat) {
    selGol.addEventListener("change", (e) => {
      const found = REF_GOLONGAN_PNS.find((g) => g.gol === e.target.value);
      inpPangkat.value = found ? found.pangkat : "";
    });
  }

  const inpNip = containerEl.querySelector("[data-nip-atasan]");
  if (inpNip) {
    inpNip.addEventListener("input", (e) => {
      e.target.value = e.target.value.replace(/\D/g, "").slice(0, 18);
    });
  }
  bindSmartMutasiFields(containerEl, unorAsal);
}

function collectSpecificFields(containerEl) {
  const result = {};
  containerEl.querySelectorAll("input[name], select[name], textarea[name]").forEach((el) => {
    result[el.name] = (el.type === "text" || el.tagName === "TEXTAREA") ? el.value.trim() : el.value;
  });
  return result;
}

function buildSpecificInfoHTML(layanan, ds = {}) {
  const fields = layanan.fields.filter((f) => {
    if (f.type === "jadwal" || f.type === "periode_kp" || f.id === "pangkat_tujuan" || f.id === "nip_atasan") return false;
    if (ds.jenis_penempatan === "Tetap di Unit Kerja Asal" && ["unor_induk_tujuan", "jenis_unit_tujuan", "nama_unit_tujuan"].includes(f.id)) return false;
    return true;
  });
  return fields.map((f) => {
    let valHtml = escapeHtml(ds[f.id] || "-");
    if (f.id === "golongan_tujuan") {
      valHtml = `<span class="font-bold text-[#132F5B]">${escapeHtml(ds.golongan_tujuan || "-")}</span>${ds.pangkat_tujuan ? ` <span class="font-medium text-slate-600">(${escapeHtml(ds.pangkat_tujuan)})</span>` : ""}`;
    } else if (
      f.id === "jenjang_tujuan" ||
      f.id === "jabatan_tujuan" ||
      f.id === "kelas_jabatan_tujuan" ||
      f.id === "unor_induk_tujuan" ||
      f.id === "nama_unit_tujuan"
    ) {
      valHtml = `<span class="font-bold text-[#132F5B]">${escapeHtml(ds[f.id] || "-")}</span>`;
    } else if (f.id === "nama_atasan") {
      valHtml = `${escapeHtml(ds.nama_atasan || "-")} / ${escapeHtml(ds.nip_atasan || "-")}`;
    } else if (f.type === "date") {
      valHtml = escapeHtml(formatTglSingkat(ds[f.id]) || "-");
    }
    const spanFull = (f.id === "nama_atasan" || f.id === "alasan_mutasi") ? "sm:col-span-2" : "";
    return `
      <div class="${spanFull}">
        <p class="text-[11px] text-slate-400 font-medium">${escapeHtml(f.id === "nama_atasan" ? "Atasan Langsung" : f.label)}</p>
        <p class="font-semibold text-slate-800 mt-0.5 whitespace-pre-line">${valHtml}</p>
      </div>
    `;
  }).join("");
}

async function loadUnorMap(forceReload = false) {
  if (!forceReload && unorMasterList.length > 0) return;
  try {
    const snap = await getDoc(doc(db, "ref_master", "unor_induk"));
    if (snap.exists()) {
      const data = snap.data();
      const arrKey = Object.keys(data).find((k) => Array.isArray(data[k]));
      if (arrKey) {
        unorMasterList = data[arrKey].filter((x) => typeof x === "string");
      }
      unorShortMap = data.singkatan_map && typeof data.singkatan_map === "object"
        ? { ...data.singkatan_map }
        : {};
    }
  } catch (e) {
    console.error("Gagal memuat master unor_induk:", e);
  }
}

function updateLayananHeaderAndFilters() {
  const layanan = getActiveLayanan();
  const kt = layanan.kolom_target || {};
  const readOnly = isReadOnlyMode();

  const lblDash = document.getElementById("adm-dash-jadwal-label");
  if (lblDash) lblDash.textContent = `${layanan.jadwal_label || "Jadwal"}:`;

  const judul = document.getElementById("adm-rekap-judul");
  if (judul) judul.textContent = `Rekap ${layanan.nama}`;
  const desc = document.getElementById("adm-rekap-desc");
  if (desc) desc.textContent = `Daftar ${layanan.nama.toLowerCase()} di Lingkungan Pemerintah Kabupaten Balangan.`;

  const badge = document.getElementById("adm-mode-badge");
  if (badge) badge.classList.toggle("hidden", !readOnly);

  const thTarget = document.getElementById("adm-th-target");
  if (thTarget) thTarget.textContent = kt.header || "Tujuan";

  const selTarget = document.getElementById("adm-filter-gol");
  if (selTarget) {
    if (Array.isArray(kt.filter_options)) {
      selTarget.innerHTML = `<option value="">${escapeHtml(kt.filter_placeholder || "Semua")}</option>` +
        kt.filter_options.map((o) => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join("");
    } else if (kt.filter_type === "jenjang") {
      selTarget.innerHTML = `<option value="">${escapeHtml(kt.filter_placeholder || "Semua Jenjang Tujuan")}</option>` +
        REF_JENJANG_JF.map((j) => `<option value="${escapeHtml(j)}">${escapeHtml(j)}</option>`).join("");
    } else {
      selTarget.innerHTML = `<option value="">${escapeHtml(kt.filter_placeholder || "Semua Gol. Tujuan")}</option>` +
        REF_GOLONGAN_PNS.map((g) => `<option value="${g.gol}">${g.gol} (${g.pangkat})</option>`).join("");
    }
    selTarget.value = "";
  }

  const selVveGol = document.getElementById("vve-gol-asal");
  if (selVveGol && selVveGol.options.length <= 1) {
    selVveGol.innerHTML = `<option value="">-- Pilih --</option>` +
      REF_GOLONGAN_PNS.map((g) => `<option value="${g.gol}">${g.gol} - ${g.pangkat}</option>`).join("");
  }

  const showRahasia = canAccessMutasiRahasia();
  document.getElementById("adm-rahasia-toolbar")?.classList.toggle("hidden", !showRahasia);
  document.getElementById("btn-adm-tambah-rahasia")?.classList.toggle("hidden", !canCreateMutasiRahasia());
  const selJalur = document.getElementById("adm-filter-jalur");
  if (selJalur) selJalur.value = "";

  const selSkJalur = document.getElementById("sk-jf-adm-jalur");
  if (selSkJalur) {
    selSkJalur.classList.toggle("hidden", !showRahasia);
    selSkJalur.value = "";
  }
}

async function loadJadwalActiveLayanan(forceRefresh = false) {
  const layanan = getActiveLayanan();
  const { daftar, aktif } = await loadJadwalLayanan(layanan, forceRefresh);
  activeJadwalAktif = aktif.length > 0 ? aktif : daftar;

  const optsHtml = activeJadwalAktif.length > 0
    ? activeJadwalAktif.map((item) => {
        const label = formatLabelJadwal(item, Boolean(layanan.tampilkan_rentang_jadwal));
        return `<option value="${escapeHtml(item.nama)}">${escapeHtml(label)}</option>`;
      }).join("")
    : `<option value="">-- Belum ada ${escapeHtml(layanan.jadwal_label || "jadwal")} aktif --</option>`;

  const names = activeJadwalAktif.map((x) => x.nama);
  ["adm-dash-periode", "adm-filter-periode", "tpk-adm-periode", "sk-jf-adm-periode"].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    const prev = el.value;
    el.innerHTML = optsHtml;
    el.value = (prev && names.includes(prev)) ? prev : (names[0] || "");
  });
}

// Entry Point Panel Verifikator / Super Admin / Pemantau (Default: Portal Layanan)
export async function showVerifikatorView(userData, mode = "portal") {
  document.getElementById("view-tpk")?.classList.add("hidden");
  document.getElementById("view-profil").classList.add("hidden");
  document.getElementById("view-beranda").classList.add("hidden");
  document.getElementById("view-pengelola").classList.add("hidden");
  document.getElementById("view-verifikator").classList.remove("hidden");

  const roleText =
    userData.role === "superadmin" ? "Super Admin" :
    userData.role === "verifikator" ? "Verifikator" :
    "Pemantau (Mode Baca)";
  const akunTxt = `Login sebagai: ${userData.nama || "-"} (${getVerifikatorTag()}) • ${roleText}`;

  const portalAkun = document.getElementById("adm-portal-akun");
  if (portalAkun) portalAkun.textContent = akunTxt;
  document.getElementById("adm-akun-info").textContent = akunTxt;

  renderPortalVerifikator(userData);
  if (mode === "portal") {
    showAdminPortal();
  } else if (mode === "pengaturan") {
    await showAdminPengaturanSistem();
  } else {
    await enterVerifikatorWorkspace(activeKodeLayanan, mode);
  }
}

setPengaturanCallbacks({
  onJadwalSaved: async (savedKode) => {
    if (savedKode === activeKodeLayanan) {
      await loadJadwalActiveLayanan(true);
      await loadInstansiUsulan();
    }
  },
  onUnorSaved: async () => {
    await loadUnorMap(true);
    populateUnorFilter();
    updateStatistikInstansi();
    renderTableVerifikator();
  }
});

async function loadInstansiUsulan(jadwalOverride) {
  const layanan = getActiveLayanan();
  const selectedJadwal = jadwalOverride || getSelectedJadwal("adm-filter-periode");
  if (selectedJadwal) {
    document.getElementById("adm-dash-periode").value = selectedJadwal;
    document.getElementById("adm-filter-periode").value = selectedJadwal;
    const selTpk = document.getElementById("tpk-adm-periode");
    if (selTpk) selTpk.value = selectedJadwal;
    const selSkJf = document.getElementById("sk-jf-adm-periode");
    if (selSkJf) selSkJf.value = selectedJadwal;
  }

  if (!selectedJadwal) {
    allUsulanList = [];
    populateUnorFilter();
    updateStatistikInstansi();
    renderTableVerifikator();
    renderRekapSkVerifikator();
    renderSidangTpkVerifikator();
    return;
  }

  setLoading(true);
  try {
    const q = query(collection(db, "usulan"), where(`data_spesifik.${layanan.jadwal_field}`, "==", selectedJadwal));
    const includeRahasia = canAccessMutasiRahasia();

    const [snapReg, snapRah] = await Promise.all([
      getDocs(q),
      includeRahasia
        ? getDocs(query(collection(db, "usulan_rahasia"), where(`data_spesifik.${layanan.jadwal_field}`, "==", selectedJadwal)))
            .catch((e) => {
              console.warn("Gagal memuat usulan_rahasia:", e);
              return { docs: [] };
            })
        : Promise.resolve({ docs: [] })
    ]);

    const regItems = snapReg.docs
      .map((d) => ({ id: d.id, _koleksi: "usulan", ...d.data() }))
      .filter((u) => (u.kode_layanan || "kp") === layanan.kode)
      .filter((u) => !(includeRahasia && u.dari_mutasi_khusus));

    const rahItems = snapRah.docs
      .map((d) => ({ id: d.id, _koleksi: "usulan_rahasia", is_rahasia: true, ...d.data() }));

    allUsulanList = [...regItems, ...rahItems].sort((a, b) => {
      const ta = a.created_at?.toMillis ? a.created_at.toMillis() : 0;
      const tb = b.created_at?.toMillis ? b.created_at.toMillis() : 0;
      return tb - ta;
    });
    populateUnorFilter();
    updateStatistikInstansi();
    renderTableVerifikator();
    renderRekapSkVerifikator();
    renderSidangTpkVerifikator(); // <-- TAMBAHKAN BARIS INI
  } catch (err) {
    console.error(err);
    Swal.fire("Gagal Memuat Data", err.message, "error");
  } finally {
    setLoading(false);
  }
}

function populateUnorFilter() {
  const sel = document.getElementById("adm-filter-unor");
  const prev = sel.value;
  const uniqueUnor = Array.from(new Set(allUsulanList.map((u) => u.unor_induk).filter(Boolean))).sort();
  sel.innerHTML = `<option value="">Semua SKPD (${uniqueUnor.length})</option>` +
    uniqueUnor.map((u) => `<option value="${escapeHtml(u)}">${escapeHtml(getUnorPendek(u))}</option>`).join("");
  if (prev && uniqueUnor.includes(prev)) sel.value = prev;
}

function updateStatistikInstansi() {
  const total = allUsulanList.length;
  const belum = allUsulanList.filter((u) => !u.status_bkpsdm || u.status_bkpsdm === "Belum Diproses").length;
  const bts = allUsulanList.filter((u) => u.status_bkpsdm === "BTS – Perlu Perbaikan").length;
  const selesai = allUsulanList.filter((u) => u.status_bkpsdm === "Selesai – Terbit SK").length;
  const tms = allUsulanList.filter((u) => u.status_bkpsdm === "TMS – Ditunda/Batal").length;
  const proses = Math.max(0, total - belum - bts - selesai - tms);

  document.getElementById("stat-adm-total").textContent = total;
  document.getElementById("stat-adm-belum").textContent = belum;
  document.getElementById("stat-adm-proses").textContent = proses;
  document.getElementById("stat-adm-bts").textContent = bts;
  document.getElementById("stat-adm-selesai").textContent = selesai;
  document.getElementById("stat-adm-tms").textContent = tms;

  const countMap = {};
  allUsulanList.forEach((u) => {
    const key = u.unor_induk || "Lainnya";
    countMap[key] = (countMap[key] || 0) + 1;
  });
  const entries = Object.entries(countMap).sort((a, b) => b[1] - a[1]);
  const sumEl = document.getElementById("adm-skpd-summary");
  if (entries.length === 0) {
    sumEl.innerHTML = `<p class="text-slate-400 col-span-full">Belum ada usulan masuk pada jadwal ini.</p>`;
  } else {
    sumEl.innerHTML = entries.map(([unor, jml]) => `
      <div class="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/80">
        <span class="font-semibold text-slate-700 truncate pr-2" title="${escapeHtml(unor)}">${escapeHtml(getUnorPendek(unor))}</span>
        <span class="px-2 py-0.5 rounded-full bg-[#132F5B] text-white font-bold text-[11px] shrink-0">${jml}</span>
      </div>
    `).join("");
  }
}

function renderTableVerifikator() {
  const tbody = document.getElementById("tbody-verifikator");
  const cardsEl = document.getElementById("cards-verifikator");
  const layanan = getActiveLayanan();
  const kt = layanan.kolom_target || {};
  const keyword = document.getElementById("adm-search").value.trim().toLowerCase();
  const unorFilter = document.getElementById("adm-filter-unor").value;
  const targetFilter = document.getElementById("adm-filter-gol").value;
  const statusFilter = document.getElementById("adm-filter-status").value;
  const jalurFilter = canAccessMutasiRahasia() ? (document.getElementById("adm-filter-jalur")?.value || "") : "";
  const isSuperAdmin = window.CURRENT_USER?.role === "superadmin";
  const readOnly = isReadOnlyMode();

  const filtered = allUsulanList.filter((u) => {
    const ds = u.data_spesifik || {};
    const targetVal = ds[kt.field] || "";
    const filterVal = ds[kt.filter_field || kt.field] || "";
    const subVal = ds[kt.sub_field] || "";

    const matchText = !keyword ||
      (u.nama || "").toLowerCase().includes(keyword) ||
      (u.nip || "").includes(keyword) ||
      (u.sumber_instruksi || "").toLowerCase().includes(keyword) ||
      subVal.toLowerCase().includes(keyword) ||
      targetVal.toLowerCase().includes(keyword) ||
      (ds.jabatan_tujuan || "").toLowerCase().includes(keyword) ||
      (ds.nama_unit_tujuan || "").toLowerCase().includes(keyword) ||
      (ds.no_sertifikat_ukom || "").toLowerCase().includes(keyword);
    const matchUnor = !unorFilter || u.unor_induk === unorFilter;
    const matchTarget = !targetFilter || filterVal === targetFilter;
    const matchJalur = !jalurFilter || (jalurFilter === "rahasia" ? Boolean(u.is_rahasia) : !u.is_rahasia);

    let matchStatus = true;
    if (statusFilter) {
      const [scope, val] = statusFilter.split("::");
      matchStatus = scope === "skpd" ? u.status_skpd === val : u.status_bkpsdm === val;
    }
    return matchText && matchUnor && matchTarget && matchStatus && matchJalur;
  });

  lastFilteredList = filtered;

  if (filtered.length === 0) {
    const emptyMsg = "Tidak ada data usulan yang sesuai dengan filter.";
    tbody.innerHTML = `<tr><td colspan="7" class="px-4 py-10 text-center text-slate-400">${emptyMsg}</td></tr>`;
    if (cardsEl) {
      cardsEl.innerHTML = `<div class="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">${emptyMsg}</div>`;
    }
    renderSmartPagination({
      totalItems: 0,
      currentPage: 1,
      pageSize: admPageSize,
      infoElId: "adm-page-info",
      controlsElId: "adm-page-controls"
    });
    return;
  }

  const totalPages = admPageSize === "all" ? 1 : Math.max(1, Math.ceil(filtered.length / admPageSize));
  if (admCurrentPage > totalPages) admCurrentPage = totalPages;

  const pageItems = admPageSize === "all"
    ? filtered
    : filtered.slice((admCurrentPage - 1) * admPageSize, admCurrentPage * admPageSize);

  // 1. Render Tabel Desktop / Tablet
  tbody.innerHTML = pageItems.map((u) => {
    const sp = u.snapshot_profil || {};
    const ds = u.data_spesifik || {};
    const tglSkpd = formatWaktuID(u.status_skpd_at || u.catatan_pengelola_at);
    const tglBkpsdm = formatWaktuID(u.status_bkpsdm_at || u.catatan_verifikator_at);
    const tglTanggapan = formatWaktuID(u.tanggapan_pengusul_at);
    const tglInternal = formatWaktuID(u.keterangan_internal_at);
    const verifikators = Array.isArray(u.verifikator_terlibat) ? u.verifikator_terlibat : [];

    const targetMain = formatTargetUsulanText(u, layanan, getUnorPendek);
    const targetSub = formatTargetSubText(u, layanan, getUnorPendek);
    const infoPangkatAtauJab = (layanan.kode === "jenjang_jf" || layanan.kode === "angkat_jf" || layanan.kode === "mutasi_unor" || layanan.kode === "kelas_pelaksana")
      ? `<strong>${escapeHtml(sp.nama_jabatan || "-")}</strong>${sp.jenjang_jf ? ` <span class="text-slate-500">• ${escapeHtml(sp.jenjang_jf)}</span>` : (sp.golongan ? ` <span class="text-slate-500">• ${escapeHtml(sp.golongan)}</span>` : "")}`
      : `<strong>${escapeHtml(sp.golongan || "-")}</strong>${sp.tmt_golongan ? ` <span class="text-slate-500">• TMT ${escapeHtml(formatTglSingkat(sp.tmt_golongan))}</span>` : ""}`;

    return `
      <tr class="hover:bg-slate-50/80 transition ${u.is_rahasia ? "bg-rose-50/35" : ""}">
        <td class="px-3.5 py-3">
          <p class="font-bold text-slate-900 leading-snug">${escapeHtml(u.nama)}</p>
          <p class="text-[11px] text-slate-500">${escapeHtml(u.nip)}</p>
          <p class="text-[11px] text-slate-600 mt-0.5">${infoPangkatAtauJab}</p>
          <p class="text-[11px] font-semibold text-[#132F5B] mt-0.5" title="${escapeHtml(u.unor_induk || "")}">${escapeHtml(getUnorPendek(u.unor_induk))}</p>
          <div class="mt-1.5 flex flex-wrap gap-1">
            ${u.is_rahasia
              ? `<span class="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200"><i class="fa-solid fa-lock mr-1"></i>Rahasia • ${escapeHtml(u.sumber_instruksi || "Arahan Pimpinan")}</span>
                  ${u.rilis_riwayat ? `<span class="inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200"><i class="fa-solid fa-paper-plane mr-0.5"></i>Dirilis</span>` : ""}`
              : u.dibuat_oleh_pengelola
                ? `<span class="inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-200">Usul Pengelola</span>`
                : `<span class="inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">Usul Mandiri</span>`
            }
          </div>
        </td>

        <td class="px-3.5 py-3">
          <p class="font-bold text-slate-800">${escapeHtml(targetMain)}</p>
          <p class="text-[11px] text-slate-500 mt-0.5">(${escapeHtml(targetSub)})</p>
          ${layanan.perlu_rencana_penempatan ? formatRencanaPenempatanHtml(u, getUnorPendek) : ""}
        </td>

        <td class="px-3.5 py-3 space-y-1">
          <span class="inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold ${getStatusBadgeClass(u.status_skpd)}">${escapeHtml(u.status_skpd)}</span>
          ${u.catatan_pengelola ? `<p class="text-[11px] text-slate-600 whitespace-pre-line leading-snug">${escapeHtml(u.catatan_pengelola)}</p>` : ""}
          ${tglSkpd ? `<p class="text-[10px] text-slate-400"><i class="fa-regular fa-clock mr-1"></i>${tglSkpd}</p>` : ""}
        </td>

        <td class="px-3.5 py-3 space-y-1">
          <span class="inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold ${getStatusBadgeClass(u.status_bkpsdm)}">${escapeHtml(u.status_bkpsdm)}</span>
          ${u.catatan_verifikator ? `<p class="text-[11px] text-slate-600 whitespace-pre-line leading-snug">${escapeHtml(u.catatan_verifikator)}</p>` : ""}
          ${tglBkpsdm ? `<p class="text-[10px] text-slate-400"><i class="fa-regular fa-clock mr-1"></i>${tglBkpsdm}</p>` : ""}
        </td>

        <td class="px-3.5 py-3 space-y-1">
          ${u.tanggapan_pengusul
            ? `<p class="text-[11px] text-slate-700 whitespace-pre-line leading-snug">${escapeHtml(u.tanggapan_pengusul)}</p>
               ${tglTanggapan ? `<p class="text-[10px] text-slate-400"><i class="fa-regular fa-clock mr-1"></i>${tglTanggapan}</p>` : ""}`
            : `<span class="text-[11px] text-slate-400 italic">Belum ada</span>`
          }
        </td>

        <td class="px-3.5 py-3 space-y-1">
          ${verifikators.length > 0
            ? `<div class="flex flex-wrap gap-1">${verifikators.map((v) => `<span class="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-bold">${escapeHtml(v)}</span>`).join("")}</div>`
            : ""
          }
          ${u.keterangan_internal
            ? `<p class="text-[11px] text-slate-700 whitespace-pre-line leading-snug">${escapeHtml(u.keterangan_internal)}</p>`
            : (verifikators.length === 0 ? `<span class="text-[11px] text-slate-400 italic">-</span>` : "")
          }
          ${tglInternal ? `<p class="text-[10px] text-slate-400"><i class="fa-regular fa-clock mr-1"></i>${tglInternal}</p>` : ""}
        </td>

        <td class="px-3.5 py-3 text-right whitespace-nowrap">
          <div class="inline-flex items-center gap-1.5">
            ${u.folder_gdrive_url
              ? `<a href="${escapeHtml(u.folder_gdrive_url)}" target="_blank" title="Buka Folder Drive"
                   class="px-2.5 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-800 font-semibold transition">
                   <i class="fa-brands fa-google-drive"></i>
                 </a>`
              : ""}
            <button type="button" data-vv-id="${u.id}" title="${readOnly ? "Lihat Detail (Mode Pemantau)" : "Verifikasi BKPSDM"}"
              class="px-2.5 py-1.5 rounded-lg ${readOnly ? "bg-slate-700 hover:bg-slate-800" : "bg-[#132F5B] hover:bg-[#0B1D3A]"} text-white font-semibold transition">
              ${readOnly ? '<i class="fa-regular fa-eye mr-1"></i>Detail' : "Verval"}
            </button>
            ${u.sk_url
              ? `<a href="${escapeHtml(u.sk_url)}" target="_blank" title="Unduh SK (PDF)"
                   class="px-2.5 py-1.5 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 font-semibold transition">
                   <i class="fa-solid fa-file-pdf"></i>
                 </a>`
              : ""}
            ${isSuperAdmin
              ? `<button type="button" data-del-id="${u.id}" data-del-nama="${escapeHtml(u.nama)}" title="Hapus Usulan (Super Admin)"
                   class="px-2 py-1.5 rounded-lg bg-slate-100 hover:bg-rose-600 text-slate-500 hover:text-white transition">
                   <i class="fa-solid fa-trash-can"></i>
                 </button>`
              : ""}
          </div>
        </td>
      </tr>
    `;
  }).join("");

  // 2. Render Kartu Vertikal untuk Layar HP
  if (cardsEl) {
    cardsEl.innerHTML = pageItems.map((u) => {
      const sp = u.snapshot_profil || {};
      const ds = u.data_spesifik || {};
      const tglSkpd = formatWaktuID(u.status_skpd_at || u.catatan_pengelola_at);
      const tglBkpsdm = formatWaktuID(u.status_bkpsdm_at || u.catatan_verifikator_at);
      const tglTanggapan = formatWaktuID(u.tanggapan_pengusul_at);
      const tglInternal = formatWaktuID(u.keterangan_internal_at);
      const verifikators = Array.isArray(u.verifikator_terlibat) ? u.verifikator_terlibat : [];

      const targetMain = formatTargetUsulanText(u, layanan, getUnorPendek);
      const targetSub = formatTargetSubText(u, layanan, getUnorPendek);
      const infoPangkatAtauJab = (layanan.kode === "jenjang_jf" || layanan.kode === "angkat_jf" || layanan.kode === "mutasi_unor" || layanan.kode === "kelas_pelaksana")
        ? `<strong>${escapeHtml(sp.nama_jabatan || "-")}</strong>${sp.jenjang_jf ? ` <span class="text-slate-500">• ${escapeHtml(sp.jenjang_jf)}</span>` : (sp.golongan ? ` <span class="text-slate-500">• ${escapeHtml(sp.golongan)}</span>` : "")}`
        : `<strong>${escapeHtml(sp.golongan || "-")}</strong>${sp.tmt_golongan ? ` <span class="text-slate-500">• TMT ${escapeHtml(formatTglSingkat(sp.tmt_golongan))}</span>` : ""}`;

      return `
        <div class="bg-white rounded-xl border border-slate-200 p-3.5 shadow-xs space-y-2.5 text-xs">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <p class="font-bold text-slate-900 text-sm leading-snug">${escapeHtml(u.nama)}</p>
              <p class="text-[11px] font-mono text-slate-500">${escapeHtml(u.nip)}</p>
              <p class="text-[11px] text-slate-600 mt-0.5">${infoPangkatAtauJab}</p>
              <p class="text-[11px] font-semibold text-[#132F5B] mt-0.5" title="${escapeHtml(u.unor_induk || "")}">${escapeHtml(getUnorPendek(u.unor_induk))}</p>
            </div>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
              u.is_rahasia
                ? "bg-rose-100 text-rose-800 border border-rose-200"
                : u.dibuat_oleh_pengelola
                  ? "bg-amber-100 text-amber-800 border border-amber-200"
                  : "bg-emerald-100 text-emerald-800 border border-emerald-200"
            }">
              ${u.is_rahasia ? '<i class="fa-solid fa-lock mr-1"></i>Rahasia' : (u.dibuat_oleh_pengelola ? "Pengelola" : "Mandiri")}
            </span>
          </div>

          <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-100 flex items-center justify-between gap-2">
            <span class="text-[11px] text-slate-500">${escapeHtml(kt.header || "Tujuan")}</span>
            <div class="text-right min-w-0">
              <p class="font-bold text-[#132F5B] leading-snug">${escapeHtml(targetMain)}</p>
              <p class="text-[10px] text-slate-500 truncate">${escapeHtml(targetSub)}</p>
            </div>
          </div>

          ${layanan.perlu_rencana_penempatan && u.rencana_penempatan?.mode
            ? `<div>${formatRencanaPenempatanHtml(u, getUnorPendek)}</div>`
            : ""}

          <div class="space-y-2">
            <div class="p-2.5 rounded-lg bg-slate-50/80 border border-slate-200/70 space-y-1">
              <div class="flex flex-wrap items-center justify-between gap-1">
                <span class="text-[10px] font-bold text-slate-500 uppercase">Status SKPD</span>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold ${getStatusBadgeClass(u.status_skpd)}">${escapeHtml(u.status_skpd)}</span>
              </div>
              ${u.catatan_pengelola ? `<p class="text-[11px] text-slate-700 whitespace-pre-line leading-snug">${escapeHtml(u.catatan_pengelola)}</p>` : ""}
              ${tglSkpd ? `<p class="text-[10px] text-slate-400"><i class="fa-regular fa-clock mr-1"></i>${tglSkpd}</p>` : ""}
            </div>

            <div class="p-2.5 rounded-lg bg-slate-50/80 border border-slate-200/70 space-y-1">
              <div class="flex flex-wrap items-center justify-between gap-1">
                <span class="text-[10px] font-bold text-slate-500 uppercase">Status BKPSDM</span>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold ${getStatusBadgeClass(u.status_bkpsdm)}">${escapeHtml(u.status_bkpsdm)}</span>
              </div>
              ${u.catatan_verifikator ? `<p class="text-[11px] text-slate-700 whitespace-pre-line leading-snug">${escapeHtml(u.catatan_verifikator)}</p>` : ""}
              ${tglBkpsdm ? `<p class="text-[10px] text-slate-400"><i class="fa-regular fa-clock mr-1"></i>${tglBkpsdm}</p>` : ""}
            </div>

            ${u.tanggapan_pengusul
              ? `<div class="p-2.5 rounded-lg bg-blue-50/70 border border-blue-200/70 space-y-1">
                   <span class="text-[10px] font-bold text-blue-900 uppercase block">Tanggapan Pengusul</span>
                   <p class="text-[11px] text-slate-700 whitespace-pre-line leading-snug">${escapeHtml(u.tanggapan_pengusul)}</p>
                   ${tglTanggapan ? `<p class="text-[10px] text-blue-700/70"><i class="fa-regular fa-clock mr-1"></i>${tglTanggapan}</p>` : ""}
                 </div>`
              : ""
            }

            ${(verifikators.length > 0 || u.keterangan_internal)
              ? `<div class="p-2.5 rounded-lg bg-slate-100/80 border border-slate-200 space-y-1">
                   <div class="flex flex-wrap items-center justify-between gap-1">
                     <span class="text-[10px] font-bold text-slate-600 uppercase">Internal BKPSDM</span>
                     ${verifikators.length > 0
                       ? `<div class="flex flex-wrap gap-1">${verifikators.map((v) => `<span class="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-bold">${escapeHtml(v)}</span>`).join("")}</div>`
                       : ""
                     }
                   </div>
                   ${u.keterangan_internal ? `<p class="text-[11px] text-slate-700 whitespace-pre-line leading-snug">${escapeHtml(u.keterangan_internal)}</p>` : ""}
                   ${tglInternal ? `<p class="text-[10px] text-slate-400"><i class="fa-regular fa-clock mr-1"></i>${tglInternal}</p>` : ""}
                 </div>`
              : ""
            }
          </div>

          <div class="flex items-center gap-2 pt-1">
            ${u.folder_gdrive_url
              ? `<a href="${escapeHtml(u.folder_gdrive_url)}" target="_blank"
                   class="px-3 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold transition shrink-0">
                   <i class="fa-brands fa-google-drive mr-1"></i>Berkas
                 </a>`
              : ""}
            <button type="button" data-vv-id="${u.id}"
              class="flex-1 py-2 px-3 rounded-xl ${readOnly ? "bg-slate-700 hover:bg-slate-800" : "bg-[#132F5B] hover:bg-[#0B1D3A]"} text-white font-bold transition text-center">
              ${readOnly ? '<i class="fa-regular fa-eye mr-1"></i>Detail' : '<i class="fa-solid fa-clipboard-check mr-1"></i>Verval'}
            </button>
            ${u.sk_url
              ? `<a href="${escapeHtml(u.sk_url)}" target="_blank" title="Unduh SK (PDF)"
                   class="px-3 py-2 rounded-xl bg-rose-100 hover:bg-rose-200 text-rose-700 font-bold transition shrink-0">
                   <i class="fa-solid fa-file-pdf mr-1"></i>SK
                 </a>`
              : ""}
            ${isSuperAdmin
              ? `<button type="button" data-del-id="${u.id}" data-del-nama="${escapeHtml(u.nama)}" title="Hapus Usulan"
                   class="px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-rose-600 text-slate-500 hover:text-white transition shrink-0">
                   <i class="fa-solid fa-trash-can"></i>
                 </button>`
              : ""}
          </div>
        </div>
      `;
    }).join("");
  }

  document.querySelectorAll("#adm-sub-rekap [data-vv-id]").forEach((btn) => {
    btn.addEventListener("click", () => openVervalVerifikator(btn.dataset.vvId));
  });
  document.querySelectorAll("#adm-sub-rekap [data-del-id]").forEach((btn) => {
    btn.addEventListener("click", () => hapusUsulan(btn.dataset.delId, btn.dataset.delNama));
  });

  renderSmartPagination({
    totalItems: filtered.length,
    currentPage: admCurrentPage,
    pageSize: admPageSize,
    infoElId: "adm-page-info",
    controlsElId: "adm-page-controls",
    onPageChange: (newPage) => {
      admCurrentPage = newPage;
      renderTableVerifikator();
    }
  });
}

async function hapusUsulan(id, nama) {
  const res = await Swal.fire({
    title: "Hapus Usulan Ini?",
    html: `Usulan atas nama <strong>${escapeHtml(nama)}</strong> akan dihapus permanen dari database.`,
    icon: "warning",
    showCancelButton: true,
    reverseButtons: true,
    cancelButtonText: "Batal",
    cancelButtonColor: "#64748b",
    confirmButtonText: "Ya, Hapus Permanen",
    confirmButtonColor: "#e11d48"
  });
  if (!res.isConfirmed) return;

  setLoading(true);
  try {
    const targetItem = allUsulanList.find((x) => x.id === id);
    const colName = targetItem?._koleksi || "usulan";
    await deleteDoc(doc(db, colName, id));
    if (colName === "usulan_rahasia" && targetItem?.rilis_riwayat) {
      await deleteDoc(doc(db, "usulan", `rilis_${id}`)).catch(() => {});
    }
    await loadInstansiUsulan();
    Swal.fire("Terhapus", "Data usulan berhasil dihapus.", "success");
  } finally {
    setLoading(false);
  }
}

function syncPenempatanFormUI() {
  const mode = document.getElementById("vv-penempatan-mode")?.value || "";
  const isPindah = mode === "pindah";
  const isStatic = mode === "tetap" || mode === "sesuai_usulan";
  document.getElementById("vv-penempatan-asal-info")?.classList.toggle("hidden", !isStatic);
  document.getElementById("vv-penempatan-pindah-fields")?.classList.toggle("hidden", !isPindah);

  const jenis = document.getElementById("vv-penempatan-jenis-unit")?.value || "Unor Induk";
  const isSub = isPindah && jenis !== "Unor Induk";
  document.getElementById("vv-penempatan-wrap-nama-unit")?.classList.toggle("hidden", !isSub);
}

async function openVervalVerifikator(id) {
  const u = allUsulanList.find((x) => x.id === id);
  if (!u) return;
  activeVervalItem = u;

  const layanan = getLayananByKode(u.kode_layanan || "kp");
  const ds = u.data_spesifik || {};
  const sp = u.snapshot_profil || {};
  const unitLengkap = sp.nama_unit_kerja ? `${sp.nama_unit_kerja} — ${u.unor_induk}` : u.unor_induk;
  const waClean = (sp.no_wa || "").replace(/\D/g, "").replace(/^0/, "62");
  const waLink = waClean ? `https://wa.me/${waClean}` : "";
  const jadwalVal = getJadwalValue(u, layanan);
  const jadwalBadge = jadwalVal ? (layanan.kode === "kp" ? `Periode ${jadwalVal}` : jadwalVal) : "";

  document.getElementById("vv-title").innerHTML = `
    <span class="text-base sm:text-lg font-extrabold text-white tracking-tight">${escapeHtml(u.nama_layanan)}</span>${
      jadwalBadge
        ? ` <span class="text-white/30 mx-1">•</span> <span class="inline-block px-2.5 py-0.5 rounded-full bg-white/15 text-amber-300 text-xs font-semibold align-middle">${escapeHtml(jadwalBadge)}</span>`
        : ""
    }
  `;

  const tglAjuan = formatWaktuID(u.created_at);
  const viaPengelola = u.dibuat_oleh_pengelola ? ` <span class="text-amber-300 font-medium">(via Pengelola)</span>` : "";
  document.getElementById("vv-subtitle").innerHTML = `
    <div class="flex flex-wrap items-center gap-1.5 mt-1.5">
      <span class="px-1.5 py-0.5 rounded bg-amber-400 text-[#132F5B] text-[10px] font-extrabold uppercase tracking-wide">Pengusul</span>
      <span class="text-sm font-bold text-white">${escapeHtml(u.nama)} <span class="text-white/40 font-normal">/</span> ${escapeHtml(u.nip)}</span>
    </div>
    ${tglAjuan ? `<span class="block text-[11px] text-slate-300 mt-1"><i class="fa-regular fa-calendar-plus mr-1"></i>Diajukan: ${tglAjuan}${viaPengelola}</span>` : ""}
  `;

  document.getElementById("vv-info-box").innerHTML = `
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3 text-xs pt-1">
      ${u.is_rahasia
        ? `<div class="sm:col-span-2 p-2.5 rounded-xl bg-rose-50 border border-rose-200 space-y-1">
             <p class="text-[11px] font-extrabold text-rose-800 uppercase"><i class="fa-solid fa-lock mr-1"></i>Mutasi Khusus / Rahasia — ${escapeHtml(u.sumber_instruksi || "Arahan Pimpinan")}</p>
             ${u.catatan_instruksi ? `<p class="text-xs text-slate-700 whitespace-pre-line">${escapeHtml(u.catatan_instruksi)}</p>` : ""}
           </div>`
        : ""}
      <div class="sm:col-span-2">
        <p class="text-[11px] text-slate-400 font-medium">Unit Kerja / Organisasi</p>
        <p class="font-semibold text-slate-800 mt-0.5">${escapeHtml(unitLengkap)}</p>
      </div>
      <div>
        <p class="text-[11px] text-slate-400 font-medium">Jabatan Saat Ini</p>
        <p class="font-semibold text-slate-800 mt-0.5">
          ${escapeHtml(sp.nama_jabatan || "-")}${sp.jenjang_jf ? ` <span class="text-slate-500 font-normal">• ${escapeHtml(sp.jenjang_jf)}</span>` : ""}${sp.tmt_jabatan ? ` <span class="text-slate-500 font-normal">• TMT ${escapeHtml(formatTglSingkat(sp.tmt_jabatan))}</span>` : ""}
        </p>
      </div>
      <div>
        <p class="text-[11px] text-slate-400 font-medium">Golongan Saat Ini</p>
        <p class="font-semibold text-slate-800 mt-0.5">${escapeHtml(sp.golongan || "-")} ${sp.pangkat ? `<span class="text-slate-500 font-normal">(${escapeHtml(sp.pangkat)})</span>` : ""}${sp.tmt_golongan ? ` <span class="text-slate-500 font-normal">• TMT ${escapeHtml(formatTglSingkat(sp.tmt_golongan))}</span>` : ""}</p>
      </div>
      <div class="sm:col-span-2 border-t border-slate-200/80 pt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3">
        ${buildSpecificInfoHTML(layanan, ds)}
      </div>
      <div class="sm:col-span-2 border-t border-slate-200/80 pt-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p class="text-[10px] text-slate-400 font-medium">Nomor WhatsApp</p>
          ${waLink ? `<a href="${waLink}" target="_blank" class="inline-flex items-center font-semibold text-emerald-700 hover:underline mt-0.5"><i class="fa-brands fa-whatsapp mr-1.5 text-sm"></i>${escapeHtml(sp.no_wa)}</a>` : `<span class="font-semibold text-slate-500">-</span>`}
        </div>
        ${u.folder_gdrive_url ? `<a href="${u.folder_gdrive_url}" target="_blank" class="inline-flex items-center px-3.5 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-bold transition"><i class="fa-brands fa-google-drive mr-1.5"></i>Buka Berkas Usul</a>` : ""}
      </div>
    </div>
  `;

  document.getElementById("form-vv-edit").classList.add("hidden");
  document.getElementById("vve-unit").value = sp.nama_unit_kerja || "";
  document.getElementById("vve-gol-asal").value = sp.golongan || "";
  document.getElementById("vve-tmt-gol").value = sp.tmt_golongan || "";
  document.getElementById("vve-jabatan").value = sp.nama_jabatan || "";
  document.getElementById("vve-wa").value = sp.no_wa || "";
  await renderSpecificEditFields(document.getElementById("vve-specific-fields"), layanan, ds, u.unor_induk || "");

  const tpkOpt = document.querySelector("#vv-status option[data-tpk-option]");
  if (tpkOpt) {
    const showTpk = Boolean(layanan.perlu_tpk) || u.status_bkpsdm === "Proses – Menunggu Sidang TPK (BAP)";
    tpkOpt.hidden = !showTpk;
    tpkOpt.disabled = !showTpk;
  }

  const skLabelEl = document.getElementById("vv-sk-label");
  if (skLabelEl) {
    skLabelEl.innerHTML = `<i class="fa-solid fa-file-pdf mr-1 text-rose-600"></i>File SK ${escapeHtml(layanan.nama_singkat || layanan.nama)} (PDF)`;
  }

  document.getElementById("vv-status-skpd").textContent = u.status_skpd || "-";
  document.getElementById("vv-catskpd").textContent = u.catatan_pengelola || "Belum ada catatan.";
  document.getElementById("vv-catskpd-time").textContent = formatWaktuID(u.status_skpd_at || u.catatan_pengelola_at);
  document.getElementById("vv-tanggapan").textContent = u.tanggapan_pengusul || "Belum ada tanggapan.";
  document.getElementById("vv-tanggapan-time").textContent = u.tanggapan_pengusul ? formatWaktuID(u.tanggapan_pengusul_at) : "";

  document.getElementById("vv-status").value = u.status_bkpsdm || "Belum Diproses";
  document.getElementById("vv-catatan").value = u.catatan_verifikator || "";
  document.getElementById("vv-internal").value = u.keterangan_internal || "";
  document.getElementById("vv-sk-url").value = u.sk_url || "";
  document.getElementById("vv-sk-file").value = "";

  const perluPenempatan = Boolean(layanan.perlu_rencana_penempatan);
  document.getElementById("vv-penempatan-box")?.classList.toggle("hidden", !perluPenempatan);
  if (perluPenempatan) {
    const rp = u.rencana_penempatan || {};
    const isModeMutasi = Boolean(layanan.penempatan_mode_mutasi);
    const selUnorPen = document.getElementById("vv-penempatan-unor");
    if (selUnorPen) {
      const listUnor = Array.from(new Set([...unorMasterList, rp.unor_induk, ds.unor_induk_tujuan, u.unor_induk].filter(Boolean)));
      selUnorPen.innerHTML = `<option value="">-- Pilih SKPD Tujuan --</option>` +
        listUnor.map((un) => `<option value="${escapeHtml(un)}">${escapeHtml(un)}</option>`).join("");
      selUnorPen.value = rp.mode === "pindah"
        ? (rp.unor_induk || "")
        : (isModeMutasi ? (ds.unor_induk_tujuan || u.unor_induk || "") : (u.unor_induk || ""));
    }

    const asalInfo = document.getElementById("vv-penempatan-asal-info");
    if (asalInfo) {
      asalInfo.innerHTML = isModeMutasi
        ? `<i class="fa-solid fa-circle-check mr-1 text-emerald-700"></i>Sesuai tujuan usulan: <strong>${escapeHtml(formatPenempatanUsulanText(u))}</strong>`
        : `<i class="fa-solid fa-location-dot mr-1 text-amber-700"></i>Tetap di: <strong>${escapeHtml(unitLengkap || "-")}</strong>`;
    }

    const selModePen = document.getElementById("vv-penempatan-mode");
    if (selModePen) {
      selModePen.innerHTML = isModeMutasi
        ? `<option value="">-- Belum Ditentukan (Draf) --</option>
          <option value="sesuai_usulan">Sesuai Tujuan Usulan</option>
          <option value="pindah">Dialihkan ke Unit Kerja / SKPD Lain</option>`
        : `<option value="">-- Belum Ditentukan (Draf) --</option>
          <option value="tetap">Tetap di Unit Kerja Asal</option>
          <option value="pindah">Pindah ke Unit Kerja / SKPD Lain</option>`;
      selModePen.value = rp.mode || "";
    }

    const rawJenisRp = rp.mode === "pindah" ? (rp.jenis_unit_kerja || "Unor Induk") : "Unor Induk";
    const isUnorIndukRp = String(rawJenisRp).trim().toLowerCase() === "unor induk";
    document.getElementById("vv-penempatan-jenis-unit").value = isUnorIndukRp ? "Unor Induk" : "Unit Kerja di Bawah Unor Induk";
    document.getElementById("vv-penempatan-nama-unit").value = (rp.mode === "pindah" && !isUnorIndukRp) ? (rp.nama_unit_kerja || "") : "";
    syncPenempatanFormUI();
  }

  const perluTpk = Boolean(layanan.perlu_tpk);
  document.getElementById("vv-tpk-box")?.classList.toggle("hidden", !perluTpk);
  if (perluTpk) {
    const chkMasuk = document.getElementById("vv-masuk-tpk");
    const isMasuk = Boolean(u.masuk_tpk);
    if (chkMasuk) chkMasuk.checked = isMasuk;
    document.getElementById("vv-tpk-fields")?.classList.toggle("hidden", !isMasuk);
    document.getElementById("vv-rekom-tpk").value = u.rekomendasi_verifikator_tpk || "";
    document.getElementById("vv-catatan-tpk").value = u.catatan_pertimbangan_tpk || "";
    const badgeKunci = document.getElementById("vv-tpk-status-kunci");
    if (badgeKunci) {
      badgeKunci.classList.toggle("hidden", !isMasuk);
      badgeKunci.textContent = u.tpk_terkunci ? "Sidang Terkunci" : "Sidang Terbuka";
    }
  }

  const vers = Array.isArray(u.verifikator_terlibat) ? u.verifikator_terlibat : [];
  document.getElementById("vv-badges-verifikator").innerHTML = vers.map((v) =>
    `<span class="px-2 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-bold">${escapeHtml(v)}</span>`
  ).join("");

  const readOnly = !canVervalLayanan(window.CURRENT_USER, layanan.kode);
  const isTms = u.status_skpd === "TMS – Ditunda/Batal" || u.status_bkpsdm === "TMS – Ditunda/Batal";
  const btnDup = document.getElementById("btn-vv-duplikasi");
  if (btnDup) {
    btnDup.innerHTML = `<i class="fa-regular fa-copy mr-1.5"></i>Duplikasi ke ${escapeHtml(layanan.jadwal_label || "Jadwal")} Lain`;
    btnDup.classList.toggle("hidden", readOnly || !isTms || Boolean(u.is_rahasia));
  }
  document.getElementById("btn-toggle-vv-edit").classList.toggle("hidden", readOnly);
  document.getElementById("form-verval-verifikator").classList.toggle("hidden", readOnly);

  const roBox = document.getElementById("vv-readonly-box");
  roBox.classList.toggle("hidden", !readOnly);

  if (readOnly) {
    roBox.innerHTML = `
      ${perluPenempatan && u.rencana_penempatan?.mode
        ? `<div class="p-3 rounded-xl bg-amber-50 border border-amber-200">
             <p class="font-bold text-amber-950">Rencana Penempatan (Usulan BKPSDM)</p>
             <p class="font-semibold text-slate-800 mt-0.5">${escapeHtml(formatRencanaPenempatanText(u, getUnorPendek))}</p>
           </div>`
        : ""}
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div class="p-3 rounded-xl bg-indigo-50 border border-indigo-200">
          <div class="flex justify-between items-center gap-1">
            <p class="font-bold text-indigo-900">Status BKPSDM</p>
            <span class="text-[10px] text-indigo-700">${formatWaktuID(u.status_bkpsdm_at || u.catatan_verifikator_at)}</span>
          </div>
          <p class="font-semibold text-slate-800 mt-1">${escapeHtml(u.status_bkpsdm || "-")}</p>
          <p class="text-slate-700 mt-0.5 whitespace-pre-line">${escapeHtml(u.catatan_verifikator || "Belum ada catatan.")}</p>
        </div>
        <div class="p-3 rounded-xl bg-slate-50 border border-slate-200">
          <div class="flex justify-between items-center gap-1">
            <p class="font-bold text-slate-800">Keterangan Internal</p>
            <span class="text-[10px] text-slate-500">${formatWaktuID(u.keterangan_internal_at)}</span>
          </div>
          ${vers.length > 0 ? `<div class="flex flex-wrap gap-1 mt-1">${vers.map((v) => `<span class="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-bold">${escapeHtml(v)}</span>`).join("")}</div>` : ""}
          <p class="text-slate-700 mt-1 whitespace-pre-line">${escapeHtml(u.keterangan_internal || "Belum ada keterangan.")}</p>
        </div>
      </div>
      <div class="flex items-center justify-between pt-2">
        <div>
          ${u.sk_url
            ? `<a href="${u.sk_url}" target="_blank" class="inline-flex items-center px-3.5 py-2 rounded-xl bg-rose-100 hover:bg-rose-200 text-rose-800 font-bold transition">
                 <i class="fa-solid fa-file-pdf mr-1.5"></i>Unduh File SK (PDF)
               </a>`
            : `<span class="text-slate-400 italic">File SK belum tersedia</span>`
          }
        </div>
        <button type="button" id="btn-tutup-ro" class="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold">Tutup</button>
      </div>
    `;
    document.getElementById("btn-tutup-ro").onclick = () =>
      document.getElementById("modal-verval-verifikator").classList.add("hidden");
  }

  document.getElementById("modal-verval-verifikator").classList.remove("hidden");
}

document.getElementById("form-vv-edit").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activeVervalItem) return;

  const layanan = getLayananByKode(activeVervalItem.kode_layanan || "kp");
  const editedSpec = collectSpecificFields(document.getElementById("vve-specific-fields"));

  if (editedSpec.nip_atasan && !/^\d{16,18}$/.test(editedSpec.nip_atasan)) {
    return Swal.fire("NIP Atasan Tidak Valid", "Jika diisi, wajib 18 digit angka tanpa spasi.", "warning");
  }

  const noWa = document.getElementById("vve-wa").value.replace(/\D/g, "").trim();
  if (noWa && (noWa.length < 9 || noWa.length > 15)) {
    return Swal.fire("Nomor WA Tidak Valid", "Masukkan nomor WA berupa angka tanpa spasi (9–15 digit).", "warning");
  }

  const golAsal = document.getElementById("vve-gol-asal").value;
  const golAsalObj = REF_GOLONGAN_PNS.find((g) => g.gol === golAsal);
  const newDataSpec = { ...(activeVervalItem.data_spesifik || {}), ...editedSpec };
  const jadwalBaru = newDataSpec[layanan.jadwal_field] || "";

  setLoading(true);
  try {
    const colName = activeVervalItem._koleksi || "usulan";
    await updateDoc(doc(db, colName, activeVervalItem.id), {
      tahun: getTahunDariPeriode(jadwalBaru),
      snapshot_profil: {
        ...(activeVervalItem.snapshot_profil || {}),
        nama_unit_kerja: document.getElementById("vve-unit").value.trim(),
        golongan: golAsal,
        pangkat: golAsalObj ? golAsalObj.pangkat : (activeVervalItem.snapshot_profil?.pangkat || ""),
        tmt_golongan: document.getElementById("vve-tmt-gol").value,
        nama_jabatan: document.getElementById("vve-jabatan").value.trim(),
        no_wa: noWa
      },
      data_spesifik: newDataSpec,
      updated_at: serverTimestamp()
    });
    await loadInstansiUsulan();
    await openVervalVerifikator(activeVervalItem.id);
    Swal.fire("Tersimpan", "Data usulan berhasil diperbarui.", "success");
  } finally {
    setLoading(false);
  }
});

document.getElementById("btn-vv-upload-sk").addEventListener("click", async () => {
  if (!activeVervalItem) return;
  const fileInput = document.getElementById("vv-sk-file");
  const file = fileInput.files[0];
  if (!file) return Swal.fire("Pilih File", "Silakan pilih file SK dalam format PDF terlebih dahulu.", "info");
  if (file.type !== "application/pdf") return Swal.fire("Format Salah", "File SK wajib berformat PDF.", "warning");
  if (file.size > 5 * 1024 * 1024) return Swal.fire("File Terlalu Besar", "Ukuran maksimal file PDF adalah 5 MB.", "warning");

  const layanan = getLayananByKode(activeVervalItem.kode_layanan || "kp");
  const jadwalVal = getJadwalValue(activeVervalItem, layanan);

  setLoading(true);
  try {
    const base64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(",")[1]);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

    const namaClean = (activeVervalItem.nama || "").replace(/[^a-zA-Z0-9 ]/g, "").trim().replace(/\s+/g, "_");

    const idToken = await auth.currentUser?.getIdToken();
    if (!idToken) throw new Error("Sesi login tidak ditemukan. Silakan login ulang.");

    const res = await fetch(GAS_GDRIVE_URL, {
      method: "POST",
      body: JSON.stringify({
        action: "upload_sk",
        id_token: idToken,
        kode_layanan: layanan.kode,
        tahun: activeVervalItem.tahun || getTahunDariPeriode(jadwalVal),
        nama_layanan: activeVervalItem.nama_layanan || layanan.nama,
        periode: jadwalVal,
        nip: activeVervalItem.nip,
        nama: activeVervalItem.nama,
        fileName: `SK_${layanan.kode.toUpperCase()}_${activeVervalItem.nip}_${namaClean}.pdf`,
        fileBase64: base64
      })
    });
    
    const json = await res.json();
    if (json.status !== "success" || !json.fileUrl) {
      throw new Error(json.message || "Endpoint upload_sk di GAS belum aktif. Anda tetap bisa menempelkan link SK secara manual.");
    }
    document.getElementById("vv-sk-url").value = json.fileUrl;
    document.getElementById("vv-status").value = "Selesai – Terbit SK";
    Swal.fire(
      "Unggah Berhasil",
      "File SK berhasil diunggah ke Drive dan status otomatis diubah ke 'Selesai – Terbit SK'. Klik Simpan Verifikasi BKPSDM untuk menyimpan.",
      "success"
    );
  } catch (err) {
    Swal.fire("Info Unggah SK", err.message, "warning");
  } finally {
    setLoading(false);
  }
});

document.getElementById("form-verval-verifikator").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activeVervalItem) return;

  const statusBkpsdm = document.getElementById("vv-status").value;
  const catatan = document.getElementById("vv-catatan").value.trim();
  const internal = document.getElementById("vv-internal").value.trim();
  const skUrl = document.getElementById("vv-sk-url").value.trim();

  const tag = getVerifikatorTag();
  const existingVers = Array.isArray(activeVervalItem.verifikator_terlibat) ? activeVervalItem.verifikator_terlibat : [];
  const nextVers = Array.from(new Set([...existingVers, tag]));

  const payload = {
    status_bkpsdm: statusBkpsdm,
    status_bkpsdm_at: serverTimestamp(),
    catatan_verifikator: catatan,
    keterangan_internal: internal,
    verifikator_terlibat: nextVers,
    sk_url: skUrl,
    terakhir_diubah_oleh: `${tag} (BKPSDM)`,
    riwayat_log: arrayUnion({
      waktu: new Date().toISOString(),
      aktor: tag,
      peran: window.CURRENT_USER?.role === "superadmin" ? "Super Admin" : "Verifikator BKPSDM",
      status: statusBkpsdm,
      catatan: catatan || "-",
      internal: internal || ""
    }),
    updated_at: serverTimestamp()
  };
  if (catatan !== (activeVervalItem.catatan_verifikator || "")) {
    payload.catatan_verifikator_at = serverTimestamp();
  }
  if (internal !== (activeVervalItem.keterangan_internal || "")) {
    payload.keterangan_internal_at = serverTimestamp();
  }

  const layananAktif = getLayananByKode(activeVervalItem.kode_layanan || "kp");
  const masukTpkChecked = Boolean(layananAktif.perlu_tpk && document.getElementById("vv-masuk-tpk")?.checked);

  if (layananAktif.perlu_rencana_penempatan) {
    const modePen = document.getElementById("vv-penempatan-mode")?.value || "";
    if (masukTpkChecked && !modePen) {
      return Swal.fire(
        "Rencana Penempatan Wajib Dipilih",
        "Pilih rencana penempatan (Tetap di Unit Kerja Asal atau Pindah ke Unit Kerja/SKPD Lain) sebelum mengirim usulan ke Sidang TPK.",
        "warning"
      );
    }

    if (modePen === "tetap") {
      const spAsal = activeVervalItem.snapshot_profil || {};
      payload.rencana_penempatan = {
        mode: "tetap",
        unor_induk: activeVervalItem.unor_induk || spAsal.unor_induk || "",
        jenis_unit_kerja: spAsal.jenis_unit_kerja || "Unor Induk",
        nama_unit_kerja: spAsal.nama_unit_kerja || "",
        diubah_oleh: tag,
        diubah_at: new Date().toISOString()
      };

    } else if (modePen === "sesuai_usulan") {
      const dsTujuan = activeVervalItem.data_spesifik || {};
      const spAsal = activeVervalItem.snapshot_profil || {};
      const adaTujuan = Boolean(dsTujuan.unor_induk_tujuan);
      const rawJenisTuj = adaTujuan ? (dsTujuan.jenis_unit_tujuan || "Unor Induk") : (spAsal.jenis_unit_kerja || "Unor Induk");
      const isSubTujuan = String(rawJenisTuj).trim().toLowerCase() !== "unor induk";
      payload.rencana_penempatan = {
        mode: "sesuai_usulan",
        unor_induk: adaTujuan ? dsTujuan.unor_induk_tujuan : (activeVervalItem.unor_induk || spAsal.unor_induk || ""),
        jenis_unit_kerja: isSubTujuan ? "Unit Kerja di Bawah Unor Induk" : "Unor Induk",
        nama_unit_kerja: isSubTujuan ? (adaTujuan ? (dsTujuan.nama_unit_tujuan || "") : (spAsal.nama_unit_kerja || "")) : "",
        diubah_oleh: tag,
        diubah_at: new Date().toISOString()
      };

    } else if (modePen === "pindah") {
      const unorTujuan = document.getElementById("vv-penempatan-unor")?.value || "";
      const jenisTujuan = document.getElementById("vv-penempatan-jenis-unit")?.value || "Unor Induk";
      const namaUnitTujuan = (document.getElementById("vv-penempatan-nama-unit")?.value || "").trim();

      if (!unorTujuan) {
        return Swal.fire("SKPD Tujuan Kosong", "Pilih SKPD / Unor Induk tujuan penempatan terlebih dahulu.", "warning");
      }
      if (jenisTujuan !== "Unor Induk" && !namaUnitTujuan) {
        return Swal.fire("Nama Unit Tujuan Kosong", "Masukkan nama unit kerja tujuan (Bidang/UPT/Sekolah/Puskesmas).", "warning");
      }

      payload.rencana_penempatan = {
        mode: "pindah",
        unor_induk: unorTujuan,
        jenis_unit_kerja: jenisTujuan,
        nama_unit_kerja: jenisTujuan === "Unor Induk" ? "" : namaUnitTujuan,
        diubah_oleh: tag,
        diubah_at: new Date().toISOString()
      };
    } else {
      payload.rencana_penempatan = null;
    }
  }

  if (layananAktif.perlu_tpk) {
    const masukTpk = Boolean(document.getElementById("vv-masuk-tpk")?.checked);
    const rekomTpk = document.getElementById("vv-rekom-tpk")?.value || "";
    const catatanTpk = (document.getElementById("vv-catatan-tpk")?.value || "").trim();

    if (masukTpk && !catatanTpk) {
      return Swal.fire("Catatan Pertimbangan Wajib Diisi", "Tuliskan alasan pertimbangan bagi Tim Penilai Kinerja (TPK) sebelum mengirim usulan ke meja sidang.", "warning");
    }

    payload.masuk_tpk = masukTpk;
    payload.rekomendasi_verifikator_tpk = masukTpk ? rekomTpk : (activeVervalItem.rekomendasi_verifikator_tpk || "");
    payload.catatan_pertimbangan_tpk = masukTpk ? catatanTpk : (activeVervalItem.catatan_pertimbangan_tpk || "");
    if (masukTpk && !activeVervalItem.masuk_tpk) {
      payload.masuk_tpk_at = serverTimestamp();
    }
  }

  setLoading(true);
  try {
    const colName = activeVervalItem._koleksi || "usulan";
    await updateDoc(doc(db, colName, activeVervalItem.id), payload);
    document.getElementById("modal-verval-verifikator").classList.add("hidden");
    await loadInstansiUsulan();
    Swal.fire("Tersimpan", "Hasil verifikasi BKPSDM berhasil disimpan.", "success");
  } finally {
    setLoading(false);
  }
});

document.getElementById("btn-vv-duplikasi")?.addEventListener("click", async () => {
  if (!activeVervalItem) return;

  const u = activeVervalItem;
  const layanan = getLayananByKode(u.kode_layanan || "kp");
  if (!canVervalLayanan(window.CURRENT_USER, layanan.kode)) return;

  const jadwalAsal = getJadwalValue(u, layanan) || "-";
  const opsiJadwal = activeJadwalAktif.filter((p) => p.nama !== jadwalAsal);

  if (opsiJadwal.length === 0) {
    return Swal.fire(
      `Belum Ada ${layanan.jadwal_label || "Jadwal"} Tujuan`,
      `Aktifkan minimal satu ${layanan.jadwal_label || "jadwal"} lain di tab Pengaturan Khusus terlebih dahulu.`,
      "info"
    );
  }

  const { value: jadwalTujuan } = await Swal.fire({
    title: `Duplikasi ke ${layanan.jadwal_label || "Jadwal"} Lain`,
    html: `
      <div class="text-left text-xs space-y-3">
        <p class="text-slate-600">
          Usulan <strong>${escapeHtml(u.nama)}</strong> (dari <strong>${escapeHtml(jadwalAsal)}</strong>) akan dibuatkan data baru dengan <strong>folder berkas Google Drive yang sama</strong>, dan status SKPD direset ke <strong>Menunggu</strong>.
        </p>
        <div>
          <label class="block font-bold text-slate-700 mb-1">Pilih ${escapeHtml(layanan.jadwal_label || "Jadwal")} Tujuan</label>
          <select id="dup-periode-tujuan" class="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white">
            ${opsiJadwal.map((p) => `<option value="${escapeHtml(p.nama)}">${escapeHtml(formatLabelJadwal(p, Boolean(layanan.tampilkan_rentang_jadwal)))}</option>`).join("")}
          </select>
        </div>
      </div>
    `,
    icon: "question",
    showCancelButton: true,
    reverseButtons: true,
    cancelButtonText: "Batal",
    cancelButtonColor: "#64748b",
    confirmButtonText: "Ya, Duplikasi Sekarang",
    confirmButtonColor: "#132F5B",
    preConfirm: () => document.getElementById("dup-periode-tujuan")?.value
  });

  if (!jadwalTujuan) return;

  setLoading(true);
  try {
    const qCek = query(collection(db, "usulan"), where("nip", "==", u.nip));
    const cekSnap = await getDocs(qCek);
    const allNipUsulan = cekSnap.docs.map((d) => d.data());
    const konflikRes = cekKonflikUsulan(allNipUsulan, layanan);

    if (konflikRes.konflik) {
      const uBentrok = konflikRes.usulan;
      return Swal.fire(
        "Tidak Dapat Diduplikasi",
        `Pegawai atas nama ${u.nama} masih memiliki ${uBentrok.nama_layanan} yang sedang aktif (belum Selesai/TMS).`,
        "warning"
      );
    }

    const tag = getVerifikatorTag();
    const tahunBaru = getTahunDariPeriode(jadwalTujuan);
    const catatanDup = `Duplikasi dari ${jadwalAsal} oleh ${tag} (menggunakan folder berkas sebelumnya).`;

    await addDoc(collection(db, "usulan"), {
      kode_layanan: layanan.kode,
      nama_layanan: u.nama_layanan || layanan.nama,
      tahun: tahunBaru,
      uid_pengusul: u.uid_pengusul || "",
      dibuat_oleh_pengelola: u.dibuat_oleh_pengelola || "",
      nip: u.nip,
      nama: u.nama,
      unor_induk: u.unor_induk,
      snapshot_profil: { ...(u.snapshot_profil || {}) },
      data_spesifik: {
        ...(u.data_spesifik || {}),
        [layanan.jadwal_field]: jadwalTujuan
      },
      folder_gdrive_url: u.folder_gdrive_url || "",
      sk_url: "",
      status_skpd: "Menunggu",
      status_bkpsdm: "Belum Diproses",
      catatan_pengelola: "",
      catatan_verifikator: "",
      tanggapan_pengusul: "",
      keterangan_internal: catatanDup,
      keterangan_internal_at: serverTimestamp(),
      verifikator_terlibat: [tag],
      riwayat_log: [{
        waktu: new Date().toISOString(),
        aktor: tag,
        peran: window.CURRENT_USER?.role === "superadmin" ? "Super Admin" : "Verifikator BKPSDM",
        status: "Belum Diproses",
        catatan: "-",
        internal: catatanDup
      }],
      created_at: serverTimestamp(),
      updated_at: serverTimestamp()
    });

    document.getElementById("modal-verval-verifikator").classList.add("hidden");
    Swal.fire(
      "Berhasil Diduplikasi!",
      `Usulan ${u.nama} telah disalin ke ${jadwalTujuan} dengan status SKPD "Menunggu" dan folder berkas lama tetap terhubung.`,
      "success"
    );
  } catch (err) {
    console.error(err);
    Swal.fire("Gagal Duplikasi", err.message, "error");
  } finally {
    setLoading(false);
  }
});

// ================= EKSPOR EXCEL, PDF, & LOG INSTANSI =================
document.getElementById("btn-adm-export-excel").addEventListener("click", () => {
  document.getElementById("menu-adm-unduh").classList.add("hidden");
  if (lastFilteredList.length === 0) return Swal.fire("Data Kosong", "Tidak ada data untuk diunduh.", "info");

  const layanan = getActiveLayanan();
  const kt = layanan.kolom_target || {};
  const jadwal = getSelectedJadwal("adm-filter-periode");

  const rows = getExportListChronological(lastFilteredList).map((u, idx) => {
    const sp = u.snapshot_profil || {};
    const ds = u.data_spesifik || {};
    const targetDisplay = formatTargetUsulanText(u, layanan, getUnorPendek);
    const base = {
      No: idx + 1,
      NIP: u.nip,
      Nama: u.nama,
      SKPD: getUnorPendek(u.unor_induk),
      "Gol. Saat Ini": sp.golongan || "-",
      "TMT Golongan": formatTglSingkat(sp.tmt_golongan) || "-",
      "Jabatan Saat Ini": sp.nama_jabatan ? `${sp.nama_jabatan}${sp.jenjang_jf ? ` (${sp.jenjang_jf})` : ""}` : "-",
      [kt.header || "Tujuan"]: targetDisplay,
      "Jenis Usulan": formatTargetSubText(u, layanan, getUnorPendek),
      ...(layanan.kode === "mutasi_unor" && canAccessMutasiRahasia()
        ? { Jalur: u.is_rahasia ? `Rahasia (${u.sumber_instruksi || "Arahan Pimpinan"})` : "Reguler" }
        : {})
    };
    if (layanan.kode === "jenjang_jf" || layanan.kode === "angkat_jf") {
      base["No. Sertifikat / Rekomendasi"] = ds.no_sertifikat_ukom || "-";
      base["Tgl Sertifikat / Rekomendasi"] = formatTglSingkat(ds.tgl_sertifikat_ukom) || "-";
    }
    if (layanan.kode === "mutasi_unor") {
      base["Alasan Mutasi"] = ds.alasan_mutasi || "-";
    }
    if (layanan.perlu_rencana_penempatan) {
      base["Rencana Penempatan"] = formatRencanaPenempatanText(u, getUnorPendek) || "-";
    }
    return {
      ...base,
      "Status SKPD": u.status_skpd || "-",
      "Catatan SKPD": u.catatan_pengelola || "-",
      "Status BKPSDM": u.status_bkpsdm || "-",
      "Catatan BKPSDM": u.catatan_verifikator || "-",
      "Verifikator": (u.verifikator_terlibat || []).join(", "),
      "Keterangan Internal": u.keterangan_internal || "-"
    };
  });

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Rekap Instansi");
  XLSX.writeFile(wb, `Rekap_${layanan.kode.toUpperCase()}_Instansi_${jadwal.replace(/\s+/g, "_")}.xlsx`);
});

document.getElementById("btn-adm-export-pdf").addEventListener("click", () => {
  document.getElementById("menu-adm-unduh").classList.add("hidden");
  if (lastFilteredList.length === 0) return Swal.fire("Data Kosong", "Tidak ada data untuk diunduh.", "info");

  const layanan = getActiveLayanan();
  const kt = layanan.kolom_target || {};
  const { jsPDF } = window.jspdf;
  const docPdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const jadwal = getSelectedJadwal("adm-filter-periode");

  docPdf.setFontSize(13);
  docPdf.text(`REKAP ${layanan.nama.toUpperCase()} INSTANSI — ${jadwal.toUpperCase()}`, 14, 15);
  docPdf.setFontSize(9);
  docPdf.text(`BKPSDM Kabupaten Balangan  |  Dicetak: ${formatWaktuID(new Date())}`, 14, 21);

  const body = getExportListChronological(lastFilteredList).map((u, i) => {
    const sp = u.snapshot_profil || {};
    const ds = u.data_spesifik || {};
    const infoBaris3 = (layanan.kode === "jenjang_jf" || layanan.kode === "angkat_jf" || layanan.kode === "mutasi_unor" || layanan.kode === "kelas_pelaksana")
      ? `${sp.nama_jabatan || "-"}${sp.jenjang_jf ? ` (${sp.jenjang_jf})` : (sp.golongan ? ` (${sp.golongan})` : "")}`
      : `Gol. ${sp.golongan || "-"} (TMT ${formatTglSingkat(sp.tmt_golongan) || "-"})`;
    const targetDisplay = formatTargetUsulanText(u, layanan, getUnorPendek);
    const rpTxt = layanan.perlu_rencana_penempatan ? formatRencanaPenempatanText(u, getUnorPendek) : "";
    return [
      i + 1,
      `${u.nama}\n${u.nip}\n${infoBaris3}\n${getUnorPendek(u.unor_induk)}${u.is_rahasia ? `\n[RAHASIA: ${u.sumber_instruksi || "Arahan Pimpinan"}]` : ""}`,
      `${targetDisplay}\n(${formatTargetSubText(u, layanan, getUnorPendek)})${rpTxt ? `\n[${rpTxt}]` : ""}`,
      `${u.status_skpd}${u.catatan_pengelola ? `\n${u.catatan_pengelola}` : ""}`,
      `${u.status_bkpsdm}${u.catatan_verifikator ? `\n${u.catatan_verifikator}` : ""}`,
      `${(u.verifikator_terlibat || []).join(", ")}${u.keterangan_internal ? `\n${u.keterangan_internal}` : ""}`
    ];
  });

  docPdf.autoTable({
    startY: 25,
    head: [["No", "Pengusul & SKPD", kt.header || "Tujuan", "Status SKPD", "Status BKPSDM", "Keterangan Internal"]],
    body,
    styles: { fontSize: 7.5, cellPadding: 2, overflow: "linebreak" },
    headStyles: { fillColor: [19, 47, 91] }
  });

  docPdf.save(`Rekap_${layanan.kode.toUpperCase()}_Instansi_${jadwal.replace(/\s+/g, "_")}.pdf`);
});

document.getElementById("btn-adm-export-log").addEventListener("click", () => {
  document.getElementById("menu-adm-unduh").classList.add("hidden");
  if (lastFilteredList.length === 0) return Swal.fire("Data Kosong", "Tidak ada data untuk diekspor.", "info");

  const layanan = getActiveLayanan();
  const kt = layanan.kolom_target || {};
  const jadwal = getSelectedJadwal("adm-filter-periode");
  const rows = [];
  let no = 1;

  getExportListChronological(lastFilteredList).forEach((u) => {
    const logs = Array.isArray(u.riwayat_log) ? u.riwayat_log : [];
    const jalurUsulan = u.is_rahasia
      ? `Rahasia (${u.sumber_instruksi || "Arahan Pimpinan"})`
      : (u.dibuat_oleh_pengelola ? "Usul Pengelola" : "Usul Mandiri");
    logs.forEach((log) => {
      rows.push({
        No: no++,
        Waktu: formatWaktuID(log.waktu),
        SKPD: getUnorPendek(u.unor_induk),
        NIP: u.nip,
        Nama: u.nama,
        "Jalur Usulan": jalurUsulan,
        [kt.header || "Tujuan"]: formatTargetUsulanText(u, layanan, getUnorPendek),
        "Jenis Usulan": formatTargetSubText(u, layanan, getUnorPendek),
        Peran: log.peran || "-",
        Pelaku: log.aktor || "-",
        Status: log.status || "-",
        "Catatan Publik": log.catatan || "-",
        "Keterangan Internal": log.internal || "-"
      });
    });
  });

  if (rows.length === 0) {
    return Swal.fire("Log Masih Kosong", "Belum ada riwayat perubahan status yang tercatat pada jadwal ini.", "info");
  }

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Log Evaluasi Instansi");
  XLSX.writeFile(wb, `Log_Evaluasi_${layanan.kode.toUpperCase()}_Instansi_${jadwal.replace(/\s+/g, "_")}.xlsx`);
});

// ================= EVENT LISTENERS UI =================
document.getElementById("btn-adm-portal")?.addEventListener("click", showAdminPortal);
document.getElementById("btn-adm-back-portal")?.addEventListener("click", showAdminPortal);
document.getElementById("btn-adm-pengaturan")?.addEventListener("click", showAdminPengaturanSistem);
document.getElementById("adm-ws-layanan")?.addEventListener("change", (e) => {
  enterVerifikatorWorkspace(e.target.value, activeWorkspaceTab);
});

document.getElementById("btn-adm-beranda").addEventListener("click", () => switchWorkspaceTab("beranda"));
document.getElementById("btn-adm-rekap").addEventListener("click", () => switchWorkspaceTab("rekap"));
document.getElementById("btn-adm-khusus")?.addEventListener("click", () => switchWorkspaceTab("khusus"));

document.getElementById("adm-dash-periode").addEventListener("change", (e) => {
  admCurrentPage = 1;
  loadInstansiUsulan(e.target.value);
});
document.getElementById("adm-filter-periode").addEventListener("change", (e) => {
  admCurrentPage = 1;
  loadInstansiUsulan(e.target.value);
});
document.getElementById("adm-filter-unor").addEventListener("change", () => { admCurrentPage = 1; renderTableVerifikator(); });
document.getElementById("adm-filter-gol").addEventListener("change", () => { admCurrentPage = 1; renderTableVerifikator(); });
document.getElementById("adm-filter-status").addEventListener("change", () => { admCurrentPage = 1; renderTableVerifikator(); });
document.getElementById("adm-search").addEventListener("input", () => { admCurrentPage = 1; renderTableVerifikator(); });
document.getElementById("adm-page-size")?.addEventListener("change", (e) => {
  admPageSize = e.target.value === "all" ? "all" : Number(e.target.value);
  admCurrentPage = 1;
  renderTableVerifikator();
});
document.getElementById("btn-adm-refresh").addEventListener("click", () => loadInstansiUsulan());

const btnAdmUnduh = document.getElementById("btn-adm-unduh");
const menuAdmUnduh = document.getElementById("menu-adm-unduh");
btnAdmUnduh.addEventListener("click", (e) => {
  e.stopPropagation();
  menuAdmUnduh.classList.toggle("hidden");
});
document.addEventListener("click", () => menuAdmUnduh.classList.add("hidden"));

document.getElementById("vve-wa")?.addEventListener("input", (e) => {
  e.target.value = e.target.value.replace(/\D/g, "").slice(0, 15);
});

document.getElementById("btn-close-vv").addEventListener("click", () => document.getElementById("modal-verval-verifikator").classList.add("hidden"));
document.getElementById("btn-batal-vv").addEventListener("click", () => document.getElementById("modal-verval-verifikator").classList.add("hidden"));
document.getElementById("btn-toggle-vv-edit").addEventListener("click", () => document.getElementById("form-vv-edit").classList.toggle("hidden"));
document.getElementById("btn-batal-vv-edit").addEventListener("click", () => document.getElementById("form-vv-edit").classList.add("hidden"));
document.getElementById("vv-penempatan-mode")?.addEventListener("change", syncPenempatanFormUI);
document.getElementById("vv-penempatan-jenis-unit")?.addEventListener("change", syncPenempatanFormUI);

// ================= REKAP SK MANUAL INSTANSI (KENAIKAN JENJANG JF) =================
function getSkTerbitListInstansi() {
  return getExportListChronological(
    allUsulanList.filter((u) => u.status_bkpsdm === "Selesai – Terbit SK")
  );
}

function renderRekapSkVerifikator() {
  const tbody = document.getElementById("tbody-sk-jf-verifikator");
  const cardsEl = document.getElementById("cards-sk-jf-verifikator");
  if (!tbody) return;

  const layanan = getActiveLayanan();
  if (layanan.rekap_sk_mode !== "manual") return;

  const readOnly = isReadOnlyMode();
  const skMode = getSkMode(layanan);
  const showTunj = skMode === "jf";
  const thCol3 = document.getElementById("th-sk-adm-col3");
  const thCol4 = document.getElementById("th-sk-adm-col4");
  const thTunj = document.getElementById("th-sk-adm-tunj");
  if (thCol3) thCol3.textContent = skMode === "mutasi" ? "Unit Kerja Asal" : "Unit Kerja / SKPD";
  if (thCol4) thCol4.textContent = skMode === "jf" ? "Jabatan Baru / AK" : (skMode === "pelaksana" ? "Jabatan Baru (Kelas)" : "Unit Kerja Baru");
  if (thTunj) thTunj.classList.toggle("hidden", !showTunj);
  const judulEl = document.getElementById("sk-jf-adm-judul");
  if (judulEl) judulEl.textContent = `Rekap SK Terbit — ${layanan.nama}`;
  document.getElementById("th-sk-jf-adm-aksi")?.classList.toggle("hidden", readOnly);

  const skList = getSkTerbitListInstansi();
  const counterEl = document.getElementById("sk-jf-adm-counter");
  if (counterEl) {
    const jmlLengkap = skList.filter((u) => getSkSnapshotRow(u).lengkap).length;
    counterEl.textContent = `${jmlLengkap} / ${skList.length} SK Lengkap`;
  }

  // Isi filter SKPD berdasarkan SKPD penempatan baru
  const selUnor = document.getElementById("sk-jf-adm-unor");
  if (selUnor) {
    const prev = selUnor.value;
    const uniqueUnor = Array.from(new Set(skList.map((u) => getSkSnapshotRow(u).unorBaru).filter(Boolean))).sort();
    selUnor.innerHTML = `<option value="">Semua SKPD (${uniqueUnor.length})</option>` +
      uniqueUnor.map((un) => `<option value="${escapeHtml(un)}">${escapeHtml(getUnorPendek(un))}</option>`).join("");
    if (prev && uniqueUnor.includes(prev)) selUnor.value = prev;
  }

  const unorFilter = selUnor?.value || "";
  const statusFilter = document.getElementById("sk-jf-adm-status")?.value || "";
  const jalurFilter = canAccessMutasiRahasia() ? (document.getElementById("sk-jf-adm-jalur")?.value || "") : "";
  const keyword = (document.getElementById("sk-jf-adm-search")?.value || "").trim().toLowerCase();

  const filtered = skList.filter((u) => {
    const sk = getSkSnapshotRow(u);
    const matchUnor = !unorFilter || sk.unorBaru === unorFilter;
    const matchJalur = !jalurFilter || (jalurFilter === "rahasia" ? Boolean(u.is_rahasia) : !u.is_rahasia);
    const matchStatus = !statusFilter || (statusFilter === "lengkap" ? sk.lengkap : !sk.lengkap);
    const matchText = !keyword ||
      (u.nama || "").toLowerCase().includes(keyword) ||
      (u.nip || "").includes(keyword) ||
      (sk.noSk || "").toLowerCase().includes(keyword) ||
      (sk.namaJabBaru || "").toLowerCase().includes(keyword) ||
      (sk.kelasBaru || "").toLowerCase().includes(keyword) ||
      (sk.jenjangBaru || "").toLowerCase().includes(keyword) ||
      (sk.unorBaru || "").toLowerCase().includes(keyword) ||
      (sk.namaUnitBaru || "").toLowerCase().includes(keyword);
    return matchUnor && matchStatus && matchJalur && matchText;
  });

  lastFilteredSkList = filtered;

  if (filtered.length === 0) {
    const emptyMsg = `Belum ada usulan berstatus <strong>Selesai – Terbit SK</strong> pada kelompok &amp; filter ini.`;
    tbody.innerHTML = `<tr><td colspan="${(showTunj ? 8 : 7) + (readOnly ? 0 : 1)}" class="px-4 py-10 text-center text-slate-400">${emptyMsg}</td></tr>`;
    if (cardsEl) {
      cardsEl.innerHTML = `<div class="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">${emptyMsg}</div>`;
    }
    return;
  }

  // 1. Render Tabel Desktop / Tablet
  tbody.innerHTML = filtered.map((u, i) => {
    const sk = getSkSnapshotRow(u);
    const skInfo = [sk.noSk, formatTglSingkat(sk.tglSk)].filter(Boolean).join(" • ");
    const col3Html = skMode === "mutasi" ? formatUnitAsalSkHtml(sk, { unorShortMap }) : formatUnitSkHtml(sk, { unorShortMap });
    const col4Html = skMode === "jf"
      ? formatJabatanSkHtml(sk.namaJabBaru, sk.jenjangBaru, sk.angkaKredit)
      : skMode === "pelaksana"
        ? formatJabatanPelaksanaSkHtml(sk.namaJabBaru, sk.kelasBaru)
        : formatUnitSkHtml(sk, { unorShortMap });

    return `
      <tr class="hover:bg-slate-50/80 transition ${!sk.lengkap ? "bg-amber-50/30" : ""}">
        <td class="px-3.5 py-3">${i + 1}</td>
        <td class="px-3.5 py-3">
          <p class="font-bold text-slate-900 leading-snug">${escapeHtml(u.nama)}</p>
          <p class="text-[11px] font-mono text-slate-500">${escapeHtml(u.nip)}</p>
          <div class="mt-1 flex flex-wrap gap-1">
            ${sk.lengkap
              ? `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">Lengkap</span>`
              : `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">Belum Dilengkapi</span>`
            }
            ${sk.profilTersinkron
              ? `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-50 text-indigo-700" title="Profil pegawai sudah diperbarui"><i class="fa-solid fa-user-check mr-0.5"></i>Profil Sync</span>`
              : ""
            }
            ${u.is_rahasia
            ? `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800"><i class="fa-solid fa-lock mr-0.5"></i>Rahasia</span>
                ${sk.rilisRiwayat
                  ? `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800"><i class="fa-solid fa-paper-plane mr-0.5"></i>Dirilis</span>`
                  : `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-slate-200 text-slate-700"><i class="fa-solid fa-eye-slash mr-0.5"></i>Belum Dirilis</span>`
                }`
            : ""}
          </div>
        </td>
        <td class="px-3.5 py-3">${col3Html}</td>
        <td class="px-3.5 py-3">${col4Html}</td>
        <td class="px-3.5 py-3 whitespace-nowrap font-mono">${escapeHtml(formatTglSingkat(sk.tmtBaru) || "-")}</td>
        ${showTunj ? `<td class="px-3.5 py-3 text-right font-mono tabular-nums whitespace-nowrap">${escapeHtml(formatRupiah(sk.tunjangan))}</td>` : ""}
        
        <td class="px-3.5 py-3">${skInfo ? escapeHtml(skInfo) : `<span class="text-slate-400 italic">Belum diisi</span>`}</td>
        <td class="px-3.5 py-3 whitespace-nowrap">
          ${sk.skUrl
            ? `<a href="${escapeHtml(sk.skUrl)}" target="_blank"
                 class="inline-flex items-center px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold transition">
                 <i class="fa-solid fa-file-pdf mr-1.5 text-rose-600"></i>Buka File SK
               </a>`
            : `<span class="text-slate-400 italic">Belum ada</span>`
          }
        </td>
        ${!readOnly
          ? `<td class="px-3.5 py-3 text-right whitespace-nowrap">
               <button type="button" data-skm-id="${u.id}"
                 class="px-3 py-1.5 rounded-lg font-bold transition ${sk.lengkap ? "bg-[#132F5B] hover:bg-[#0B1D3A] text-white" : "bg-amber-400 hover:bg-amber-300 text-slate-900"}">
                 <i class="fa-solid ${sk.lengkap ? "fa-pen" : "fa-list-check"} mr-1"></i>${sk.lengkap ? "Edit" : "Lengkapi"}
               </button>
             </td>`
          : ""
        }
      </tr>
    `;
  }).join("");

  // 2. Render Kartu Vertikal untuk Layar HP
  if (cardsEl) {
    cardsEl.innerHTML = filtered.map((u, i) => {
      const sk = getSkSnapshotRow(u);
      const skInfo = [sk.noSk, formatTglSingkat(sk.tglSk)].filter(Boolean).join(" • ");
      const col3Html = skMode === "mutasi" ? formatUnitAsalSkHtml(sk, { unorShortMap }) : formatUnitSkHtml(sk, { unorShortMap });
      const col4Html = skMode === "jf"
        ? formatJabatanSkHtml(sk.namaJabBaru, sk.jenjangBaru, sk.angkaKredit)
        : skMode === "pelaksana"
          ? formatJabatanPelaksanaSkHtml(sk.namaJabBaru, sk.kelasBaru)
          : formatUnitSkHtml(sk, { unorShortMap });

      return `
        <div class="bg-white rounded-xl border ${!sk.lengkap ? "border-amber-300" : "border-slate-200"} p-3.5 shadow-xs space-y-2.5 text-xs">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <p class="font-bold text-slate-900 text-sm leading-snug">${i + 1}. ${escapeHtml(u.nama)}</p>
              <p class="text-[11px] font-mono text-slate-500">${escapeHtml(u.nip)}</p>
            </div>
            <div class="flex flex-col items-end gap-1 shrink-0">
              ${sk.lengkap
                ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">Lengkap</span>`
                : `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">Belum Lengkap</span>`
              }
              ${sk.profilTersinkron
                ? `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-50 text-indigo-700"><i class="fa-solid fa-user-check mr-0.5"></i>Sync</span>`
                : ""
              }
              ${u.is_rahasia
              ? `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800"><i class="fa-solid fa-lock mr-0.5"></i>Rahasia</span>
                  ${sk.rilisRiwayat
                    ? `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800"><i class="fa-solid fa-paper-plane mr-0.5"></i>Dirilis</span>`
                    : `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-slate-200 text-slate-700"><i class="fa-solid fa-eye-slash mr-0.5"></i>Belum Dirilis</span>`
                  }`
              : ""}
            </div>
          </div>

          <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-100 space-y-2">
            <div>
              <span class="text-[10px] text-slate-400 uppercase font-semibold block">${skMode === "mutasi" ? "Unit Kerja Asal" : "Unit Kerja / SKPD"}</span>
              <div class="mt-0.5">${col3Html}</div>
            </div>
            <div class="pt-2 border-t border-slate-200/70">
              <span class="text-[10px] text-slate-400 uppercase font-semibold block">${skMode === "jf" ? "Jabatan Baru / AK" : (skMode === "pelaksana" ? "Jabatan Baru (Kelas)" : "Unit Kerja Baru")}</span>
              <div class="mt-0.5">${col4Html}</div>
            </div>
          </div>

          <div class="grid ${showTunj ? "grid-cols-2" : "grid-cols-1"} gap-2 text-[11px]">
            <div class="p-2 rounded-lg bg-slate-50/80 border border-slate-100">
              <span class="text-[10px] text-slate-400 block">${skMode === "mutasi" ? "TMT Mutasi" : "TMT"}</span>
              <strong class="font-mono text-slate-800">${escapeHtml(formatTglSingkat(sk.tmtBaru) || "-")}</strong>
            </div>
            ${showTunj
              ? `<div class="p-2 rounded-lg bg-slate-50/80 border border-slate-100">
                    <span class="text-[10px] text-slate-400 block">Tunjangan Jabatan</span>
                    <strong class="font-mono text-slate-800">${escapeHtml(formatRupiah(sk.tunjangan))}</strong>
                  </div>`
              : ""
            }
          </div>

          <div class="text-[11px] text-slate-600">
            <span class="text-slate-400">No / Tgl SK:</span>
            <strong class="text-slate-800 ml-1">${skInfo ? escapeHtml(skInfo) : `<span class="text-slate-400 font-normal italic">Belum diisi</span>`}</strong>
          </div>

          <div class="flex items-center gap-2 pt-1">
            ${sk.skUrl
              ? `<a href="${escapeHtml(sk.skUrl)}" target="_blank"
                   class="${readOnly ? "flex-1 justify-center" : "shrink-0"} inline-flex items-center px-3 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold transition">
                   <i class="fa-solid fa-file-pdf mr-1.5 text-rose-600"></i>Buka SK
                 </a>`
              : `<span class="text-[11px] text-slate-400 italic ${readOnly ? "w-full text-center py-1" : "mr-auto"}">File SK belum ada</span>`
            }
            ${!readOnly
              ? `<button type="button" data-skm-id="${u.id}"
                   class="flex-1 py-2 px-3 rounded-xl font-bold transition text-center ${sk.lengkap ? "bg-[#132F5B] hover:bg-[#0B1D3A] text-white" : "bg-amber-400 hover:bg-amber-300 text-slate-900"}">
                   <i class="fa-solid ${sk.lengkap ? "fa-pen" : "fa-list-check"} mr-1.5"></i>${sk.lengkap ? "Edit Data SK" : "Lengkapi Data SK"}
                 </button>`
              : ""
            }
          </div>
        </div>
      `;
    }).join("");
  }

  document.querySelectorAll("#adm-sub-sk [data-skm-id]").forEach((btn) => {
    btn.addEventListener("click", () => openEditSkManualModal(btn.dataset.skmId));
  });
}

function openEditSkManualModal(id) {
  const u = allUsulanList.find((x) => x.id === id);
  if (!u || isReadOnlyMode()) return;
  activeSkModalItem = u;

  const layanan = getLayananByKode(u.kode_layanan || "jenjang_jf");
  const sk = getSkSnapshotRow(u, { useRencanaPenempatan: true });
  const jadwalVal = getJadwalValue(u, layanan);

  document.getElementById("skm-title").textContent = `${sk.lengkap ? "Edit" : "Lengkapi"} Data SK — ${layanan.nama_singkat || layanan.nama}`;
  document.getElementById("skm-subtitle").textContent = `${u.nama} / ${u.nip}${jadwalVal ? ` • ${jadwalVal}` : ""}`;

  // Isi dropdown SKPD dari master unor_induk (+ fallback jika unor saat ini belum ada di master)
  const selUnor = document.getElementById("skm-unor");
  const listUnor = Array.from(new Set([...unorMasterList, sk.unorBaru, u.unor_induk].filter(Boolean)));
  selUnor.innerHTML = listUnor.map((un) => `<option value="${escapeHtml(un)}">${escapeHtml(un)}</option>`).join("");
  selUnor.value = sk.unorBaru || u.unor_induk || "";

  // Isi dropdown Jenjang JF
  const selJenjang = document.getElementById("skm-jenjang");
  selJenjang.innerHTML = `<option value="">-- Pilih Jenjang --</option>` +
    REF_JENJANG_JF.map((j) => `<option value="${escapeHtml(j)}">${escapeHtml(j)}</option>`).join("");

  // Autofill seluruh input
  document.getElementById("skm-jenis-unit").value = sk.jenisUnitBaru;
  document.getElementById("skm-jenis-unit").dispatchEvent(new Event("change"));
  document.getElementById("skm-nama-unit").value = sk.namaUnitBaru || "";
  document.getElementById("skm-nama-jab").value = sk.namaJabBaru || "";
  selJenjang.value = sk.jenjangBaru || "";
  document.getElementById("skm-ak").value = sk.angkaKredit || "";
  document.getElementById("skm-tmt").value = sk.tmtBaru || "";
  document.getElementById("skm-tunjangan").value = sk.tunjangan ? String(sk.tunjangan) : "";
  document.getElementById("skm-tunj-preview").textContent = sk.tunjangan ? `(${formatRupiah(sk.tunjangan)})` : "";
  document.getElementById("skm-no-sk").value = sk.noSk || "";
  document.getElementById("skm-tgl-sk").value = sk.tglSk || "";
  document.getElementById("skm-sk-url").value = sk.skUrl || "";

  const prevLink = document.getElementById("skm-sk-preview");
  if (sk.skUrl) {
    prevLink.href = sk.skUrl;
    prevLink.classList.remove("hidden");
  } else {
    prevLink.classList.add("hidden");
  }

  const isRahasia = Boolean(u.is_rahasia);
  // Untuk Mutasi Rahasia yang belum pernah dirilis, default TIDAK dicentang agar tidak bocor sebelum SK diserahkan
  document.getElementById("skm-sync-profil").checked = !isRahasia || sk.rilisRiwayat;
  document.getElementById("skm-sync-badge").classList.toggle("hidden", !sk.profilTersinkron);
  const skMode = getSkMode(layanan);
  const isJf = skMode === "jf";
  const isPel = skMode === "pelaksana";
  const isMutasi = skMode === "mutasi";

  const selKelas = document.getElementById("skm-kelas");
  if (selKelas) selKelas.value = sk.kelasBaru || "";

  document.getElementById("skm-wrap-jab")?.classList.toggle("hidden", isMutasi);
  document.getElementById("skm-wrap-jenjang")?.classList.toggle("hidden", !isJf);
  document.getElementById("skm-wrap-kelas")?.classList.toggle("hidden", !isPel);
  document.getElementById("skm-wrap-ak")?.classList.toggle("hidden", !isJf);
  document.getElementById("skm-wrap-tunjangan")?.classList.toggle("hidden", !isJf);

  document.getElementById("skm-nama-jab").required = !isMutasi;
  document.getElementById("skm-jenjang").required = isJf;
  if (selKelas) selKelas.required = isPel;
  document.getElementById("skm-tunjangan").required = isJf;

  const tmtLbl = document.getElementById("skm-tmt-label");
  if (tmtLbl) tmtLbl.textContent = isMutasi ? "TMT Mutasi" : "TMT Jabatan Baru";

  const syncDesc = document.getElementById("skm-sync-desc");
  if (syncDesc) {
    syncDesc.innerHTML = isRahasia
      ? `Memperbarui <strong>Unit Kerja &amp; SKPD</strong> di profil pegawai <strong>sekaligus merilis riwayat SK bersih ke Panel Pengusul &amp; Rekap SK Pengelola SKPD Asal</strong>. <span class="text-rose-700 font-semibold">Jangan centang sebelum SK resmi diserahkan.</span>`
      : isJf
        ? `Memperbarui Unit Kerja, SKPD, Nama Jabatan, Jenjang JF, dan TMT Jabatan pada akun pegawai (<code>users</code>) &amp; <code>profil_titipan</code>.`
        : isPel
          ? `Memperbarui <strong>Unit Kerja, SKPD, Nama Jabatan Pelaksana, &amp; TMT Jabatan</strong> pada akun pegawai (<code>users</code>) &amp; <code>profil_titipan</code>.`
          : `Hanya memperbarui <strong>Unit Kerja &amp; SKPD</strong> pada akun pegawai (<code>users</code>) &amp; <code>profil_titipan</code> tanpa mengubah jabatan.`;
  }
  document.getElementById("modal-edit-sk-manual").classList.remove("hidden");
}

document.getElementById("btn-adm-sk")?.addEventListener("click", () => switchWorkspaceTab("sk"));
document.getElementById("btn-close-skm")?.addEventListener("click", () => document.getElementById("modal-edit-sk-manual").classList.add("hidden"));
document.getElementById("btn-batal-skm")?.addEventListener("click", () => document.getElementById("modal-edit-sk-manual").classList.add("hidden"));

document.getElementById("skm-jenis-unit")?.addEventListener("change", (e) => {
  const isSub = e.target.value !== "Unor Induk";
  document.getElementById("skm-wrap-nama-unit")?.classList.toggle("hidden", !isSub);
  const inp = document.getElementById("skm-nama-unit");
  if (inp) inp.required = isSub;
});

document.getElementById("skm-tunjangan")?.addEventListener("input", (e) => {
  const digits = e.target.value.replace(/\D/g, "");
  e.target.value = digits;
  document.getElementById("skm-tunj-preview").textContent = digits ? `(${formatRupiah(digits)})` : "";
});

document.getElementById("form-edit-sk-manual")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activeSkModalItem) return;

  const formData = {
    unor_induk_baru: document.getElementById("skm-unor").value,
    jenis_unit_baru: document.getElementById("skm-jenis-unit").value,
    nama_unit_baru: document.getElementById("skm-nama-unit").value.trim(),
    nama_jabatan_baru: document.getElementById("skm-nama-jab").value.trim(),
    kelas_jabatan_baru: document.getElementById("skm-kelas")?.value || "",
    jenjang_baru: document.getElementById("skm-jenjang").value,
    angka_kredit: document.getElementById("skm-ak").value.trim(),
    tmt_jabatan_baru: document.getElementById("skm-tmt").value,
    tunjangan_jabatan: document.getElementById("skm-tunjangan").value,
    no_sk: document.getElementById("skm-no-sk").value.trim(),
    tgl_sk: document.getElementById("skm-tgl-sk").value,
    sk_url: document.getElementById("skm-sk-url").value.trim()
  };
  const syncProfil = document.getElementById("skm-sync-profil").checked;

  setLoading(true);
  try {
    const layananSk = getLayananByKode(activeSkModalItem.kode_layanan || activeKodeLayanan);
    const res = await simpanDataSkManual({
      usulan: activeSkModalItem,
      formData,
      actorTag: getVerifikatorTag(),
      syncProfil,
      ubahJabatan: layananSk.sk_ubah_jabatan !== false,
      skMode: getSkMode(layananSk)
    });

    document.getElementById("modal-edit-sk-manual").classList.add("hidden");
    await loadInstansiUsulan();

    const isRahasia = Boolean(activeSkModalItem.is_rahasia);
    const syncMsg = !syncProfil
      ? (isRahasia
          ? "Data SK Rahasia berhasil disimpan (profil pegawai belum diubah & riwayat belum dirilis ke Pengusul/Pengelola)."
          : "Data SK berhasil disimpan (profil pegawai tidak diubah).")
      : res.releasedToHistory
        ? "Data SK disimpan, profil pegawai diperbarui, dan riwayat SK bersih telah dirilis ke Panel Pengusul & Pengelola SKPD Asal."
        : res.syncedUserAccount
          ? "Data SK berhasil disimpan dan Profil Pegawai (akun users + profil_titipan) telah diperbarui."
          : "Data SK berhasil disimpan dan profil_titipan telah diperbarui (pegawai belum mendaftar akun).";

    Swal.fire("Tersimpan!", syncMsg, "success");
  } catch (err) {
    console.error(err);
    Swal.fire("Gagal Menyimpan", err.message, "error");
  } finally {
    setLoading(false);
  }
});

// Filter & Ekspor Rekap SK Manual (Verifikator)
document.getElementById("sk-jf-adm-periode")?.addEventListener("change", (e) => {
  admCurrentPage = 1;
  loadInstansiUsulan(e.target.value);
});
document.getElementById("sk-jf-adm-unor")?.addEventListener("change", () => renderRekapSkVerifikator());
document.getElementById("sk-jf-adm-status")?.addEventListener("change", () => renderRekapSkVerifikator());
document.getElementById("sk-jf-adm-search")?.addEventListener("input", () => renderRekapSkVerifikator());

document.getElementById("btn-sk-jf-adm-xlsx")?.addEventListener("click", () => {
  if (lastFilteredSkList.length === 0) return Swal.fire("Data Kosong", "Tidak ada data Rekap SK untuk diunduh.", "info");
  exportRekapSkManualExcel({
    list: lastFilteredSkList,
    layanan: getActiveLayanan(),
    jadwal: getSelectedJadwal("sk-jf-adm-periode"),
    scopeLabel: "Instansi",
    filePrefix: "Instansi"
  });
});

document.getElementById("btn-sk-jf-adm-pdf")?.addEventListener("click", () => {
  if (lastFilteredSkList.length === 0) return Swal.fire("Data Kosong", "Tidak ada data Rekap SK untuk diunduh.", "info");
  exportRekapSkManualPdf({
    list: lastFilteredSkList,
    layanan: getActiveLayanan(),
    jadwal: getSelectedJadwal("sk-jf-adm-periode"),
    subHeader: "BKPSDM Kabupaten Balangan",
    filePrefix: "Instansi"
  });
});

// ================= TAB SIDANG TPK (VERIFIKATOR / KOORDINATOR / PEMANTAU) =================
document.getElementById("vv-masuk-tpk")?.addEventListener("change", (e) => {
  document.getElementById("vv-tpk-fields")?.classList.toggle("hidden", !e.target.checked);
});

document.getElementById("vv-status")?.addEventListener("change", (e) => {
  if (e.target.value === "Proses – Menunggu Sidang TPK (BAP)") {
    const chk = document.getElementById("vv-masuk-tpk");
    if (chk && !chk.checked) {
      chk.checked = true;
      document.getElementById("vv-tpk-fields")?.classList.remove("hidden");
    }
  }
});

document.getElementById("btn-adm-tpk")?.addEventListener("click", () => switchWorkspaceTab("tpk"));

async function renderSidangTpkVerifikator() {
  const tbody = document.getElementById("tbody-tpk-verifikator");
  const cardsEl = document.getElementById("cards-tpk-verifikator");
  if (!tbody) return;

  const layanan = getActiveLayanan();
  if (!layanan.perlu_tpk) return;

  anggotaTpkList = await loadAnggotaTpk();

  const kt = layanan.kolom_target || {};
  const judulEl = document.getElementById("tpk-adm-judul");
  if (judulEl) judulEl.textContent = `Sidang TPK — ${layanan.nama}`;
  const thTarget = document.getElementById("tpk-adm-th-target");
  if (thTarget) thTarget.textContent = kt.header || "Tujuan";

  const tpkList = getExportListChronological(allUsulanList.filter((u) => u.masuk_tpk === true));
  const counterEl = document.getElementById("tpk-adm-counter");
  if (counterEl) {
    const terkunci = tpkList.filter((u) => u.tpk_terkunci).length;
    counterEl.textContent = `${tpkList.length} Usulan Sidang (${terkunci} Terkunci)`;
  }

  const selUnor = document.getElementById("tpk-adm-unor");
  if (selUnor) {
    const prev = selUnor.value;
    const uniqueUnor = Array.from(new Set(tpkList.map((u) => u.unor_induk).filter(Boolean))).sort();
    selUnor.innerHTML = `<option value="">Semua SKPD (${uniqueUnor.length})</option>` +
      uniqueUnor.map((un) => `<option value="${escapeHtml(un)}">${escapeHtml(getUnorPendek(un))}</option>`).join("");
    if (prev && uniqueUnor.includes(prev)) selUnor.value = prev;
  }

  const unorFilter = selUnor?.value || "";
  const kunciFilter = document.getElementById("tpk-adm-filter-kunci")?.value || "";
  const keyword = (document.getElementById("tpk-adm-search")?.value || "").trim().toLowerCase();

  const filtered = tpkList.filter((u) => {
    const sum = summarizePenilaianTpk(u, anggotaTpkList);
    const matchUnor = !unorFilter || u.unor_induk === unorFilter;
    let matchKunci = true;
    if (kunciFilter === "terbuka") matchKunci = !u.tpk_terkunci;
    else if (kunciFilter === "terkunci") matchKunci = Boolean(u.tpk_terkunci);
    else if (kunciFilter === "lengkap") matchKunci = sum.total > 0 && sum.belum === 0;
    else if (kunciFilter === "belum_lengkap") matchKunci = sum.belum > 0;

    const matchText = !keyword ||
      (u.nama || "").toLowerCase().includes(keyword) ||
      (u.nip || "").includes(keyword) ||
      (u.data_spesifik?.jabatan_tujuan || "").toLowerCase().includes(keyword) ||
      (u.data_spesifik?.nama_unit_tujuan || "").toLowerCase().includes(keyword);
    return matchUnor && matchKunci && matchText;
  });

  lastFilteredTpkList = filtered;

  if (filtered.length === 0) {
    const emptyMsg = "Belum ada usulan yang dikirim ke meja Sidang TPK pada jadwal &amp; filter ini.";
    tbody.innerHTML = `<tr><td colspan="7" class="px-4 py-10 text-center text-slate-400">${emptyMsg}</td></tr>`;
    if (cardsEl) {
      cardsEl.innerHTML = `<div class="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">${emptyMsg}</div>`;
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

    return `
      <tr class="hover:bg-slate-50/80 transition">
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
          <p class="font-bold text-slate-800">${sum.sudah} / ${sum.total} Anggota Menilai</p>
          <div class="flex flex-wrap gap-1 text-[10px] font-bold">
            <span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">Setuju: ${sum.setuju}</span>
            <span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">Tunda: ${sum.tunda}</span>
            <span class="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800">Tolak: ${sum.tolak}</span>
            ${sum.belum > 0 ? `<span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">Belum: ${sum.belum}</span>` : ""}
          </div>
        </td>
        <td class="px-3.5 py-3 whitespace-nowrap">
          ${u.tpk_terkunci
            ? `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-white"><i class="fa-solid fa-lock mr-1"></i>Terkunci</span>`
            : `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800"><i class="fa-solid fa-lock-open mr-1"></i>Terbuka</span>`
          }
        </td>
        <td class="px-3.5 py-3 text-right whitespace-nowrap">
          <button type="button" data-tpa-id="${u.id}"
            class="px-3 py-1.5 rounded-lg bg-[#132F5B] hover:bg-[#0B1D3A] text-white font-semibold transition">
            <i class="fa-solid fa-list-check mr-1"></i>Lihat Suara
          </button>
        </td>
      </tr>
    `;
  }).join("");

  // 2. Render Kartu Vertikal untuk Layar HP
  if (cardsEl) {
    cardsEl.innerHTML = filtered.map((u, i) => {
      const sp = u.snapshot_profil || {};
      const ds = u.data_spesifik || {};
      const targetMain = formatTargetUsulanText(u, layanan, getUnorPendek);
      const sum = summarizePenilaianTpk(u, anggotaTpkList);
      const rekom = u.rekomendasi_verifikator_tpk || "";

      return `
        <div class="bg-white rounded-xl border border-slate-200 p-3.5 shadow-xs space-y-2.5 text-xs">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <p class="font-bold text-slate-900 text-sm leading-snug">${i + 1}. ${escapeHtml(u.nama)}</p>
              <p class="text-[11px] font-mono text-slate-500">${escapeHtml(u.nip)}</p>
              <p class="text-[11px] text-slate-600 mt-0.5">${escapeHtml(sp.nama_jabatan || "-")}${sp.jenjang_jf ? ` • ${escapeHtml(sp.jenjang_jf)}` : ""}</p>
              <p class="text-[11px] font-semibold text-[#132F5B] mt-0.5">${escapeHtml(getUnorPendek(u.unor_induk))}</p>
              ${u.is_rahasia
                ? `<span class="inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200"><i class="fa-solid fa-lock mr-1"></i>Rahasia • ${escapeHtml(u.sumber_instruksi || "Arahan Pimpinan")}</span>`
                : ""}
              </div>
            ${u.tpk_terkunci
              ? `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-white shrink-0"><i class="fa-solid fa-lock mr-1"></i>Terkunci</span>`
              : `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 shrink-0"><i class="fa-solid fa-lock-open mr-1"></i>Terbuka</span>`
            }
          </div>

          <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-100 flex items-center justify-between gap-2">
            <span class="text-[11px] text-slate-500">${escapeHtml(kt.header || "Tujuan")}</span>
            <div class="text-right min-w-0">
              <p class="font-bold text-[#132F5B] leading-snug">${escapeHtml(targetMain)}</p>
              <p class="text-[10px] text-slate-500 truncate">${escapeHtml(formatTargetSubText(u, layanan, getUnorPendek))}</p>
            </div>
          </div>

          ${layanan.perlu_rencana_penempatan && u.rencana_penempatan?.mode
            ? `<div>${formatRencanaPenempatanHtml(u, getUnorPendek)}</div>`
            : ""}

          <div class="p-2.5 rounded-lg bg-teal-50/70 border border-teal-200/80 space-y-1">
            <div class="flex flex-wrap items-center justify-between gap-1">
              <span class="text-[10px] font-bold text-teal-900 uppercase">Pertimbangan BKPSDM</span>
              ${rekom ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${getRekomendasiBadgeClass(rekom)}">${escapeHtml(rekom)}</span>` : ""}
            </div>
            <p class="text-[11px] text-slate-700 whitespace-pre-line leading-snug">${escapeHtml(u.catatan_pertimbangan_tpk || "-")}</p>
          </div>

          <div class="space-y-1.5">
            <p class="font-bold text-slate-800 text-[11px]">Progres Suara: ${sum.sudah} / ${sum.total} Anggota Menilai</p>
            <div class="flex flex-wrap gap-1.5 text-[10px] font-bold">
              <span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">Setuju: ${sum.setuju}</span>
              <span class="px-2 py-0.5 rounded bg-amber-100 text-amber-800">Tunda: ${sum.tunda}</span>
              <span class="px-2 py-0.5 rounded bg-rose-100 text-rose-800">Tolak: ${sum.tolak}</span>
              ${sum.belum > 0 ? `<span class="px-2 py-0.5 rounded bg-slate-100 text-slate-500">Belum: ${sum.belum}</span>` : ""}
            </div>
          </div>

          <button type="button" data-tpa-id="${u.id}"
            class="w-full py-2 px-3 rounded-xl bg-[#132F5B] hover:bg-[#0B1D3A] text-white font-bold transition text-center">
            <i class="fa-solid fa-list-check mr-1.5"></i>Lihat Suara &amp; Kunci Sidang
          </button>
        </div>
      `;
    }).join("");
  }

  document.querySelectorAll("#adm-sub-tpk [data-tpa-id]").forEach((btn) => {
    btn.addEventListener("click", () => openDetailTpkAdmin(btn.dataset.tpaId));
  });
}

async function openDetailTpkAdmin(id) {
  const u = allUsulanList.find((x) => x.id === id);
  if (!u) return;
  activeTpkDetailItem = u;

  anggotaTpkList = await loadAnggotaTpk();

  const layanan = getLayananByKode(u.kode_layanan || "jenjang_jf");
  const jadwalVal = getJadwalValue(u, layanan);
  const canLock = isKoordinatorLayananUser(window.CURRENT_USER, layanan.kode);

  document.getElementById("tpa-title").textContent = `Hasil Sidang TPK — ${layanan.nama_singkat || layanan.nama}`;
  document.getElementById("tpa-subtitle").textContent = `${u.nama} / ${u.nip} • ${getUnorPendek(u.unor_induk)}${jadwalVal ? ` • ${jadwalVal}` : ""}`;

  const penBox = document.getElementById("tpa-penempatan-box");
  if (penBox) {
    penBox.classList.toggle("hidden", !layanan.perlu_rencana_penempatan);
    if (layanan.perlu_rencana_penempatan) {
      document.getElementById("tpa-penempatan-text").textContent =
        formatRencanaPenempatanText(u, getUnorPendek) || "Belum ditentukan";
    }
  }

  const rekom = u.rekomendasi_verifikator_tpk || "Belum Ditentukan";
  const badgeEl = document.getElementById("tpa-rekom-badge");
  badgeEl.textContent = rekom;
  badgeEl.className = `px-2 py-0.5 rounded-full text-[10px] font-bold ${getRekomendasiBadgeClass(u.rekomendasi_verifikator_tpk)}`;
  document.getElementById("tpa-catatan-bkpsdm").textContent = u.catatan_pertimbangan_tpk || "Tidak ada catatan.";

  const lockInfoEl = document.getElementById("tpa-lock-info");
  lockInfoEl.textContent = u.tpk_terkunci
    ? `Terkunci oleh ${u.tpk_dikunci_oleh || "-"}`
    : "Sidang masih terbuka untuk anggota TPK";

  document.getElementById("tpa-musyawarah-box").innerHTML = buildMusyawarahTpkHtml(u, anggotaTpkList);

  const btnLock = document.getElementById("btn-tpa-toggle-lock");
  btnLock.classList.toggle("hidden", !canLock);
  if (canLock) {
    if (u.tpk_terkunci) {
      btnLock.className = "px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-900 font-bold transition";
      btnLock.innerHTML = `<i class="fa-solid fa-lock-open mr-1.5"></i>Buka Kunci Sidang`;
    } else {
      btnLock.className = "px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white font-bold transition";
      btnLock.innerHTML = `<i class="fa-solid fa-lock mr-1.5"></i>Kunci Hasil Sidang TPK`;
    }
  }

  document.getElementById("modal-tpk-adm-detail").classList.remove("hidden");
}

document.getElementById("btn-close-tpa")?.addEventListener("click", () => document.getElementById("modal-tpk-adm-detail").classList.add("hidden"));
document.getElementById("btn-tutup-tpa")?.addEventListener("click", () => document.getElementById("modal-tpk-adm-detail").classList.add("hidden"));

document.getElementById("btn-tpa-toggle-lock")?.addEventListener("click", async () => {
  if (!activeTpkDetailItem) return;
  const targetLock = !activeTpkDetailItem.tpk_terkunci;

  const ok = await Swal.fire({
    title: targetLock ? "Kunci Hasil Sidang TPK?" : "Buka Kembali Sidang TPK?",
    text: targetLock
      ? "Setelah dikunci, anggota TPK tidak dapat mengubah keputusan & alasan pada usulan ini."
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
    const actor = `${window.CURRENT_USER?.nama || getVerifikatorTag()} (${window.CURRENT_USER?.role === "superadmin" ? "Super Admin" : "Koordinator"})`;
    await toggleKunciSidangTpk(activeTpkDetailItem.id, targetLock, actor, activeTpkDetailItem._koleksi || "usulan");
    await loadInstansiUsulan();
    await openDetailTpkAdmin(activeTpkDetailItem.id);
    Swal.fire("Berhasil", targetLock ? "Hasil sidang TPK telah dikunci." : "Kunci sidang TPK berhasil dibuka.", "success");
  } catch (err) {
    Swal.fire("Gagal", err.message, "error");
  } finally {
    setLoading(false);
  }
});

document.getElementById("tpk-adm-periode")?.addEventListener("change", (e) => {
  admCurrentPage = 1;
  loadInstansiUsulan(e.target.value);
});
document.getElementById("tpk-adm-unor")?.addEventListener("change", () => renderSidangTpkVerifikator());
document.getElementById("tpk-adm-filter-kunci")?.addEventListener("change", () => renderSidangTpkVerifikator());
document.getElementById("tpk-adm-search")?.addEventListener("input", () => renderSidangTpkVerifikator());

document.getElementById("btn-tpk-adm-xlsx")?.addEventListener("click", () => {
  if (lastFilteredTpkList.length === 0) return Swal.fire("Data Kosong", "Tidak ada data Sidang TPK untuk diunduh.", "info");
  exportRisalahTpkExcel({
    list: lastFilteredTpkList,
    layanan: getActiveLayanan(),
    jadwal: getSelectedJadwal("tpk-adm-periode"),
    anggotaList: anggotaTpkList,
    getUnorPendek
  });
});

document.getElementById("btn-tpk-adm-pdf")?.addEventListener("click", () => {
  if (lastFilteredTpkList.length === 0) return Swal.fire("Data Kosong", "Tidak ada data Sidang TPK untuk diunduh.", "info");
  exportRisalahTpkPdf({
    list: lastFilteredTpkList,
    layanan: getActiveLayanan(),
    jadwal: getSelectedJadwal("tpk-adm-periode"),
    anggotaList: anggotaTpkList,
    getUnorPendek
  });
});

// ================= MUTASI KHUSUS / RAHASIA (VERIFIKATOR MUTASI & SUPER ADMIN) =================
let mrVerifiedPegawai = null;
let mrExistingProfil = null;

function syncMrTujuanUI() {
  const unorAsal = document.getElementById("mr-unor-asal")?.value || "";
  const jenisMut = document.getElementById("mr-jenis-mutasi")?.value || "";
  const selUnorTuj = document.getElementById("mr-unor-tujuan");

  if (selUnorTuj) {
    if (jenisMut === "Mutasi Internal SKPD") {
      Array.from(selUnorTuj.options).forEach((o) => {
        if (!o.value) { o.disabled = true; return; }
        o.disabled = Boolean(unorAsal) && o.value !== unorAsal;
      });
      if (unorAsal) selUnorTuj.value = unorAsal;
    } else if (jenisMut === "Mutasi Antar SKPD") {
      Array.from(selUnorTuj.options).forEach((o) => {
        if (!o.value) { o.disabled = false; return; }
        o.disabled = Boolean(unorAsal) && o.value === unorAsal;
      });
      if (unorAsal && selUnorTuj.value === unorAsal) selUnorTuj.value = "";
    } else {
      Array.from(selUnorTuj.options).forEach((o) => { o.disabled = false; });
    }
  }

  const jenisUnitTuj = document.getElementById("mr-jenis-unit-tujuan")?.value || "Unor Induk";
  const isSubTuj = jenisUnitTuj !== "Unor Induk";
  document.getElementById("mr-wrap-nama-unit-tujuan")?.classList.toggle("hidden", !isSubTuj);
  const inpUnitTuj = document.getElementById("mr-nama-unit-tujuan");
  if (inpUnitTuj) {
    inpUnitTuj.required = isSubTuj;
    if (!isSubTuj) inpUnitTuj.value = "";
  }
}

async function openModalTambahRahasia() {
  if (!canCreateMutasiRahasia()) return;
  if (activeJadwalAktif.length === 0) {
    return Swal.fire(
      "Belum Ada Gelombang Aktif",
      "Aktifkan minimal 1 Gelombang Usulan di tab Pengaturan Khusus terlebih dahulu.",
      "info"
    );
  }

  await loadUnorMap();
  mrVerifiedPegawai = null;
  mrExistingProfil = null;

  document.getElementById("mr-nip").value = "";
  document.getElementById("mr-pegawai-info").classList.add("hidden");
  document.getElementById("form-tambah-rahasia").reset();
  document.getElementById("form-tambah-rahasia").classList.add("hidden");
  document.getElementById("mr-wrap-nama-unit-asal").classList.add("hidden");
  document.getElementById("mr-wrap-jenjang-jf").classList.add("hidden");
  document.getElementById("mr-wrap-nama-unit-tujuan").classList.add("hidden");

  const layanan = getActiveLayanan();
  const selJadwal = document.getElementById("mr-jadwal");
  if (selJadwal) {
    selJadwal.innerHTML = activeJadwalAktif.map((item) => {
      const label = formatLabelJadwal(item, Boolean(layanan.tampilkan_rentang_jadwal));
      return `<option value="${escapeHtml(item.nama)}">${escapeHtml(label)}</option>`;
    }).join("");
    selJadwal.value = getSelectedJadwal("adm-filter-periode") || activeJadwalAktif[0]?.nama || "";
  }

  const unorOpts = `<option value="">-- Pilih SKPD --</option>` +
    unorMasterList.map((un) => `<option value="${escapeHtml(un)}">${escapeHtml(un)}</option>`).join("");
  document.getElementById("mr-unor-asal").innerHTML = unorOpts;
  document.getElementById("mr-unor-tujuan").innerHTML = unorOpts;

  document.getElementById("mr-gol-asal").innerHTML = `<option value="">-- Pilih Golongan --</option>` +
    REF_GOLONGAN_PNS.map((g) => `<option value="${g.gol}">${g.gol} - ${g.pangkat}</option>`).join("");

  document.getElementById("mr-jenjang-jf").innerHTML = `<option value="">-- Pilih Jenjang --</option>` +
    REF_JENJANG_JF.map((j) => `<option value="${escapeHtml(j)}">${escapeHtml(j)}</option>`).join("");

  document.getElementById("modal-tambah-rahasia").classList.remove("hidden");
}

document.getElementById("adm-filter-jalur")?.addEventListener("change", () => {
  admCurrentPage = 1;
  renderTableVerifikator();
});
document.getElementById("sk-jf-adm-jalur")?.addEventListener("change", () => renderRekapSkVerifikator());
document.getElementById("btn-adm-tambah-rahasia")?.addEventListener("click", openModalTambahRahasia);
document.getElementById("btn-close-mr")?.addEventListener("click", () => document.getElementById("modal-tambah-rahasia").classList.add("hidden"));
document.getElementById("btn-batal-mr")?.addEventListener("click", () => document.getElementById("modal-tambah-rahasia").classList.add("hidden"));

document.getElementById("mr-nip")?.addEventListener("input", (e) => {
  e.target.value = e.target.value.replace(/\D/g, "").slice(0, 18);
});

document.getElementById("mr-jenis-unit-asal")?.addEventListener("change", (e) => {
  const isSub = e.target.value !== "Unor Induk";
  document.getElementById("mr-wrap-nama-unit-asal").classList.toggle("hidden", !isSub);
  const inp = document.getElementById("mr-nama-unit-asal");
  if (inp) {
    inp.required = isSub;
    if (!isSub) inp.value = "";
  }
});

document.getElementById("mr-jenis-jab")?.addEventListener("change", (e) => {
  const isJf = e.target.value === "Fungsional";
  document.getElementById("mr-wrap-jenjang-jf").classList.toggle("hidden", !isJf);
  const sel = document.getElementById("mr-jenjang-jf");
  if (sel) {
    sel.required = isJf;
    if (!isJf) sel.value = "";
  }
});

document.getElementById("mr-unor-asal")?.addEventListener("change", syncMrTujuanUI);
document.getElementById("mr-jenis-mutasi")?.addEventListener("change", syncMrTujuanUI);
document.getElementById("mr-jenis-unit-tujuan")?.addEventListener("change", syncMrTujuanUI);

document.getElementById("btn-mr-cek-nip")?.addEventListener("click", async () => {
  const nip = document.getElementById("mr-nip").value.trim();
  if (!/^\d{18}$/.test(nip)) {
    return Swal.fire("NIP Tidak Valid", "NIP wajib terdiri dari 18 digit angka.", "warning");
  }

  setLoading(true);
  try {
    const refSnap = await getDoc(doc(db, "ref_pegawai", nip));
    if (!refSnap.exists()) {
      return Swal.fire("NIP Tidak Ditemukan", "NIP tidak terdaftar di database Referensi Pegawai.", "error");
    }

    const emp = refSnap.data();
    let profil = null;
    let sumberNote = "Belum ada profil tersimpan di SAKTI. Silakan lengkapi data unit & jabatan asal di bawah.";

    const titipSnap = await getDoc(doc(db, "profil_titipan", nip));
    if (titipSnap.exists()) {
      profil = titipSnap.data();
      sumberNote = "Data unit & jabatan asal dimuat otomatis dari profil pegawai di SAKTI (tetap dapat disesuaikan).";
    } else {
      const uSnap = await getDocs(query(collection(db, "users"), where("nip", "==", nip)));
      if (!uSnap.empty) {
        const uDoc = uSnap.docs.find((d) => d.data().role === "pengusul") || uSnap.docs[0];
        profil = uDoc.data();
        sumberNote = "Data unit & jabatan asal dimuat otomatis dari akun Pengusul di SAKTI (tetap dapat disesuaikan).";
      }
    }

    mrVerifiedPegawai = { nip, nama: emp.nama, status_kepegawaian: emp.status_kepegawaian || "PNS" };
    mrExistingProfil = profil;

    document.getElementById("mr-nama-pegawai").textContent = emp.nama;
    document.getElementById("mr-status-kepeg").textContent = emp.status_kepegawaian || "PNS";
    document.getElementById("mr-autofill-note").textContent = sumberNote;
    document.getElementById("mr-pegawai-info").classList.remove("hidden");

    const selUnorAsal = document.getElementById("mr-unor-asal");
    if (profil?.unor_induk) {
      if (!Array.from(selUnorAsal.options).some((o) => o.value === profil.unor_induk)) {
        const opt = document.createElement("option");
        opt.value = profil.unor_induk;
        opt.textContent = profil.unor_induk;
        selUnorAsal.appendChild(opt);
      }
      selUnorAsal.value = profil.unor_induk;
    } else {
      selUnorAsal.value = "";
    }

    const rawJUnit = String(profil?.jenis_unit_kerja || "").trim();
    const hasNamaUnit = Boolean(String(profil?.nama_unit_kerja || "").trim());
    const isUnorInduk = rawJUnit ? rawJUnit.toLowerCase() === "unor induk" : !hasNamaUnit;

    const selJUnitAsal = document.getElementById("mr-jenis-unit-asal");
    selJUnitAsal.value = isUnorInduk ? "Unor Induk" : "Unit Kerja di Bawah Unor Induk";
    selJUnitAsal.dispatchEvent(new Event("change"));
    document.getElementById("mr-nama-unit-asal").value = isUnorInduk ? "" : (profil?.nama_unit_kerja || "");

    const selJenisJab = document.getElementById("mr-jenis-jab");
    selJenisJab.value = profil?.jenis_jabatan || "Pelaksana";
    selJenisJab.dispatchEvent(new Event("change"));
    document.getElementById("mr-jenjang-jf").value = profil?.jenjang_jf || "";
    document.getElementById("mr-nama-jab").value = profil?.nama_jabatan || "";
    document.getElementById("mr-gol-asal").value = profil?.golongan || "";

    syncMrTujuanUI();
    document.getElementById("form-tambah-rahasia").classList.remove("hidden");
  } catch (err) {
    console.error(err);
    Swal.fire("Gagal Memeriksa NIP", err.message, "error");
  } finally {
    setLoading(false);
  }
});

document.getElementById("form-tambah-rahasia")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!mrVerifiedPegawai || !canCreateMutasiRahasia()) return;

  const layanan = getActiveLayanan();
  const jadwalVal = document.getElementById("mr-jadwal").value;
  const sumber = document.getElementById("mr-sumber").value;
  const catatanInstruksi = document.getElementById("mr-catatan-instruksi").value.trim();

  const unorAsal = document.getElementById("mr-unor-asal").value;
  const jenisUnitAsal = document.getElementById("mr-jenis-unit-asal").value;
  const namaUnitAsal = jenisUnitAsal === "Unor Induk" ? "" : document.getElementById("mr-nama-unit-asal").value.trim();

  const jenisJab = document.getElementById("mr-jenis-jab").value;
  const jenjangJf = jenisJab === "Fungsional" ? document.getElementById("mr-jenjang-jf").value : "";
  const namaJab = document.getElementById("mr-nama-jab").value.trim();
  const golAsal = document.getElementById("mr-gol-asal").value;
  const golObj = REF_GOLONGAN_PNS.find((g) => g.gol === golAsal);

  const jenisMutasi = document.getElementById("mr-jenis-mutasi").value;
  const unorTujuan = document.getElementById("mr-unor-tujuan").value;
  const jenisUnitTujuan = document.getElementById("mr-jenis-unit-tujuan").value;
  const namaUnitTujuan = jenisUnitTujuan === "Unor Induk" ? "" : document.getElementById("mr-nama-unit-tujuan").value.trim();
  const buatFolder = document.getElementById("mr-buat-folder").checked;

  const tag = getVerifikatorTag();
  const tahunUsulan = getTahunDariPeriode(jadwalVal);
  const prev = mrExistingProfil || {};

  const snapshotProfil = {
    jenis_unit_kerja: jenisUnitAsal,
    nama_unit_kerja: namaUnitAsal,
    unor_induk: unorAsal,
    golongan: golAsal,
    pangkat: golObj ? golObj.pangkat : (prev.pangkat || ""),
    tmt_golongan: prev.tmt_golongan || "",
    tempat_lahir: prev.tempat_lahir || "",
    tanggal_lahir: prev.tanggal_lahir || "",
    jenis_jabatan: jenisJab,
    nama_jabatan: namaJab,
    jenjang_jf: jenjangJf,
    tmt_jabatan: prev.tmt_jabatan || "",
    no_wa: prev.no_wa || ""
  };

  setLoading(true);
  try {
    let folderUrl = "";
    if (buatFolder && GAS_GDRIVE_URL && !GAS_GDRIVE_URL.includes("GANTI_DENGAN")) {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error("Sesi login tidak ditemukan. Silakan login ulang.");

      const res = await fetch(GAS_GDRIVE_URL, {
        method: "POST",
        body: JSON.stringify({
          id_token: idToken,
          tahun: tahunUsulan,
          kode_layanan: layanan.kode,
          nama_layanan: layanan.nama,
          nip: mrVerifiedPegawai.nip,
          nama: mrVerifiedPegawai.nama,
          unor_induk: unorAsal
        })
      });
      const json = await res.json();
      if (json.status !== "success") throw new Error(json.message || "Gagal membuat folder GDrive.");
      folderUrl = json.folderUrl;
    }

    const internalAwal = `[${sumber}]${catatanInstruksi ? ` ${catatanInstruksi}` : ""}`;

    await addDoc(collection(db, "usulan_rahasia"), {
      kode_layanan: "mutasi_unor",
      nama_layanan: layanan.nama,
      tahun: tahunUsulan,
      is_rahasia: true,
      sumber_instruksi: sumber,
      catatan_instruksi: catatanInstruksi,
      dibuat_oleh_verifikator: tag,
      uid_pengusul: "",
      dibuat_oleh_pengelola: "",
      nip: mrVerifiedPegawai.nip,
      nama: mrVerifiedPegawai.nama,
      unor_induk: unorAsal,
      snapshot_profil: snapshotProfil,
      data_spesifik: {
        kelompok_usulan: jadwalVal,
        jenis_mutasi: jenisMutasi,
        unor_induk_tujuan: unorTujuan,
        jenis_unit_tujuan: jenisUnitTujuan,
        nama_unit_tujuan: namaUnitTujuan,
        alasan_mutasi: catatanInstruksi
      },
      rencana_penempatan: {
        mode: "sesuai_usulan",
        unor_induk: unorTujuan,
        jenis_unit_kerja: jenisUnitTujuan,
        nama_unit_kerja: namaUnitTujuan,
        diubah_oleh: tag,
        diubah_at: new Date().toISOString()
      },
      folder_gdrive_url: folderUrl,
      sk_url: "",
      status_skpd: "Jalur Tertutup",
      status_bkpsdm: "Proses – Verval",
      status_bkpsdm_at: serverTimestamp(),
      catatan_pengelola: "",
      catatan_verifikator: "",
      keterangan_internal: internalAwal,
      keterangan_internal_at: serverTimestamp(),
      verifikator_terlibat: [tag],
      tanggapan_pengusul: "",
      rilis_riwayat: false,
      riwayat_log: [{
        waktu: new Date().toISOString(),
        aktor: tag,
        peran: window.CURRENT_USER?.role === "superadmin" ? "Super Admin" : "Verifikator BKPSDM",
        status: "Proses – Verval",
        catatan: "-",
        internal: `Input Mutasi Khusus (${sumber})${catatanInstruksi ? `: ${catatanInstruksi}` : ""}`
      }],
      created_at: serverTimestamp(),
      updated_at: serverTimestamp()
    });

    document.getElementById("modal-tambah-rahasia").classList.add("hidden");
    await loadInstansiUsulan(jadwalVal);

    Swal.fire({
      title: "Mutasi Khusus Tersimpan!",
      html: `Usulan jalur tertutup atas nama <strong>${escapeHtml(mrVerifiedPegawai.nama)}</strong> berhasil dicatat pada <strong>${escapeHtml(jadwalVal)}</strong>.`,
      icon: "success",
      showCancelButton: Boolean(folderUrl),
      reverseButtons: true,
      cancelButtonText: "Tutup",
      cancelButtonColor: "#64748b",
      confirmButtonText: folderUrl ? "Buka Folder Drive" : "OK",
      confirmButtonColor: "#132F5B"
    }).then((r) => {
      if (r.isConfirmed && folderUrl) window.open(folderUrl, "_blank");
    });
  } catch (err) {
    console.error(err);
    Swal.fire("Gagal Menyimpan", err.message, "error");
  } finally {
    setLoading(false);
  }
});