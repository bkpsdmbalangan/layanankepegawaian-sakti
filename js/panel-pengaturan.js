import { auth, db, EMAIL_DOMAIN } from "./firebase-config.js";
import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, createUserWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, query, where, getDocs, getDoc, doc, updateDoc, setDoc, writeBatch, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { GAS_GDRIVE_URL, getLayananByKode, getReadyLayanan } from "./layanan-forms.js";
import { REF_GOLONGAN_PNS } from "./referensi-statis.js";
import { parseNominatifSiasnExcel, simpanRekapSkLabPerUnor } from "./lab-rekap-sk.js";
import { setLoading, escapeHtml, formatTglSingkat } from "./ui-utils.js";
import {
  getJadwalDocId, loadJadwalLayanan, clearJadwalCache, isKoordinatorLayananUser
} from "./jadwal-helper.js";
import { clearAnggotaTpkCache } from "./tpk-helper.js";

let callbacks = {
  onJadwalSaved: null,
  onUnorSaved: null
};

export function setPengaturanCallbacks(cbs = {}) {
  callbacks = { ...callbacks, ...cbs };
}

function getActorTag() {
  const email = auth.currentUser?.email || "";
  if (email.includes("@")) return email.split("@")[0];
  return (window.CURRENT_USER?.nama || "admin").split(" ")[0].toLowerCase();
}

// ================= MASTER UNOR (DIPAKAI DI PENGATURAN) =================
let unorMasterList = [];
let unorShortMap = {};
let unorArrayField = "items";

function getUnorPendek(namaLengkap = "") {
  return unorShortMap[namaLengkap] || namaLengkap || "-";
}

async function loadUnorMaster(forceReload = false) {
  if (!forceReload && unorMasterList.length > 0) return;
  try {
    const snap = await getDoc(doc(db, "ref_master", "unor_induk"));
    if (snap.exists()) {
      const data = snap.data();
      const arrKey = Object.keys(data).find((k) => Array.isArray(data[k]));
      if (arrKey) {
        unorArrayField = arrKey;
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

// ================= ENTRY POINT: PENGATURAN KHUSUS LAYANAN & SISTEM =================
let activeJadwalKode = "kp";
let activeJadwalList = [];

export async function openPengaturanKhususLayanan(userData, kodeLayanan) {
  const isSuperAdmin = userData?.role === "superadmin";
  const showKpTools = isSuperAdmin && kodeLayanan === "kp";

  document.querySelectorAll("#adm-sub-khusus [data-kp-superadmin-only]").forEach((el) => {
    el.classList.toggle("hidden", !showKpTools);
  });

  await loadAndRenderJadwalEditor(kodeLayanan);

  if (showKpTools) {
    await loadUnorMaster();
    await populateKpDropdownsSuperAdmin();
  }
}

export async function openPengaturanSistem() {
  await loadUnorMaster();
  renderPengaturanSkpd();
  loadAdminUsers();
}

// ================= 1. PENGATURAN JADWAL MULTI-LAYANAN =================
async function loadAndRenderJadwalEditor(kodeLayanan) {
  activeJadwalKode = kodeLayanan;
  const layanan = getLayananByKode(kodeLayanan);
  const label = layanan.jadwal_label || "Jadwal";

  const judulEl = document.getElementById("set-jadwal-judul");
  if (judulEl) judulEl.textContent = `Pengaturan ${label} & Batas Waktu Global (WITA)`;
  const descEl = document.getElementById("set-jadwal-desc");
  if (descEl) descEl.textContent = `${label} ${layanan.nama} yang dicentang aktif akan otomatis tampil sebagai pilihan bagi Pengusul, Pengelola, dan Verifikator.`;
  const btnAdd = document.getElementById("btn-tambah-periode-row");
  if (btnAdd) btnAdd.innerHTML = `<i class="fa-solid fa-plus mr-1"></i>Tambah ${escapeHtml(label)}`;

  setLoading(true);
  try {
    const { daftar } = await loadJadwalLayanan(layanan, true);
    activeJadwalList = daftar.map((x) => ({ ...x }));
    renderPengaturanJadwal();
  } finally {
    setLoading(false);
  }
}

function renderPengaturanJadwal() {
  const container = document.getElementById("list-pengaturan-periode");
  if (!container) return;

  const layanan = getLayananByKode(activeJadwalKode);
  const label = layanan.jadwal_label || "Jadwal";
  const placeholder = layanan.jadwal_placeholder || "Cth: Kelompok I 2027";

  if (activeJadwalList.length === 0) {
    container.innerHTML = `<p class="text-xs text-slate-400 text-center py-6 border border-dashed border-slate-200 rounded-xl">Belum ada ${escapeHtml(label)} untuk ${escapeHtml(layanan.nama)}. Klik <strong>Tambah ${escapeHtml(label)}</strong> di atas.</p>`;
    return;
  }

  container.innerHTML = activeJadwalList.map((p, idx) => `
    <div data-periode-row="${idx}" class="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end text-xs">
      <div class="sm:col-span-4">
        <label class="block font-semibold text-slate-600 mb-1">Nama ${escapeHtml(label)}</label>
        <input type="text" data-p-nama value="${escapeHtml(p.nama || "")}" placeholder="${escapeHtml(placeholder)}"
          class="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold" />
      </div>
      <div class="sm:col-span-3">
        <label class="block font-semibold text-slate-600 mb-1">Mulai Global (WITA)</label>
        <input type="datetime-local" data-p-mulai value="${escapeHtml(p.mulai_wita || "")}"
          class="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white" />
      </div>
      <div class="sm:col-span-3">
        <label class="block font-semibold text-slate-600 mb-1">Tutup Global (WITA)</label>
        <input type="datetime-local" data-p-selesai value="${escapeHtml(p.selesai_wita || "")}"
          class="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white" />
      </div>
      <div class="sm:col-span-2 flex items-center justify-between gap-2 pb-1">
        <label class="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
          <input type="checkbox" data-p-aktif ${p.aktif ? "checked" : ""} class="w-4 h-4 accent-[#132F5B]" />
          Aktif
        </label>
        <button type="button" data-p-del="${idx}" title="Hapus Baris"
          class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition">
          <i class="fa-solid fa-trash-can"></i>
        </button>
      </div>
    </div>
  `).join("");

  container.querySelectorAll("[data-p-del]").forEach((btn) => {
    btn.addEventListener("click", () => {
      syncJadwalFromDom();
      activeJadwalList.splice(Number(btn.dataset.pDel), 1);
      renderPengaturanJadwal();
    });
  });
}

function syncJadwalFromDom() {
  const rows = document.querySelectorAll("[data-periode-row]");
  activeJadwalList = Array.from(rows).map((row) => ({
    nama: row.querySelector("[data-p-nama]").value.trim(),
    mulai_wita: row.querySelector("[data-p-mulai]").value,
    selesai_wita: row.querySelector("[data-p-selesai]").value,
    aktif: row.querySelector("[data-p-aktif]").checked
  })).filter((p) => p.nama);
}

document.getElementById("btn-tambah-periode-row")?.addEventListener("click", () => {
  syncJadwalFromDom();
  activeJadwalList.push({ nama: "", aktif: true, mulai_wita: "", selesai_wita: "" });
  renderPengaturanJadwal();
});

document.getElementById("btn-simpan-pengaturan-periode")?.addEventListener("click", async () => {
  syncJadwalFromDom();
  const layanan = getLayananByKode(activeJadwalKode);
  const label = layanan.jadwal_label || "jadwal";

  if (activeJadwalList.length === 0) return Swal.fire("Kosong", `Minimal harus ada 1 ${label}.`, "warning");
  if (!activeJadwalList.some((p) => p.aktif)) return Swal.fire("Belum Ada yang Aktif", `Centang minimal 1 ${label} aktif.`, "warning");

  const docId = getJadwalDocId(layanan);
  setLoading(true);
  try {
    await setDoc(doc(db, "settings", docId), {
      kode_layanan: layanan.kode,
      daftar: activeJadwalList,
      updated_by: getActorTag(),
      updated_at: serverTimestamp()
    }, { merge: true });

    clearJadwalCache(docId);
    if (layanan.kode === "kp" && window.CURRENT_USER?.role === "superadmin") {
      await populateKpDropdownsSuperAdmin();
    }
    if (typeof callbacks.onJadwalSaved === "function") {
      await callbacks.onJadwalSaved(layanan.kode);
    }
    Swal.fire("Tersimpan", `Pengaturan ${label} & batas waktu global untuk ${layanan.nama} berhasil diperbarui.`, "success");
  } catch (err) {
    console.error(err);
    Swal.fire("Gagal Menyimpan", err.message, "error");
  } finally {
    setLoading(false);
  }
});

// ================= 2. PECAH REKAP SK NOMINATIF SIASN (SUPER ADMIN) =================
let parsedSkMap = null;

async function populateKpDropdownsSuperAdmin() {
  const { aktif, daftar } = await loadJadwalLayanan(getLayananByKode("kp"), true);
  const list = (aktif.length > 0 ? aktif : daftar).map((x) => x.nama);

  ["sk-adm-periode", "upd-gol-periode"].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    const prev = el.value;
    if (list.length === 0) {
      el.innerHTML = `<option value="">-- Belum ada periode aktif --</option>`;
      return;
    }
    el.innerHTML = list.map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join("");
    if (prev && list.includes(prev)) el.value = prev;
  });

  const selUpdSatGol = document.getElementById("upd-sat-gol");
  if (selUpdSatGol && selUpdSatGol.options.length === 0) {
    selUpdSatGol.innerHTML = `<option value="">-- Pilih Golongan --</option>` +
      REF_GOLONGAN_PNS.map((g) => `<option value="${g.gol}">${g.gol}</option>`).join("");
  }
}

document.getElementById("sk-adm-file")?.addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  setLoading(true);
  try {
    const res = await parseNominatifSiasnExcel(file);
    parsedSkMap = res.mapByUnor;
    document.getElementById("sk-adm-summary").textContent =
      `Terbaca ${res.totalValid} data pegawai valid dalam ${parsedSkMap.size} UNIT ORGANISASI INDUK.`;
    document.getElementById("sk-adm-unit-list").innerHTML = Array.from(parsedSkMap.entries())
      .map(([unor, list]) => `<div class="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 flex justify-between gap-2"><span class="truncate">${escapeHtml(unor)}</span><strong>${list.length}</strong></div>`)
      .join("");
    document.getElementById("sk-adm-preview").classList.remove("hidden");
    document.getElementById("btn-sk-adm-proses").disabled = res.totalValid === 0;
  } catch (err) {
    Swal.fire("Gagal Membaca Excel", err.message, "error");
  } finally {
    setLoading(false);
  }
});

