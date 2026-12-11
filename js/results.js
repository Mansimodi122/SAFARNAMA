const params = new URLSearchParams(location.search);
const from = params.get("from") || "";
const to = params.get("to") || "";
let pref = params.get("pref") || "cheapest";
const travelDate = params.get("date") || "";
const originSource = params.get("originSource") || "manual";

const PREFS = {
  balanced: { labels: ["Balanced cost & time", "Standard comfort", "Minimal walking"] },
  cheapest: { labels: ["Lowest budget (Student)", "Basic comfort", "Walking allowed"], sort: (a, b) => a.fare - b.fare },
  beginner_safe: { labels: ["Safety priority", "Verified bus stands", "Parent tracking ready"], sort: (a, b) => b.safetyScore - a.safetyScore || a.fare - b.fare },
  fastest: { labels: ["Shortest travel time", "Fewer transfers", "Flexible budget"], sort: (a, b) => a.mins - b.mins },
  comfort: { labels: ["Flexible budget", "High comfort", "Minimal walking"], sort: (a, b) => b.comfort - a.comfort || a.mins - b.mins }
};
const chosen = PREFS[pref] || PREFS.balanced;

const fromLabel = originSource === "browser-gps" ? "Current GPS location" : from;
document.getElementById("title").textContent = from && to
  ? `${fromLabel} → ${to}`
  : "Select Pickup & Destination";

if (travelDate) {
  document.getElementById("subtitle").textContent = `Travel date: ${travelDate} • Compare & book directly`;
}

const searchQueryObj = { pref };
if (from) searchQueryObj.from = from;
if (to) searchQueryObj.to = to;
if (originSource === "browser-gps") searchQueryObj.originSource = originSource;
if (travelDate) searchQueryObj.date = travelDate;
document.getElementById("back").href = "search.html?" + new URLSearchParams(searchQueryObj);
document.getElementById("edit").href = document.getElementById("back").href;

["wallet", "seat", "walk"].forEach((name, i) => {
  document.getElementById("prefList").insertAdjacentHTML("beforeend", `<li>${icon(name)}${chosen.labels[i]}</li>`);
});

let trips = [];
let recommendedId = null;
let cheapestId = null;
let fastestId = null;
let recommendedIds = [];
let currentType = "all";

function highlightPrefButtons() {
  document.querySelectorAll(".pref-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.pref === pref);
  });
}

function getPlatformClass(platform = "") {
  const p = platform.toLowerCase();
  if (p.includes("redbus")) return "plat-redbus";
  if (p.includes("abhibus")) return "plat-abhibus";
  if (p.includes("irctc") || p.includes("confirmtkt") || p.includes("train") || p.includes("ixigo train")) return "plat-train";
  if (p.includes("rapido")) return "plat-rapido";
  if (p.includes("uber")) return "plat-uber";
  if (p.includes("ola")) return "plat-ola";
  return "plat-default";
}

function getRouteBookingButtons(route) {
  if (Array.isArray(route.bookingOptions) && route.bookingOptions.length) {
    return route.bookingOptions;
  }
  const collected = [];
  const seen = new Set();
  for (const leg of route.legs || []) {
    for (const opt of leg.bookingOptions || []) {
      if (!opt?.url || opt.category === "maps") continue;
      if (!seen.has(opt.platform)) {
        seen.add(opt.platform);
        collected.push(opt);
      }
    }
  }
  if (!collected.length && route.externalBookingUrl) {
    collected.push({
      platform: route.provider || "Provider",
      label: route.externalBookingLabel || "Book Now",
      url: route.externalBookingUrl
    });
  }
  return collected;
}

