import { auth, db } from "./firebase-config.js";
import {
  collection, addDoc, query, where, getDocs, doc, updateDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { DEFAULT_LAYANAN, GAS_GDRIVE_URL, bindSmartMutasiFields } from "./layanan-forms.js";
import { REF_GOLONGAN_PNS, REF_JENJANG_JF, getStatusBadgeClass } from "./referensi-statis.js";
import { initProfilView, getMasterList } from "./profil.js";
import { setLoading, escapeHtml, formatWaktuID, getTahunDariPeriode } from "./ui-utils.js";
import {
  loadJadwalLayanan, loadBatasLokalSkpd, formatLabelJadwal,
  cekStatusBukaJadwal, cekKonflikUsulan
} from "./jadwal-helper.js";

let activeLayanan = null;
let activeDetailUsulan = null;
let myUsulanList = [];

export async function initBerandaUsulan(userData) {
  // Pastikan akordion "Buat Usulan Baru" selalu tertutup secara default
  document.getElementById("wrap-grid-layanan")?.classList.add("hidden");
  document.getElementById("icon-toggle-layanan")?.classList.remove("rotate-180");

  await loadUsulanSaya(userData);
  renderMenuLayanan(userData);
}

// Helper format tanggal YYYY-MM-DD -> 01 April 2022
function formatTanggalID(tglStr) {
  if (!tglStr) return "-";
  const d = new Date(tglStr);
  if (isNaN(d)) return tglStr;
  return d.toLocaleDateString("id-ID", { day: "2-digit", month: "long", year: "numeric" });
}

// Helper teks tanggal pengajuan (mandiri vs via Pengelola)
function getInfoAjuan(u) {
  const tgl = formatWaktuID(u.created_at, "");
  if (!tgl) return "";
  return u.dibuat_oleh_pengelola
    ? `Diusulkan oleh Pengelola SKPD • ${tgl}`
    : `Diajukan: ${tgl}`;
}

// Helper teks jadwal (Periode KP / Kelompok Usulan) pada daftar & judul detail
function getJadwalDisplay(u, layanan) {
  const ds = u.data_spesifik || {};
  const field = layanan?.jadwal_field || "periode_kp";
  const val = ds[field] || ds.periode_kp || ds.kelompok_usulan || "";
  if (!val) return "";
  return layanan?.kode === "kp" ? `Periode ${val}` : val;
}

function canEditUsulan(u) {
  const stBkpsdm = u.status_bkpsdm || "";
  const isAccOrDone = stBkpsdm.startsWith("ACC") || stBkpsdm === "Selesai – Terbit SK";
  const isTms = u.status_skpd === "TMS – Ditunda/Batal" || stBkpsdm === "TMS – Ditunda/Batal";
  const inTpk = Boolean(u.masuk_tpk);
  return !isAccOrDone && !isTms && !inTpk;
}

// Helper render HTML Snapshot Profil (dipakai di Modal Buat Usulan & Modal Detail)
function buildSnapshotHTML(p, nip, nama, statusKepeg) {
  const unitKerja = p.jenis_unit_kerja === "Unor Induk"
    ? p.unor_induk
    : `${p.nama_unit_kerja} — ${p.unor_induk}`;

  return `
    <div class="pb-3 mb-3 border-b border-slate-200 flex items-center justify-between gap-2">
      <div>
        <p class="text-sm font-bold text-slate-900 leading-tight">${escapeHtml(nama || "-")}</p>
        <p class="text-xs text-slate-500 mt-0.5">NIP. ${escapeHtml(nip || "-")}</p>
      </div>
      ${statusKepeg ? `<span class="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-indigo-100 text-indigo-700 shrink-0">${escapeHtml(statusKepeg)}</span>` : ""}
    </div>
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3 text-xs">
      <div class="sm:col-span-2">
        <p class="text-[11px] text-slate-400 font-medium">Unit Kerja / Organisasi</p>
        <p class="font-semibold text-slate-800 mt-0.5">${escapeHtml(unitKerja || "-")}</p>
      </div>
      <div class="sm:col-span-2">
        <p class="text-[11px] text-slate-400 font-medium">Jabatan Saat Ini</p>
        <p class="font-semibold text-slate-800 mt-0.5">
          ${escapeHtml(p.nama_jabatan || "-")} <span class="text-slate-500 font-normal">(${escapeHtml(p.jenis_jabatan || "-")}${p.jenjang_jf ? ` – ${escapeHtml(p.jenjang_jf)}` : ""})</span>
        </p>
      </div>
      <div>
        <p class="text-[11px] text-slate-400 font-medium">TMT Jabatan</p>
        <p class="font-semibold text-slate-800 mt-0.5">${formatTanggalID(p.tmt_jabatan)}</p>
      </div>
      <div>
        <p class="text-[11px] text-slate-400 font-medium">Tempat, Tanggal Lahir</p>
        <p class="font-semibold text-slate-800 mt-0.5">${escapeHtml(p.tempat_lahir || "-")}, ${formatTanggalID(p.tanggal_lahir)}</p>
      </div>
      <div>
        <p class="text-[11px] text-slate-400 font-medium">Golongan Saat Ini</p>
        <p class="font-semibold text-slate-800 mt-0.5">${escapeHtml(p.golongan || "-")}${p.pangkat ? ` (${escapeHtml(p.pangkat)})` : ""}</p>
      </div>
      <div>
        <p class="text-[11px] text-slate-400 font-medium">TMT Golongan</p>
        <p class="font-semibold text-slate-800 mt-0.5">${formatTanggalID(p.tmt_golongan)}</p>
      </div>
      <div class="sm:col-span-2 pt-2 border-t border-slate-200/70 flex items-center justify-between">
        <span class="text-[11px] text-slate-400 font-medium">Nomor WhatsApp Aktif</span>
        <span class="font-semibold text-emerald-700"><i class="fa-brands fa-whatsapp mr-1"></i>${escapeHtml(p.no_wa || "-")}</span>
      </div>
    </div>
  `;
}

// Helper render field dinamis (dipakai untuk Buat Usulan & Edit Data Usulan)
async function renderDynamicFields(containerEl, layanan, existingValues = {}, { lockJadwal = false } = {}) {
  const adaFieldJf = layanan.fields.some((f) => f.type === "jabatan_fungsional");
  const listJf = adaFieldJf ? await getMasterList("jabatan_fungsional") : [];
  
  const adaFieldUnor = layanan.fields.some((f) => f.type === "unor_induk_tujuan");
  const listUnor = adaFieldUnor ? await getMasterList("unor_induk") : [];
  const adaFieldPel = layanan.fields.some((f) => f.type === "jabatan_pelaksana");
  const listPelaksana = adaFieldPel ? await getMasterList("jabatan_pelaksana") : [];
  
  const user = window.CURRENT_USER;
  const adaFieldJadwal = layanan.fields.some((f) => f.type === "jadwal" || f.type === "periode_kp");
  let jadwalAktif = [];
  let batasLokalMap = {};

  if (adaFieldJadwal) {
    const resJadwal = await loadJadwalLayanan(layanan);
    jadwalAktif = resJadwal.aktif;
    if (layanan.pakai_batas_lokal && user?.unor_induk) {
      batasLokalMap = await loadBatasLokalSkpd(user.unor_induk);
    }
  }

  containerEl.innerHTML = layanan.fields.map((f) => {
    const val = existingValues[f.id] || "";

    if (f.type === "jadwal" || f.type === "periode_kp") {
      if (lockJadwal && val) {
        return `<div>
          <label class="block text-xs font-semibold text-slate-600 mb-1">${escapeHtml(f.label)} <span class="font-normal text-slate-400">(Terkunci)</span></label>
          <input type="text" name="${f.id}" value="${escapeHtml(val)}" readonly
            class="w-full px-3.5 py-2 rounded-xl bg-slate-100 border border-slate-200 text-sm text-slate-600 font-semibold" />
        </div>`;
      }
      const hasExistingInList = val && jadwalAktif.some((x) => x.nama === val);
      const optsList = jadwalAktif.map((item) => {
        const lokal = layanan.pakai_batas_lokal ? batasLokalMap[item.nama] : null;
        const cek = cekStatusBukaJadwal(item, lokal, layanan.jadwal_label || "jadwal");
        const tutup = !cek.ok;
        const label = formatLabelJadwal(item, Boolean(layanan.tampilkan_rentang_jadwal));
        return `<option value="${escapeHtml(item.nama)}" ${item.nama === val ? "selected" : ""} ${tutup && item.nama !== val ? "disabled" : ""}>${escapeHtml(label)}${tutup ? " (Ditutup / Belum Dibuka)" : ""}</option>`;
      });

      if (val && !hasExistingInList) {
        optsList.unshift(`<option value="${escapeHtml(val)}" selected>${escapeHtml(val)}</option>`);
      }

      return `<div>
        <label class="block text-xs font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <select name="${f.id}" required class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white">
          <option value="">-- Pilih ${escapeHtml(layanan.jadwal_label || f.label)} --</option>
          ${optsList.join("")}
        </select>
      </div>`;
    }

    if (f.type === "jabatan_fungsional") {
      const opts = [...listJf];
      if (val && !opts.includes(val)) opts.unshift(val);
      return `<div>
        <label class="block text-xs font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <select name="${f.id}" required class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white">
          <option value="">-- Pilih Jabatan Fungsional --</option>
          ${opts.map((j) => `<option value="${escapeHtml(j)}" ${j === val ? "selected" : ""}>${escapeHtml(j)}</option>`).join("")}
        </select>
      </div>`;
    }

    if (f.type === "jabatan_pelaksana") {
      const opts = [...listPelaksana];
      if (val && !opts.includes(val)) opts.unshift(val);
      return `<div>
        <label class="block text-xs font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <select name="${f.id}" required class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white">
          <option value="">-- Pilih Jabatan Pelaksana --</option>
          ${opts.map((j) => `<option value="${escapeHtml(j)}" ${j === val ? "selected" : ""}>${escapeHtml(j)}</option>`).join("")}
        </select>
      </div>`;
    }

    if (f.type === "golongan_tujuan") {
      return `<div>
        <label class="block text-xs font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <select name="${f.id}" data-gol-tujuan required class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white">
          <option value="">-- Pilih Golongan Tujuan --</option>
          ${REF_GOLONGAN_PNS.map((g) => `<option value="${g.gol}" ${g.gol === val ? "selected" : ""}>${g.gol}</option>`).join("")}
        </select>
      </div>`;
    }

    if (f.type === "jenjang_tujuan") {
      return `<div>
        <label class="block text-xs font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <select name="${f.id}" required class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white">
          <option value="">-- Pilih Jenjang Tujuan --</option>
          ${REF_JENJANG_JF.map((j) => `<option value="${escapeHtml(j)}" ${j === val ? "selected" : ""}>${escapeHtml(j)}</option>`).join("")}
        </select>
      </div>`;
    }

    if (f.type === "readonly") {
      return `<div>
        <label class="block text-xs font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <input type="text" name="${f.id}" data-pangkat-tujuan value="${escapeHtml(val)}" readonly placeholder="Terisi otomatis sesuai Golongan Tujuan"
          class="w-full px-3.5 py-2 rounded-xl bg-slate-100 border border-slate-200 text-sm text-slate-700" />
      </div>`;
    }

    if (f.type === "nip_atasan") {
      return `<div>
        <label class="block text-xs font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <input type="text" name="${f.id}" data-nip-atasan value="${escapeHtml(val)}" maxlength="18" inputmode="numeric" placeholder="${escapeHtml(f.placeholder || "")}"
          class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm" />
      </div>`;
    }

    if (f.type === "jenis_mutasi") {
      return `<div>
        <label class="block text-xs font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <select name="${f.id}" data-mut-jenis required class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white">
          <option value="">-- Pilih --</option>
          ${(f.options || []).map((o) => `<option value="${escapeHtml(o)}" ${o === val ? "selected" : ""}>${escapeHtml(o)}</option>`).join("")}
        </select>
      </div>`;
    }

    if (f.type === "unor_induk_tujuan") {
      const opts = [...listUnor];
      if (val && !opts.includes(val)) opts.unshift(val);
      return `<div data-mut-wrap-unor>
        <label class="block text-xs font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <select name="${f.id}" data-mut-unor required class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white">
          <option value="">-- Pilih SKPD Tujuan --</option>
          ${opts.map((u) => `<option value="${escapeHtml(u)}" ${u === val ? "selected" : ""}>${escapeHtml(u)}</option>`).join("")}
        </select>
      </div>`;
    }

    if (f.type === "jenis_unit_tujuan") {
      return `<div data-mut-wrap-jenis-unit>
        <label class="block text-xs font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <select name="${f.id}" data-mut-jenis-unit required class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white">
          <option value="">-- Pilih Jenis Unit Tujuan --</option>
          ${(f.options || []).map((o) => `<option value="${escapeHtml(o)}" ${o === val ? "selected" : ""}>${escapeHtml(o)}</option>`).join("")}
        </select>
      </div>`;
    }

    if (f.type === "nama_unit_tujuan") {
      return `<div data-mut-wrap-nama-unit class="hidden">
        <label class="block text-xs font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <input type="text" name="${f.id}" data-mut-nama-unit value="${escapeHtml(val)}" placeholder="${escapeHtml(f.placeholder || "")}"
          class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm" />
      </div>`;
    }

    if (f.type === "textarea") {
      return `<div>
        <label class="block text-xs font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <textarea name="${f.id}" rows="2" ${f.required ? "required" : ""} placeholder="${escapeHtml(f.placeholder || "")}"
          class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm">${escapeHtml(val)}</textarea>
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
        <label class="block text-xs font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
        <select name="${f.id}" ${f.required ? "required" : ""} class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white">
          <option value="">-- Pilih --</option>
          ${optsHtml}
        </select>
      </div>`;
    }

    return `<div>
      <label class="block text-xs font-semibold text-slate-600 mb-1">${escapeHtml(f.label)}</label>
      <input type="${f.type || "text"}" name="${f.id}" value="${escapeHtml(val)}" ${f.required ? "required" : ""} placeholder="${escapeHtml(f.placeholder || "")}"
        class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm" />
    </div>`;
  }).join("");

  // Bind Golongan Tujuan -> Pangkat Tujuan
  const selGol = containerEl.querySelector("[data-gol-tujuan]");
  const inpPangkat = containerEl.querySelector("[data-pangkat-tujuan]");
  if (selGol && inpPangkat) {
    selGol.addEventListener("change", (e) => {
      const found = REF_GOLONGAN_PNS.find((g) => g.gol === e.target.value);
      inpPangkat.value = found ? found.pangkat : "";
    });
  }

  // Bind NIP Atasan hanya angka
  const inpNip = containerEl.querySelector("[data-nip-atasan]");
  if (inpNip) {
    inpNip.addEventListener("input", (e) => {
      e.target.value = e.target.value.replace(/\D/g, "").slice(0, 18);
    });
  }

  const unorAsal = (lockJadwal && activeDetailUsulan?.unor_induk)
    ? activeDetailUsulan.unor_induk
    : (user?.unor_induk || "");
  bindSmartMutasiFields(containerEl, unorAsal);

}

// 1. Render Kartu Layanan (Terfilter Profil + Status Pengembangan + Anti-Duplikasi & Konflik Silang)
function renderMenuLayanan(user) {
  const container = document.getElementById("grid-layanan");
  const eligible = DEFAULT_LAYANAN.filter(
    (l) => l.aktif && l.allowed_status.includes(user.status_kepegawaian) && l.allowed_jabatan.includes(user.jenis_jabatan)
  );

  if (eligible.length === 0) {
    container.innerHTML = `<div class="col-span-full p-6 bg-white rounded-2xl border text-center text-sm text-slate-500">Belum ada layanan yang tersedia untuk profil Anda saat ini.</div>`;
    return;
  }

  container.innerHTML = eligible.map((l) => {
    const isDev = l.status_dev === "dev";
    const konflikRes = !isDev ? cekKonflikUsulan(myUsulanList, l) : { konflik: false };
    const isDisabled = isDev || konflikRes.konflik;

    let subInfo = `<p class="text-xs text-slate-500 mt-0.5">Klik untuk membuat usulan baru</p>`;
    if (isDev) {
      subInfo = `<span class="inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-700">Dalam Tahap Pengembangan</span>`;
    } else if (konflikRes.konflik && konflikRes.samaLayanan) {
      subInfo = `<span class="inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-100 text-blue-700">Terdapat usulan yang belum selesai</span>`;
    } else if (konflikRes.konflik) {
      subInfo = `<span class="inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-100 text-rose-700">Tertahan: ${escapeHtml(konflikRes.usulan.nama_layanan)} masih berjalan</span>`;
    }

    return `
      <button type="button" data-kode-layanan="${l.kode}"
        class="text-left bg-white border rounded-2xl p-4 transition flex items-start gap-3.5 group ${
          isDisabled ? "border-slate-200 opacity-70 hover:opacity-90" : "border-slate-200 hover:border-indigo-400 hover:shadow-md"
        }">
        <div class="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition ${
          isDisabled ? "bg-slate-100 text-slate-400" : "bg-indigo-50 text-indigo-600 group-hover:bg-[#132F5B] group-hover:text-white"
        }">
          <i class="fa-solid ${l.ikon} text-lg"></i>
        </div>
        <div class="min-w-0">
          <h3 class="text-sm font-bold ${isDisabled ? "text-slate-600" : "text-slate-800 group-hover:text-[#132F5B]"}">${escapeHtml(l.nama)}</h3>
          ${subInfo}
        </div>
      </button>
    `;
  }).join("");

  container.querySelectorAll("[data-kode-layanan]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const layanan = DEFAULT_LAYANAN.find((x) => x.kode === btn.dataset.kodeLayanan);
      if (!layanan) return;

      if (layanan.status_dev === "dev") {
        return Swal.fire({
          title: layanan.nama,
          text: "Layanan ini sedang dalam tahap pengembangan dan akan segera diaktifkan.",
          icon: "info",
          confirmButtonText: "Mengerti",
          confirmButtonColor: "#132F5B"
        });
      }

      const konflikRes = cekKonflikUsulan(myUsulanList, layanan);
      if (konflikRes.konflik) {
        if (konflikRes.samaLayanan) {
          return Swal.fire({
            title: "Usulan Masih Berjalan",
            text: `Anda masih memiliki ${layanan.nama} yang belum selesai. Pantau atau perbaiki data melalui Riwayat Usulan Saya di bawah.`,
            icon: "info",
            confirmButtonText: "Mengerti",
            confirmButtonColor: "#132F5B"
          });
        }
        return Swal.fire({
          title: "Tidak Dapat Diajukan Bersamaan",
          html: `Anda masih memiliki <strong>${escapeHtml(konflikRes.usulan.nama_layanan)}</strong> yang sedang berjalan.<br><br>
            <span class="text-xs text-slate-600">${escapeHtml(layanan.nama)} tidak dapat diajukan bersamaan dengan ${escapeHtml(konflikRes.usulan.nama_layanan)}. Pengajuan baru dapat dilakukan setelah usulan sebelumnya berstatus <strong>Selesai – Terbit SK</strong> atau <strong>TMS – Ditunda/Batal</strong>.</span>`,
          icon: "warning",
          confirmButtonText: "Mengerti",
          confirmButtonColor: "#132F5B"
        });
      }

      // Cek masa pengusulan SEBELUM membuka modal (untuk semua layanan berjadwal)
      if (layanan.jadwal_doc) {
        setLoading(true);
        try {
          const { aktif } = await loadJadwalLayanan(layanan);
          if (aktif.length === 0) {
            return Swal.fire({
              title: "Belum Ada Jadwal Aktif",
              text: `Saat ini belum ada ${layanan.jadwal_label || "jadwal"} yang diaktifkan untuk ${layanan.nama}.`,
              icon: "info",
              confirmButtonText: "Mengerti",
              confirmButtonColor: "#132F5B"
            });
          }

          const batasLokalMap = layanan.pakai_batas_lokal && user.unor_induk
            ? await loadBatasLokalSkpd(user.unor_induk)
            : {};

          const hasilCek = aktif.map((item) => {
            const lokal = layanan.pakai_batas_lokal ? batasLokalMap[item.nama] : null;
            return {
              nama: formatLabelJadwal(item, Boolean(layanan.tampilkan_rentang_jadwal)),
              ...cekStatusBukaJadwal(item, lokal, layanan.jadwal_label || "jadwal")
            };
          });

          if (!hasilCek.some((h) => h.ok)) {
            const detailHtml = hasilCek
              .map((h) => `<li class="mb-1"><strong>${escapeHtml(h.nama)}:</strong> ${escapeHtml(h.pesan)}</li>`)
              .join("");
            return Swal.fire({
              title: "Masa Pengusulan Belum Dibuka / Telah Ditutup",
              html: `<ul class="text-left text-xs text-slate-600 list-disc pl-4 space-y-1">${detailHtml}</ul>`,
              icon: "warning",
              confirmButtonText: "Mengerti",
              confirmButtonColor: "#132F5B"
            });
          }
        } finally {
          setLoading(false);
        }
      }

      activeLayanan = layanan;
      openUsulanModal(user, activeLayanan);
    });
  });
}

