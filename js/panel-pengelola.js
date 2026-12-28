import { auth, db } from "./firebase-config.js";
import {
  collection, query, where, getDocs, getDoc, doc, addDoc, updateDoc, setDoc, serverTimestamp, arrayUnion
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  DEFAULT_LAYANAN, GAS_GDRIVE_URL, getLayananByKode, getReadyLayanan,
  formatTargetUsulanText, formatTargetSubText, bindSmartMutasiFields
} from "./layanan-forms.js";
import { REF_GOLONGAN_PNS, REF_JENJANG_JF, getStatusBadgeClass } from "./referensi-statis.js";
import {
  setLoading, escapeHtml, formatWaktuID, formatTglSingkat,
  parseWitaDate, getTahunDariPeriode, renderSmartPagination,
  getExportListChronological, parseTglLahirDariNip
} from "./ui-utils.js";
import {
  loadJadwalLayanan, loadBatasLokalSkpd, clearBatasLokalCache,
  formatLabelJadwal, cekStatusBukaJadwal, cekKonflikUsulan, getDocIdBatasLokal
} from "./jadwal-helper.js";
import { muatRekapSkLabUnit, simpanLinkSkLabUnit } from "./lab-rekap-sk.js";
import {
  getSkMode, formatJabatanSkHtml, formatJabatanPelaksanaSkHtml, formatRupiah,
  getSkSnapshotRow, formatUnitSkHtml, formatUnitAsalSkHtml,
  exportRekapSkManualExcel, exportRekapSkManualPdf
} from "./rekap-sk-manual.js";
import { getMasterList } from "./profil.js";

let activeKodeLayanan = "kp";
let activeWorkspaceTab = "beranda";
let activeJadwalObj = [];
let activeJadwalAktif = [];

let kpPeriodeObj = [];
let kpPeriodeAktif = [];
let batasLokalMap = {};
let skLabDocId = "";
let skLabRows = [];

let skManualCombinedList = [];
let skManualFilteredList = [];

let skpdUsulanList = [];
let lastFilteredList = [];
let pengCurrentPage = 1;
let pengPageSize = 10;
let activeVervalItem = null;

function getActiveLayanan() {
  return getLayananByKode(activeKodeLayanan);
}

function getSelectedJadwal(id) {
  const el = document.getElementById(id);
  if (el && el.value) return el.value;
  return activeJadwalAktif[0]?.nama || "";
}

function getKpPeriodeTerpilih(id) {
  const el = document.getElementById(id);
  if (el && el.value) return el.value;
  return kpPeriodeAktif[0] || "";
}

function getJadwalValue(u, layanan) {
  const ds = u?.data_spesifik || {};
  return ds[layanan.jadwal_field] || ds.periode_kp || ds.kelompok_usulan || "";
}

function setMobPengState(inWorkspace, activeMobId) {
  const layanan = getActiveLayanan();
  const showSk = inWorkspace && Boolean(layanan.ada_rekap_sk);
  const showBatas = inWorkspace && Boolean(layanan.pakai_batas_lokal);

  document.getElementById("mob-peng-beranda")?.classList.toggle("hidden", !inWorkspace);
  document.getElementById("mob-peng-rekap")?.classList.toggle("hidden", !inWorkspace);
  document.getElementById("mob-peng-sk")?.classList.toggle("hidden", !showSk);
  document.getElementById("mob-peng-batas")?.classList.toggle("hidden", !showBatas);

  const portalBtn = document.getElementById("mob-peng-portal");
  if (portalBtn) {
    portalBtn.innerHTML = inWorkspace
      ? `<i class="fa-solid fa-arrow-left text-base"></i><span>Layanan</span>`
      : `<i class="fa-solid fa-table-cells-large text-base"></i><span>Layanan</span>`;
  }

  document.querySelectorAll("#mob-nav-pengelola .mob-nav-item").forEach((b) => {
    const isAct = b.id === activeMobId;
    b.classList.toggle("text-[#132F5B]", isAct);
    b.classList.toggle("text-slate-500", !isAct);
  });
}

// Render Grid Kartu Layanan di Portal Pengelola (0 Firestore reads)
function renderPortalPengelola() {
  const container = document.getElementById("peng-grid-layanan");
  if (!container) return;

  container.innerHTML = DEFAULT_LAYANAN.filter((l) => l.aktif).map((l) => {
    const isDev = l.status_dev === "dev";
    return `
      <button type="button" data-peng-open-layanan="${l.kode}"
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
          ${isDev
            ? `<span class="inline-block mt-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-700">Dalam Pengembangan</span>`
            : `<p class="text-[11px] text-slate-500 mt-1">Buka statistik, rekap, & verval SKPD</p>`
          }
        </div>
      </button>
    `;
  }).join("");

  container.querySelectorAll("[data-peng-open-layanan]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const layanan = getLayananByKode(btn.dataset.pengOpenLayanan);
      if (layanan.status_dev === "dev") {
        return Swal.fire({
          title: layanan.nama,
          text: "Modul layanan ini sedang dalam tahap pengembangan dan akan segera diaktifkan di SAKTI.",
          icon: "info",
          confirmButtonText: "Mengerti",
          confirmButtonColor: "#132F5B"
        });
      }
      enterPengelolaWorkspace(layanan.kode, "beranda");
    });
  });
}

function showPengelolaPortal() {
  document.getElementById("peng-sub-portal")?.classList.remove("hidden");
  document.getElementById("peng-sub-workspace")?.classList.add("hidden");
  const navBtn = document.getElementById("btn-peng-portal");
  if (navBtn) {
    navBtn.classList.add("text-amber-300", "bg-white/10");
  }
  setMobPengState(false, "mob-peng-portal");
}

async function enterPengelolaWorkspace(kodeLayanan, tab = "beranda") {
  activeKodeLayanan = kodeLayanan;
  pengCurrentPage = 1;
  const layanan = getActiveLayanan();

  document.getElementById("peng-sub-portal")?.classList.add("hidden");
  document.getElementById("peng-sub-workspace")?.classList.remove("hidden");
  document.getElementById("btn-peng-portal")?.classList.add("text-amber-300", "bg-white/10");

  // Isi pemilih layanan cepat di bar ruang kerja
  const selWs = document.getElementById("peng-ws-layanan");
  if (selWs) {
    selWs.innerHTML = getReadyLayanan()
      .map((l) => `<option value="${l.kode}">${escapeHtml(l.nama)}</option>`)
      .join("");
    selWs.value = activeKodeLayanan;
  }

  // Tampilkan/sembunyikan sub-menu khusus layanan (Rekap SK & Pengaturan Khusus)
  document.getElementById("btn-peng-sk")?.classList.toggle("hidden", !layanan.ada_rekap_sk);
  document.getElementById("btn-peng-batas")?.classList.toggle("hidden", !layanan.pakai_batas_lokal);

  // Jika tab yang diminta tidak tersedia pada layanan baru, kembalikan ke Statistik Usulan
  let targetTab = tab;
  if (targetTab === "sk" && !layanan.ada_rekap_sk) targetTab = "beranda";
  if (targetTab === "batas" && !layanan.pakai_batas_lokal) targetTab = "beranda";

  updateLayananHeaderAndFilters();
  switchPengelolaTab(targetTab);

  if (layanan.kode === "kp") {
    await loadKpAuxSettings(window.CURRENT_USER);
  } else {
    const selVpeGol = document.getElementById("vpe-gol-asal");
    if (selVpeGol && selVpeGol.options.length <= 1) {
      selVpeGol.innerHTML = `<option value="">-- Pilih --</option>` +
        REF_GOLONGAN_PNS.map((g) => `<option value="${g.gol}">${g.gol} - ${g.pangkat}</option>`).join("");
    }
  }

  await loadJadwalActiveLayanan();
  await loadSkpdUsulan(window.CURRENT_USER);

  if (targetTab === "sk") {
    await loadPengelolaRekapSk();
  }
}