function getAggregatedBestPricing() {
  const seen = new Set();
  const merged = [];
  for (const r of trips) {
    const opts = r.bestPricing?.options || [];
    for (const item of opts) {
      const key = `${item.platform}|${item.product}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
  }
  merged.sort((a, b) => a.fare - b.fare || a.mins - b.mins);
  const maxFare = merged.length ? Math.max(...merged.map(m => m.fare)) : 0;
  return merged.map((item, idx) => ({
    ...item,
    rank: idx + 1,
    savingsVsMax: Math.max(0, maxFare - item.fare),
    badge: idx === 0 ? t("best_price_badge", "Best Price") : (item.badge === "Fastest" ? "Fastest" : "")
  }));
}

function openBestPricingModal(routeId = null) {
  const targetRoute = routeId ? trips.find(r => r.id === routeId) : trips[0];
  const options = routeId && targetRoute?.bestPricing?.options?.length
    ? targetRoute.bestPricing.options
    : getAggregatedBestPricing();

  if (!options.length) {
    toast("No pricing comparison available yet.");
    return;
  }

  const best = options[0];
  const modal = document.getElementById("bookingModal");
  document.getElementById("modalTitle").textContent = `★ ${t("best_pricing_title", "Best Pricing Finder")}`;
  document.getElementById("modalSub").textContent = `${fromLabel || targetRoute?.from} → ${to || targetRoute?.to} • ${t("best_pricing_sub", "Estimated cross-app comparison")}`;

  document.getElementById("modalBody").innerHTML = `
    <div class="best-winner-card">
      <div>
        <span class="winner-tag">★ ${escapeHtml(t("best_price_badge", "Best Price"))}</span>
        <h3>${escapeHtml(best.platform)} — ~₹${best.fare}</h3>
        <p>${escapeHtml(best.product)} • ${formatDuration(best.mins)}${best.savingsVsMax > 0 ? ` • ${escapeHtml(t("save_up_to", "Save"))} ₹${best.savingsVsMax}` : ""}</p>
      </div>
      <a class="btn btn-primary" href="${escapeHtml(best.url)}" target="_blank" rel="noopener noreferrer">
        ${escapeHtml(t("book_now", "Book Now"))} ↗
      </a>
    </div>
    <div class="compare-list">
      ${options.map(opt => `
        <div class="compare-row ${opt.rank === 1 ? "is-best" : ""}">
          <div class="compare-info">
            <div class="compare-title">
              <span class="plat-badge ${getPlatformClass(opt.platform)}">${escapeHtml(opt.platform)}</span>
              <strong>${escapeHtml(opt.product)}</strong>
              ${opt.badge ? `<span class="mini-badge">${escapeHtml(opt.badge)}</span>` : ""}
            </div>
            <small>${formatDuration(opt.mins)} • ${escapeHtml(opt.note || "Estimated fare")}</small>
          </div>
          <div class="compare-right">
            <div class="compare-fare">
              <strong>₹${opt.fare}</strong>
              ${opt.savingsVsMax > 0 ? `<small class="save-text">${escapeHtml(t("save_up_to", "Save"))} ₹${opt.savingsVsMax}</small>` : "<small>Est.</small>"}
            </div>
            <a class="platform-btn ${getPlatformClass(opt.platform)}" href="${escapeHtml(opt.url)}" target="_blank" rel="noopener noreferrer">
              ${escapeHtml(t("btn_book", "Book"))} ↗
            </a>
          </div>
        </div>
      `).join("")}
    </div>
    <p class="compare-disclaimer">All fares are estimated across apps. Tap Book to confirm live price on the partner app.</p>
  `;

  modal.hidden = false;
}

function openBookingModal(routeId) {
  const route = trips.find(r => r.id === routeId);
  if (!route) return;
  const modal = document.getElementById("bookingModal");
  const modalTitle = document.getElementById("modalTitle");
  const modalSub = document.getElementById("modalSub");
  const modalBody = document.getElementById("modalBody");

  modalTitle.textContent = `${t("btn_book", "Book")}: ${route.name}`;
  modalSub.textContent = `${route.from} → ${route.to} • Est. ₹${route.fare} • ${formatDuration(route.mins)}`;

  const bestOpt = route.bestPricing?.bestPlatform;
  const bestBanner = bestOpt ? `
    <div class="best-inline-strip">
      <span>★ <strong>${escapeHtml(t("best_price_badge", "Best Price"))}:</strong> ${escapeHtml(bestOpt.platform)} (~₹${bestOpt.fare})</span>
      <button type="button" class="best-inline-btn" id="modalCompareBestBtn">${escapeHtml(t("btn_best_pricing", "Best Pricing"))}</button>
    </div>
  ` : "";

  const legs = Array.isArray(route.legs) ? route.legs : [];
  const legSections = legs
    .filter(leg => (Array.isArray(leg.bookingOptions) && leg.bookingOptions.length) || leg.externalBookingUrl)
    .map(leg => {
      const opts = (leg.bookingOptions && leg.bookingOptions.length)
        ? leg.bookingOptions
        : [{ platform: leg.provider || "Provider", label: leg.externalBookingLabel || "Book Now", url: leg.externalBookingUrl }];
      return `
        <div class="modal-leg">
          <div class="modal-leg-head">
            <span class="modal-leg-title">${icon(leg.mode || "bus")} ${escapeHtml(leg.title || leg.provider)}</span>
            <span class="modal-leg-fare">₹${leg.fare ?? 0}</span>
          </div>
          <div class="modal-platform-row">
            ${opts.map(opt => `
              <a class="platform-btn ${getPlatformClass(opt.platform)}" href="${escapeHtml(opt.url)}" target="_blank" rel="noopener noreferrer">
                ${escapeHtml(opt.label || `Book on ${opt.platform}`)} ↗
              </a>
            `).join("")}
          </div>
        </div>
      `;
    }).join("");

  const fallbackOpts = getRouteBookingButtons(route);
  const contentHtml = legSections || (fallbackOpts.length
    ? `<div class="modal-platform-row">${fallbackOpts.map(opt => `
        <a class="platform-btn ${getPlatformClass(opt.platform)}" href="${escapeHtml(opt.url)}" target="_blank" rel="noopener noreferrer">
          ${escapeHtml(opt.label || `Book on ${opt.platform}`)} ↗
        </a>`).join("")}</div>`
    : `<p class="modal-empty">No external booking needed for this local/walking option.</p>`);

  modalBody.innerHTML = `
    ${bestBanner}
    ${contentHtml}
    <div class="modal-footer-actions">
      <button type="button" class="btn btn-outline" id="modalSavePlanBtn">${escapeHtml(t("btn_save_plan", "Save Trip Plan"))}</button>
      <a class="btn btn-primary" href="details.html?${new URLSearchParams({ id: route.id, from, to, pref, ...(travelDate ? { date: travelDate } : {}) })}">${escapeHtml(t("btn_details", "Details →"))}</a>
    </div>
  `;

  document.getElementById("modalCompareBestBtn")?.addEventListener("click", () => openBestPricingModal(route.id));

  document.getElementById("modalSavePlanBtn")?.addEventListener("click", async () => {
    if (!store.get("safarnamaToken")) {
      toast("Log in first to save planned trips to your calendar.");
      return;
    }
    try {
      const res = await apiFetch("/api/bookings", {
        method: "POST",
        body: JSON.stringify({
          provider: route.provider || "Multi-modal",
          mode: route.type,
          fromName: route.from,
          toName: route.to,
          fare: route.fare,
          travelDate,
          externalUrl: fallbackOpts[0]?.url || route.externalBookingUrl || ""
        })
      });
      toast(`Trip saved (${res.booking.referenceCode}). Complete ticket booking on the platform link above.`);
    } catch (err) {
      toast(err.message || "Could not save trip.");
    }
  });

  modal.hidden = false;
}

document.getElementById("closeModalBtn")?.addEventListener("click", () => {
  document.getElementById("bookingModal").hidden = true;
});
document.getElementById("bookingModal")?.addEventListener("click", e => {
  if (e.target.id === "bookingModal") e.currentTarget.hidden = true;
});

document.getElementById("openBestPricingBtn")?.addEventListener("click", () => openBestPricingModal(null));
document.getElementById("sideBestPriceBtn")?.addEventListener("click", () => openBestPricingModal(null));

function renderList(type) {
  currentType = type;
  const list = trips.filter(r => type === "all" || r.type === type);
  document.getElementById("list").innerHTML = list.map(r => {
    const badges = [];
    if (recommendedIds.includes(r.id)) badges.push(`<span class="tag">Best #${recommendedIds.indexOf(r.id) + 1}</span>`);
    else if (r.id === recommendedId) badges.push('<span class="tag">Recommended</span>');
    if (r.id === cheapestId && pref !== "cheapest") badges.push('<span class="tag tag-cheap">Cheapest</span>');
    if (r.id === fastestId && pref !== "fastest") badges.push('<span class="tag tag-fast">Fastest</span>');

    const statusLabel = r.priceStatus || "Estimated";
    const statusClass = statusLabel === "Provider-verified" ? "verified" : "estimated";
    const departure = Number.isFinite(r.depart) ? formatTime(r.depart) : "Flexible";
    const arrival = Number.isFinite(r.arrival) ? formatTime(r.arrival) : "Est. time";

    const detailQuery = { id: r.id, from, to, pref };
    if (originSource === "browser-gps") detailQuery.originSource = originSource;
    if (travelDate) detailQuery.date = travelDate;

    const bookingBtns = getRouteBookingButtons(r).filter(o => o.category !== "maps").slice(0, 3);
    const segmentChain = (r.legs || []).map(l => l.provider).filter(Boolean).join(" → ");
    const bestOpt = r.bestPricing?.bestPlatform;

    return `
      <article class="route">
        <div class="route-badges">${badges.join("")}</div>
        <div class="route-time-col">
          <div class="time">${escapeHtml(departure)}</div>
          <div class="place">${escapeHtml(r.from)}</div>
        </div>
        <div class="line">${icon(r.type)}</div>
        <div class="end route-time-col">
          <div class="time">${escapeHtml(arrival)}</div>
          <div class="place">${escapeHtml(r.to)}</div>
        </div>
        <div class="info">
          <div class="name">
            ${escapeHtml(r.name)}
            ${r.provider ? `<span class="provider-pill">${escapeHtml(r.provider)}</span>` : ""}
          </div>
          <div class="meta">${formatDuration(r.mins)} • ${r.km} km${segmentChain ? ` • ${escapeHtml(segmentChain)}` : ""}</div>
          <div class="quick-book-row">
            ${bookingBtns.map(opt => `
              <a class="plat-chip ${getPlatformClass(opt.platform)}" href="${escapeHtml(opt.url)}" target="_blank" rel="noopener noreferrer">
                ${escapeHtml(opt.platform)} ↗
              </a>
            `).join("")}
            ${bestOpt ? `
              <button type="button" class="plat-chip plat-best" data-best-id="${escapeHtml(r.id)}">
                ★ ${escapeHtml(t("btn_best_pricing", "Best Pricing"))}: ${escapeHtml(bestOpt.platform)} ₹${bestOpt.fare}
              </button>
            ` : ""}
          </div>
        </div>
        <div class="price">
          <div class="price-top">
            <strong>₹${r.fare}</strong>
            <span class="price-status ${statusClass}">${escapeHtml(statusLabel)}</span>
          </div>
          <div class="card-actions">
            <button type="button" class="book-btn" data-book-id="${escapeHtml(r.id)}">${escapeHtml(t("btn_book", "Book"))}</button>
            <a class="view" href="details.html?${new URLSearchParams(detailQuery)}">${escapeHtml(t("btn_details", "Details →"))}</a>
          </div>
        </div>
      </article>`;
  }).join("") || `
    <div class="empty">
      <p>No routes for this transport type.</p>
      <button type="button" class="btn btn-outline" style="margin-top:12px" onclick="document.querySelector('[data-type=all]').click()">Show All</button>
    </div>`;

  document.querySelectorAll("[data-book-id]").forEach(btn => {
    btn.addEventListener("click", () => openBookingModal(btn.dataset.bookId));
  });
  document.querySelectorAll("[data-best-id]").forEach(btn => {
    btn.addEventListener("click", () => openBestPricingModal(btn.dataset.bestId));
  });
}