document.getElementById("btn-sk-adm-proses")?.addEventListener("click", async () => {
  if (!parsedSkMap) return;
  const periode = document.getElementById("sk-adm-periode")?.value;
  if (!periode) {
    return Swal.fire("Periode Belum Diatur", "Tetapkan dan aktifkan minimal satu periode KP terlebih dahulu.", "warning");
  }

  setLoading(true);
  try {
    await simpanRekapSkLabPerUnor({
      periode,
      mapByUnor: parsedSkMap,
      actor: getActorTag()
    });
    Swal.fire("Berhasil", `Rekap SK periode "${periode}" berhasil dipecah & disimpan per Unit Organisasi Induk.`, "success");
  } catch (err) {
    Swal.fire("Gagal Menyimpan", err.message, "error");
  } finally {
    setLoading(false);
  }
});

// ================= 3. UPDATE GOLONGAN, PANGKAT, & TMT PASCA SK (SUPER ADMIN) =================
let updMassalList = [];
let updSatuanTarget = null;

function normalizeTmtToIso(raw = "") {
  const s = String(raw || "").trim();
  if (!s) return "";
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  const dmyMatch = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
  if (dmyMatch) return `${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}`;
  return "";
}

function resolvePangkatResmi(gol = "", fallbackPangkat = "") {
  const found = REF_GOLONGAN_PNS.find((g) => g.gol === String(gol).trim());
  return found ? found.pangkat : String(fallbackPangkat || "").trim();
}

document.getElementById("btn-upd-tab-massal")?.addEventListener("click", () => {
  document.getElementById("btn-upd-tab-massal").className = "px-3.5 py-2 rounded-xl bg-[#132F5B] text-white font-bold transition";
  document.getElementById("btn-upd-tab-satuan").className = "px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold transition";
  document.getElementById("panel-upd-massal").classList.remove("hidden");
  document.getElementById("panel-upd-satuan").classList.add("hidden");
});

document.getElementById("btn-upd-tab-satuan")?.addEventListener("click", () => {
  document.getElementById("btn-upd-tab-satuan").className = "px-3.5 py-2 rounded-xl bg-[#132F5B] text-white font-bold transition";
  document.getElementById("btn-upd-tab-massal").className = "px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold transition";
  document.getElementById("panel-upd-satuan").classList.remove("hidden");
  document.getElementById("panel-upd-massal").classList.add("hidden");
});

document.getElementById("btn-upd-muat-sk")?.addEventListener("click", async () => {
  const periode = document.getElementById("upd-gol-periode")?.value;
  if (!periode) return Swal.fire("Periode Kosong", "Pilih periode KP terlebih dahulu.", "warning");

  setLoading(true);
  try {
    const q = query(collection(db, "rekap_sk_kp"), where("periode", "==", periode));
    const snap = await getDocs(q);

    updMassalList = [];
    snap.docs.forEach((d) => {
      const data = d.data();
      const unor = data.unit_organisasi_induk || data.unor_induk || "-";
      const rows = Array.isArray(data.rows) ? data.rows : [];
      rows.forEach((r) => {
        const nip = String(r["NIP"] || "").replace(/\D/g, "").trim();
        const golBaru = String(r["PANGKAT BARU - GOL"] || "").trim();
        const pangkatBaru = resolvePangkatResmi(golBaru, r["PANGKAT BARU - PANGKAT"]);
        const tmtBaru = normalizeTmtToIso(r["PANGKAT BARU - TMT"]);
        if (nip.length === 18 && golBaru) {
          updMassalList.push({
            nip,
            nama: r["NAMA"] || "-",
            unor,
            golongan: golBaru,
            pangkat: pangkatBaru,
            tmt_golongan: tmtBaru
          });
        }
      });
    });

    const box = document.getElementById("upd-massal-box");
    if (updMassalList.length === 0) {
      box.classList.add("hidden");
      return Swal.fire("Data Kosong", `Belum ada data Rekap SK Terbit untuk periode "${periode}".`, "info");
    }

    const tbody = document.getElementById("tbody-upd-massal");
    tbody.innerHTML = updMassalList.map((item, idx) => `
      <tr class="hover:bg-slate-50">
        <td class="px-3 py-2 text-center">
          <input type="checkbox" data-upd-idx="${idx}" checked class="w-4 h-4 accent-[#132F5B] upd-row-chk" />
        </td>
        <td class="px-3 py-2">
          <p class="font-bold text-slate-800">${escapeHtml(item.nama)}</p>
          <p class="text-[11px] font-mono text-slate-500">${escapeHtml(item.nip)}</p>
        </td>
        <td class="px-3 py-2 text-slate-700">${escapeHtml(getUnorPendek(item.unor))}</td>
        <td class="px-3 py-2 font-semibold text-[#132F5B]">${escapeHtml(item.golongan)} <span class="font-normal text-slate-500">(${escapeHtml(item.pangkat)})</span></td>
        <td class="px-3 py-2 font-mono text-slate-700">${escapeHtml(formatTglSingkat(item.tmt_golongan) || "-")}</td>
      </tr>
    `).join("");

    document.getElementById("upd-total-count").textContent = updMassalList.length;
    document.getElementById("upd-selected-count").textContent = updMassalList.length;
    document.getElementById("upd-check-all").checked = true;
    box.classList.remove("hidden");

    tbody.querySelectorAll(".upd-row-chk").forEach((chk) => {
      chk.addEventListener("change", () => {
        const checkedCnt = tbody.querySelectorAll(".upd-row-chk:checked").length;
        document.getElementById("upd-selected-count").textContent = checkedCnt;
        document.getElementById("upd-check-all").checked = checkedCnt === updMassalList.length;
      });
    });
  } catch (err) {
    Swal.fire("Gagal Memuat", err.message, "error");
  } finally {
    setLoading(false);
  }
});