async function renderSpecificFieldsInto(containerEl, layanan, {
  existingValues = {},
  includeJadwal = false,
  jadwalList = [],
  checkBukaJadwal = false,
  unorAsal = "",
  inputClass = "w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white",
  readonlyClass = "w-full px-3.5 py-2 rounded-xl bg-slate-100 border border-slate-200 text-sm text-slate-700"
} = {}) {
  const fields = layanan.fields.filter((f) => includeJadwal || (f.type !== "jadwal" && f.type !== "periode_kp"));
  const adaFieldJf = fields.some((f) => f.type === "jabatan_fungsional");
  const listJf = adaFieldJf ? await getMasterList("jabatan_fungsional") : [];
  const adaFieldUnor = fields.some((f) => f.type === "unor_induk_tujuan");
  const listUnor = adaFieldUnor ? await getMasterList("unor_induk") : [];
  const adaFieldPel = fields.some((f) => f.type === "jabatan_pelaksana");
  const listPelaksana = adaFieldPel ? await getMasterList("jabatan_pelaksana") : [];

  containerEl.innerHTML = fields.map((f) => {
    const val = existingValues[f.id] || "";

    if (f.type === "jadwal" || f.type === "periode_kp") {
      const opts = jadwalList.map((item) => {
        const cek = checkBukaJadwal ? cekStatusBukaJadwal(item, null, layanan.jadwal_label || "jadwal") : { ok: true };
        const label = formatLabelJadwal(item, Boolean(layanan.tampilkan_rentang_jadwal));
        return `<option value="${escapeHtml(item.nama)}" ${item.nama === val ? "selected" : ""} ${!cek.ok && item.nama !== val ? "disabled" : ""}>${escapeHtml(label)}${!cek.ok ? " (Ditutup / Belum Dibuka)" : ""}</option>`;
      }).join("");
      return `<div>
        <label class="block font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <select name="${f.id}" required class="${inputClass}">${opts}</select>
      </div>`;
    }

    if (f.type === "golongan_tujuan") {
      return `<div>
        <label class="block font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <select name="${f.id}" data-gol-tujuan required class="${inputClass}">
          <option value="">-- Pilih Golongan --</option>
          ${REF_GOLONGAN_PNS.map((g) => `<option value="${g.gol}" ${g.gol === val ? "selected" : ""}>${g.gol}</option>`).join("")}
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
          <option value="">-- Pilih Jenjang Tujuan --</option>
          ${REF_JENJANG_JF.map((j) => `<option value="${escapeHtml(j)}" ${j === val ? "selected" : ""}>${escapeHtml(j)}</option>`).join("")}
        </select>
      </div>`;
    }

    if (f.type === "readonly") {
      return `<div>
        <label class="block font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <input type="text" name="${f.id}" data-pangkat-tujuan value="${escapeHtml(val)}" readonly placeholder="Otomatis" class="${readonlyClass}" />
      </div>`;
    }

    if (f.type === "nip_atasan") {
      return `<div>
        <label class="block font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <input type="text" name="${f.id}" data-nip-atasan value="${escapeHtml(val)}" maxlength="18" inputmode="numeric" placeholder="${escapeHtml(f.placeholder || "")}" class="${inputClass} font-mono" />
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
      <input type="${f.type || "text"}" name="${f.id}" value="${escapeHtml(val)}" ${f.required ? "required" : ""} placeholder="${escapeHtml(f.placeholder || "")}" class="${inputClass}" />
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
  bindSmartMutasiFields(containerEl, unorAsal || window.CURRENT_USER?.unor_induk || "");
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

function updateLayananHeaderAndFilters() {
  const layanan = getActiveLayanan();
  const kt = layanan.kolom_target || {};

  const lblDash = document.getElementById("peng-dash-jadwal-label");
  if (lblDash) lblDash.textContent = `${layanan.jadwal_label || "Jadwal"}:`;

  const judul = document.getElementById("peng-rekap-judul");
  if (judul) judul.textContent = `Rekap ${layanan.nama}`;
  const desc = document.getElementById("peng-rekap-desc");
  if (desc) desc.textContent = `Daftar ${layanan.nama.toLowerCase()} di lingkungan SKPD Anda.`;

  const thTarget = document.getElementById("peng-th-target");
  if (thTarget) thTarget.textContent = kt.header || "Tujuan";

  const selTarget = document.getElementById("peng-filter-gol");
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
}

async function loadJadwalActiveLayanan(forceRefresh = false) {
  const layanan = getActiveLayanan();
  const { daftar, aktif } = await loadJadwalLayanan(layanan, forceRefresh);
  activeJadwalObj = daftar;
  activeJadwalAktif = aktif.length > 0 ? aktif : daftar;

  const optsHtml = activeJadwalAktif.length > 0
    ? activeJadwalAktif.map((item) => {
        const label = formatLabelJadwal(item, Boolean(layanan.tampilkan_rentang_jadwal));
        return `<option value="${escapeHtml(item.nama)}">${escapeHtml(label)}</option>`;
      }).join("")
    : `<option value="">-- Belum ada ${escapeHtml(layanan.jadwal_label || "jadwal")} aktif --</option>`;

  const selRekap = document.getElementById("peng-filter-periode");
  const selDash = document.getElementById("peng-dash-periode");
  const prevVal = selRekap?.value || "";

  if (selRekap) selRekap.innerHTML = optsHtml;
  if (selDash) selDash.innerHTML = optsHtml;

  const names = activeJadwalAktif.map((x) => x.nama);
  const activeVal = (prevVal && names.includes(prevVal)) ? prevVal : (names[0] || "");
  if (selRekap) selRekap.value = activeVal;
  if (selDash) selDash.value = activeVal;

  // <-- LETAKKAN DI SINI
  const selSkJf = document.getElementById("sk-jf-peng-periode");
  if (selSkJf) {
    selSkJf.innerHTML = optsHtml;
    selSkJf.value = activeVal;
  }
}

async function loadKpAuxSettings(userData) {
  const kpLayanan = getLayananByKode("kp");
  const { daftar, aktif } = await loadJadwalLayanan(kpLayanan);
  kpPeriodeObj = daftar;
  kpPeriodeAktif = (aktif.length > 0 ? aktif : daftar).map((p) => p.nama);

  if (userData?.unor_induk) {
    batasLokalMap = await loadBatasLokalSkpd(userData.unor_induk);
  }

  const kpOpts = kpPeriodeAktif.length > 0
    ? kpPeriodeAktif.map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join("")
    : `<option value="">-- Belum ada periode aktif --</option>`;

  const selSkPeng = document.getElementById("sk-peng-periode");
  if (selSkPeng) {
    const prevSk = selSkPeng.value;
    selSkPeng.innerHTML = kpOpts;
    if (prevSk && kpPeriodeAktif.includes(prevSk)) selSkPeng.value = prevSk;
  }

  const selBatas = document.getElementById("batas-periode");
  if (selBatas) {
    const prevB = selBatas.value;
    selBatas.innerHTML = kpOpts;
    if (prevB && kpPeriodeAktif.includes(prevB)) selBatas.value = prevB;
    renderInfoBatasGlobal();
  }

  const selVpeGol = document.getElementById("vpe-gol-asal");
  if (selVpeGol && selVpeGol.options.length <= 1) {
    selVpeGol.innerHTML = `<option value="">-- Pilih --</option>` +
      REF_GOLONGAN_PNS.map((g) => `<option value="${g.gol}">${g.gol} - ${g.pangkat}</option>`).join("");
  }
}

function renderInfoBatasGlobal() {
  const periode = document.getElementById("batas-periode")?.value;
  const infoEl = document.getElementById("batas-global-info");
  if (!periode || !infoEl) return;

  const pObj = kpPeriodeObj.find((p) => p.nama === periode);
  const gMulai = parseWitaDate(pObj?.mulai_wita);
  const gSelesai = parseWitaDate(pObj?.selesai_wita);

  if (gMulai || gSelesai) {
    infoEl.innerHTML = `
      <p class="font-bold"><i class="fa-solid fa-circle-info mr-1.5 text-blue-600"></i>Jadwal Global BKPSDM (${escapeHtml(periode)}):</p>
      <p class="text-slate-700">
        Mulai: <strong>${gMulai ? formatWaktuID(gMulai) : "Tidak dibatasi"}</strong><br/>
        Tutup: <strong>${gSelesai ? formatWaktuID(gSelesai) : "Tidak dibatasi"}</strong>
      </p>
    `;
  } else {
    infoEl.innerHTML = `
      <p class="font-bold"><i class="fa-solid fa-circle-info mr-1.5 text-blue-600"></i>Jadwal Global BKPSDM (${escapeHtml(periode)}):</p>
      <p class="text-slate-600">Belum ditetapkan batas waktu global (terbuka selama periode aktif).</p>
    `;
  }

  const lokal = batasLokalMap[periode];
  document.getElementById("batas-mulai").value = lokal?.mulai_wita ? lokal.mulai_wita.slice(0, 16) : "";
  document.getElementById("batas-selesai").value = lokal?.selesai_wita ? lokal.selesai_wita.slice(0, 16) : "";
}

// Entry Point Panel Pengelola (Default: Halaman Portal Layanan)
export async function showPengelolaView(userData, mode = "portal") {
  document.getElementById("view-tpk")?.classList.add("hidden");
  document.getElementById("view-profil").classList.add("hidden");
  document.getElementById("view-beranda").classList.add("hidden");
  document.getElementById("view-verifikator").classList.add("hidden");
  document.getElementById("view-pengelola").classList.remove("hidden");

  const unor = userData.unor_induk || "SKPD";
  const akun = `Login sebagai: ${userData.nama || "-"}`;

  const portalUnor = document.getElementById("peng-portal-unor");
  const portalAkun = document.getElementById("peng-portal-akun");
  if (portalUnor) portalUnor.textContent = unor;
  if (portalAkun) portalAkun.textContent = akun;

  document.getElementById("pengelola-unor-title").textContent = unor;
  document.getElementById("pengelola-akun-info").textContent = akun;

  renderPortalPengelola();
  if (mode === "portal") {
    showPengelolaPortal();
  } else {
    await enterPengelolaWorkspace(activeKodeLayanan, mode);
  }
}

function switchPengelolaTab(tab) {
  activeWorkspaceTab = tab;
  ["beranda", "rekap", "sk", "batas"].forEach((t) => {
    const el = document.getElementById(`peng-sub-${t}`);
    if (el) el.classList.toggle("hidden", t !== tab);
    const btn = document.getElementById(`btn-peng-${t}`);
    if (btn) {
      const isAct = t === tab;
      btn.classList.toggle("bg-[#132F5B]", isAct);
      btn.classList.toggle("text-white", isAct);
      btn.classList.toggle("bg-slate-100", !isAct);
      btn.classList.toggle("text-slate-700", !isAct);
      btn.classList.toggle("hover:bg-slate-200", !isAct);
    }
  });
  setMobPengState(true, `mob-peng-${tab}`);
  if (tab === "sk" && window.CURRENT_USER) {
    loadPengelolaRekapSk();
  }
}

// Query Hemat Spark: Filter berdasarkan unor_induk + jadwal layanan aktif
async function loadSkpdUsulan(userData) {
  const layanan = getActiveLayanan();
  const selectedJadwal = getSelectedJadwal("peng-filter-periode");
  if (!selectedJadwal) {
    skpdUsulanList = [];
    updateStatistikPengelola();
    renderTablePengelola();
    return;
  }

  setLoading(true);
  try {
    const q = query(
      collection(db, "usulan"),
      where("unor_induk", "==", userData.unor_induk),
      where(`data_spesifik.${layanan.jadwal_field}`, "==", selectedJadwal)
    );
    const snap = await getDocs(q);
    skpdUsulanList = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((u) => (u.kode_layanan || "kp") === layanan.kode)
      .sort((a, b) => {
        const ta = a.created_at?.toMillis ? a.created_at.toMillis() : 0;
        const tb = b.created_at?.toMillis ? b.created_at.toMillis() : 0;
        return tb - ta;
      });
    updateStatistikPengelola();
    renderTablePengelola();
  } catch (err) {
    console.error(err);
    Swal.fire("Gagal Memuat Data", err.message, "error");
  } finally {
    setLoading(false);
  }
}

function updateStatistikPengelola() {
  const total = skpdUsulanList.length;
  const countSkpd = (st) => skpdUsulanList.filter((u) => u.status_skpd === st).length;

  document.getElementById("stat-peng-total").textContent = total;
  document.getElementById("stat-peng-menunggu").textContent = countSkpd("Menunggu");
  document.getElementById("stat-peng-proses").textContent = countSkpd("Proses – Verval");
  document.getElementById("stat-peng-bts").textContent = countSkpd("BTS – Perlu Perbaikan");
  document.getElementById("stat-peng-acc").textContent = countSkpd("ACC – Profil/Berkas Sesuai");
  document.getElementById("stat-peng-tms").textContent = countSkpd("TMS – Ditunda/Batal");

  const belum = skpdUsulanList.filter((u) => !u.status_bkpsdm || u.status_bkpsdm === "Belum Diproses").length;
  const bts = skpdUsulanList.filter((u) => u.status_bkpsdm === "BTS – Perlu Perbaikan").length;
  const tms = skpdUsulanList.filter((u) => u.status_bkpsdm === "TMS – Ditunda/Batal").length;
  const selesai = skpdUsulanList.filter((u) => u.status_bkpsdm === "Selesai – Terbit SK").length;
  const proses = Math.max(0, total - belum - bts - tms - selesai);
  const pct = total > 0 ? Math.round((selesai / total) * 100) : 0;

  document.getElementById("stat-peng-bkpsdm-belum").textContent = belum;
  document.getElementById("stat-peng-bkpsdm-proses").textContent = proses;
  document.getElementById("stat-peng-bkpsdm-bts").textContent = bts;
  document.getElementById("stat-peng-bkpsdm-selesai").textContent = selesai;
  document.getElementById("stat-peng-bkpsdm-tms").textContent = tms;
  document.getElementById("stat-peng-bkpsdm-pct").textContent = `${pct}% Terbit SK`;
  document.getElementById("stat-peng-bkpsdm-bar").style.width = `${pct}%`;
}

function renderTablePengelola() {
  const tbody = document.getElementById("tbody-pengelola");
  const cardsEl = document.getElementById("cards-pengelola");
  const layanan = getActiveLayanan();
  const kt = layanan.kolom_target || {};
  const keyword = document.getElementById("peng-search").value.trim().toLowerCase();
  const targetFilter = document.getElementById("peng-filter-gol").value;
  const statusFilter = document.getElementById("peng-filter-status").value;

  const filtered = skpdUsulanList.filter((u) => {
    const ds = u.data_spesifik || {};
    const targetVal = ds[kt.field] || "";
    const filterVal = ds[kt.filter_field || kt.field] || "";
    const subVal = ds[kt.sub_field] || "";

    const matchText = !keyword ||
      (u.nama || "").toLowerCase().includes(keyword) ||
      (u.nip || "").includes(keyword) ||
      subVal.toLowerCase().includes(keyword) ||
      targetVal.toLowerCase().includes(keyword) ||
      (ds.jabatan_tujuan || "").toLowerCase().includes(keyword) ||
      (ds.nama_unit_tujuan || "").toLowerCase().includes(keyword) ||
      (ds.no_sertifikat_ukom || "").toLowerCase().includes(keyword);

    const matchTarget = !targetFilter || filterVal === targetFilter;

    let matchStatus = true;
    if (statusFilter) {
      const [scope, val] = statusFilter.split("::");
      matchStatus = scope === "skpd" ? u.status_skpd === val : u.status_bkpsdm === val;
    }

    return matchText && matchTarget && matchStatus;
  });

  lastFilteredList = filtered;

  if (filtered.length === 0) {
    const emptyMsg = `Tidak ada data usulan pada ${escapeHtml((layanan.jadwal_label || "jadwal").toLowerCase())} & filter ini.`;
    tbody.innerHTML = `<tr><td colspan="6" class="px-4 py-10 text-center text-slate-400">${emptyMsg}</td></tr>`;
    if (cardsEl) {
      cardsEl.innerHTML = `<div class="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">${emptyMsg}</div>`;
    }
    renderSmartPagination({
      totalItems: 0,
      currentPage: 1,
      pageSize: pengPageSize,
      infoElId: "peng-page-info",
      controlsElId: "peng-page-controls"
    });
    return;
  }

  const totalPages = pengPageSize === "all" ? 1 : Math.max(1, Math.ceil(filtered.length / pengPageSize));
  if (pengCurrentPage > totalPages) pengCurrentPage = totalPages;

  const pageItems = pengPageSize === "all"
    ? filtered
    : filtered.slice((pengCurrentPage - 1) * pengPageSize, pengCurrentPage * pengPageSize);

  // 1. Render Tabel Desktop / Tablet
  tbody.innerHTML = pageItems.map((u) => {
    const sp = u.snapshot_profil || {};
    const ds = u.data_spesifik || {};
    const unitKerja = sp.nama_unit_kerja ? `${sp.nama_unit_kerja}` : (sp.unor_induk || u.unor_induk || "-");
    const tglSkpd = formatWaktuID(u.status_skpd_at || u.catatan_pengelola_at);
    const tglBkpsdm = formatWaktuID(u.status_bkpsdm_at || u.catatan_verifikator_at);
    const tglTanggapan = formatWaktuID(u.tanggapan_pengusul_at);

    const targetMain = formatTargetUsulanText(u, layanan);
    const targetSub = formatTargetSubText(u, layanan);
    const infoPangkatAtauJab = (layanan.kode === "jenjang_jf" || layanan.kode === "angkat_jf" || layanan.kode === "mutasi_unor" || layanan.kode === "kelas_pelaksana")
      ? `<strong>${escapeHtml(sp.nama_jabatan || "-")}</strong>${sp.jenjang_jf ? ` <span class="text-slate-500">• ${escapeHtml(sp.jenjang_jf)}</span>` : (sp.golongan ? ` <span class="text-slate-500">• ${escapeHtml(sp.golongan)}</span>` : "")}`
      : `<strong>${escapeHtml(sp.golongan || "-")}</strong>${sp.tmt_golongan ? ` <span class="text-slate-500">• TMT ${escapeHtml(formatTglSingkat(sp.tmt_golongan))}</span>` : ""}`;

    return `
      <tr class="hover:bg-slate-50/80 transition">
        <td class="px-3.5 py-3">
          <p class="font-bold text-slate-900 leading-snug">${escapeHtml(u.nama)}</p>
          <p class="text-[11px] text-slate-500">${escapeHtml(u.nip)}</p>
          <p class="text-[11px] text-slate-600 mt-0.5">${infoPangkatAtauJab}</p>
          <p class="text-[11px] text-slate-500 leading-tight mt-0.5">${escapeHtml(unitKerja)}</p>
          <div class="mt-1.5">
            ${u.dibuat_oleh_pengelola
              ? `<span class="inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-200">Usul Pengelola</span>`
              : `<span class="inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">Usul Mandiri</span>`
            }
          </div>
        </td>

        <td class="px-3.5 py-3">
          <p class="font-bold text-slate-800">${escapeHtml(targetMain)}</p>
          <p class="text-[11px] text-slate-500 mt-0.5">(${escapeHtml(targetSub)})</p>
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

        <td class="px-3.5 py-3 text-right whitespace-nowrap">
          <div class="inline-flex items-center gap-1.5">
            ${u.folder_gdrive_url
              ? `<a href="${escapeHtml(u.folder_gdrive_url)}" target="_blank" title="Buka Folder Drive"
                   class="px-2.5 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-800 font-semibold transition">
                   <i class="fa-brands fa-google-drive"></i>
                 </a>`
              : ""}
            <button type="button" data-verval-id="${u.id}" title="Verifikasi & Validasi"
              class="px-2.5 py-1.5 rounded-lg bg-[#132F5B] hover:bg-[#0B1D3A] text-white font-semibold transition">
              Verval
            </button>
            ${u.sk_url
              ? `<a href="${escapeHtml(u.sk_url)}" target="_blank" title="Unduh SK (PDF)"
                   class="px-2.5 py-1.5 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 font-semibold transition">
                   <i class="fa-solid fa-file-pdf"></i>
                 </a>`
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
      const unitKerja = sp.nama_unit_kerja ? `${sp.nama_unit_kerja}` : (sp.unor_induk || u.unor_induk || "-");
      const tglSkpd = formatWaktuID(u.status_skpd_at || u.catatan_pengelola_at);
      const tglBkpsdm = formatWaktuID(u.status_bkpsdm_at || u.catatan_verifikator_at);
      const tglTanggapan = formatWaktuID(u.tanggapan_pengusul_at);

      const targetMain = formatTargetUsulanText(u, layanan);
      const targetSub = formatTargetSubText(u, layanan);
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
              <p class="text-[11px] text-slate-500 leading-snug mt-0.5">${escapeHtml(unitKerja)}</p>
            </div>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
              u.dibuat_oleh_pengelola
                ? "bg-amber-100 text-amber-800 border border-amber-200"
                : "bg-emerald-100 text-emerald-800 border border-emerald-200"
            }">
              ${u.dibuat_oleh_pengelola ? "Pengelola" : "Mandiri"}
            </span>
          </div>

          <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-100 flex items-center justify-between gap-2">
            <span class="text-[11px] text-slate-500">${escapeHtml(kt.header || "Tujuan")}</span>
            <div class="text-right min-w-0">
              <p class="font-bold text-[#132F5B] leading-snug">${escapeHtml(targetMain)}</p>
              <p class="text-[10px] text-slate-500 truncate">${escapeHtml(targetSub)}</p>
            </div>
          </div>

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
          </div>

          <div class="flex items-center gap-2 pt-1">
            ${u.folder_gdrive_url
              ? `<a href="${escapeHtml(u.folder_gdrive_url)}" target="_blank"
                   class="px-3 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold transition shrink-0">
                   <i class="fa-brands fa-google-drive mr-1"></i>Berkas
                 </a>`
              : ""}
            <button type="button" data-verval-id="${u.id}"
              class="flex-1 py-2 px-3 rounded-xl bg-[#132F5B] hover:bg-[#0B1D3A] text-white font-bold transition text-center">
              <i class="fa-solid fa-clipboard-check mr-1"></i>Verval
            </button>
            ${u.sk_url
              ? `<a href="${escapeHtml(u.sk_url)}" target="_blank" title="Unduh SK (PDF)"
                   class="px-3 py-2 rounded-xl bg-rose-100 hover:bg-rose-200 text-rose-700 font-bold transition shrink-0">
                   <i class="fa-solid fa-file-pdf mr-1"></i>SK
                 </a>`
              : ""}
          </div>
        </div>
      `;
    }).join("");
  }

  document.querySelectorAll("#peng-sub-rekap [data-verval-id]").forEach((btn) => {
    btn.addEventListener("click", () => openVervalModal(btn.dataset.vervalId));
  });

  renderSmartPagination({
    totalItems: filtered.length,
    currentPage: pengCurrentPage,
    pageSize: pengPageSize,
    infoElId: "peng-page-info",
    controlsElId: "peng-page-controls",
    onPageChange: (newPage) => {
      pengCurrentPage = newPage;
      renderTablePengelola();
    }
  });
}

async function openVervalModal(id) {
  const u = skpdUsulanList.find((x) => x.id === id);
  if (!u) return;
  activeVervalItem = u;

  const layanan = getLayananByKode(u.kode_layanan || "kp");
  const ds = u.data_spesifik || {};
  const sp = u.snapshot_profil || {};
  const unitLengkap = sp.nama_unit_kerja ? `${sp.nama_unit_kerja} — ${u.unor_induk}` : u.unor_induk;
  const jadwalVal = getJadwalValue(u, layanan);
  const jadwalBadge = jadwalVal ? (layanan.kode === "kp" ? `Periode ${jadwalVal}` : jadwalVal) : "";

  document.getElementById("vp-title").innerHTML = `
    <span class="text-base sm:text-lg font-extrabold text-white tracking-tight">${escapeHtml(u.nama_layanan)}</span>${
      jadwalBadge
        ? ` <span class="text-white/30 mx-1">•</span> <span class="inline-block px-2.5 py-0.5 rounded-full bg-white/15 text-amber-300 text-xs font-semibold align-middle">${escapeHtml(jadwalBadge)}</span>`
        : ""
    }
  `;

  const tglAjuan = formatWaktuID(u.created_at);
  const viaPengelola = u.dibuat_oleh_pengelola ? ` <span class="text-amber-300 font-medium">(via Pengelola)</span>` : "";
  document.getElementById("vp-subtitle").innerHTML = `
    <div class="flex flex-wrap items-center gap-1.5 mt-1.5">
      <span class="px-1.5 py-0.5 rounded bg-amber-400 text-[#132F5B] text-[10px] font-extrabold uppercase tracking-wide">Pengusul</span>
      <span class="text-sm font-bold text-white">${escapeHtml(u.nama)} <span class="text-white/40 font-normal">/</span> ${escapeHtml(u.nip)}</span>
    </div>
    ${tglAjuan ? `<span class="block text-[11px] text-slate-300 mt-1"><i class="fa-regular fa-calendar-plus mr-1"></i>Diajukan: ${tglAjuan}${viaPengelola}</span>` : ""}
  `;

  const waClean = (sp.no_wa || "").replace(/\D/g, "").replace(/^0/, "62");
  const waLink = waClean ? `https://wa.me/${waClean}` : "";

  document.getElementById("vp-info-box").innerHTML = `
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3 text-xs pt-1">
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
          ${waLink
            ? `<a href="${waLink}" target="_blank" class="inline-flex items-center font-semibold text-emerald-700 hover:text-emerald-800 hover:underline mt-0.5">
                 <i class="fa-brands fa-whatsapp mr-1.5 text-sm"></i>${escapeHtml(sp.no_wa)}
               </a>`
            : `<span class="font-semibold text-slate-500">-</span>`
          }
        </div>
        ${u.folder_gdrive_url
          ? `<a href="${u.folder_gdrive_url}" target="_blank"
               class="inline-flex items-center px-3.5 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-bold transition shadow-xs">
               <i class="fa-brands fa-google-drive mr-1.5"></i>Buka Berkas Usul
             </a>`
          : ""
        }
      </div>
    </div>
  `;

  const stBkpsdm = u.status_bkpsdm || "";
  const canEdit = !stBkpsdm.startsWith("ACC") && stBkpsdm !== "Selesai – Terbit SK";
  document.getElementById("btn-toggle-vp-edit").classList.toggle("hidden", !canEdit);
  document.getElementById("form-vp-edit").classList.add("hidden");

  document.getElementById("vpe-unit").value = sp.nama_unit_kerja || "";
  document.getElementById("vpe-gol-asal").value = sp.golongan || "";
  document.getElementById("vpe-tmt-gol").value = sp.tmt_golongan || "";
  document.getElementById("vpe-jabatan").value = sp.nama_jabatan || "";
  document.getElementById("vpe-wa").value = sp.no_wa || "";

  await renderSpecificFieldsInto(document.getElementById("vpe-specific-fields"), layanan, {
    existingValues: ds,
    includeJadwal: false,
    unorAsal: u.unor_induk || "",
    inputClass: "w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white",
    readonlyClass: "w-full px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-slate-700"
  });

  document.getElementById("vp-tanggapan").textContent = u.tanggapan_pengusul || "Belum ada tanggapan.";
  document.getElementById("vp-tanggapan-time").textContent = u.tanggapan_pengusul ? formatWaktuID(u.tanggapan_pengusul_at) : "";
  document.getElementById("vp-catver").textContent = u.catatan_verifikator || "Belum ada catatan.";
  document.getElementById("vp-catver-time").textContent = u.catatan_verifikator ? formatWaktuID(u.catatan_verifikator_at) : "";

  document.getElementById("vp-status").value = u.status_skpd || "Menunggu";
  document.getElementById("vp-catatan").value = u.catatan_pengelola || "";

  document.getElementById("modal-verval-pengelola").classList.remove("hidden");
}

document.getElementById("btn-toggle-vp-edit").addEventListener("click", () => {
  document.getElementById("form-vp-edit").classList.toggle("hidden");
});
document.getElementById("btn-batal-vp-edit").addEventListener("click", () => {
  document.getElementById("form-vp-edit").classList.add("hidden");
});

document.getElementById("form-vp-edit").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activeVervalItem) return;

  const editedSpec = collectSpecificFields(document.getElementById("vpe-specific-fields"));
  if (editedSpec.nip_atasan && !/^\d{16,18}$/.test(editedSpec.nip_atasan)) {
    return Swal.fire("NIP Atasan Tidak Valid", "Jika diisi, wajib 18 digit angka tanpa spasi.", "warning");
  }

  const noWa = document.getElementById("vpe-wa").value.replace(/\D/g, "").trim();
  if (noWa && (noWa.length < 9 || noWa.length > 15)) {
    return Swal.fire("Nomor WA Tidak Valid", "Masukkan nomor WA berupa angka tanpa spasi (9–15 digit).", "warning");
  }

  const golAsal = document.getElementById("vpe-gol-asal").value;
  const golAsalObj = REF_GOLONGAN_PNS.find((g) => g.gol === golAsal);

  const newSnapshot = {
    ...(activeVervalItem.snapshot_profil || {}),
    nama_unit_kerja: document.getElementById("vpe-unit").value.trim(),
    golongan: golAsal,
    pangkat: golAsalObj ? golAsalObj.pangkat : (activeVervalItem.snapshot_profil?.pangkat || ""),
    tmt_golongan: document.getElementById("vpe-tmt-gol").value,
    nama_jabatan: document.getElementById("vpe-jabatan").value.trim(),
    no_wa: noWa
  };

  const newDataSpec = {
    ...(activeVervalItem.data_spesifik || {}),
    ...editedSpec
  };

  setLoading(true);
  try {
    await updateDoc(doc(db, "usulan", activeVervalItem.id), {
      snapshot_profil: newSnapshot,
      data_spesifik: newDataSpec,
      diedit_oleh_pengelola: `${window.CURRENT_USER.nama}`,
      updated_at: serverTimestamp()
    });
    await loadSkpdUsulan(window.CURRENT_USER);
    await openVervalModal(activeVervalItem.id);
    Swal.fire("Data Diperbarui", "Perbaikan data snapshot & usulan berhasil disimpan.", "success");
  } finally {
    setLoading(false);
  }
});