// 2. Modal Buat Usulan (Snapshot -> Form Spesifik)
async function openUsulanModal(user, layanan) {
  wrapGridLayanan.classList.add("hidden");
  iconToggleLayanan.classList.remove("rotate-180");

  document.getElementById("modal-usulan-title").textContent = layanan.nama;
  document.getElementById("step-snapshot").classList.remove("hidden");
  document.getElementById("form-usulan-spesifik").classList.add("hidden");

  document.getElementById("snapshot-content").innerHTML = buildSnapshotHTML(user, user.nip, user.nama, user.status_kepegawaian);
  await renderDynamicFields(document.getElementById("dynamic-fields-box"), layanan);
  document.getElementById("modal-usulan").classList.remove("hidden");
}

document.getElementById("btn-close-usulan").addEventListener("click", () => document.getElementById("modal-usulan").classList.add("hidden"));
document.getElementById("btn-edit-profil-dulu").addEventListener("click", () => {
  document.getElementById("modal-usulan").classList.add("hidden");
  initProfilView(window.CURRENT_USER, false);
});
document.getElementById("btn-lanjut-form").addEventListener("click", () => {
  document.getElementById("step-snapshot").classList.add("hidden");
  document.getElementById("form-usulan-spesifik").classList.remove("hidden");
});