document.getElementById("upd-check-all")?.addEventListener("change", (e) => {
  const chks = document.querySelectorAll(".upd-row-chk");
  chks.forEach((c) => { c.checked = e.target.checked; });
  document.getElementById("upd-selected-count").textContent = e.target.checked ? chks.length : 0;
});

document.getElementById("btn-upd-eksekusi-massal")?.addEventListener("click", async () => {
  const selected = [];
  document.querySelectorAll(".upd-row-chk:checked").forEach((chk) => {
    const item = updMassalList[Number(chk.dataset.updIdx)];
    if (item) selected.push(item);
  });

  if (selected.length === 0) {
    return Swal.fire("Belum Dipilih", "Centang minimal 1 pegawai yang akan diperbarui profilnya.", "warning");
  }

  const ok = await Swal.fire({
    title: `Update ${selected.length} Profil Pegawai?`,
    text: "Golongan, Pangkat, dan TMT Golongan pada profil_titipan dan akun users (jika sudah terdaftar) akan diperbarui.",
    icon: "question",
    showCancelButton: true,
    reverseButtons: true,
    cancelButtonText: "Batal",
    confirmButtonText: "Ya, Update Sekaligus",
    confirmButtonColor: "#059669"
  });
  if (!ok.isConfirmed) return;

  setLoading(true);
  try {
    const nipToUid = {};
    const allNips = selected.map((x) => x.nip);
    for (let i = 0; i < allNips.length; i += 30) {
      const chunkNips = allNips.slice(i, i + 30);
      const uSnap = await getDocs(query(collection(db, "users"), where("nip", "in", chunkNips)));
      uSnap.docs.forEach((d) => {
        const uNip = d.data().nip;
        if (uNip) nipToUid[uNip] = d.id;
      });
    }

    let updatedUsers = 0;
    for (let i = 0; i < selected.length; i += 200) {
      const chunk = selected.slice(i, i + 200);
      const batch = writeBatch(db);

      chunk.forEach((item) => {
        const patch = {
          golongan: item.golongan,
          pangkat: item.pangkat,
          tmt_golongan: item.tmt_golongan,
          updated_at: serverTimestamp()
        };

        batch.set(doc(db, "profil_titipan", item.nip), {
          ...patch,
          nip: item.nip,
          nama: item.nama
        }, { merge: true });

        const uid = nipToUid[item.nip];
        if (uid) {
          batch.update(doc(db, "users", uid), patch);
          updatedUsers++;
        }
      });

      await batch.commit();
    }

    Swal.fire(
      "Pembaruan Selesai!",
      `${selected.length} data profil_titipan dan ${updatedUsers} akun pengguna aktif (users) berhasil diperbarui ke golongan & TMT baru.`,
      "success"
    );
  } catch (err) {
    Swal.fire("Gagal Update Massal", err.message, "error");
  } finally {
    setLoading(false);
  }
});

document.getElementById("upd-sat-nip")?.addEventListener("input", (e) => {
  e.target.value = e.target.value.replace(/\D/g, "").slice(0, 18);
});

document.getElementById("upd-sat-gol")?.addEventListener("change", (e) => {
  document.getElementById("upd-sat-pangkat").value = resolvePangkatResmi(e.target.value);
});

document.getElementById("btn-upd-sat-cek")?.addEventListener("click", async () => {
  const nip = (document.getElementById("upd-sat-nip")?.value || "").trim();
  if (!/^\d{18}$/.test(nip)) {
    return Swal.fire("NIP Tidak Valid", "NIP wajib 18 digit angka.", "warning");
  }

  updSatuanTarget = null;
  document.getElementById("upd-sat-info").classList.add("hidden");
  document.getElementById("upd-sat-form-fields").classList.add("hidden");

  setLoading(true);
  try {
    let uid = null;
    let profil = null;

    const uSnap = await getDocs(query(collection(db, "users"), where("nip", "==", nip)));
    if (!uSnap.empty) {
      uid = uSnap.docs[0].id;
      profil = uSnap.docs[0].data();
    } else {
      const tSnap = await getDoc(doc(db, "profil_titipan", nip));
      if (tSnap.exists()) profil = tSnap.data();
    }

    if (!profil) {
      const rSnap = await getDoc(doc(db, "ref_pegawai", nip));
      if (!rSnap.exists()) {
        return Swal.fire("NIP Tidak Ditemukan", "NIP tidak ditemukan di users, profil_titipan, maupun ref_pegawai.", "error");
      }
      profil = rSnap.data();
    }

    updSatuanTarget = { nip, uid, nama: profil.nama || "-" };
    document.getElementById("upd-sat-nama").textContent = updSatuanTarget.nama;
    document.getElementById("upd-sat-lama").textContent =
      `${profil.golongan || "-"} ${profil.pangkat ? `(${profil.pangkat})` : ""} • TMT ${formatTglSingkat(profil.tmt_golongan) || "-"}`;
    document.getElementById("upd-sat-akun").textContent = uid ? "Sudah Terdaftar (users + profil_titipan)" : "Belum Mendaftar (profil_titipan saja)";

    document.getElementById("upd-sat-gol").value = profil.golongan || "";
    document.getElementById("upd-sat-pangkat").value = resolvePangkatResmi(profil.golongan, profil.pangkat);
    document.getElementById("upd-sat-tmt").value = profil.tmt_golongan || "";

    document.getElementById("upd-sat-info").classList.remove("hidden");
    document.getElementById("upd-sat-form-fields").classList.remove("hidden");
  } catch (err) {
    Swal.fire("Gagal Cek NIP", err.message, "error");
  } finally {
    setLoading(false);
  }
});