document.getElementById("form-verval-pengelola").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activeVervalItem) return;

  const statusSkpd = document.getElementById("vp-status").value;
  const catatan = document.getElementById("vp-catatan").value.trim();

  setLoading(true);
  try {
    const payload = {
      status_skpd: statusSkpd,
      status_skpd_at: serverTimestamp(),
      catatan_pengelola: catatan,
      terakhir_diubah_oleh: `${window.CURRENT_USER.nama} (Pengelola)`,
      riwayat_log: arrayUnion({
        waktu: new Date().toISOString(),
        aktor: window.CURRENT_USER?.nama || "Pengelola SKPD",
        peran: "Pengelola SKPD",
        status: statusSkpd,
        catatan: catatan || "-"
      }),
      updated_at: serverTimestamp()
    };
    if (catatan !== (activeVervalItem.catatan_pengelola || "")) {
      payload.catatan_pengelola_at = serverTimestamp();
    }

    await updateDoc(doc(db, "usulan", activeVervalItem.id), payload);
    document.getElementById("modal-verval-pengelola").classList.add("hidden");
    await loadSkpdUsulan(window.CURRENT_USER);
    Swal.fire("Tersimpan", "Status verifikasi SKPD berhasil diperbarui.", "success");
  } finally {
    setLoading(false);
  }
});