// 3. Submit Usulan & Buat Folder GAS
document.getElementById("form-usulan-spesifik").addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = window.CURRENT_USER;
  if (!user || !activeLayanan) return;

  const konflikRes = cekKonflikUsulan(myUsulanList, activeLayanan);
  if (konflikRes.konflik) {
    return Swal.fire("Tidak Dapat Mengirim", `Masih terdapat ${konflikRes.usulan.nama_layanan} yang belum selesai.`, "warning");
  }

  const dataSpesifik = Object.fromEntries(new FormData(e.target).entries());
  if (dataSpesifik.nip_atasan && !/^\d{16,18}$/.test(dataSpesifik.nip_atasan)) {
    return Swal.fire("NIP Atasan Tidak Valid", "Jika diisi, wajib 18 digit angka tanpa spasi.", "warning");
  }

  const jadwalField = activeLayanan.jadwal_field;
  const jadwalVal = jadwalField ? (dataSpesifik[jadwalField] || "") : "";

  if (activeLayanan.jadwal_doc && jadwalVal) {
    const { daftar } = await loadJadwalLayanan(activeLayanan);
    const item = daftar.find((x) => x.nama === jadwalVal);
    if (!item || !item.aktif) {
      return Swal.fire("Jadwal Tidak Aktif", `${activeLayanan.jadwal_label || "Jadwal"} yang dipilih sudah tidak aktif.`, "warning");
    }
    const batasLokalMap = activeLayanan.pakai_batas_lokal && user.unor_induk
      ? await loadBatasLokalSkpd(user.unor_induk)
      : {};
    const cek = cekStatusBukaJadwal(item, activeLayanan.pakai_batas_lokal ? batasLokalMap[jadwalVal] : null, activeLayanan.jadwal_label || "jadwal");
    if (!cek.ok) {
      return Swal.fire("Di Luar Masa Pengusulan", cek.pesan, "warning");
    }
  }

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
          kode_layanan: activeLayanan.kode,
          nama_layanan: activeLayanan.nama,
          nip: user.nip,
          nama: user.nama,
          unor_induk: user.unor_induk
        })
      });

      const json = await res.json();
      if (json.status !== "success") throw new Error(json.message || "Gagal membuat folder GDrive.");
      folderUrl = json.folderUrl;
    }

    await addDoc(collection(db, "usulan"), {
      kode_layanan: activeLayanan.kode,
      nama_layanan: activeLayanan.nama,
      tahun: tahunUsulan,
      uid_pengusul: user.uid,
      nip: user.nip,
      nama: user.nama,
      unor_induk: user.unor_induk,
      snapshot_profil: {
        jenis_unit_kerja: user.jenis_unit_kerja,
        nama_unit_kerja: user.nama_unit_kerja || "",
        unor_induk: user.unor_induk,
        golongan: user.golongan,
        pangkat: user.pangkat || "",
        tmt_golongan: user.tmt_golongan,
        tempat_lahir: user.tempat_lahir,
        tanggal_lahir: user.tanggal_lahir,
        jenis_jabatan: user.jenis_jabatan,
        nama_jabatan: user.nama_jabatan,
        jenjang_jf: user.jenjang_jf || "",
        tmt_jabatan: user.tmt_jabatan,
        no_wa: user.no_wa
      },
      data_spesifik: dataSpesifik,
      folder_gdrive_url: folderUrl,
      sk_url: "",
      status_skpd: "Menunggu",
      status_bkpsdm: "Belum Diproses",
      catatan_pengelola: "",
      catatan_verifikator: "",
      tanggapan_pengusul: "",
      created_at: serverTimestamp(),
      updated_at: serverTimestamp()
    });

    document.getElementById("modal-usulan").classList.add("hidden");
    await loadUsulanSaya(user);
    renderMenuLayanan(user);

    Swal.fire({
      title: "Usulan Terkirim!",
      html: `Data usulan berhasil dikirim. <strong>Segera unggah berkas persyaratan</strong> ke folder Google Drive Anda.`,
      icon: "success",
      showCancelButton: Boolean(folderUrl),
      reverseButtons: true,
      cancelButtonText: "Nanti Saja",
      cancelButtonColor: "#64748b",
      confirmButtonText: folderUrl ? "Buka Folder Berkas Sekarang" : "OK",
      confirmButtonColor: "#132F5B"
    }).then((r) => {
      if (r.isConfirmed && folderUrl) window.open(folderUrl, "_blank");
    });
  } catch (err) {
    console.error(err);
    Swal.fire("Gagal Mengirim", err.message, "error");
  } finally {
    setLoading(false);
  }
});