document.getElementById("panel-upd-satuan")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!updSatuanTarget) return;

  const golongan = document.getElementById("upd-sat-gol").value;
  const pangkat = document.getElementById("upd-sat-pangkat").value;
  const tmtGol = document.getElementById("upd-sat-tmt").value;

  setLoading(true);
  try {
    const patch = {
      golongan,
      pangkat,
      tmt_golongan: tmtGol,
      updated_at: serverTimestamp()
    };

    await setDoc(doc(db, "profil_titipan", updSatuanTarget.nip), {
      ...patch,
      nip: updSatuanTarget.nip,
      nama: updSatuanTarget.nama
    }, { merge: true });

    if (updSatuanTarget.uid) {
      await updateDoc(doc(db, "users", updSatuanTarget.uid), patch);
    }

    Swal.fire("Berhasil!", `Profil ${updSatuanTarget.nama} berhasil diperbarui ke ${golongan} (${pangkat}) TMT ${formatTglSingkat(tmtGol)}.`, "success");
  } catch (err) {
    Swal.fire("Gagal Menyimpan", err.message, "error");
  } finally {
    setLoading(false);
  }
});

// ================= 4. MASTER SKPD & SINGKATAN (SUPER ADMIN) =================
function renderPengaturanSkpd() {
  const container = document.getElementById("list-pengaturan-skpd");
  if (!container) return;

  if (unorMasterList.length === 0) {
    container.innerHTML = `<p class="text-xs text-slate-400 py-4 text-center">Belum ada data SKPD di ref_master/unor_induk.</p>`;
    return;
  }

  container.innerHTML = unorMasterList.map((nama, idx) => `
    <div data-skpd-row="${idx}" class="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 text-xs">
      <div class="sm:col-span-7">
        <input type="text" data-skpd-nama value="${escapeHtml(nama)}" placeholder="Nama Lengkap SKPD / Unor Induk"
          class="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-medium text-slate-800" />
      </div>
      <div class="sm:col-span-3">
        <input type="text" data-skpd-singkat value="${escapeHtml(unorShortMap[nama] || "")}" placeholder="Singkatan (cth: DISDIKBUD)"
          class="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-bold uppercase text-[#132F5B]" />
      </div>
      <div class="sm:col-span-2 flex items-center justify-end gap-1">
        <button type="button" data-skpd-up="${idx}" title="Geser ke Atas" ${idx === 0 ? "disabled" : ""}
          class="p-1.5 rounded-lg text-slate-500 hover:text-[#132F5B] hover:bg-slate-200/70 disabled:opacity-30 disabled:pointer-events-none transition">
          <i class="fa-solid fa-arrow-up"></i>
        </button>
        <button type="button" data-skpd-down="${idx}" title="Geser ke Bawah" ${idx === unorMasterList.length - 1 ? "disabled" : ""}
          class="p-1.5 rounded-lg text-slate-500 hover:text-[#132F5B] hover:bg-slate-200/70 disabled:opacity-30 disabled:pointer-events-none transition">
          <i class="fa-solid fa-arrow-down"></i>
        </button>
        <button type="button" data-skpd-del="${idx}" title="Hapus SKPD"
          class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition">
          <i class="fa-solid fa-trash-can"></i>
        </button>
      </div>
    </div>
  `).join("");

  container.querySelectorAll("[data-skpd-up]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const i = Number(btn.dataset.skpdUp);
      if (i <= 0) return;
      syncSkpdFromDom();
      [unorMasterList[i - 1], unorMasterList[i]] = [unorMasterList[i], unorMasterList[i - 1]];
      renderPengaturanSkpd();
    });
  });

  container.querySelectorAll("[data-skpd-down]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const i = Number(btn.dataset.skpdDown);
      if (i >= unorMasterList.length - 1) return;
      syncSkpdFromDom();
      [unorMasterList[i], unorMasterList[i + 1]] = [unorMasterList[i + 1], unorMasterList[i]];
      renderPengaturanSkpd();
    });
  });

  container.querySelectorAll("[data-skpd-del]").forEach((btn) => {
    btn.addEventListener("click", () => {
      syncSkpdFromDom();
      unorMasterList.splice(Number(btn.dataset.skpdDel), 1);
      renderPengaturanSkpd();
    });
  });
}

function syncSkpdFromDom() {
  const rows = document.querySelectorAll("[data-skpd-row]");
  const newList = [];
  const newMap = {};
  rows.forEach((row) => {
    const nama = row.querySelector("[data-skpd-nama]").value.trim();
    const singkat = row.querySelector("[data-skpd-singkat]").value.trim().toUpperCase();
    if (nama) {
      newList.push(nama);
      if (singkat) newMap[nama] = singkat;
    }
  });
  unorMasterList = newList;
  unorShortMap = newMap;
}

document.getElementById("btn-tambah-skpd-row")?.addEventListener("click", () => {
  syncSkpdFromDom();
  unorMasterList.push("");
  renderPengaturanSkpd();
  const box = document.getElementById("list-pengaturan-skpd");
  box.scrollTop = box.scrollHeight;
});

document.getElementById("btn-simpan-pengaturan-skpd")?.addEventListener("click", async () => {
  syncSkpdFromDom();
  if (unorMasterList.length === 0) return Swal.fire("Kosong", "Minimal harus ada 1 SKPD.", "warning");

  setLoading(true);
  try {
    await setDoc(doc(db, "ref_master", "unor_induk"), {
      [unorArrayField]: unorMasterList,
      singkatan_map: unorShortMap,
      updated_by: getActorTag(),
      updated_at: serverTimestamp()
    }, { merge: true });

    localStorage.removeItem("ref_master_unor_induk");

    await loadUnorMaster(true);
    if (typeof callbacks.onUnorSaved === "function") {
      await callbacks.onUnorSaved();
    }
    Swal.fire("Tersimpan", "Master SKPD dan singkatan berhasil diperbarui.", "success");
  } finally {
    setLoading(false);
  }
});

// ================= 5. MANAJEMEN AKUN ADMIN + KEWENANGAN VERIFIKATOR (SUPER ADMIN) =================
let adminUsersList = [];

function getRoleBadge(role) {
  const map = {
    superadmin: "bg-purple-100 text-purple-800",
    verifikator: "bg-indigo-100 text-indigo-800",
    pemantau: "bg-amber-100 text-amber-800",
    tpk: "bg-teal-100 text-teal-800",
    pengelola: "bg-blue-100 text-blue-800"
  };
  return map[role] || "bg-slate-100 text-slate-700";
}

function buildVerifikatorAksesHTML(currentAkses = [], currentKoor = []) {
  const ready = getReadyLayanan();
  return ready.map((l) => {
    const level = currentKoor.includes(l.kode)
      ? "koordinator"
      : currentAkses.includes(l.kode)
        ? "verifikator"
        : "pemantau";

    return `
      <div class="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
        <label class="block text-[11px] font-bold text-slate-700">${escapeHtml(l.nama_singkat || l.nama)}</label>
        <select data-akses-kode="${l.kode}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs">
          <option value="pemantau" ${level === "pemantau" ? "selected" : ""}>Pemantau (Baca Saja)</option>
          <option value="verifikator" ${level === "verifikator" ? "selected" : ""}>Verifikator (Verval & SK)</option>
          <option value="koordinator" ${level === "koordinator" ? "selected" : ""}>Koordinator (Verval + Atur Jadwal)</option>
        </select>
      </div>
    `;
  }).join("");
}

function collectVerifikatorAkses(containerEl) {
  const akses_layanan = [];
  const koordinator_layanan = [];
  if (!containerEl) return { akses_layanan, koordinator_layanan };

  containerEl.querySelectorAll("[data-akses-kode]").forEach((sel) => {
    const kode = sel.dataset.aksesKode;
    if (sel.value === "verifikator") {
      akses_layanan.push(kode);
    } else if (sel.value === "koordinator") {
      akses_layanan.push(kode);
      koordinator_layanan.push(kode);
    }
  });
  return { akses_layanan, koordinator_layanan };
}