// ================= EKSPOR EXCEL, PDF, & LOG =================
document.getElementById("btn-export-excel").addEventListener("click", () => {
  document.getElementById("menu-peng-unduh").classList.add("hidden");
  if (lastFilteredList.length === 0) return Swal.fire("Data Kosong", "Tidak ada data untuk diunduh.", "info");

  const layanan = getActiveLayanan();
  const kt = layanan.kolom_target || {};
  const jadwal = getSelectedJadwal("peng-filter-periode");

  const rows = getExportListChronological(lastFilteredList).map((u, idx) => {
    const sp = u.snapshot_profil || {};
    const ds = u.data_spesifik || {};
    const targetDisplay = formatTargetUsulanText(u, layanan);
    const base = {
      No: idx + 1,
      NIP: u.nip,
      Nama: u.nama,
      "Gol. Saat Ini": sp.golongan || "-",
      "Jabatan Saat Ini": sp.nama_jabatan ? `${sp.nama_jabatan}${sp.jenjang_jf ? ` (${sp.jenjang_jf})` : ""}` : "-",
      "Unit Kerja": sp.nama_unit_kerja || u.unor_induk || "-",
      [kt.header || "Tujuan"]: targetDisplay,
      "Jenis Usulan": formatTargetSubText(u, layanan)
    };
    if (layanan.kode === "jenjang_jf" || layanan.kode === "angkat_jf") {
      base["No. Sertifikat / Rekomendasi"] = ds.no_sertifikat_ukom || "-";
      base["Tgl Sertifikat / Rekomendasi"] = formatTglSingkat(ds.tgl_sertifikat_ukom) || "-";
    }
    if (layanan.kode === "mutasi_unor") {
      base["Alasan Mutasi"] = ds.alasan_mutasi || "-";
    }

    return {
      ...base,
      "Status SKPD": u.status_skpd || "-",
      "Catatan SKPD": u.catatan_pengelola || "-",
      "Status BKPSDM": u.status_bkpsdm || "-",
      "Catatan BKPSDM": u.catatan_verifikator || "-",
      "Tanggapan Pengusul": u.tanggapan_pengusul || "-"
    };
  });

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Rekap Usul");
  const skpd = (window.CURRENT_USER?.unor_singkatan || "SKPD").replace(/\s+/g, "_");
  XLSX.writeFile(wb, `Rekap_${layanan.kode.toUpperCase()}_${skpd}_${jadwal.replace(/\s+/g, "_")}.xlsx`);
});

document.getElementById("btn-export-pdf").addEventListener("click", () => {
  document.getElementById("menu-peng-unduh").classList.add("hidden");
  if (lastFilteredList.length === 0) return Swal.fire("Data Kosong", "Tidak ada data untuk diunduh.", "info");

  const layanan = getActiveLayanan();
  const kt = layanan.kolom_target || {};
  const { jsPDF } = window.jspdf;
  const docPdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const jadwal = getSelectedJadwal("peng-filter-periode");
  const unor = window.CURRENT_USER?.unor_induk || "SKPD";

  docPdf.setFontSize(13);
  docPdf.text(`REKAP ${layanan.nama.toUpperCase()} — ${jadwal.toUpperCase()}`, 14, 15);
  docPdf.setFontSize(9);
  docPdf.text(`Unit Organisasi Induk: ${unor}  |  Dicetak: ${formatWaktuID(new Date())}`, 14, 21);

  const body = getExportListChronological(lastFilteredList).map((u, i) => {
    const sp = u.snapshot_profil || {};
    const ds = u.data_spesifik || {};
    const infoBaris3 = (layanan.kode === "jenjang_jf" || layanan.kode === "angkat_jf" || layanan.kode === "mutasi_unor" || layanan.kode === "kelas_pelaksana")
      ? `${sp.nama_jabatan || "-"}${sp.jenjang_jf ? ` (${sp.jenjang_jf})` : (sp.golongan ? ` (${sp.golongan})` : "")}`
      : `Gol. ${sp.golongan || "-"}`;
    const targetDisplay = formatTargetUsulanText(u, layanan);

    return [
      i + 1,
      `${u.nama}\n${u.nip}\n${infoBaris3}`,
      sp.nama_unit_kerja || u.unor_induk || "-",
      `${targetDisplay}\n(${formatTargetSubText(u, layanan)})`,
      `${u.status_skpd}${u.catatan_pengelola ? `\n${u.catatan_pengelola}` : ""}`,
      `${u.status_bkpsdm}${u.catatan_verifikator ? `\n${u.catatan_verifikator}` : ""}`,
      u.tanggapan_pengusul || "-"
    ];
  });

  docPdf.autoTable({
    startY: 25,
    head: [["No", "Pengusul", "Unit Kerja", kt.header || "Tujuan", "Status SKPD", "Status BKPSDM", "Tanggapan"]],
    body,
    styles: { fontSize: 7.5, cellPadding: 2, overflow: "linebreak" },
    headStyles: { fillColor: [19, 47, 91] }
  });

  const skpd = (window.CURRENT_USER?.unor_singkatan || "SKPD").replace(/\s+/g, "_");
  docPdf.save(`Rekap_${layanan.kode.toUpperCase()}_${skpd}_${jadwal.replace(/\s+/g, "_")}.pdf`);
});

