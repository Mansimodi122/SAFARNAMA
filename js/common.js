/* Icons, header, API client, i18n bridge, and shared helpers */
const ICONS = {
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.5 3.500-7 8-7s8 2.500 8 7"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  pin: '<path fill="currentColor" stroke="none" d="M12 2a8 8 0 0 0-8 8c0 6 8 12 8 12s8-6 8-12a8 8 0 0 0-8-8zm0 11a3 3 0 1 1 0-6 3 3 0 0 1 0 6z"/>',
  shield: '<path fill="currentColor" stroke="none" d="M12 2 4 5v6c0 5.500 3.500 9.500 8 11 4.500-1.500 8-5.500 8-11V5z"/><path stroke="#fff" d="m8.500 12 2.500 2.500 4.500-5"/>',
  rupee: '<path d="M6 4h12M6 9h12M6 4h4a5 5 0 0 1 0 10H7l8 7"/>',
  bus: '<rect x="4" y="3" width="16" height="15" rx="3" fill="currentColor"/><path stroke="#fff" d="M7 7h10v4H7zM8 15h.01M16 15h.01"/><path d="M7 18v3M17 18v3"/>',
  train: '<rect x="5" y="3" width="14" height="15" rx="3" fill="currentColor"/><path stroke="#fff" d="M8 7h8v6H8zM8 18l-2 3M16 18l2 3M9 21h6"/>',
  auto: '<path fill="currentColor" d="M3 17v-5l3-6h9l6 7v4z"/><path stroke="#fff" d="M8 9h6l3 4H7z"/><circle cx="7" cy="18" r="2" fill="currentColor"/><circle cx="17" cy="18" r="2" fill="currentColor"/>',
  cab: '<path fill="currentColor" d="M3 18v-6l2.500-5h13L21 12v6z"/><path stroke="#fff" d="M7 15h.01M17 15h.01M6 11h12"/><path d="M9 7V4h6v3M6 18v2M18 18v2"/>',
  walk: '<circle cx="14" cy="4" r="2" fill="currentColor"/><path d="m9 21 3-6-1-6 4 3 3 1M11 9l-4 2-1 3M12 15l3 2 1 4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  scale: '<path d="M12 3v18M7 21h10M5 6h14M5 6l-3 7h6zM19 6l-3 7h6z"/>',
  wallet: '<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M6 6l10-3v3M15 13h6"/>',
  seat: '<path d="M7 3v11h10M7 14l-2 7M17 14l2 7M11 9h6"/>',
  play: '<path fill="currentColor" d="M7 4l13 8-13 8z"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  swap: '<path d="M8 20V4M4 8l4-4 4 4M16 4v16M12 16l4 4 4-4"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  spark: '<path d="M12 2l2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4z"/>'
};

const icon = name => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.pin}</svg>`;

const t = (key, fallback = "") => window.SAFARNAMA_I18N ? window.SAFARNAMA_I18N.t(key, fallback) : (fallback || key);

// Browser storage can be blocked, so every access is wrapped
const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* ignore */ } },
  remove(key) { try { localStorage.removeItem(key); } catch { /* ignore */ } },
  getJson(key, fallback = null) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }
};

const escapeHtml = text => String(text ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const formatTime = total => {
  const norm = ((Math.round(total) % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60) % 24, m = norm % 60;
  return `${String(h % 12 || 12).padStart(2, "0")}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
const formatDuration = mins => `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m`;

function toast(message) {
  document.querySelector(".toast")?.remove();
  const el = Object.assign(document.createElement("div"), { className: "toast", textContent: message });
  el.setAttribute("role", "status");
  document.body.append(el);
  setTimeout(() => el.remove(), 3500);
}

const API_BASE = (location.protocol === "file:" || (location.port && location.port !== "3000"))
  ? "http://localhost:3000"
  : "";