function formatCakupanAdminHTML(u) {
  if (u.role === "pengelola") {
    return `<span class="font-semibold text-slate-700" title="${escapeHtml(u.unor_induk || "")}">${escapeHtml(getUnorPendek(u.unor_induk))}</span>`;
  }
  if (u.role === "verifikator") {
    const akses = Array.isArray(u.akses_layanan) ? u.akses_layanan : [];
    const koor = Array.isArray(u.koordinator_layanan) ? u.koordinator_layanan : [];
    if (akses.length === 0) {
      return `<span class="text-[11px] text-slate-400 italic">Pemantau semua layanan</span>`;
    }
    return `<div class="flex flex-wrap gap-1">${akses.map((kode) => {
      const l = getLayananByKode(kode);
      const isKoor = koor.includes(kode);
      return `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold ${isKoor ? "bg-amber-100 text-amber-900 border border-amber-200" : "bg-indigo-50 text-indigo-700 border border-indigo-200"}">
        ${escapeHtml(l.nama_singkat || kode)}${isKoor ? " ★ Koor" : ""}
      </span>`;
    }).join("")}</div>`;
  }

  if (u.role === "tpk") {
    const jab = u.jabatan_tpk || "Anggota TPK";
    const urut = u.urutan_tpk ? `#${u.urutan_tpk}` : "";
    return `
      <div class="space-y-0.5">
        <p class="font-semibold text-slate-800 leading-snug">
          ${urut ? `<span class="text-[10px] font-mono text-slate-500 mr-1">${escapeHtml(urut)}</span>` : ""}${escapeHtml(jab)}
        </p>
        ${u.is_ketua_tpk ? `<span class="inline-block px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-bold">★ Ketua TPK</span>` : ""}
      </div>
    `;
  }

  return `<span class="font-semibold text-slate-700">INSTANSI</span>`;
}

async function loadAdminUsers() {
  const tbody = document.getElementById("tbody-pengaturan-admin");
  if (!tbody) return;

  const selUnor = document.getElementById("adm-new-unor");
  if (selUnor) {
    selUnor.innerHTML = `<option value="">-- Pilih SKPD --</option>` +
      unorMasterList.map((u) => `<option value="${escapeHtml(u)}">${escapeHtml(u)}</option>`).join("");
  }

  const aksesListEl = document.getElementById("adm-new-akses-list");
  if (aksesListEl) {
    aksesListEl.innerHTML = buildVerifikatorAksesHTML(["kp"], []);
  }

  tbody.innerHTML = `<tr><td colspan="5" class="px-4 py-6 text-center text-slate-400">Memuat daftar akun...</td></tr>`;
  try {
    const q = query(collection(db, "users"), where("role", "in", ["pengelola", "verifikator", "pemantau", "superadmin", "tpk"]));
    const snap = await getDocs(q);
    adminUsersList = snap.docs.map((d) => ({ uid: d.id, ...d.data() }))
      .sort((a, b) => (a.role || "").localeCompare(b.role || "") || (a.nama || "").localeCompare(b.nama || ""));
    renderAdminUsersTable();
    populateResetAdminSelect();
  } catch (err) {
    console.error(err);
    tbody.innerHTML = `<tr><td colspan="5" class="px-4 py-6 text-center text-rose-500">Gagal memuat: ${escapeHtml(err.message)}</td></tr>`;
  }
}