document.getElementById("btn-peng-export-log").addEventListener("click", () => {
  document.getElementById("menu-peng-unduh").classList.add("hidden");
  if (lastFilteredList.length === 0) return Swal.fire("Data Kosong", "Tidak ada data untuk diekspor.", "info");

  const layanan = getActiveLayanan();
  const kt = layanan.kolom_target || {};
  const jadwal = getSelectedJadwal("peng-filter-periode");
  const rows = [];
  let no = 1;

  getExportListChronological(lastFilteredList).forEach((u) => {
    const logs = Array.isArray(u.riwayat_log) ? u.riwayat_log : [];
    const jalurUsulan = u.dibuat_oleh_pengelola ? "Usul Pengelola" : "Usul Mandiri";
    logs.forEach((log) => {
      rows.push({
        No: no++,
        Waktu: formatWaktuID(log.waktu),
        NIP: u.nip,
        Nama: u.nama,
        "Jalur Usulan": jalurUsulan,
        [kt.header || "Tujuan"]: formatTargetUsulanText(u, layanan),
        "Jenis Usulan": formatTargetSubText(u, layanan),
        Peran: log.peran || "-",
        Pelaku: log.aktor || "-",
        Status: log.status || "-",
        "Catatan / Alasan": log.catatan || "-"
      });
    });
  });

  if (rows.length === 0) {
    return Swal.fire("Log Masih Kosong", "Belum ada riwayat perubahan status yang tercatat pada jadwal ini.", "info");
  }

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Log Evaluasi SKPD");
  XLSX.writeFile(wb, `Log_Evaluasi_${layanan.kode.toUpperCase()}_SKPD_${jadwal.replace(/\s+/g, "_")}.xlsx`);
});

// ================= FITUR TAMBAH USUL LENGKAP =================
let tuVerifiedPegawai = null;

async function resetTambahUsulModal() {
  const layanan = getActiveLayanan();
  tuVerifiedPegawai = null;

  document.getElementById("tu-modal-title").textContent = `Tambah ${layanan.nama}`;
  document.getElementById("tu-sec-spesifik-title").textContent = `3. Data ${layanan.nama}`;
  document.getElementById("tu-nip").value = "";
  document.getElementById("tu-pegawai-info").classList.add("hidden");
  document.getElementById("form-tambah-usul").reset();
  document.getElementById("form-tambah-usul").classList.add("hidden");
  document.getElementById("tu-wrap-nama-unit").classList.add("hidden");
  document.getElementById("tu-wrap-jenjang-jf").classList.add("hidden");

  const golOpts = `<option value="">-- Pilih Golongan --</option>` +
    REF_GOLONGAN_PNS.map((g) => `<option value="${g.gol}">${g.gol}</option>`).join("");
  document.getElementById("tu-gol-asal").innerHTML = golOpts;

  const selJenjang = document.getElementById("tu-jenjang-jf");
  if (selJenjang) {
    selJenjang.innerHTML = `<option value="">-- Pilih Jenjang --</option>` +
      REF_JENJANG_JF.map((j) => `<option value="${escapeHtml(j)}">${escapeHtml(j)}</option>`).join("");
  }
  document.getElementById("tu-unor-induk").value = window.CURRENT_USER?.unor_induk || "";

  await renderSpecificFieldsInto(document.getElementById("tu-specific-fields"), layanan, {
    includeJadwal: true,
    jadwalList: activeJadwalAktif,
    checkBukaJadwal: true
  });
}

document.getElementById("btn-open-titipan").addEventListener("click", async () => {
  const layanan = getActiveLayanan();
  const { aktif } = await loadJadwalLayanan(layanan, true);
  activeJadwalAktif = aktif;

  if (aktif.length === 0) {
    return Swal.fire({
      title: "Belum Ada Jadwal Aktif",
      text: `Saat ini belum ada ${layanan.jadwal_label || "jadwal"} yang diaktifkan untuk ${layanan.nama}.`,
      icon: "info",
      confirmButtonText: "Mengerti",
      confirmButtonColor: "#132F5B"
    });
  }

  const hasilCek = aktif.map((item) => ({
    nama: formatLabelJadwal(item, Boolean(layanan.tampilkan_rentang_jadwal)),
    ...cekStatusBukaJadwal(item, null, layanan.jadwal_label || "jadwal")
  }));

  if (!hasilCek.some((h) => h.ok)) {
    const detailHtml = hasilCek
      .map((h) => `<li class="mb-1"><strong>${escapeHtml(h.nama)}:</strong> ${escapeHtml(h.pesan)}</li>`)
      .join("");
    return Swal.fire({
      title: "Masa Pengusulan Global Ditutup",
      html: `<p class="text-xs text-slate-500 mb-2">Saat ini tidak ada ${escapeHtml(layanan.jadwal_label || "jadwal")} ${escapeHtml(layanan.nama)} yang sedang dibuka:</p>
             <ul class="text-left text-xs text-slate-600 list-disc pl-4 space-y-1">${detailHtml}</ul>`,
      icon: "warning",
      confirmButtonText: "Mengerti",
      confirmButtonColor: "#132F5B"
    });
  }

  await resetTambahUsulModal();
  document.getElementById("modal-tambah-usul").classList.remove("hidden");
});

document.getElementById("btn-close-tu").addEventListener("click", () => document.getElementById("modal-tambah-usul").classList.add("hidden"));
document.getElementById("btn-batal-tu").addEventListener("click", () => document.getElementById("modal-tambah-usul").classList.add("hidden"));

document.getElementById("tu-nip").addEventListener("input", (e) => {
  e.target.value = e.target.value.replace(/\D/g, "").slice(0, 18);
});
["tu-wa", "vpe-wa"].forEach((id) => {
  document.getElementById(id)?.addEventListener("input", (e) => {
    e.target.value = e.target.value.replace(/\D/g, "").slice(0, 15);
  });
});

document.getElementById("tu-jenis-unit").addEventListener("change", (e) => {
  const isSub = e.target.value !== "Unor Induk";
  document.getElementById("tu-wrap-nama-unit").classList.toggle("hidden", !isSub);
  document.getElementById("tu-nama-unit").required = isSub;
});

document.getElementById("tu-jenis-jab").addEventListener("change", (e) => {
  const isJf = e.target.value === "Fungsional";
  document.getElementById("tu-wrap-jenjang-jf").classList.toggle("hidden", !isJf);
  document.getElementById("tu-jenjang-jf").required = isJf;
});

document.getElementById("tu-gol-asal").addEventListener("change", (e) => {
  const found = REF_GOLONGAN_PNS.find((g) => g.gol === e.target.value);
  document.getElementById("tu-pangkat-asal").value = found ? found.pangkat : "";
});

document.getElementById("btn-tu-cek-nip").addEventListener("click", async () => {
  const layanan = getActiveLayanan();
  const nip = document.getElementById("tu-nip").value.trim();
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
    if (!layanan.allowed_status.includes(emp.status_kepegawaian)) {
      return Swal.fire("Tidak Memenuhi Syarat", `Status pegawai adalah ${emp.status_kepegawaian}. ${layanan.nama} hanya berlaku bagi ${layanan.allowed_status.join("/")}.`, "warning");
    }

    const qCekUsul = query(
      collection(db, "usulan"),
      where("unor_induk", "==", window.CURRENT_USER.unor_induk),
      where("nip", "==", nip)
    );
    const usulSnap = await getDocs(qCekUsul);
    const existingList = usulSnap.docs.map((d) => d.data());
    const konflikRes = cekKonflikUsulan(existingList, layanan);

    if (konflikRes.konflik) {
      const uBentrok = konflikRes.usulan;
      const lBentrok = getLayananByKode(uBentrok.kode_layanan || "kp");
      const jadwalBentrok = getJadwalValue(uBentrok, lBentrok) || "-";
      return Swal.fire({
        title: konflikRes.samaLayanan ? "Usulan Masih Berjalan" : "Bentrok dengan Usulan Lain",
        html: `Pegawai atas nama <strong>${escapeHtml(emp.nama)}</strong> masih memiliki <strong>${escapeHtml(uBentrok.nama_layanan)}</strong> (${escapeHtml(jadwalBentrok)}) yang belum selesai.<br><br>
          <span class="text-xs text-slate-600">Status SKPD: <strong>${escapeHtml(uBentrok.status_skpd)}</strong><br>Status BKPSDM: <strong>${escapeHtml(uBentrok.status_bkpsdm)}</strong></span>`,
        icon: "warning",
        confirmButtonText: "Mengerti",
        confirmButtonColor: "#132F5B"
      });
    }

    let existingProfil = null;
    let sumberProfil = "Belum ada data profil tersimpan. Silakan lengkapi di bawah.";

    const titipSnap = await getDoc(doc(db, "profil_titipan", nip));
    if (titipSnap.exists()) {
      existingProfil = titipSnap.data();
      sumberProfil = existingProfil.sumber_profil === "pengusul"
        ? "Data profil otomatis dimuat dari profil yang sudah dilengkapi Pengusul (tetap bisa Anda edit untuk usulan ini)."
        : "Data profil otomatis dimuat dari riwayat usulan sebelumnya (tetap bisa Anda edit untuk usulan ini).";
    }

    tuVerifiedPegawai = { nip, nama: emp.nama, status_kepegawaian: emp.status_kepegawaian };

    document.getElementById("tu-nama-pegawai").textContent = emp.nama;
    document.getElementById("tu-status-kepeg").textContent = emp.status_kepegawaian;
    document.getElementById("tu-autofill-note").textContent = sumberProfil;
    document.getElementById("tu-pegawai-info").classList.remove("hidden");

    if (existingProfil) {
      const rawJUnit = String(existingProfil.jenis_unit_kerja || "").trim();
      const hasNamaUnit = Boolean(String(existingProfil.nama_unit_kerja || "").trim());
      const isUnorInduk = rawJUnit ? rawJUnit.toLowerCase() === "unor induk" : !hasNamaUnit;

      const selJenisUnit = document.getElementById("tu-jenis-unit");
      selJenisUnit.value = isUnorInduk ? "Unor Induk" : "Unit Kerja di Bawah Unor Induk";
      selJenisUnit.dispatchEvent(new Event("change"));
      document.getElementById("tu-nama-unit").value = isUnorInduk ? "" : (existingProfil.nama_unit_kerja || "");

      document.getElementById("tu-gol-asal").value = existingProfil.golongan || "";
      document.getElementById("tu-gol-asal").dispatchEvent(new Event("change"));
      document.getElementById("tu-tmt-gol").value = existingProfil.tmt_golongan || "";
      document.getElementById("tu-wa").value = existingProfil.no_wa || "";
      document.getElementById("tu-tempat-lahir").value = existingProfil.tempat_lahir || "";
      document.getElementById("tu-tgl-lahir").value = parseTglLahirDariNip(nip) || existingProfil.tanggal_lahir || "";

      document.getElementById("tu-jenis-jab").value = existingProfil.jenis_jabatan || "";
      document.getElementById("tu-jenis-jab").dispatchEvent(new Event("change"));
      document.getElementById("tu-jenjang-jf").value = existingProfil.jenjang_jf || "";
      document.getElementById("tu-nama-jab").value = existingProfil.nama_jabatan || "";
      document.getElementById("tu-tmt-jab").value = existingProfil.tmt_jabatan || "";
    } else {
      const selJenisUnit = document.getElementById("tu-jenis-unit");
      selJenisUnit.value = "Unor Induk";
      selJenisUnit.dispatchEvent(new Event("change"));
      document.getElementById("tu-nama-unit").value = "";
      document.getElementById("tu-tgl-lahir").value = parseTglLahirDariNip(nip);

      if (layanan.allowed_jabatan.length === 1) {
        document.getElementById("tu-jenis-jab").value = layanan.allowed_jabatan[0];
        document.getElementById("tu-jenis-jab").dispatchEvent(new Event("change"));
      }
    }

    document.getElementById("form-tambah-usul").classList.remove("hidden");
  } catch (err) {
    console.error(err);
    Swal.fire("Gagal Memeriksa NIP", err.message, "error");
  } finally {
    setLoading(false);
  }
});