// 4. Muat Daftar Usulan Saya (Terbaru di Paling Atas)
async function loadUsulanSaya(user) {
  const listEl = document.getElementById("list-usulan-saya");
  const q = query(collection(db, "usulan"), where("nip", "==", user.nip));
  const snap = await getDocs(q);
  myUsulanList = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => {
      const ta = a.created_at?.toMillis ? a.created_at.toMillis() : 0;
      const tb = b.created_at?.toMillis ? b.created_at.toMillis() : 0;
      return tb - ta;
    });

  if (myUsulanList.length === 0) {
    listEl.innerHTML = `<p class="text-sm text-slate-500 text-center py-6">Belum ada usulan yang dibuat.</p>`;
    return;
  }

  listEl.innerHTML = myUsulanList.map((u) => {
    const layanan = DEFAULT_LAYANAN.find((l) => l.kode === u.kode_layanan);
    const ikon = layanan?.ikon || "fa-file-lines";
    const infoAjuan = getInfoAjuan(u);
    const jadwalTxt = getJadwalDisplay(u, layanan);

    return `
      <div class="p-4 rounded-xl border border-slate-200 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="flex items-stretch gap-3.5 min-w-0">
          <div class="w-14 sm:w-16 rounded-xl bg-indigo-50 border border-indigo-100 text-indigo-600 flex items-center justify-center shrink-0">
            <i class="fa-solid ${ikon} text-2xl"></i>
          </div>
          <div class="min-w-0 flex flex-col justify-center">
            <h4 class="text-sm font-bold text-slate-800 leading-snug">
              ${escapeHtml(u.nama_layanan)}${jadwalTxt ? ` <span class="text-slate-300 mx-1">•</span> <span class="text-xs font-medium text-slate-500">${escapeHtml(jadwalTxt)}</span>` : ""}
            </h4>
            <div class="flex flex-wrap gap-1.5 mt-1.5 text-[11px] font-semibold">
              <span class="px-2 py-0.5 rounded-full ${getStatusBadgeClass(u.status_skpd)}">SKPD: ${escapeHtml(u.status_skpd)}</span>
              <span class="px-2 py-0.5 rounded-full ${getStatusBadgeClass(u.status_bkpsdm)}">BKPSDM: ${escapeHtml(u.status_bkpsdm)}</span>
            </div>
            ${infoAjuan ? `<p class="text-[11px] text-slate-400 mt-1.5"><i class="fa-regular fa-calendar-plus mr-1"></i>${escapeHtml(infoAjuan)}</p>` : ""}
          </div>
        </div>

        <div class="flex flex-wrap gap-2 shrink-0">
          ${u.folder_gdrive_url ? `<a href="${u.folder_gdrive_url}" target="_blank" class="px-3 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-800 text-xs font-semibold"><i class="fa-brands fa-google-drive mr-1"></i>Folder Berkas</a>` : ""}
          ${u.status_bkpsdm === "Selesai – Terbit SK" && u.sk_url ? `<a href="${u.sk_url}" target="_blank" class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"><i class="fa-solid fa-download mr-1"></i>Unduh SK</a>` : ""}
          <button type="button" data-detail-id="${u.id}" class="px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold">Detail / Tanggapan</button>
        </div>
      </div>
    `;
  }).join("");

  listEl.querySelectorAll("[data-detail-id]").forEach((btn) => {
    btn.addEventListener("click", () => openDetailModal(btn.dataset.detailId));
  });
}

// 5. Modal Detail Lengkap (Catatan Terpisah, Tanggapan, Snapshot, & Edit)
function openDetailModal(id) {
  const u = myUsulanList.find((x) => x.id === id);
  if (!u) return;
  activeDetailUsulan = u;

  const editable = canEditUsulan(u);
  const layanan = DEFAULT_LAYANAN.find((l) => l.kode === u.kode_layanan);
  const jadwalTxt = getJadwalDisplay(u, layanan);

  document.getElementById("det-title").innerHTML =
    `<span class="text-white font-bold">${escapeHtml(u.nama_layanan)}</span>${jadwalTxt ? ` <span class="text-white/30 mx-1">•</span> <span class="text-sm font-medium text-amber-300">${escapeHtml(jadwalTxt)}</span>` : ""}`;
  const infoAjuan = getInfoAjuan(u);
  document.getElementById("det-status-badges").innerHTML = `
    <span class="px-2.5 py-0.5 rounded-full ${getStatusBadgeClass(u.status_skpd)}">SKPD: ${escapeHtml(u.status_skpd)}</span>
    <span class="px-2.5 py-0.5 rounded-full ${getStatusBadgeClass(u.status_bkpsdm)}">BKPSDM: ${escapeHtml(u.status_bkpsdm)}</span>
    ${infoAjuan ? `<p class="w-full text-[11px] text-slate-300 font-normal mt-1"><i class="fa-regular fa-calendar-plus mr-1"></i>${escapeHtml(infoAjuan)}</p>` : ""}
  `;

  document.getElementById("det-catatan-pengelola").textContent = u.catatan_pengelola || "Belum ada catatan.";
  document.getElementById("det-catatan-pengelola-time").textContent = u.catatan_pengelola ? formatWaktuID(u.catatan_pengelola_at, "Diperbarui: ") : "";
  document.getElementById("det-catatan-verifikator").textContent = u.catatan_verifikator || "Belum ada catatan.";
  document.getElementById("det-catatan-verifikator-time").textContent = u.catatan_verifikator ? formatWaktuID(u.catatan_verifikator_at, "Diperbarui: ") : "";
  document.getElementById("det-tanggapan").value = u.tanggapan_pengusul || "";

  document.getElementById("det-snapshot-box").innerHTML = buildSnapshotHTML(
    u.snapshot_profil || {}, u.nip, u.nama, window.CURRENT_USER?.status_kepegawaian
  );

  // Data Spesifik (Mode Baca)
  const dataSpec = u.data_spesifik || {};
  const viewBox = document.getElementById("det-data-view");
  if (layanan && layanan.fields.length > 0) {
    viewBox.innerHTML = layanan.fields
      .filter((f) => !(dataSpec.jenis_penempatan === "Tetap di Unit Kerja Asal" && ["unor_induk_tujuan", "jenis_unit_tujuan", "nama_unit_tujuan"].includes(f.id)))
      .map((f) => {
        const rawVal = dataSpec[f.id];
        const shownVal = f.type === "date" ? formatTanggalID(rawVal) : (rawVal || "-");
        const spanCls = f.id === "alasan_mutasi" ? "sm:col-span-2" : "";
        return `
          <div class="${spanCls}">
            <p class="text-[11px] text-slate-400 font-medium">${escapeHtml(f.label)}</p>
            <p class="font-semibold text-slate-800 mt-0.5 whitespace-pre-line">${escapeHtml(shownVal)}</p>
          </div>
        `;
      }).join("");
  } else {
    viewBox.innerHTML = `<p class="text-slate-400 col-span-full">Tidak ada data spesifik.</p>`;
  }

  document.getElementById("det-aksi-profil").classList.toggle("hidden", !editable);
  document.getElementById("btn-det-edit-data").classList.toggle("hidden", !editable || !layanan?.fields?.length);
  const lockInfoEl = document.getElementById("det-lock-info");
  lockInfoEl.classList.toggle("hidden", editable);
  if (!editable) {
    const lockReason = u.masuk_tpk
      ? "Data usulan dikunci karena sudah masuk tahap Sidang TPK (BAP)."
      : (u.status_skpd === "TMS – Ditunda/Batal" || u.status_bkpsdm === "TMS – Ditunda/Batal")
        ? "Data usulan dikunci karena berstatus TMS – Ditunda/Batal."
        : "Data usulan sudah dikunci karena telah diproses/ACC oleh BKPSDM.";
    lockInfoEl.innerHTML = `<i class="fa-solid fa-lock mr-1"></i>${lockReason}`;
  }

  document.getElementById("det-data-view").classList.remove("hidden");
  document.getElementById("det-data-edit-form").classList.add("hidden");

  document.getElementById("modal-detail-usulan").classList.remove("hidden");
}

document.getElementById("btn-close-detail").addEventListener("click", () => {
  document.getElementById("modal-detail-usulan").classList.add("hidden");
});

document.getElementById("btn-simpan-tanggapan").addEventListener("click", async () => {
  if (!activeDetailUsulan) return;
  const tanggapan = document.getElementById("det-tanggapan").value.trim();
  setLoading(true);
  try {
    await updateDoc(doc(db, "usulan", activeDetailUsulan.id), {
      tanggapan_pengusul: tanggapan,
      tanggapan_pengusul_at: serverTimestamp(),
      updated_at: serverTimestamp()
    });
    await loadUsulanSaya(window.CURRENT_USER);
    activeDetailUsulan = myUsulanList.find((x) => x.id === activeDetailUsulan.id);
    Swal.fire("Tersimpan", "Tanggapan Anda berhasil disimpan.", "success");
  } finally {
    setLoading(false);
  }
});

document.getElementById("btn-det-edit-profil").addEventListener("click", () => {
  document.getElementById("modal-detail-usulan").classList.add("hidden");
  initProfilView(window.CURRENT_USER, false);
});

document.getElementById("btn-det-sync-profil").addEventListener("click", async () => {
  if (!activeDetailUsulan || !window.CURRENT_USER) return;
  const u = window.CURRENT_USER;
  const res = await Swal.fire({
    title: "Sinkronkan Profil Terbaru?",
    text: "Data snapshot pada usulan ini akan diperbarui mengikuti data Profil Anda saat ini.",
    icon: "question",
    showCancelButton: true,
    reverseButtons: true,
    cancelButtonText: "Batal",
    cancelButtonColor: "#64748b",
    confirmButtonText: "Ya, Sinkronkan",
    confirmButtonColor: "#132F5B"
  });
  if (!res.isConfirmed) return;

  setLoading(true);
  try {
    await updateDoc(doc(db, "usulan", activeDetailUsulan.id), {
      nama: u.nama,
      unor_induk: u.unor_induk,
      snapshot_profil: {
        jenis_unit_kerja: u.jenis_unit_kerja,
        nama_unit_kerja: u.nama_unit_kerja || "",
        unor_induk: u.unor_induk,
        golongan: u.golongan,
        pangkat: u.pangkat || "",
        tmt_golongan: u.tmt_golongan,
        tempat_lahir: u.tempat_lahir,
        tanggal_lahir: u.tanggal_lahir,
        jenis_jabatan: u.jenis_jabatan,
        nama_jabatan: u.nama_jabatan,
        jenjang_jf: u.jenjang_jf || "",
        tmt_jabatan: u.tmt_jabatan,
        no_wa: u.no_wa
      },
      updated_at: serverTimestamp()
    });
    await loadUsulanSaya(u);
    openDetailModal(activeDetailUsulan.id);
    Swal.fire("Berhasil", "Snapshot profil pada usulan telah diperbarui.", "success");
  } finally {
    setLoading(false);
  }
});

document.getElementById("btn-det-edit-data").addEventListener("click", async () => {
  if (!activeDetailUsulan) return;
  const layanan = DEFAULT_LAYANAN.find((l) => l.kode === activeDetailUsulan.kode_layanan);
  if (!layanan) return;

  await renderDynamicFields(document.getElementById("det-edit-fields-box"), layanan, activeDetailUsulan.data_spesifik || {}, { lockJadwal: true });
  document.getElementById("det-data-view").classList.add("hidden");
  document.getElementById("det-data-edit-form").classList.remove("hidden");
});

document.getElementById("btn-batal-edit-data").addEventListener("click", () => {
  document.getElementById("det-data-edit-form").classList.add("hidden");
  document.getElementById("det-data-view").classList.remove("hidden");
});

document.getElementById("det-data-edit-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activeDetailUsulan || !canEditUsulan(activeDetailUsulan)) return;

  const layanan = DEFAULT_LAYANAN.find((l) => l.kode === activeDetailUsulan.kode_layanan);
  const dataSpesifik = Object.fromEntries(new FormData(e.target).entries());
  if (layanan?.jadwal_field && activeDetailUsulan.data_spesifik?.[layanan.jadwal_field]) {
    dataSpesifik[layanan.jadwal_field] = activeDetailUsulan.data_spesifik[layanan.jadwal_field];
  }

  if (dataSpesifik.nip_atasan && !/^\d{16,18}$/.test(dataSpesifik.nip_atasan)) {
    return Swal.fire("NIP Atasan Tidak Valid", "Jika diisi, wajib 18 digit angka tanpa spasi.", "warning");
  }

  setLoading(true);
  try {
    await updateDoc(doc(db, "usulan", activeDetailUsulan.id), {
      data_spesifik: dataSpesifik,
      updated_at: serverTimestamp()
    });
    await loadUsulanSaya(window.CURRENT_USER);
    openDetailModal(activeDetailUsulan.id);
    Swal.fire("Tersimpan", "Data usulan berhasil diperbarui.", "success");
  } finally {
    setLoading(false);
  }
});

// Toggle Akordion Buat Usulan Baru
const btnToggleLayanan = document.getElementById("btn-toggle-layanan");
const wrapGridLayanan = document.getElementById("wrap-grid-layanan");
const iconToggleLayanan = document.getElementById("icon-toggle-layanan");

btnToggleLayanan.addEventListener("click", () => {
  const isHidden = wrapGridLayanan.classList.toggle("hidden");
  iconToggleLayanan.classList.toggle("rotate-180", !isHidden);
});