function renderAdminUsersTable() {
  const tbody = document.getElementById("tbody-pengaturan-admin");
  if (!tbody) return;
  if (adminUsersList.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="px-4 py-6 text-center text-slate-400">Belum ada akun admin/pengelola.</td></tr>`;
    return;
  }

  const myUid = window.CURRENT_USER?.uid;
  tbody.innerHTML = adminUsersList.map((u) => {
    const isAktif = u.aktif !== false;
    const isSelf = u.uid === myUid;

    return `
      <tr class="hover:bg-slate-50 transition ${!isAktif ? "opacity-60" : ""}">
        <td class="px-3.5 py-2.5">
          <p class="font-bold text-slate-800">${escapeHtml(u.nama || "-")}</p>
          <p class="text-[11px] font-mono text-slate-500">${escapeHtml(u.email || u.username || "-")}</p>
        </td>
        <td class="px-3.5 py-2.5">
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${getRoleBadge(u.role)}">${escapeHtml(u.role)}</span>
        </td>
        <td class="px-3.5 py-2.5">
          ${formatCakupanAdminHTML(u)}
        </td>
        <td class="px-3.5 py-2.5">
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${isAktif ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"}">
            ${isAktif ? "Aktif" : "Nonaktif"}
          </span>
        </td>
        <td class="px-3.5 py-2.5 text-right whitespace-nowrap space-x-1">
          <button type="button" data-adm-edit="${u.uid}" title="Edit Nama/Peran/Akses"
            class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold transition">
            Edit
          </button>
          ${!isSelf
            ? `<button type="button" data-adm-toggle="${u.uid}" data-adm-aktif="${isAktif}"
                 class="px-2.5 py-1 rounded-lg font-semibold transition ${isAktif ? "bg-rose-50 hover:bg-rose-100 text-rose-700" : "bg-emerald-50 hover:bg-emerald-100 text-emerald-700"}">
                 ${isAktif ? "Nonaktifkan" : "Aktifkan"}
               </button>`
            : `<span class="text-[10px] text-slate-400 italic px-1">Akun Anda</span>`
          }
        </td>
      </tr>
    `;
  }).join("");

  tbody.querySelectorAll("[data-adm-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => toggleAdminAktif(btn.dataset.admToggle, btn.dataset.admAktif === "true"));
  });
  tbody.querySelectorAll("[data-adm-edit]").forEach((btn) => {
    btn.addEventListener("click", () => editAdminUser(btn.dataset.admEdit));
  });
}

document.getElementById("btn-toggle-form-admin")?.addEventListener("click", () => {
  document.getElementById("form-tambah-admin").classList.toggle("hidden");
});
document.getElementById("btn-batal-form-admin")?.addEventListener("click", () => {
  document.getElementById("form-tambah-admin").classList.add("hidden");
});
document.getElementById("adm-new-role")?.addEventListener("change", (e) => {
  const role = e.target.value;
  const isPengelola = role === "pengelola";
  const isVerif = role === "verifikator";
  const isTpk = role === "tpk";
  document.getElementById("adm-wrap-new-unor")?.classList.toggle("hidden", !isPengelola);
  const selUnor = document.getElementById("adm-new-unor");
  if (selUnor) selUnor.required = isPengelola;
  document.getElementById("adm-wrap-new-akses")?.classList.toggle("hidden", !isVerif);
  document.getElementById("adm-wrap-new-tpk")?.classList.toggle("hidden", !isTpk);
  const inpTpkJab = document.getElementById("adm-new-tpk-jabatan");
  if (inpTpkJab) inpTpkJab.required = isTpk;
});

document.getElementById("form-tambah-admin")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const rawUser = document.getElementById("adm-new-user").value.trim().toLowerCase().replace(/\s+/g, "");
  const nama = document.getElementById("adm-new-nama").value.trim();
  const role = document.getElementById("adm-new-role").value;
  const password = document.getElementById("adm-new-pw").value;
  const unor = role === "pengelola" ? document.getElementById("adm-new-unor").value : "INSTANSI";

  if (!rawUser || !nama) return;
  if (role === "pengelola" && !unor) return Swal.fire("Pilih SKPD", "Akun Pengelola wajib memilih Unit Organisasi Induk.", "warning");

  const email = rawUser.includes("@") ? rawUser : `${rawUser}${EMAIL_DOMAIN}`;
  const unorSingkat = role === "pengelola" ? getUnorPendek(unor) : "INSTANSI";
  const { akses_layanan, koordinator_layanan } = role === "verifikator"
    ? collectVerifikatorAkses(document.getElementById("adm-new-akses-list"))
    : { akses_layanan: [], koordinator_layanan: [] };

  const jabatanTpk = role === "tpk" ? (document.getElementById("adm-new-tpk-jabatan")?.value.trim() || "") : "";
  const urutanTpk = role === "tpk" ? Number(document.getElementById("adm-new-tpk-urutan")?.value || 1) : 0;
  const isKetuaTpk = role === "tpk" ? Boolean(document.getElementById("adm-new-tpk-ketua")?.checked) : false;
  if (role === "tpk" && !jabatanTpk) return Swal.fire("Lengkapi Jabatan TPK", "Masukkan jabatan dalam TPK (misal: Ketua TPK / Anggota TPK).", "warning");

  setLoading(true);
  let tempApp = null;
  try {
    tempApp = initializeApp(auth.app.options, `tempCreator_${Date.now()}`);
    const tempAuth = getAuth(tempApp);
    const cred = await createUserWithEmailAndPassword(tempAuth, email, password);
    const newUid = cred.user.uid;
    await signOut(tempAuth);

    await setDoc(doc(db, "users", newUid), {
      nama,
      username: rawUser.split("@")[0],
      email,
      role,
      akses_layanan,
      koordinator_layanan,
      unor_induk: unor,
      unor_singkatan: unorSingkat,
      aktif: true,
      profil_lengkap: true,
      jabatan_tpk: jabatanTpk,
      urutan_tpk: urutanTpk,
      is_ketua_tpk: isKetuaTpk,
      created_by: getActorTag(),
      created_at: serverTimestamp()
    });

    document.getElementById("form-tambah-admin").reset();
    document.getElementById("adm-new-role").dispatchEvent(new Event("change"));
    document.getElementById("form-tambah-admin").classList.add("hidden");
    clearAnggotaTpkCache();
    await loadAdminUsers();

    Swal.fire({
      title: "Akun Berhasil Dibuat!",
      html: `<div class="text-left bg-slate-100 p-3 rounded-lg text-xs space-y-1">
        <p><strong>Nama:</strong> ${escapeHtml(nama)}</p>
        <p><strong>Login:</strong> <code>${escapeHtml(rawUser.split("@")[0])}</code> (${escapeHtml(email)})</p>
        <p><strong>Password:</strong> <code>${escapeHtml(password)}</code></p>
        <p><strong>Peran:</strong> ${escapeHtml(role.toUpperCase())}</p>
      </div>`,
      icon: "success",
      confirmButtonColor: "#132F5B"
    });
  } catch (err) {
    console.error(err);
    const msg = err.code === "auth/email-already-in-use"
      ? `Username "${rawUser}" sudah digunakan akun lain.`
      : err.message;
    Swal.fire("Gagal Membuat Akun", msg, "error");
  } finally {
    if (tempApp) await deleteApp(tempApp).catch(() => {});
    setLoading(false);
  }
});

async function toggleAdminAktif(uid, currentAktif) {
  const targetStatus = !currentAktif;
  const res = await Swal.fire({
    title: targetStatus ? "Aktifkan Kembali Akun?" : "Nonaktifkan Akun?",
    text: targetStatus ? "Akun ini akan dapat login kembali." : "Akun ini tidak akan bisa login ke aplikasi.",
    icon: "question",
    showCancelButton: true,
    reverseButtons: true,
    cancelButtonText: "Batal",
    cancelButtonColor: "#64748b",
    confirmButtonText: targetStatus ? "Ya, Aktifkan" : "Ya, Nonaktifkan",
    confirmButtonColor: targetStatus ? "#059669" : "#e11d48"
  });
  if (!res.isConfirmed) return;

  setLoading(true);
  try {
    await updateDoc(doc(db, "users", uid), {
      aktif: targetStatus,
      updated_at: serverTimestamp()
    });
    clearAnggotaTpkCache();
    await loadAdminUsers();
    Swal.fire("Berhasil", `Status akun telah diubah menjadi ${targetStatus ? "Aktif" : "Nonaktif"}.`, "success");
  } finally {
    setLoading(false);
  }
}

async function editAdminUser(uid) {
  const u = adminUsersList.find((x) => x.uid === uid);
  if (!u) return;

  const { value: formVal } = await Swal.fire({
    title: "Edit Akun Admin",
    html: `
      <div class="text-left space-y-2.5 text-xs">
        <div>
          <label class="block font-semibold text-slate-600 mb-1">Nama Tampilan</label>
          <input id="ea-nama" value="${escapeHtml(u.nama || "")}" class="w-full px-3 py-2 border rounded-lg" />
        </div>
        <div>
          <label class="block font-semibold text-slate-600 mb-1">Peran (Role)</label>
          <select id="ea-role" class="w-full px-3 py-2 border rounded-lg bg-white">
            <option value="pengelola" ${u.role === "pengelola" ? "selected" : ""}>Pengelola SKPD</option>
            <option value="verifikator" ${u.role === "verifikator" ? "selected" : ""}>Verifikator BKPSDM</option>
            <option value="pemantau" ${u.role === "pemantau" ? "selected" : ""}>Pemantau (Pimpinan)</option>
            <option value="tpk" ${u.role === "tpk" ? "selected" : ""}>Tim Penilai Kinerja (TPK)</option>
            <option value="superadmin" ${u.role === "superadmin" ? "selected" : ""}>Super Admin</option>
          </select>
        </div>
        <div id="ea-wrap-unor" class="${u.role === "pengelola" ? "" : "hidden"}">
          <label class="block font-semibold text-slate-600 mb-1">SKPD (Khusus Pengelola)</label>
          <select id="ea-unor" class="w-full px-3 py-2 border rounded-lg bg-white">
            <option value="">-- Pilih SKPD --</option>
            ${unorMasterList.map((s) => `<option value="${escapeHtml(s)}" ${s === u.unor_induk ? "selected" : ""}>${escapeHtml(s)}</option>`).join("")}
          </select>
        </div>
        <div id="ea-wrap-akses" class="${u.role === "verifikator" ? "" : "hidden"} space-y-2 pt-1">
          <label class="block font-bold text-[#132F5B]">Kewenangan per Modul Layanan</label>
          <div id="ea-akses-list" class="space-y-2">
            ${buildVerifikatorAksesHTML(u.akses_layanan || [], u.koordinator_layanan || [])}
          </div>
        </div>

        <div id="ea-wrap-tpk" class="${u.role === "tpk" ? "" : "hidden"} space-y-2 pt-1">
          <div>
            <label class="block font-semibold text-slate-600 mb-1">Jabatan dalam TPK</label>
            <input id="ea-tpk-jabatan" value="${escapeHtml(u.jabatan_tpk || "")}" placeholder="Cth: Ketua TPK (Sekretaris Daerah)" class="w-full px-3 py-2 border rounded-lg" />
          </div>
          <div class="grid grid-cols-2 gap-2 items-center">
            <div>
              <label class="block font-semibold text-slate-600 mb-1">Urutan Protokoler</label>
              <input id="ea-tpk-urutan" type="number" min="1" max="50" value="${Number(u.urutan_tpk || 1)}" class="w-full px-3 py-2 border rounded-lg font-mono" />
            </div>
            <label class="inline-flex items-center gap-2 font-bold text-teal-900 pt-4 cursor-pointer">
              <input id="ea-tpk-ketua" type="checkbox" ${u.is_ketua_tpk ? "checked" : ""} class="w-4 h-4 accent-[#132F5B]" />
              Ketua TPK
            </label>
          </div>
        </div>

      </div>
    `,
    showCancelButton: true,
    reverseButtons: true,
    cancelButtonText: "Batal",
    cancelButtonColor: "#64748b",
    confirmButtonText: "Simpan Perubahan",
    confirmButtonColor: "#132F5B",
    didOpen: () => {
      const selRole = document.getElementById("ea-role");
      selRole?.addEventListener("change", (e) => {
        document.getElementById("ea-wrap-unor")?.classList.toggle("hidden", e.target.value !== "pengelola");
        document.getElementById("ea-wrap-akses")?.classList.toggle("hidden", e.target.value !== "verifikator");
        document.getElementById("ea-wrap-tpk")?.classList.toggle("hidden", e.target.value !== "tpk");
      });
    },
    preConfirm: () => {
      const nama = document.getElementById("ea-nama").value.trim();
      const role = document.getElementById("ea-role").value;
      const unor = role === "pengelola" ? document.getElementById("ea-unor").value : "INSTANSI";
      if (!nama) return Swal.showValidationMessage("Nama wajib diisi.");
      if (role === "pengelola" && !unor) return Swal.showValidationMessage("Pilih SKPD untuk Pengelola.");
      const akses = role === "verifikator"
        ? collectVerifikatorAkses(document.getElementById("ea-akses-list"))
        : { akses_layanan: [], koordinator_layanan: [] };
      const jabatan_tpk = role === "tpk" ? (document.getElementById("ea-tpk-jabatan")?.value.trim() || "") : "";
      const urutan_tpk = role === "tpk" ? Number(document.getElementById("ea-tpk-urutan")?.value || 1) : 0;
      const is_ketua_tpk = role === "tpk" ? Boolean(document.getElementById("ea-tpk-ketua")?.checked) : false;
      if (role === "tpk" && !jabatan_tpk) return Swal.showValidationMessage("Jabatan dalam TPK wajib diisi.");
      return { nama, role, unor, jabatan_tpk, urutan_tpk, is_ketua_tpk, ...akses };
    }
  });

  if (!formVal) return;

  setLoading(true);
  try {
    await updateDoc(doc(db, "users", uid), {
      nama: formVal.nama,
      role: formVal.role,
      akses_layanan: formVal.akses_layanan,
      koordinator_layanan: formVal.koordinator_layanan,
      unor_induk: formVal.unor,
      unor_singkatan: formVal.role === "pengelola" ? getUnorPendek(formVal.unor) : "INSTANSI",
      jabatan_tpk: formVal.jabatan_tpk, urutan_tpk: formVal.urutan_tpk, is_ketua_tpk: formVal.is_ketua_tpk,
      updated_at: serverTimestamp()
    });
    clearAnggotaTpkCache();
    await loadAdminUsers();
    Swal.fire("Tersimpan", "Data dan kewenangan akun berhasil diperbarui.", "success");
  } finally {
    setLoading(false);
  }
}

// ================= 6. RESET PASSWORD VIA GAS (SUPER ADMIN) =================
let rstVerifiedPengusul = null;

function generateStrongPassword(len = 10) {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  let pass =
    letters[Math.floor(Math.random() * letters.length)] +
    digits[Math.floor(Math.random() * digits.length)];
  const pool = letters + digits;
  for (let i = pass.length; i < len; i++) {
    pass += pool[Math.floor(Math.random() * pool.length)];
  }
  return pass.split("").sort(() => Math.random() - 0.5).join("");
}

function populateResetAdminSelect() {
  const sel = document.getElementById("rst-adm-select");
  if (!sel) return;
  sel.innerHTML = `<option value="">-- Pilih Akun Admin (Username & SKPD) --</option>` +
    adminUsersList.map((u) => {
      const uname = u.username || (u.email ? u.email.split("@")[0] : "-");
      const skpdLabel = u.role === "pengelola"
        ? (u.unor_induk || u.unor_singkatan || "Tanpa SKPD")
        : u.role === "tpk"
          ? (u.jabatan_tpk || "TPK")
          : "INSTANSI";
      const label = `${u.nama || "-"} — [${uname}] • ${(u.role || "").toUpperCase()} • ${skpdLabel}`;
      return `<option value="${escapeHtml(u.uid)}">${escapeHtml(label)}</option>`;
    }).join("");
}

document.getElementById("btn-rst-tab-admin")?.addEventListener("click", () => {
  document.getElementById("btn-rst-tab-admin").className = "px-3.5 py-2 rounded-xl bg-[#132F5B] text-white font-bold transition";
  document.getElementById("btn-rst-tab-pengusul").className = "px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold transition";
  document.getElementById("form-reset-pw-admin").classList.remove("hidden");
  document.getElementById("form-reset-pw-pengusul").classList.add("hidden");
});

document.getElementById("btn-rst-tab-pengusul")?.addEventListener("click", () => {
  document.getElementById("btn-rst-tab-pengusul").className = "px-3.5 py-2 rounded-xl bg-[#132F5B] text-white font-bold transition";
  document.getElementById("btn-rst-tab-admin").className = "px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold transition";
  document.getElementById("form-reset-pw-pengusul").classList.remove("hidden");
  document.getElementById("form-reset-pw-admin").classList.add("hidden");
});

document.getElementById("rst-adm-select")?.addEventListener("change", (e) => {
  const u = adminUsersList.find((x) => x.uid === e.target.value);
  const box = document.getElementById("rst-adm-detail-box");
  if (!u || !box) {
    box?.classList.add("hidden");
    return;
  }
  const uname = u.username || (u.email ? u.email.split("@")[0] : "");
  const email = u.email || (uname ? `${uname}${EMAIL_DOMAIN}` : "-");
  document.getElementById("rst-adm-email").textContent = `${uname} (${email})`;
  document.getElementById("rst-adm-role").textContent = u.role || "-";
  document.getElementById("rst-adm-unor").textContent = u.role === "pengelola" ? (u.unor_induk || "-") : u.role === "tpk" ? (u.jabatan_tpk || "TPK") : "INSTANSI"
  box.classList.remove("hidden");
});

document.getElementById("btn-rst-adm-gen")?.addEventListener("click", () => {
  document.getElementById("rst-adm-pw").value = generateStrongPassword(10);
});

document.getElementById("btn-rst-peng-gen")?.addEventListener("click", () => {
  document.getElementById("rst-peng-pw").value = generateStrongPassword(10);
});

document.getElementById("rst-peng-nip")?.addEventListener("input", (e) => {
  e.target.value = e.target.value.replace(/\D/g, "").slice(0, 18);
});

document.getElementById("btn-rst-peng-cek")?.addEventListener("click", async () => {
  const nip = (document.getElementById("rst-peng-nip")?.value || "").trim();
  if (!/^\d{18}$/.test(nip)) {
    return Swal.fire("NIP Tidak Valid", "NIP harus terdiri dari 18 digit angka.", "warning");
  }

  rstVerifiedPengusul = null;
  document.getElementById("rst-peng-info-box").classList.add("hidden");
  document.getElementById("rst-peng-pw-wrap").classList.add("hidden");

  setLoading(true);
  try {
    let nama = "";
    let statusKepeg = "";
    let unorInduk = "-";

    const qUser = query(collection(db, "users"), where("nip", "==", nip));
    const userSnap = await getDocs(qUser);
    if (!userSnap.empty) {
      const ud = userSnap.docs[0].data();
      nama = ud.nama || "";
      statusKepeg = ud.status_kepegawaian || "";
      unorInduk = ud.unor_induk || "-";
    }

    if (!nama) {
      const refSnap = await getDoc(doc(db, "ref_pegawai", nip));
      if (!refSnap.exists()) {
        return Swal.fire("NIP Tidak Ditemukan", "NIP tidak ditemukan di data pengguna maupun referensi pegawai.", "error");
      }
      const rd = refSnap.data();
      nama = rd.nama || "";
      statusKepeg = rd.status_kepegawaian || "";
    }

    const email = `${nip}${EMAIL_DOMAIN}`;
    rstVerifiedPengusul = { nip, nama, email, role: "pengusul", unorInduk };

    document.getElementById("rst-peng-nama").textContent = nama || "-";
    document.getElementById("rst-peng-email").textContent = email;
    document.getElementById("rst-peng-unor").textContent = `${statusKepeg || "-"} • ${unorInduk}`;
    document.getElementById("rst-peng-info-box").classList.remove("hidden");
    document.getElementById("rst-peng-pw-wrap").classList.remove("hidden");
  } catch (err) {
    Swal.fire("Gagal Cek NIP", err.message, "error");
  } finally {
    setLoading(false);
  }
});

async function eksekusiResetPasswordGas(payload) {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error("Sesi login tidak ditemukan. Silakan login ulang.");

  const res = await fetch(GAS_GDRIVE_URL, {
    method: "POST",
    body: JSON.stringify({
      action: "reset_password",
      id_token: idToken,
      project_id: db.app.options.projectId,
      ...payload,
      requested_by: getActorTag()
    })
  });
  const json = await res.json();
  if (json.status !== "success") {
    throw new Error(json.message || "Gagal memproses reset password via GAS.");
  }
  return json;
}

document.getElementById("form-reset-pw-admin")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const uid = document.getElementById("rst-adm-select").value;
  const newPassword = document.getElementById("rst-adm-pw").value.trim();
  const u = adminUsersList.find((x) => x.uid === uid);
  if (!u) return Swal.fire("Pilih Akun", "Silakan pilih akun admin terlebih dahulu.", "warning");
  if (!/^(?=.*[A-Za-z])(?=.*\d).{8,}$/.test(newPassword)) {
    return Swal.fire("Password Lemah", "Minimal 8 karakter dengan gabungan huruf dan angka.", "warning");
  }

  const uname = u.username || (u.email ? u.email.split("@")[0] : "");
  const email = u.email || `${uname}${EMAIL_DOMAIN}`;
  const skpdLabel = u.role === "pengelola" ? (u.unor_induk || "-") : u.role === "tpk" ? (u.jabatan_tpk || "TPK") : "INSTANSI"

  const ok = await Swal.fire({
    title: "Konfirmasi Reset Password ADMIN",
    html: `<div class="text-left text-xs space-y-1 bg-slate-100 p-3 rounded-lg">
      <p><strong>Nama:</strong> ${escapeHtml(u.nama || "-")}</p>
      <p><strong>Username:</strong> <code>${escapeHtml(uname)}</code></p>
      <p><strong>Peran:</strong> ${escapeHtml((u.role || "").toUpperCase())}</p>
      <p><strong>SKPD:</strong> ${escapeHtml(skpdLabel)}</p>
    </div>`,
    icon: "warning",
    showCancelButton: true,
    reverseButtons: true,
    cancelButtonText: "Batal",
    confirmButtonText: "Ya, Reset via GAS",
    confirmButtonColor: "#132F5B"
  });
  if (!ok.isConfirmed) return;

  setLoading(true);
  try {
    await eksekusiResetPasswordGas({
      kategori: "admin",
      target_id: uname,
      email,
      nama: u.nama || "",
      role: u.role || "",
      unor_induk: skpdLabel,
      new_password: newPassword
    });

    document.getElementById("form-reset-pw-admin").reset();
    document.getElementById("rst-adm-detail-box").classList.add("hidden");

    Swal.fire({
      title: "Reset Password Berhasil",
      html: `<div class="text-left text-xs space-y-1 bg-emerald-50 border border-emerald-200 p-3 rounded-lg">
        <p><strong>Nama:</strong> ${escapeHtml(u.nama || "-")}</p>
        <p><strong>NIP / Username:</strong> <code>${escapeHtml(uname)}</code></p>
        <p><strong>Password Baru:</strong> <code>${escapeHtml(newPassword)}</code></p>
      </div><p class="text-[11px] text-slate-500 mt-2">Salin informasi akun di atas untuk diserahkan via WA.</p>`,
      icon: "success",
      confirmButtonColor: "#132F5B"
    });
  } catch (err) {
    Swal.fire("Gagal Reset Password", err.message, "error");
  } finally {
    setLoading(false);
  }
});

document.getElementById("form-reset-pw-pengusul")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!rstVerifiedPengusul) return Swal.fire("Cek NIP Dulu", "Klik Cek NIP terlebih dahulu.", "warning");
  const newPassword = document.getElementById("rst-peng-pw").value.trim();
  if (!/^(?=.*[A-Za-z])(?=.*\d).{8,}$/.test(newPassword)) {
    return Swal.fire("Password Lemah", "Minimal 8 karakter dengan gabungan huruf dan angka.", "warning");
  }

  const ok = await Swal.fire({
    title: "Konfirmasi Reset Password PENGUSUL",
    html: `<div class="text-left text-xs space-y-1 bg-slate-100 p-3 rounded-lg">
      <p><strong>Nama:</strong> ${escapeHtml(rstVerifiedPengusul.nama || "-")}</p>
      <p><strong>NIP:</strong> <code>${escapeHtml(rstVerifiedPengusul.nip)}</code></p>
      <p><strong>Unor Induk:</strong> ${escapeHtml(rstVerifiedPengusul.unorInduk || "-")}</p>
    </div>`,
    icon: "warning",
    showCancelButton: true,
    reverseButtons: true,
    cancelButtonText: "Batal",
    confirmButtonText: "Ya, Reset via GAS",
    confirmButtonColor: "#059669"
  });
  if (!ok.isConfirmed) return;

  setLoading(true);
  try {
    const targetNama = rstVerifiedPengusul.nama || "-";
    const targetNip = rstVerifiedPengusul.nip || "-";

    await eksekusiResetPasswordGas({
      kategori: "pengusul",
      target_id: targetNip,
      email: rstVerifiedPengusul.email,
      nama: targetNama,
      role: "pengusul",
      unor_induk: rstVerifiedPengusul.unorInduk || "",
      new_password: newPassword
    });

    document.getElementById("form-reset-pw-pengusul").reset();
    document.getElementById("rst-peng-info-box").classList.add("hidden");
    document.getElementById("rst-peng-pw-wrap").classList.add("hidden");
    rstVerifiedPengusul = null;

    Swal.fire({
      title: "Reset Password Berhasil",
      html: `<div class="text-left text-xs space-y-1 bg-emerald-50 border border-emerald-200 p-3 rounded-lg">
        <p><strong>Nama:</strong> ${escapeHtml(targetNama)}</p>
        <p><strong>NIP / Username:</strong> <code>${escapeHtml(targetNip)}</code></p>
        <p><strong>Password Baru:</strong> <code>${escapeHtml(newPassword)}</code></p>
      </div><p class="text-[11px] text-slate-500 mt-2">Salin informasi akun di atas untuk diserahkan via WA.</p>`,
      icon: "success",
      confirmButtonColor: "#059669"
    });
  } catch (err) {
    Swal.fire("Gagal Reset Password", err.message, "error");
  } finally {
    setLoading(false);
  }
});