function updateBestPricingSideBanner() {
  const agg = getAggregatedBestPricing();
  const topBtn = document.getElementById("openBestPricingBtn");
  const sideCard = document.getElementById("bestPriceSideCard");
  const summaryEl = document.getElementById("bestPriceSummary");
  if (!agg.length) {
    if (topBtn) topBtn.hidden = true;
    if (sideCard) sideCard.hidden = true;
    return;
  }
  const best = agg[0];
  if (topBtn) topBtn.hidden = false;
  if (sideCard && summaryEl) {
    sideCard.hidden = false;
    summaryEl.textContent = `${best.platform} (~₹${best.fare}) is lowest right now${best.savingsVsMax > 0 ? ` — save up to ₹${best.savingsVsMax}` : ""}.`;
  }
}

async function loadRoutes() {
  if (!from || !to) {
    document.getElementById("updated").textContent = "No search";
    document.getElementById("list").innerHTML = `
      <div class="empty">
        <p>Enter a Pickup and Destination to compare routes and booking platforms.</p>
        <a class="btn btn-primary" style="margin-top:14px" href="search.html">Go to Search</a>
      </div>`;
    return;
  }

  document.getElementById("list").innerHTML = '<p class="empty">Finding Bus, Train, Rapido, Auto &amp; Cab options…</p>';
  try {
    const queryObj = { from, to, pref };
    if (originSource === "browser-gps") queryObj.originSource = originSource;
    if (travelDate) queryObj.date = travelDate;
    const data = await apiFetch(`/api/routes/search?${new URLSearchParams(queryObj)}`);
    trips = data.routes || [];
    recommendedId = trips.find(r => r.recommended)?.id || trips[0]?.id;
    recommendedIds = Array.isArray(data.recommendedRouteIds) ? data.recommendedRouteIds : trips.slice(0, 2).map(r => r.id);
    cheapestId = data.cheapestRouteId || null;
    fastestId = data.fastestRouteId || null;

    try {
      sessionStorage.setItem("safarnamaLastRoutes", JSON.stringify(trips));
    } catch { /* ignore */ }

    const anyVerified = trips.some(r => r.priceStatus === "Provider-verified");
    document.getElementById("updated").textContent = `${trips.length} options • ${anyVerified ? "Verified & Est." : "Estimated"}`;

    const banner = document.getElementById("warningsBanner");
    if (banner && Array.isArray(data.warnings) && data.warnings.length) {
      banner.hidden = false;
      banner.innerHTML = `<span>ℹ ${escapeHtml(data.warnings[0])}</span>`;
    } else if (banner) {
      banner.hidden = true;
    }

    updateBestPricingSideBanner();
    renderList(currentType);
  } catch (err) {
    if (typeof ROUTES !== "undefined") {
      trips = ROUTES.filter(r => r.from.toLowerCase() === from.toLowerCase() && r.to.toLowerCase() === to.toLowerCase())
        .map(r => ({ ...r, priceStatus: "Estimated" }));
      if (chosen.sort) trips.sort(chosen.sort);
      recommendedId = trips[0]?.id;
      if (trips.length) {
        document.getElementById("updated").textContent = "Offline estimates";
        renderList(currentType);
        return;
      }
    }
    document.getElementById("updated").textContent = "No route found";
    document.getElementById("list").innerHTML = `
      <div class="empty">
        <p>${escapeHtml(err.message || "Could not find routes for this search.")}</p>
        <a class="btn btn-primary" style="margin-top:14px" href="search.html">Edit Locations</a>
      </div>`;
  }
}

document.querySelectorAll(".tab").forEach(tab => tab.addEventListener("click", () => {
  document.querySelector(".tab.active").classList.remove("active");
  tab.classList.add("active");
  renderList(tab.dataset.type);
}));

document.querySelectorAll(".pref-btn").forEach(btn => btn.addEventListener("click", () => {
  pref = btn.dataset.pref;
  highlightPrefButtons();
  const next = { from, to, pref };
  if (originSource === "browser-gps") next.originSource = originSource;
  if (travelDate) next.date = travelDate;
  history.replaceState(null, "", "results.html?" + new URLSearchParams(next));
  loadRoutes();
}));

window.addEventListener("safarnama:langchange", () => {
  if (trips.length) renderList(currentType);
});

highlightPrefButtons();
loadRoutes();