async function apiFetch(path, options = {}) {
  const token = store.get("safarnamaToken");
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  const url = path.startsWith("http") ? path : `${API_BASE}${path}`;
  const credentials = options.credentials || (API_BASE ? "include" : "same-origin");
  const res = await fetch(url, { ...options, headers, credentials });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function getCurrentUser() {
  return store.getJson("safarnamaProfile", null);
}

function setAuthSession({ user, token }) {
  if (token) store.set("safarnamaToken", token);
  if (user) {
    store.set("safarnamaUser", user.fullName || user.username);
    store.set("safarnamaProfile", JSON.stringify(user));
  }
}

function clearAuthSession() {
  store.remove("safarnamaToken");
  store.remove("safarnamaUser");
  store.remove("safarnamaProfile");
}

function renderHeader() {
  const header = document.querySelector(".header");
  if (!header) return;
  const page = document.body.dataset.page;
  const root = page === "login" ? "" : "../";
  const user = store.get("safarnamaUser");
  const profile = getCurrentUser();
  const links = [
    [t("nav_home", "Home"), user ? "pages/search.html" : "index.html", "home"],
    [t("nav_trips", "My Trips"), "pages/history.html", "history"],
    [t("nav_track", "Parent Track"), "pages/track.html", "track"],
    [t("nav_about", "About"), "pages/about.html", "about"],
    [t("nav_features", "Features"), "pages/features.html", "features"],
    [t("nav_faq", "FAQ"), "pages/faq.html", "faq"]
  ];

  const i18n = window.SAFARNAMA_I18N;
  const currentLang = i18n ? i18n.getLang() : "en";
  const langOptions = i18n ? i18n.LANGUAGES : [{ code: "en", label: "English" }];
  const langControl = `
    <label class="lang-picker" title="Change language">
      ${icon("globe")}
      <select id="langSelect" class="lang-select" aria-label="Language">
        ${langOptions.map(l => `<option value="${l.code}" ${l.code === currentLang ? "selected" : ""}>${escapeHtml(l.label)}</option>`).join("")}
      </select>
    </label>`;

  let right;
  if (page === "login") {
    right = `<a class="btn btn-primary btn-pill header-login-btn" href="#username">${escapeHtml(t("btn_login", "Login"))}</a>`;
  } else if (user) {
    const roleLabel = profile?.role ? ` (${profile.role === "parent" ? "Parent" : "Student"})` : "";
    const codeLine = profile?.linkCode ? `<div class="menu-meta">Parent Link Code: <strong>${escapeHtml(profile.linkCode)}</strong></div>` : "";
    right = `<div class="user"><button class="user-btn" type="button"><span class="avatar">${icon("user")}</span><span class="user-name">${escapeHtml(user)}${escapeHtml(roleLabel)}</span> ${icon("down")}</button>
      <div class="user-menu" hidden>${codeLine}<a class="menu-link" href="${root}pages/history.html">${escapeHtml(t("nav_trips", "My Trips"))}</a><a class="menu-link" href="${root}pages/track.html">${escapeHtml(t("nav_track", "Parent Track"))}</a><button type="button" id="logout">${escapeHtml(t("btn_logout", "Log out"))}</button></div></div>`;
  } else {
    right = `<a class="btn btn-primary btn-pill header-login-btn" href="${root}index.html">${escapeHtml(t("btn_login", "Login"))}</a>`;
  }

  header.innerHTML = `
    <a class="brand" href="${root}${links[0][1]}"><img src="${root}assets/images/logo.png" alt=""><span>SAFAR<span>NAMA</span></span></a>
    <nav class="nav" id="mainNav">${links.map(([label, url, key]) => `<a href="${root}${url}" class="${key === page ? "active" : ""}">${escapeHtml(label)}</a>`).join("")}</nav>
    <div class="header-controls">
      ${langControl}
      ${right}
      <button type="button" class="nav-toggle" id="navToggle" aria-label="Toggle Menu" aria-expanded="false">☰</button>
    </div>`;

  header.querySelector("#langSelect")?.addEventListener("change", e => {
    window.SAFARNAMA_I18N?.setLang(e.target.value);
  });

  header.querySelector("#navToggle")?.addEventListener("click", () => {
    const nav = header.querySelector("#mainNav");
    const open = nav.classList.toggle("open");
    header.querySelector("#navToggle").setAttribute("aria-expanded", String(open));
  });

  header.querySelector(".user-btn")?.addEventListener("click", () => {
    const menu = header.querySelector(".user-menu");
    menu.hidden = !menu.hidden;
  });

  header.querySelector("#logout")?.addEventListener("click", async () => {
    try { await apiFetch("/api/auth/logout", { method: "POST" }); } catch { /* ignore */ }
    clearAuthSession();
    location.href = root + "index.html";
  });
}

document.querySelectorAll("[data-icon]").forEach(el => el.insertAdjacentHTML("afterbegin", icon(el.dataset.icon)));
renderHeader();
window.SAFARNAMA_I18N?.applyTranslations(document);
window.addEventListener("safarnama:langchange", () => {
  renderHeader();
  window.SAFARNAMA_I18N?.applyTranslations(document);
});