document.getElementById("form-tambah-usul").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!tuVerifiedPegawai) return;

  const layanan = getActiveLayanan();
  const dataSpesifik = collectSpecificFields(document.getElementById("tu-specific-fields"));

  if (dataSpesifik.nip_atasan && !/^\d{16,18}$/.test(dataSpesifik.nip_atasan)) {
    return Swal.fire("NIP Atasan Tidak Valid", "Jika diisi, wajib 18 digit angka tanpa spasi.", "warning");
  }

  const noWa = document.getElementById("tu-wa").value.replace(/\D/g, "").trim();
  if (noWa.length < 9 || noWa.length > 15) {
    return Swal.fire("Nomor WA Tidak Valid", "Masukkan nomor WA berupa angka tanpa spasi (9–15 digit).", "warning");
  }

  const jenisJab = document.getElementById("tu-jenis-jab").value;
  if (!layanan.allowed_jabatan.includes(jenisJab)) {
    return Swal.fire("Jenis Jabatan Tidak Sesuai", `${layanan.nama} hanya berlaku untuk jabatan: ${layanan.allowed_jabatan.join(", ")}.`, "warning");
  }

  const jadwalVal = dataSpesifik[layanan.jadwal_field] || "";
  const jadwalItem = activeJadwalObj.find((x) => x.nama === jadwalVal);
  if (jadwalItem) {
    const cek = cekStatusBukaJadwal(jadwalItem, null, layanan.jadwal_label || "jadwal");
    if (!cek.ok) return Swal.fire("Di Luar Masa Pengusulan", cek.pesan, "warning");
  }

  const unorInduk = window.CURRENT_USER.unor_induk;
  const jenisUnit = document.getElementById("tu-jenis-unit").value;
  const namaUnit = jenisUnit === "Unor Induk" ? "" : document.getElementById("tu-nama-unit").value.trim();

  const profilData = {
    jenis_unit_kerja: jenisUnit,
    nama_unit_kerja: namaUnit,
    unor_induk: unorInduk,
    golongan: document.getElementById("tu-gol-asal").value,
    pangkat: document.getElementById("tu-pangkat-asal").value,
    tmt_golongan: document.getElementById("tu-tmt-gol").value,
    tempat_lahir: document.getElementById("tu-tempat-lahir").value.trim(),
    tanggal_lahir: document.getElementById("tu-tgl-lahir").value,
    jenis_jabatan: jenisJab,
    nama_jabatan: document.getElementById("tu-nama-jab").value.trim(),
    jenjang_jf: jenisJab === "Fungsional" ? document.getElementById("tu-jenjang-jf").value : "",
    tmt_jabatan: document.getElementById("tu-tmt-jab").value,
    no_wa: noWa
  };

  const tahunUsulan = getTahunDariPeriode(jadwalVal);

  setLoading(true);
  try {
    let folderUrl = "";
    if (GAS_GDRIVE_URL && !GAS_GDRIVE_URL.includes("GANTI_DENGAN")) {
      
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error("Sesi login tidak ditemukan. Silakan login ulang.");

      const res = await fetch(GAS_GDRIVE_URL, {
        method: "POST",
        body: JSON.stringify({
          id_token: idToken,
          tahun: tahunUsulan,
          kode_layanan: layanan.kode,
          nama_layanan: layanan.nama,
          nip: tuVerifiedPegawai.nip,
          nama: tuVerifiedPegawai.nama,
          unor_induk: unorInduk
        })
      });

      const json = await res.json();
      if (json.status !== "success") throw new Error(json.message || "Gagal membuat folder GDrive.");
      folderUrl = json.folderUrl;
    }

    await addDoc(collection(db, "usulan"), {
      kode_layanan: layanan.kode,
      nama_layanan: layanan.nama,
      tahun: tahunUsulan,
      uid_pengusul: "",
      dibuat_oleh_pengelola: window.CURRENT_USER.nama,
      nip: tuVerifiedPegawai.nip,
      nama: tuVerifiedPegawai.nama,
      unor_induk: unorInduk,
      snapshot_profil: profilData,
      data_spesifik: dataSpesifik,
      folder_gdrive_url: folderUrl,
      sk_url: "",
      status_skpd: "Proses – Verval",
      status_skpd_at: serverTimestamp(),
      status_bkpsdm: "Belum Diproses",
      catatan_pengelola: "",
      catatan_verifikator: "",
      tanggapan_pengusul: "",
      created_at: serverTimestamp(),
      updated_at: serverTimestamp()
    });

    await setDoc(doc(db, "profil_titipan", tuVerifiedPegawai.nip), {
      ...profilData,
      nip: tuVerifiedPegawai.nip,
      nama: tuVerifiedPegawai.nama,
      status_kepegawaian: tuVerifiedPegawai.status_kepegawaian,
      updated_at: serverTimestamp()
    }, { merge: true });

    document.getElementById("modal-tambah-usul").classList.add("hidden");
    await loadSkpdUsulan(window.CURRENT_USER);

    Swal.fire({
      title: "Usulan Berhasil Dibuat!",
      html: `${escapeHtml(layanan.nama)} atas nama <strong>${escapeHtml(tuVerifiedPegawai.nama)}</strong> berhasil disimpan beserta data profilnya.`,
      icon: "success",
      showCancelButton: Boolean(folderUrl),
      reverseButtons: true,
      cancelButtonText: "Tutup",
      cancelButtonColor: "#64748b",
      confirmButtonText: folderUrl ? "Buka Berkas Usul" : "OK",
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

// ================= BATAS LOKAL SKPD (KHUSUS KP) =================
document.getElementById("form-batas-lokal").addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = window.CURRENT_USER;
  if (!user?.unor_induk) return;

  const periode = document.getElementById("batas-periode").value;
  const mulai = document.getElementById("batas-mulai").value;
  const selesai = document.getElementById("batas-selesai").value;

  const dMulai = parseWitaDate(mulai);
  const dSelesai = parseWitaDate(selesai);

  if (!dMulai || !dSelesai || dSelesai <= dMulai) {
    return Swal.fire("Rentang Tidak Valid", "Waktu tutup harus lebih akhir dari waktu mulai.", "warning");
  }

  const pObj = kpPeriodeObj.find((p) => p.nama === periode);
  const gMulai = parseWitaDate(pObj?.mulai_wita);
  const gSelesai = parseWitaDate(pObj?.selesai_wita);

  if (gMulai && dMulai < gMulai) {
    return Swal.fire("Di Luar Batas Global", `Waktu mulai lokal tidak boleh lebih awal dari jadwal global BKPSDM (${formatWaktuID(gMulai)}).`, "warning");
  }
  if (gSelesai && dSelesai > gSelesai) {
    return Swal.fire("Di Luar Batas Global", `Waktu tutup lokal tidak boleh melewati batas akhir global BKPSDM (${formatWaktuID(gSelesai)}).`, "warning");
  }

  setLoading(true);
  try {
    const docId = getDocIdBatasLokal(user.unor_induk);
    const entry = { mulai_wita: `${mulai}:00+08:00`, selesai_wita: `${selesai}:00+08:00` };
    await setDoc(doc(db, "settings", docId), {
      unor_induk: user.unor_induk,
      per_periode: { [periode]: entry },
      diubah_oleh: user.nama || "",
      updated_at: serverTimestamp()
    }, { merge: true });

    batasLokalMap[periode] = entry;
    clearBatasLokalCache(user.unor_induk);
    Swal.fire("Tersimpan", `Batas masa pengusulan lokal SKPD untuk periode ${periode} berhasil disimpan.`, "success");
  } finally {
    setLoading(false);
  }
});

// ================= EVENT LISTENERS NAVIGASI & FILTER =================
document.getElementById("btn-peng-portal")?.addEventListener("click", showPengelolaPortal);
document.getElementById("btn-peng-back-portal")?.addEventListener("click", showPengelolaPortal);
document.getElementById("peng-ws-layanan")?.addEventListener("change", (e) => {
  enterPengelolaWorkspace(e.target.value, activeWorkspaceTab);
});

document.getElementById("btn-peng-beranda").addEventListener("click", () => switchPengelolaTab("beranda"));
document.getElementById("btn-peng-rekap").addEventListener("click", () => switchPengelolaTab("rekap"));
document.getElementById("btn-peng-sk")?.addEventListener("click", () => switchPengelolaTab("sk"));
document.getElementById("btn-peng-batas").addEventListener("click", () => switchPengelolaTab("batas"));

document.getElementById("peng-dash-periode").addEventListener("change", (e) => {
  document.getElementById("peng-filter-periode").value = e.target.value;
  const selSkJf = document.getElementById("sk-jf-peng-periode");
  if (selSkJf) selSkJf.value = e.target.value;
  pengCurrentPage = 1;
  loadSkpdUsulan(window.CURRENT_USER);
});

document.getElementById("peng-filter-periode").addEventListener("change", (e) => {
  document.getElementById("peng-dash-periode").value = e.target.value;
  const selSkJf = document.getElementById("sk-jf-peng-periode");
  if (selSkJf) selSkJf.value = e.target.value;
  pengCurrentPage = 1;
  loadSkpdUsulan(window.CURRENT_USER);
});

document.getElementById("btn-peng-refresh").addEventListener("click", () => loadSkpdUsulan(window.CURRENT_USER));

const btnUnduh = document.getElementById("btn-peng-unduh");
const menuUnduh = document.getElementById("menu-peng-unduh");
btnUnduh.addEventListener("click", (e) => {
  e.stopPropagation();
  menuUnduh.classList.toggle("hidden");
});
document.addEventListener("click", () => menuUnduh.classList.add("hidden"));

document.getElementById("btn-close-vp").addEventListener("click", () => document.getElementById("modal-verval-pengelola").classList.add("hidden"));
document.getElementById("btn-batal-vp").addEventListener("click", () => document.getElementById("modal-verval-pengelola").classList.add("hidden"));
document.getElementById("batas-periode")?.addEventListener("change", renderInfoBatasGlobal);

document.getElementById("peng-filter-gol").addEventListener("change", () => { pengCurrentPage = 1; renderTablePengelola(); });
document.getElementById("peng-filter-status").addEventListener("change", () => { pengCurrentPage = 1; renderTablePengelola(); });
document.getElementById("peng-search").addEventListener("input", () => { pengCurrentPage = 1; renderTablePengelola(); });
document.getElementById("peng-page-size")?.addEventListener("change", (e) => {
  pengPageSize = e.target.value === "all" ? "all" : Number(e.target.value);
  pengCurrentPage = 1;
  renderTablePengelola();
});

// ================= REKAP SK TERBIT (KHUSUS KP -> BENDAHARA) =================
async function loadPengelolaRekapSk() {
  const layanan = getActiveLayanan();
  const isManual = layanan.rekap_sk_mode === "manual";

  document.getElementById("peng-sk-kp-wrap")?.classList.toggle("hidden", isManual);
  document.getElementById("peng-sk-jf-wrap")?.classList.toggle("hidden", !isManual);

  if (isManual) {
    await loadPengelolaRekapSkManual();
    return;
  }

  const unor = window.CURRENT_USER?.unor_induk || "";
  const periode = getKpPeriodeTerpilih("sk-peng-periode");
  const tbody = document.getElementById("tbody-sk-pengelola");
  const cardsEl = document.getElementById("cards-sk-pengelola");
  if (!tbody) return;

  if (!periode) {
    const msg = "Belum ada periode KP aktif yang ditetapkan Super Admin.";
    tbody.innerHTML = `<tr><td colspan="8" class="px-4 py-8 text-center text-slate-400">${msg}</td></tr>`;
    if (cardsEl) cardsEl.innerHTML = `<div class="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">${msg}</div>`;
    return;
  }

  setLoading(true);
  try {
    const res = await muatRekapSkLabUnit(unor, periode);
    skLabDocId = res.docId;
    skLabRows = res.rows;

    if (skLabRows.length === 0) {
      const msg = `Belum ada rekap SK untuk unit ini pada periode ${escapeHtml(periode)}.`;
      tbody.innerHTML = `<tr><td colspan="8" class="px-4 py-8 text-center text-slate-400">${msg}</td></tr>`;
      if (cardsEl) cardsEl.innerHTML = `<div class="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">${msg}</div>`;
      return;
    }

    const nipToSkUrl = {};
    if (periode === getSelectedJadwal("peng-filter-periode") && skpdUsulanList.length > 0) {
      skpdUsulanList.forEach((u) => {
        if (u.nip && u.sk_url) nipToSkUrl[String(u.nip).replace(/\D/g, "").trim()] = String(u.sk_url).trim();
      });
    } else {
      try {
        const qUsul = query(
          collection(db, "usulan"),
          where("unor_induk", "==", unor),
          where("data_spesifik.periode_kp", "==", periode)
        );
        const usulSnap = await getDocs(qUsul);
        usulSnap.docs.forEach((d) => {
          const u = d.data();
          if (u.nip && u.sk_url) nipToSkUrl[String(u.nip).replace(/\D/g, "").trim()] = String(u.sk_url).trim();
        });
      } catch (e) {}
    }

    skLabRows.forEach((r) => {
      const nip = String(r["NIP"] || "").replace(/\D/g, "").trim();
      if (!r["Link File SK"] && nipToSkUrl[nip]) {
        r["Link File SK"] = nipToSkUrl[nip];
      }
    });

    // 1. Render Tabel Desktop / Tablet
    tbody.innerHTML = skLabRows.map((r, i) => {
      const unitKerja = r["UNIT ORGANISASI"] || r["UNIT ORGANISASI INDUK"] || "-";
      const golBaru = [r["PANGKAT BARU - GOL"], r["PANGKAT BARU - PANGKAT"]].filter(Boolean).join(" - ") || "-";
      const tglSkFmt = formatTglSk(r["TGL SK"]);
      const skInfo = [r["NO SK"], tglSkFmt].filter(Boolean).join(" • ") || "-";
      const linkSk = r["Link File SK"] || "";
      const masaKerja = formatMasaKerja(r);
      const gajiPokok = formatGajiPokok(r["GAJI POKOK"]);

      return `
        <tr class="hover:bg-slate-50/70">
          <td class="px-3.5 py-2.5">${i + 1}</td>
          <td class="px-3.5 py-2.5">
            <p class="font-bold text-slate-800 leading-snug">${escapeHtml(r["NAMA"] || "-")}</p>
            <p class="text-[11px] font-mono text-slate-500">${escapeHtml(r["NIP"] || "-")}</p>
          </td>
          <td class="px-3.5 py-2.5">${escapeHtml(unitKerja)}</td>
          <td class="px-3.5 py-2.5">${escapeHtml(golBaru)}</td>
          <td class="px-3.5 py-2.5 whitespace-nowrap">${escapeHtml(masaKerja)}</td>
          <td class="px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">${escapeHtml(gajiPokok)}</td>
          <td class="px-3.5 py-2.5">${escapeHtml(skInfo)}</td>
          <td class="px-3.5 py-2.5 whitespace-nowrap">
            ${linkSk
              ? `<a href="${escapeHtml(linkSk)}" target="_blank"
                   class="inline-flex items-center px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold transition">
                   <i class="fa-solid fa-file-pdf mr-1.5 text-rose-600"></i>Buka File SK
                 </a>`
              : `<span class="text-slate-400 italic">Belum ada SK</span>`
            }
          </td>
        </tr>
      `;
    }).join("");

    // 2. Render Kartu Vertikal untuk Layar HP
    if (cardsEl) {
      cardsEl.innerHTML = skLabRows.map((r, i) => {
        const unitKerja = r["UNIT ORGANISASI"] || r["UNIT ORGANISASI INDUK"] || "-";
        const golBaru = [r["PANGKAT BARU - GOL"], r["PANGKAT BARU - PANGKAT"]].filter(Boolean).join(" - ") || "-";
        const tglSkFmt = formatTglSk(r["TGL SK"]);
        const skInfo = [r["NO SK"], tglSkFmt].filter(Boolean).join(" • ") || "-";
        const linkSk = r["Link File SK"] || "";
        const masaKerja = formatMasaKerja(r);
        const gajiPokok = formatGajiPokok(r["GAJI POKOK"]);

        return `
          <div class="bg-white rounded-xl border border-slate-200 p-3.5 shadow-xs space-y-2.5 text-xs">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <p class="font-bold text-slate-900 text-sm leading-snug">${i + 1}. ${escapeHtml(r["NAMA"] || "-")}</p>
                <p class="text-[11px] font-mono text-slate-500">${escapeHtml(r["NIP"] || "-")}</p>
                <p class="text-[11px] text-slate-600 mt-0.5">${escapeHtml(unitKerja)}</p>
              </div>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-[#132F5B] border border-indigo-200 shrink-0">
                ${escapeHtml(r["PANGKAT BARU - GOL"] || "-")}
              </span>
            </div>

            <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-100 text-[11px]">
              <span class="text-[10px] text-slate-400 block">Pangkat / Golongan Baru</span>
              <strong class="text-[#132F5B]">${escapeHtml(golBaru)}</strong>
            </div>

            <div class="grid grid-cols-2 gap-2 text-[11px]">
              <div class="p-2 rounded-lg bg-slate-50/80 border border-slate-100">
                <span class="text-[10px] text-slate-400 block">Masa Kerja</span>
                <strong class="text-slate-800">${escapeHtml(masaKerja)}</strong>
              </div>
              <div class="p-2 rounded-lg bg-slate-50/80 border border-slate-100">
                <span class="text-[10px] text-slate-400 block">Gaji Pokok</span>
                <strong class="font-mono text-slate-800">Rp ${escapeHtml(gajiPokok)}</strong>
              </div>
            </div>

            <div class="text-[11px] text-slate-600">
              <span class="text-slate-400">No / Tgl SK:</span>
              <strong class="text-slate-800 ml-1">${escapeHtml(skInfo)}</strong>
            </div>

            ${linkSk
              ? `<a href="${escapeHtml(linkSk)}" target="_blank"
                   class="w-full inline-flex items-center justify-center py-2 px-3 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold transition">
                   <i class="fa-solid fa-file-pdf mr-1.5 text-rose-600"></i>Buka File SK (PDF)
                 </a>`
              : `<div class="text-center py-1.5 rounded-xl bg-slate-50 text-[11px] text-slate-400 italic">File SK belum tersedia</div>`
            }
          </div>
        `;
      }).join("");
    }
  } finally {
    setLoading(false);
  }
}

document.getElementById("sk-peng-periode")?.addEventListener("change", () => loadPengelolaRekapSk());
document.getElementById("btn-sk-peng-simpan-link")?.addEventListener("click", async () => {
  if (!skLabDocId || !skLabRows.length) {
    return Swal.fire("Data Kosong", "Belum ada data rekap SK pada periode ini.", "info");
  }

  const unor = window.CURRENT_USER?.unor_induk || "";
  const periode = getKpPeriodeTerpilih("sk-peng-periode");

  setLoading(true);
  try {
    const qUsul = query(
      collection(db, "usulan"),
      where("unor_induk", "==", unor),
      where("data_spesifik.periode_kp", "==", periode)
    );
    const usulSnap = await getDocs(qUsul);
    const nipToSkUrl = {};
    usulSnap.docs.forEach((d) => {
      const u = d.data();
      if (u.nip && u.sk_url) nipToSkUrl[String(u.nip).replace(/\D/g, "").trim()] = String(u.sk_url).trim();
    });

    let matched = 0;
    skLabRows.forEach((r) => {
      const nip = String(r["NIP"] || "").replace(/\D/g, "").trim();
      if (nipToSkUrl[nip]) {
        r["Link File SK"] = nipToSkUrl[nip];
        matched++;
      }
    });

    await simpanLinkSkLabUnit(skLabDocId, skLabRows, window.CURRENT_USER?.nama || "Pengelola");
    await loadPengelolaRekapSk();

    if (matched === 0) {
      Swal.fire(
        "Belum Ada URL SK yang Cocok",
        "Pastikan Verifikator sudah mengunggah file SK dan NIP pada file Excel nominatif sama persis dengan NIP di Rekap Usul.",
        "info"
      );
    } else {
      Swal.fire("Berhasil", `${matched} dari ${skLabRows.length} URL File SK berhasil disinkronkan & disimpan.`, "success");
    }
  } catch (err) {
    Swal.fire("Gagal Menyimpan", err.message, "error");
  } finally {
    setLoading(false);
  }
});

document.getElementById("btn-sk-peng-unduh-xlsx")?.addEventListener("click", () => {
  if (!skLabRows.length) return Swal.fire("Data Kosong", "Tidak ada data rekap SK untuk diunduh.", "info");

  const { jsPDF } = window.jspdf;
  const docPdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const unor = window.CURRENT_USER?.unor_induk || "SKPD";
  const periode = getKpPeriodeTerpilih("sk-peng-periode");

  docPdf.setFontSize(13);
  docPdf.text(`REKAP SK KENAIKAN PANGKAT TERBIT — PERIODE ${periode.toUpperCase()}`, 14, 15);
  docPdf.setFontSize(9);
  docPdf.text(`Unit Organisasi Induk: ${unor}  |  Dicetak: ${formatWaktuID(new Date())}`, 14, 21);

  const body = skLabRows.map((r, i) => {
    const unitKerja = r["UNIT ORGANISASI"] || r["UNIT ORGANISASI INDUK"] || "-";
    const golBaru = [r["PANGKAT BARU - GOL"], r["PANGKAT BARU - PANGKAT"]].filter(Boolean).join(" - ") || "-";
    const tglSkFmt = formatTglSk(r["TGL SK"]);
    const skInfo = [r["NO SK"], tglSkFmt].filter(Boolean).join("\n") || "-";
    const linkSk = (r["Link File SK"] || "").trim();

    return [
      i + 1,
      `${r["NAMA"] || "-"}\n${r["NIP"] || "-"}`,
      unitKerja,
      golBaru,
      formatMasaKerja(r),
      formatGajiPokok(r["GAJI POKOK"]),
      skInfo,
      linkSk ? "Buka File SK" : "-"
    ];
  });

  docPdf.autoTable({
    startY: 25,
    head: [["No", "Nama / NIP", "Unit Kerja", "Gol. Baru", "Masa Kerja", "Gaji Pokok", "No / Tgl SK", "URL SK"]],
    body,
    styles: { fontSize: 7.5, cellPadding: 2.2, overflow: "linebreak", valign: "top" },
    headStyles: { fillColor: [19, 47, 91] },
    columnStyles: {
      0: { cellWidth: 10, halign: "center" },
      5: { halign: "right" },
      7: { textColor: [29, 78, 216], fontStyle: "bold" }
    },
    didDrawCell: (data) => {
      if (data.section === "body" && data.column.index === 7) {
        const url = (skLabRows[data.row.index]?.["Link File SK"] || "").trim();
        if (/^https?:\/\//i.test(url)) {
          docPdf.link(data.cell.x, data.cell.y, data.cell.width, data.cell.height, { url });
        }
      }
    }
  });

  const skpd = (window.CURRENT_USER?.unor_singkatan || "SKPD").replace(/\s+/g, "_");
  docPdf.save(`Rekap_SK_Terbit_${skpd}_${periode.replace(/\s+/g, "_")}.pdf`);
});

function formatMasaKerja(row = {}) {
  const thnRaw = String(row["MASA KERJA - TAHUN"] ?? "").replace(/\D/g, "");
  const blnRaw = String(row["MASA KERJA - BULAN"] ?? "").replace(/\D/g, "");
  if (!thnRaw && !blnRaw) return "-";
  const thn = String(Number(thnRaw || 0)).padStart(2, "0");
  const bln = String(Number(blnRaw || 0)).padStart(2, "0");
  return `${thn} Tahun ${bln} Bulan`;
}

function formatGajiPokok(val) {
  const digits = String(val ?? "").replace(/\D/g, "");
  if (!digits) return "-";
  return Number(digits).toLocaleString("id-ID");
}

function formatTglSk(raw) {
  if (raw === null || raw === undefined || raw === "") return "";
  const s = String(raw).trim();
  if (/^\d{4,5}(\.\d+)?$/.test(s)) {
    const serial = Number(s);
    const utcMs = Math.round((serial - 25569) * 86400 * 1000);
    const d = new Date(utcMs);
    if (!isNaN(d)) {
      const dd = String(d.getUTCDate()).padStart(2, "0");
      const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
      const yyyy = d.getUTCFullYear();
      return `${dd}-${mm}-${yyyy}`;
    }
  }
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}-${iso[2]}-${iso[1]}`;
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmy) return `${dmy[1].padStart(2, "0")}-${dmy[2].padStart(2, "0")}-${dmy[3]}`;
  return s;
}

// ================= REKAP SK MANUAL PENGELOLA (TERMASUK PINDAH MASUK & PINDAH KELUAR SKPD) =================
// ================= REKAP SK MANUAL PENGELOLA (0 READ TAMBAHAN) =================
async function loadPengelolaRekapSkManual() {
  const layanan = getActiveLayanan();
  const jadwal = getSelectedJadwal("sk-jf-peng-periode");

  const judulEl = document.getElementById("sk-jf-peng-judul");
  if (judulEl) judulEl.textContent = `Rekap SK Terbit — ${layanan.nama}`;

  if (!jadwal) {
    skManualCombinedList = [];
    renderPengelolaRekapSkManual();
    return;
  }

  skManualCombinedList = getExportListChronological(
    skpdUsulanList.filter((u) => u.status_bkpsdm === "Selesai – Terbit SK")
  );
  renderPengelolaRekapSkManual();
}

function renderPengelolaRekapSkManual() {
  const tbody = document.getElementById("tbody-sk-jf-pengelola");
  const cardsEl = document.getElementById("cards-sk-jf-pengelola");
  if (!tbody) return;

  const layanan = getActiveLayanan();
  const skMode = getSkMode(layanan);
  const showTunj = skMode === "jf";

  const thCol3 = document.getElementById("th-sk-peng-col3");
  const thCol4 = document.getElementById("th-sk-peng-col4");
  const thTunj = document.getElementById("th-sk-peng-tunj");
  if (thCol3) thCol3.textContent = skMode === "mutasi" ? "Unit Kerja Asal" : "Unit Kerja / SKPD";
  if (thCol4) thCol4.textContent = skMode === "jf" ? "Jabatan Baru / AK" : (skMode === "pelaksana" ? "Jabatan Baru (Kelas)" : "Unit Kerja Baru");
  if (thTunj) thTunj.classList.toggle("hidden", !showTunj);

  const keyword = (document.getElementById("sk-jf-peng-search")?.value || "").trim().toLowerCase();

  const filtered = skManualCombinedList.filter((u) => {
    const sk = getSkSnapshotRow(u);
    return !keyword ||
      (u.nama || "").toLowerCase().includes(keyword) ||
      (u.nip || "").includes(keyword) ||
      (sk.noSk || "").toLowerCase().includes(keyword) ||
      (sk.namaJabBaru || "").toLowerCase().includes(keyword) ||
      (sk.jenjangBaru || "").toLowerCase().includes(keyword) ||
      (sk.kelasBaru || "").toLowerCase().includes(keyword) ||
      (sk.unorBaru || "").toLowerCase().includes(keyword) ||
      (sk.namaUnitBaru || "").toLowerCase().includes(keyword);
  });

  skManualFilteredList = filtered;

  if (filtered.length === 0) {
    const emptyMsg = "Belum ada SK terbit pada kelompok usulan ini.";
    tbody.innerHTML = `<tr><td colspan="${showTunj ? 8 : 7}" class="px-4 py-10 text-center text-slate-400">${emptyMsg}</td></tr>`;
    if (cardsEl) {
      cardsEl.innerHTML = `<div class="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">${emptyMsg}</div>`;
    }
    return;
  }

  // 1. Render Tabel Desktop / Tablet
  tbody.innerHTML = filtered.map((u, i) => {
    const sk = getSkSnapshotRow(u);
    const skInfo = [sk.noSk, formatTglSingkat(sk.tglSk)].filter(Boolean).join(" • ");
    const col3Html = skMode === "mutasi" ? formatUnitAsalSkHtml(sk) : formatUnitSkHtml(sk);
    const col4Html = skMode === "jf"
      ? formatJabatanSkHtml(sk.namaJabBaru, sk.jenjangBaru, sk.angkaKredit)
      : skMode === "pelaksana"
        ? formatJabatanPelaksanaSkHtml(sk.namaJabBaru, sk.kelasBaru)
        : formatUnitSkHtml(sk);

    return `
      <tr class="hover:bg-slate-50/70 transition">
        <td class="px-3.5 py-2.5">${i + 1}</td>
        <td class="px-3.5 py-2.5">
          <p class="font-bold text-slate-800 leading-snug">${escapeHtml(u.nama)}</p>
          <p class="text-[11px] font-mono text-slate-500">${escapeHtml(u.nip)}</p>
          ${!sk.lengkap ? `<span class="inline-block mt-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800">Rincian SK menunggu BKPSDM</span>` : ""}
        </td>
        <td class="px-3.5 py-2.5">${col3Html}</td>
        <td class="px-3.5 py-2.5">${col4Html}</td>
        <td class="px-3.5 py-2.5 whitespace-nowrap font-mono">${escapeHtml(formatTglSingkat(sk.tmtBaru) || "-")}</td>
        ${showTunj ? `<td class="px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">${escapeHtml(formatRupiah(sk.tunjangan))}</td>` : ""}
        <td class="px-3.5 py-2.5">${skInfo ? escapeHtml(skInfo) : `<span class="text-slate-400 italic">-</span>`}</td>
        <td class="px-3.5 py-2.5 whitespace-nowrap">
          ${sk.skUrl
            ? `<a href="${escapeHtml(sk.skUrl)}" target="_blank"
                 class="inline-flex items-center px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold transition">
                 <i class="fa-solid fa-file-pdf mr-1.5 text-rose-600"></i>Buka File SK
               </a>`
            : `<span class="text-slate-400 italic">Belum ada SK</span>`
          }
        </td>
      </tr>
    `;
  }).join("");

  // 2. Render Kartu Vertikal untuk Layar HP
  if (cardsEl) {
    cardsEl.innerHTML = filtered.map((u, i) => {
      const sk = getSkSnapshotRow(u);
      const skInfo = [sk.noSk, formatTglSingkat(sk.tglSk)].filter(Boolean).join(" • ");
      const col3Html = skMode === "mutasi" ? formatUnitAsalSkHtml(sk) : formatUnitSkHtml(sk);
      const col4Html = skMode === "jf"
        ? formatJabatanSkHtml(sk.namaJabBaru, sk.jenjangBaru, sk.angkaKredit)
        : skMode === "pelaksana"
          ? formatJabatanPelaksanaSkHtml(sk.namaJabBaru, sk.kelasBaru)
          : formatUnitSkHtml(sk);

      return `
        <div class="bg-white rounded-xl border ${!sk.lengkap ? "border-amber-300" : "border-slate-200"} p-3.5 shadow-xs space-y-2.5 text-xs">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <p class="font-bold text-slate-900 text-sm leading-snug">${i + 1}. ${escapeHtml(u.nama)}</p>
              <p class="text-[11px] font-mono text-slate-500">${escapeHtml(u.nip)}</p>
            </div>
            ${!sk.lengkap
              ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 shrink-0">Menunggu BKPSDM</span>`
              : `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 shrink-0">SK Lengkap</span>`
            }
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
            <strong class="text-slate-800 ml-1">${skInfo ? escapeHtml(skInfo) : `<span class="text-slate-400 font-normal italic">-</span>`}</strong>
          </div>

          ${sk.skUrl
            ? `<a href="${escapeHtml(sk.skUrl)}" target="_blank"
                 class="w-full inline-flex items-center justify-center py-2 px-3 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold transition">
                 <i class="fa-solid fa-file-pdf mr-1.5 text-rose-600"></i>Buka File SK (PDF)
               </a>`
            : `<div class="text-center py-1.5 rounded-xl bg-slate-50 text-[11px] text-slate-400 italic">File SK belum tersedia</div>`
          }
        </div>
      `;
    }).join("");
  }
}

document.getElementById("sk-jf-peng-periode")?.addEventListener("change", async (e) => {
  document.getElementById("peng-dash-periode").value = e.target.value;
  document.getElementById("peng-filter-periode").value = e.target.value;
  pengCurrentPage = 1;
  await loadSkpdUsulan(window.CURRENT_USER);
  await loadPengelolaRekapSkManual();
});

document.getElementById("sk-jf-peng-search")?.addEventListener("input", () => renderPengelolaRekapSkManual());

document.getElementById("btn-sk-jf-peng-xlsx")?.addEventListener("click", () => {
  if (skManualFilteredList.length === 0) return Swal.fire("Data Kosong", "Tidak ada data Rekap SK untuk diunduh.", "info");
  const skpd = (window.CURRENT_USER?.unor_singkatan || "SKPD").replace(/\s+/g, "_");
  exportRekapSkManualExcel({
    list: skManualFilteredList,
    layanan: getActiveLayanan(),
    jadwal: getSelectedJadwal("sk-jf-peng-periode"),
    scopeLabel: window.CURRENT_USER?.unor_induk || "SKPD",
    filePrefix: skpd,
    viewerUnor: window.CURRENT_USER?.unor_induk || ""
  });
});

document.getElementById("btn-sk-jf-peng-pdf")?.addEventListener("click", () => {
  if (skManualFilteredList.length === 0) return Swal.fire("Data Kosong", "Tidak ada data Rekap SK untuk diunduh.", "info");
  const skpd = (window.CURRENT_USER?.unor_singkatan || "SKPD").replace(/\s+/g, "_");
  exportRekapSkManualPdf({
    list: skManualFilteredList,
    layanan: getActiveLayanan(),
    jadwal: getSelectedJadwal("sk-jf-peng-periode"),
    subHeader: `Unit Organisasi Induk: ${window.CURRENT_USER?.unor_induk || "SKPD"}`,
    filePrefix: skpd,
    viewerUnor: window.CURRENT_USER?.unor_induk || ""
  });
});