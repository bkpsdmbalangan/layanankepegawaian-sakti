export function setLoading(show) {
  const loader = document.getElementById("global-loader");
  if (loader) loader.classList.toggle("hidden", !show);
}

export function escapeHtml(str = "") {
  return String(str).replace(/[&<>"']/g, (m) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[m]));
}

export function formatWaktuID(ts, prefix = "") {
  if (!ts) return "";
  const d = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
  if (isNaN(d)) return "";
  const tgl = d.toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" });
  const jam = d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${prefix}${tgl}, ${jam} WITA`;
}

export function formatTglSingkat(tglStr) {
  if (!tglStr) return "";
  const parts = String(tglStr).split("-");
  return parts.length === 3 ? `${parts[2]}-${parts[1]}-${parts[0]}` : tglStr;
}

export function parseWitaDate(str) {
  if (!str) return null;
  const iso = /[Z+]\d{2}:\d{2}$/.test(str)
    ? str
    : (str.length === 16 ? `${str}:00+08:00` : `${str}+08:00`);
  const d = new Date(iso);
  return isNaN(d) ? null : d;
}

export function getTahunDariPeriode(periodeStr = "") {
  const match = String(periodeStr).match(/\b(20\d{2})\b/);
  return match ? Number(match[1]) : new Date().getFullYear();
}

export function renderSmartPagination({ totalItems, currentPage, pageSize, infoElId, controlsElId, onPageChange }) {
  const infoEl = document.getElementById(infoElId);
  const ctrlEl = document.getElementById(controlsElId);
  if (!infoEl || !ctrlEl) return;

  if (totalItems === 0) {
    infoEl.textContent = "Menampilkan 0 dari 0 data";
    ctrlEl.innerHTML = "";
    return;
  }

  if (pageSize === "all") {
    infoEl.textContent = `Menampilkan 1–${totalItems} dari ${totalItems} data`;
    ctrlEl.innerHTML = "";
    return;
  }

  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const endIdx = Math.min(startIdx + pageSize, totalItems);

  infoEl.textContent = `Menampilkan ${startIdx + 1}–${endIdx} dari ${totalItems} data`;

  if (totalPages <= 1) {
    ctrlEl.innerHTML = "";
    return;
  }

  const pages = [];
  for (let p = 1; p <= totalPages; p++) {
    if (p === 1 || p === totalPages || (p >= safePage - 1 && p <= safePage + 1)) {
      pages.push(p);
    } else if (pages[pages.length - 1] !== "...") {
      pages.push("...");
    }
  }

  const btnBase = "px-2.5 py-1 rounded-lg border text-xs font-semibold transition";
  const prevDisabled = safePage === 1;
  const nextDisabled = safePage === totalPages;

  let html = `<button type="button" data-pg="${safePage - 1}" ${prevDisabled ? "disabled" : ""}
    class="${btnBase} ${prevDisabled ? "border-slate-200 text-slate-300 cursor-not-allowed" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"}">
    <i class="fa-solid fa-chevron-left"></i>
  </button>`;

  pages.forEach((p) => {
    if (p === "...") {
      html += `<span class="px-1.5 text-slate-400">...</span>`;
    } else {
      const isAct = p === safePage;
      html += `<button type="button" data-pg="${p}"
        class="${btnBase} ${isAct ? "bg-[#132F5B] border-[#132F5B] text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"}">
        ${p}
      </button>`;
    }
  });

  html += `<button type="button" data-pg="${safePage + 1}" ${nextDisabled ? "disabled" : ""}
    class="${btnBase} ${nextDisabled ? "border-slate-200 text-slate-300 cursor-not-allowed" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"}">
    <i class="fa-solid fa-chevron-right"></i>
  </button>`;

  ctrlEl.innerHTML = html;
  ctrlEl.querySelectorAll("button[data-pg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!btn.disabled) onPageChange(Number(btn.dataset.pg));
    });
  });
}

export function getExportListChronological(list) {
  return [...list].sort((a, b) => {
    const ta = a.created_at?.toMillis ? a.created_at.toMillis() : 0;
    const tb = b.created_at?.toMillis ? b.created_at.toMillis() : 0;
    return ta - tb; // Terlama di posisi pertama (No. 1)
  });
}

// Ekstrak tanggal lahir (YYYY-MM-DD) dari 8 digit awal NIP 18 digit
export function parseTglLahirDariNip(nip = "") {
  const clean = String(nip).replace(/\D/g, "");
  if (clean.length < 8) return "";

  const yyyy = clean.slice(0, 4);
  const mm = clean.slice(4, 6);
  const dd = clean.slice(6, 8);
  const y = Number(yyyy);
  const m = Number(mm);
  const d = Number(dd);

  if (y < 1940 || y > new Date().getFullYear() || m < 1 || m > 12 || d < 1 || d > 31) return "";

  // Validasi tanggal kalender (mencegah tanggal tidak valid seperti 31 Februari)
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return "";

  return `${yyyy}-${mm}-${dd}`;
}