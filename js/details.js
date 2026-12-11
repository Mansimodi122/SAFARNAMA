const params = new URLSearchParams(location.search);
const routeId = params.get("id");
const fromParam = params.get("from") || "";
const toParam = params.get("to") || "";
const pref = params.get("pref") || "cheapest";
const originSource = params.get("originSource") || "manual";
const dateParam = params.get("date") || new Date().toISOString().slice(0, 10);

let route = null;
let map = null;
let travelerMarker = null;
let activeTrip = null;
let gpsWatchId = null;
let lastGpsSentAt = 0;
let transferMarkers = [];

function formatSourceLabel(source) {
  if (source === "gps") return "REAL GPS";
  if (source === "simulated") return "SIMULATED";
  if (source === "manual") return "CHECK-IN";
  return "START";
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

function switchDetailTab(panelId) {
  document.querySelectorAll(".detail-tab").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.panel === panelId);
  });
  document.querySelectorAll(".tab-panel").forEach(panel => {
    panel.hidden = panel.id !== panelId;
  });
}

document.querySelectorAll(".detail-tab").forEach(btn => {
  btn.addEventListener("click", () => switchDetailTab(btn.dataset.panel));
});

function stopBrowserGpsWatch() {
  if (gpsWatchId !== null && navigator.geolocation) {
    navigator.geolocation.clearWatch(gpsWatchId);
    gpsWatchId = null;
  }
  const gpsBtn = document.getElementById("sendGpsBtn");
  if (gpsBtn) gpsBtn.textContent = "Start GPS";
}

function findCachedLocalRoute() {
  try {
    const direct = sessionStorage.getItem(`safarnamaRoute:${routeId}`);
    if (direct) return JSON.parse(direct);
    const list = JSON.parse(sessionStorage.getItem("safarnamaLastRoutes") || "[]");
    const found = list.find(r => r.id === routeId);
    if (found) return found;
  } catch { /* ignore */ }
  if (typeof ROUTES !== "undefined" && routeId) {
    return ROUTES.find(r => r.id === routeId) || null;
  }
  return null;
}

async function resolveRoute() {
  const local = findCachedLocalRoute();
  if (local && local.legs && local.polyline) return local;

  if (routeId) {
    try {
      const res = await apiFetch(`/api/routes/${encodeURIComponent(routeId)}`);
      if (res.route) return res.route;
    } catch { /* fallback to re-plan */ }
  }

  if (fromParam && toParam) {
    try {
      const query = { from: fromParam, to: toParam, pref };
      if (originSource === "browser-gps") query.originSource = originSource;
      if (dateParam) query.date = dateParam;
      const planned = await apiFetch(`/api/routes/search?${new URLSearchParams(query)}`);
      const match = (planned.routes || []).find(r => r.id === routeId) || planned.routes?.[0];
      if (match) return match;
    } catch { /* ignore */ }
  }

  return local;
}

function getAllBookingButtons(r) {
  if (Array.isArray(r.bookingOptions) && r.bookingOptions.length) {
    return r.bookingOptions;
  }
  const collected = [];
  const seen = new Set();
  for (const leg of r.legs || []) {
    for (const opt of leg.bookingOptions || []) {
      if (!opt?.url || opt.category === "maps") continue;
      if (!seen.has(opt.platform)) {
        seen.add(opt.platform);
        collected.push(opt);
      }
    }
  }
  if (!collected.length && r.externalBookingUrl) {
    collected.push({
      platform: r.provider || "Provider",
      label: r.externalBookingLabel || "Book Online",
      url: r.externalBookingUrl
    });
  }
  return collected;
}

function renderBestPricingPanel(r) {
  const box = document.getElementById("bestPricingBox");
  const toggleBtn = document.getElementById("toggleBestPricingBtn");
  const bp = r.bestPricing;
  if (!box || !toggleBtn) return;

  if (!bp || !Array.isArray(bp.options) || !bp.options.length) {
    toggleBtn.hidden = true;
    box.hidden = true;
    return;
  }

  toggleBtn.hidden = false;
  const best = bp.bestPlatform || bp.options[0];
  box.innerHTML = `
    <div class="bp-winner">
      <div>
        <span class="bp-badge">★ ${escapeHtml(t("best_price_badge", "Best Price"))}</span>
        <strong>${escapeHtml(best.platform)} (~₹${best.fare})</strong>
        <small>${escapeHtml(best.product)} • ${formatDuration(best.mins)}${best.savingsVsMax > 0 ? ` • ${escapeHtml(t("save_up_to", "Save"))} ₹${best.savingsVsMax}` : ""}</small>
      </div>
      <a class="platform-btn ${getPlatformClass(best.platform)}" href="${escapeHtml(best.url)}" target="_blank" rel="noopener noreferrer">
        ${escapeHtml(t("book_now", "Book Now"))} ↗
      </a>
    </div>
    <div class="bp-list">
      ${bp.options.map(opt => `
        <div class="bp-row ${opt.rank === 1 ? "is-best" : ""}">
          <div class="bp-left">
            <span class="plat-mini ${getPlatformClass(opt.platform)}">${escapeHtml(opt.platform)}</span>
            <span class="bp-prod">${escapeHtml(opt.product)}</span>
          </div>
          <div class="bp-right">
            <span class="bp-price">₹${opt.fare}</span>
            ${opt.savingsVsMax > 0 ? `<span class="bp-save">-${escapeHtml("₹" + opt.savingsVsMax)}</span>` : ""}
            <a class="bp-go" href="${escapeHtml(opt.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t("btn_book", "Book"))} ↗</a>
          </div>
        </div>
      `).join("")}
    </div>
    <p class="bp-note">Estimated cross-app comparison. Tap Book to verify live fare.</p>
  `;
}

document.getElementById("toggleBestPricingBtn")?.addEventListener("click", () => {
  const box = document.getElementById("bestPricingBox");
  if (!box) return;
  box.hidden = !box.hidden;
  document.getElementById("toggleBestPricingBtn").classList.toggle("active", !box.hidden);
});

function renderRoute(r) {
  route = r;
  const total = formatDuration(route.mins);
  const backEl = document.getElementById("back");
  if (pref === "custom") {
    backEl.href = `search.html?${new URLSearchParams({ from: route.from, to: route.to, date: dateParam })}`;
    backEl.textContent = "Edit Plan";
  } else {
    const backObj = { from: route.from, to: route.to, pref };
    if (originSource === "browser-gps") backObj.originSource = originSource;
    const dateInput = document.getElementById("tripTravelDate");
    if (dateInput && !dateInput.value) dateInput.value = route.travelDate || dateParam;
    if (dateInput?.value) backObj.date = dateInput.value;
    backEl.href = "results.html?" + new URLSearchParams(backObj);
  }

  const dateInput = document.getElementById("tripTravelDate");
  if (dateInput && !dateInput.value) {
    dateInput.value = route.travelDate || dateParam;
  }

  const heading = document.getElementById("routeHeading");
  const sub = document.getElementById("routeSub");
  if (heading) heading.textContent = `${route.from} → ${route.to}`;
  if (sub) sub.textContent = `${route.name || "Journey Plan"}${route.provider ? ` • ${route.provider}` : ""}`;

  document.getElementById("badge").hidden = !(route.recommended || (route.id && route.id.endsWith("-0") && pref === "balanced"));

  const priceLabel = route.priceStatus || "Estimated";
  const pricePill = document.getElementById("overallPriceStatus");
  if (pricePill) {
    pricePill.textContent = priceLabel;
    pricePill.className = `price-pill ${priceLabel === "Provider-verified" ? "verified" : "estimated"}`;
  }

  const waitLabel = route.waitMins ? `+${route.waitMins}m wait` : "Door-to-door";
  document.getElementById("stats").innerHTML = [
    ["clock", total, waitLabel],
    ["pin", `${route.km} km`, "Distance"],
    ["rupee", `₹${route.fare}`, `${priceLabel}`]
  ].map(([i, value, label]) => `<div class="stat">${icon(i)}<div><strong>${value}</strong><small>${escapeHtml(label)}</small></div></div>`).join("");

  const packageEl = document.getElementById("journeyPackage");
  if (packageEl) {
    const departLabel = Number.isFinite(route.depart) ? formatTime(route.depart) : "Flexible";
    const arrivalLabel = Number.isFinite(route.arrival) ? formatTime(route.arrival) : "Est. time";
    const changes = Math.max(0, (route.legs?.length || 1) - 1);
    packageEl.innerHTML = [
      ["Departure", departLabel],
      ["Arrival", arrivalLabel],
      ["Segments", String(changes + 1)]
    ].map(([label, value]) => `<div class="package-item"><small>${escapeHtml(label)}</small><strong>${escapeHtml(value)}</strong></div>`).join("");
  }

  const bookingHub = document.getElementById("bookingHub");
  const bookingButtons = document.getElementById("bookingButtons");
  const allBookingOpts = getAllBookingButtons(route);
  if (bookingHub && bookingButtons) {
    bookingHub.hidden = false;
    if (allBookingOpts.length) {
      bookingButtons.innerHTML = allBookingOpts.map(opt => `
        <a class="platform-btn ${getPlatformClass(opt.platform)}" href="${escapeHtml(opt.url)}" target="_blank" rel="noopener noreferrer">
          ${escapeHtml(opt.label || `Book on ${opt.platform}`)} ↗
        </a>
      `).join("");
    } else {
      bookingButtons.innerHTML = `<span class="muted-note">Local/walking route — tap Best Pricing to compare ride apps.</span>`;
    }
    renderBestPricingPanel(route);
  }

  const extLink = document.getElementById("externalBookLink");
  const primaryExt = route.bestPricing?.bestPlatform || allBookingOpts[0];
  if (extLink && primaryExt?.url) {
    extLink.hidden = false;
    extLink.href = primaryExt.url;
    extLink.textContent = `${primaryExt.label || `Book on ${primaryExt.platform}`} ↗`;
  } else if (extLink) {
    extLink.hidden = true;
  }

  const legs = Array.isArray(route.legs) && route.legs.length
    ? route.legs
    : [
        {
          mode: route.type === "walk" ? "auto" : route.type,
          provider: route.provider || "Transport",
          title: `${route.from} → ${route.to}`,
          subtitle: route.name,
          fare: route.fare,
          mins: route.mins,
          waitMins: 0,
          priceStatus: "Estimated",
          bookingOptions: allBookingOpts
        }
      ];

  document.getElementById("timeline").innerHTML = legs.map((leg, idx) => {
    const waitTxt = leg.waitMins ? ` (+${leg.waitMins}m wait)` : "";
    const distTxt = leg.distanceKm ? ` • ${leg.distanceKm} km` : "";
    const swapHtml = Array.isArray(leg.swapOptions) && leg.swapOptions.length > 1
      ? `<div class="swap-row">
          <label for="swap-${idx}">Mode:</label>
          <select id="swap-${idx}" class="leg-swap" data-leg-index="${idx}">
            ${leg.swapOptions.map(opt => `<option value="${escapeHtml(opt.id)}" ${opt.id === leg.selectedOptionId ? "selected" : ""}>${escapeHtml(opt.provider)} — ₹${opt.fare} (${opt.mins}m)</option>`).join("")}
          </select>
        </div>`
      : "";

    const legOpts = Array.isArray(leg.bookingOptions) && leg.bookingOptions.length
      ? leg.bookingOptions
      : (leg.externalBookingUrl ? [{ platform: leg.provider || "Book", label: leg.externalBookingLabel || "Book Now", url: leg.externalBookingUrl }] : []);

    const legBookHtml = legOpts.length
      ? `<div class="leg-book-row">
          ${legOpts.map(opt => `
            <a class="leg-book-btn ${getPlatformClass(opt.platform)}" href="${escapeHtml(opt.url)}" target="_blank" rel="noopener noreferrer">
              ${escapeHtml(opt.label || opt.platform)} ↗
            </a>
          `).join("")}
        </div>`
      : "";

    return `
      <li>
        <span class="dot"></span>
        ${icon(leg.mode || "bus")}
        <div>
          <div class="leg-top">
            <strong>${escapeHtml(leg.title)}</strong>
            <span class="leg-meta">₹${leg.fare ?? 0}</span>
          </div>
          <p class="leg-sub">${Number.isFinite(leg.depart) ? `${formatTime(leg.depart)} • ` : ""}${formatDuration(leg.mins || 0)}${escapeHtml(waitTxt)}${escapeHtml(distTxt)} • ${escapeHtml(leg.provider || "")}</p>
          ${swapHtml}
          ${legBookHtml}
        </div>
      </li>
    `;
  }).join("");

  document.querySelectorAll(".leg-swap").forEach(sel => {
    sel.addEventListener("change", async () => {
      const legIndex = Number(sel.dataset.legIndex);
      const optionId = sel.value;
      try {
        const res = await apiFetch("/api/routes/customize", {
          method: "POST",
          body: JSON.stringify({ route, legIndex, optionId })
        });
        if (res.route) {
          renderRoute(res.route);
          toast("Updated & recalculated.");
        }
      } catch (err) {
        toast(err.message || "Could not swap segment.");
      }
    });
  });

  if (Array.isArray(route.checklist) && route.checklist.length) {
    document.getElementById("checklist").innerHTML = route.checklist.map(item => `<li>${escapeHtml(item)}</li>`).join("");
  } else {
    document.getElementById("checklist").innerHTML = "<li>Keep small cash handy and verify departure stand before boarding.</li>";
  }

  initSaveButton();
  renderMap();
}

function initSaveButton() {
  const save = document.getElementById("save");
  const saved = () => store.getJson("safarnamaSaved", []);
  function paintSave() {
    save.innerHTML = icon("bookmark") + (saved().includes(route.id) ? t("btn_saved", "Saved ✓") : t("btn_save", "Save"));
  }
  save.onclick = async () => {
    const list = saved();
    const isSaved = list.includes(route.id);
    const next = isSaved ? list.filter(id => id !== route.id) : [...list, route.id];
    store.set("safarnamaSaved", JSON.stringify(next));
    paintSave();

    if (store.get("safarnamaToken")) {
      try {
        if (isSaved) {
          await apiFetch(`/api/saved-routes/${encodeURIComponent(route.id)}`, { method: "DELETE" });
        } else {
          await apiFetch("/api/saved-routes", { method: "POST", body: JSON.stringify({ route }) });
        }
        toast(isSaved ? "Removed from saved routes." : "Route saved!");
      } catch { /* local save already worked */ }
    }
  };
  paintSave();
}

function renderMap() {
  const a = route.originCoords || (typeof PLACES !== "undefined" && PLACES[route.from]) || [22.7196, 75.8577];
  const b = route.destCoords || (typeof PLACES !== "undefined" && PLACES[route.to]) || [21.8234, 75.6139];
  const poly = Array.isArray(route.polyline) && route.polyline.length > 1 ? route.polyline : [a, b];
  const total = formatDuration(route.mins);

  document.getElementById("mapProvider").textContent = route.estimatedFallback
    ? "Estimated road corridor"
    : route.mapsProvider || "Road route";

  if (window.L) {
    if (map) {
      map.remove();
      map = null;
      travelerMarker = null;
      transferMarkers = [];
    }
    map = L.map("map", { zoomControl: false });
    const tiles = location.protocol === "file:"
      ? "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png"
      : "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
    L.tileLayer(tiles, { attribution: "&copy; OpenStreetMap contributors" }).addTo(map);
    const line = L.polyline(poly, { color: "#3b82f6", weight: 6 }).addTo(map);
    [[a, route.from, "#22a447"], [b, route.to, "#e53935"]].forEach(([point, name, color]) => {
      L.circleMarker(point, { radius: 10, color: "#fff", weight: 3, fillColor: color, fillOpacity: 1 })
        .addTo(map).bindTooltip(name, { permanent: true, direction: "bottom", offset: [0, 8], className: "map-label" });
    });
    const transferPoints = [
      [route.originBusStandCoords, route.originBusStand || "Origin stand", 0],
      [route.destBusStandCoords, route.destBusStand || "Destination stand", 1]
    ];
    for (const [point, label, legIndex] of transferPoints) {
      if (!Array.isArray(point) || point.length !== 2 || point.some(value => !Number.isFinite(value))) continue;
      const isNearEndpoint = [a, b].some(endpoint => Math.abs(endpoint[0] - point[0]) < 0.0005 && Math.abs(endpoint[1] - point[1]) < 0.0005);
      if (isNearEndpoint) continue;
      const marker = L.circleMarker(point, {
        radius: 8, color: "#fff", weight: 2, fillColor: "#7c3aed", fillOpacity: 1
      }).addTo(map).bindTooltip(label, { direction: "top" });
      marker.on("click", () => {
        switchDetailTab("routePanel");
        const timelineLeg = document.querySelector(`#timeline li:nth-child(${legIndex + 1})`);
        timelineLeg?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
      transferMarkers.push(marker);
    }
    const midPoint = poly[Math.floor(poly.length / 2)];
    L.tooltip({ permanent: true, direction: "top" }).setLatLng(midPoint).setContent(`<b>${total} • ${route.km} km</b>`).addTo(map);
    const fitPoints = [...line.getLatLngs(), ...transferMarkers.map(marker => marker.getLatLng())];
    map.fitBounds(L.latLngBounds(fitPoints), { padding: [70, 70] });
    document.getElementById("zoomIn").onclick = () => map.zoomIn();
    document.getElementById("zoomOut").onclick = () => map.zoomOut();
  } else {
    document.querySelector(".zoom").hidden = true;
    document.getElementById("map").innerHTML = `<svg viewBox="0 0 600 560" width="100%" height="100%">
      <path d="M120 420C200 380 230 390 290 310S420 250 470 150" fill="none" stroke="#3b82f6" stroke-width="8" stroke-linecap="round"/>
      <circle cx="120" cy="420" r="13" fill="#22a447"/><circle cx="470" cy="150" r="13" fill="#e53935"/>
      <g font-weight="700" font-size="20" text-anchor="middle"><text x="120" y="458">${escapeHtml(route.from)}</text><text x="470" y="122">${escapeHtml(route.to)}</text><text x="270" y="270">${total} • ${route.km} km</text></g></svg>`;
  }
}

function updateLiveTripUI(trip) {
  activeTrip = trip;
  switchDetailTab("trackPanel");
  document.getElementById("trackPrompt").hidden = true;
  document.getElementById("liveBox").hidden = false;
  document.getElementById("trackingCode").textContent = trip.trackingCode;
  const trackingState = trip.trackingConsent ? trip.status.toUpperCase() : "STOPPED";
  document.getElementById("tripProgress").textContent = `${Math.round(trip.progressPct)}% • ${trackingState}`;
  document.getElementById("tripCheckpoint").textContent = trip.lastCheckpoint || "Journey active";
  document.getElementById("openTrackerLink").href = `track.html?code=${encodeURIComponent(trip.trackingCode)}`;

  const badge = document.getElementById("locationSourceBadge");
  if (badge) {
    badge.textContent = formatSourceLabel(trip.locationSource);
    badge.className = `source-badge source-${trip.locationSource || "start"}`;
  }
  const consentBox = document.getElementById("shareParentConsent");
  if (consentBox) consentBox.checked = trip.shareWithParents !== false;

  if (map && window.L && Number.isFinite(trip.currentLat) && Number.isFinite(trip.currentLng)) {
    const markerLabel = trip.locationSource === "simulated"
      ? "Demo Simulated"
      : trip.locationSource === "gps"
        ? "You (Live GPS)"
        : "You (Check-in)";
    if (!travelerMarker) {
      travelerMarker = L.circleMarker([trip.currentLat, trip.currentLng], {
        radius: 11, color: "#fff", weight: 3,
        fillColor: trip.locationSource === "simulated" ? "#7c3aed" : "#fb6a0a", fillOpacity: 1
      }).addTo(map).bindTooltip(markerLabel, { permanent: true, direction: "top" });
    } else {
      travelerMarker.setLatLng([trip.currentLat, trip.currentLng]);
      travelerMarker.setStyle({ fillColor: trip.locationSource === "simulated" ? "#7c3aed" : "#fb6a0a" });
      travelerMarker.setTooltipContent(markerLabel);
    }
  }
}

document.getElementById("start").addEventListener("click", async () => {
  if (!route) return;
  if (!store.get("safarnamaToken")) {
    toast("Log in as a Student or Traveler to start live parent tracking.");
    return;
  }
  try {
    const startBtn = document.getElementById("start");
    startBtn.disabled = true;
    const res = await apiFetch("/api/trips/start", {
      method: "POST",
      body: JSON.stringify({
        route,
        travelDate: document.getElementById("tripTravelDate")?.value || dateParam
      })
    });
    updateLiveTripUI(res.trip);
    toast(`Live tracking started (${res.trip.trackingCode})`);
  } catch (err) {
    toast(err.message || "Could not start live tracking.");
  } finally {
    document.getElementById("start").disabled = false;
  }
});

document.getElementById("bookBtn").addEventListener("click", async () => {
  if (!route) return;
  if (!store.get("safarnamaToken")) {
    toast("Log in to save a trip record, or click any platform button above to book directly.");
    return;
  }
  try {
    const extUrl = getAllBookingButtons(route)[0]?.url || route.externalBookingUrl || "";
    const res = await apiFetch("/api/bookings", {
      method: "POST",
      body: JSON.stringify({
        provider: route.provider || "redBus / MP Bus",
        mode: route.type,
        fromName: route.from,
        toName: route.to,
        fare: route.fare,
        travelDate: document.getElementById("tripTravelDate")?.value || dateParam,
        externalUrl: extUrl,
        tripId: activeTrip?.id || null
      })
    });
    toast(`Saved (${res.booking.referenceCode}). Complete booking on the platform link.`);
  } catch (err) {
    toast(err.message || "Could not save planned booking.");
  }
});

document.getElementById("simulateStepBtn").addEventListener("click", async () => {
  if (!activeTrip) return;
  try {
    const res = await apiFetch(`/api/trips/${encodeURIComponent(activeTrip.trackingCode)}/simulate-step`, { method: "POST" });
    updateLiveTripUI(res.trip);
    toast(`${res.trip.lastCheckpoint} (Demo simulation)`);
  } catch (err) {
    toast(err.message);
  }
});

document.getElementById("sendGpsBtn").addEventListener("click", () => {
  if (!activeTrip) return;
  if (!navigator.geolocation) {
    toast("Browser geolocation unavailable. Use Check-in.");
    return;
  }
  if (gpsWatchId !== null) {
    stopBrowserGpsWatch();
    toast("GPS paused.");
    return;
  }

  const sendPosition = async (pos, force = false) => {
    const now = Date.now();
    if (!force && now - lastGpsSentAt < 5000) return;
    lastGpsSentAt = now;
    try {
      const res = await apiFetch(`/api/trips/${encodeURIComponent(activeTrip.trackingCode)}/location`, {
        method: "POST",
        body: JSON.stringify({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          source: "gps",
          resumeConsent: true,
          checkpoint: `Live GPS (±${Math.round(pos.coords.accuracy || 0)}m)`
        })
      });
      updateLiveTripUI(res.trip);
    } catch (err) {
      toast(err.message);
      stopBrowserGpsWatch();
    }
  };

  navigator.geolocation.getCurrentPosition(
    async pos => {
      await sendPosition(pos, true);
      toast("Live GPS active!");
      document.getElementById("sendGpsBtn").textContent = "Pause GPS";
      gpsWatchId = navigator.geolocation.watchPosition(
        watchPos => sendPosition(watchPos, false),
        () => {
          stopBrowserGpsWatch();
          toast("GPS signal lost.");
        },
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
      );
    },
    () => toast("Location permission denied."),
    { enableHighAccuracy: true, timeout: 10000 }
  );
});

document.getElementById("stopTrackingBtn").addEventListener("click", async () => {
  if (!activeTrip) return;
  stopBrowserGpsWatch();
  try {
    const res = await apiFetch(`/api/trips/${encodeURIComponent(activeTrip.trackingCode)}/stop-tracking`, { method: "POST" });
    updateLiveTripUI(res.trip);
    toast("Live tracking stopped.");
  } catch (err) {
    toast(err.message || "Could not stop tracking.");
  }
});

document.getElementById("shareParentConsent").addEventListener("change", async event => {
  if (!activeTrip) return;
  try {
    const res = await apiFetch(`/api/trips/${encodeURIComponent(activeTrip.trackingCode)}/consent`, {
      method: "POST",
      body: JSON.stringify({ shareWithParents: event.target.checked })
    });
    updateLiveTripUI(res.trip);
    toast(event.target.checked ? "Parent sharing enabled." : "Parent sharing paused.");
  } catch (err) {
    toast(err.message);
  }
});

document.getElementById("manualLocToggleBtn").addEventListener("click", () => {
  const form = document.getElementById("manualLocForm");
  form.hidden = !form.hidden;
  if (!form.hidden) document.getElementById("manualPlaceInput").focus();
});

document.getElementById("manualLocForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!activeTrip) return;
  const raw = document.getElementById("manualPlaceInput").value.trim();
  if (!raw) return;

  let lat, lng, label = raw;
  const coordMatch = raw.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  try {
    if (coordMatch) {
      lat = Number(coordMatch[1]);
      lng = Number(coordMatch[2]);
    } else {
      const search = await apiFetch(`/api/places/search?q=${encodeURIComponent(raw)}`);
      const hit = (search.places || []).find(p => Number.isFinite(p.lat) && Number.isFinite(p.lng));
      if (!hit) {
        toast("Location not found. Try a nearby town or lat,lng.");
        return;
      }
      lat = hit.lat;
      lng = hit.lng;
      label = hit.name;
    }

    const res = await apiFetch(`/api/trips/${encodeURIComponent(activeTrip.trackingCode)}/location`, {
      method: "POST",
      body: JSON.stringify({
        lat, lng, source: "manual", resumeConsent: true, checkpoint: `Check-in: ${label}`
      })
    });
    updateLiveTripUI(res.trip);
    document.getElementById("manualPlaceInput").value = "";
    document.getElementById("manualLocForm").hidden = true;
    toast(`Location updated: ${label}`);
  } catch (err) {
    toast(err.message || "Could not update location.");
  }
});

document.getElementById("completeTripBtn").addEventListener("click", async () => {
  if (!activeTrip) return;
  stopBrowserGpsWatch();
  try {
    const res = await apiFetch(`/api/trips/${encodeURIComponent(activeTrip.trackingCode)}/complete`, { method: "POST" });
    updateLiveTripUI(res.trip);
    toast("Marked arrived safely!");
  } catch (err) {
    toast(err.message);
  }
});

window.addEventListener("beforeunload", stopBrowserGpsWatch);

document.getElementById("sosBtn").addEventListener("click", async () => {
  if (!activeTrip) return;
  try {
    const res = await apiFetch(`/api/trips/${encodeURIComponent(activeTrip.trackingCode)}/sos`, {
      method: "POST",
      body: JSON.stringify({ message: "SOS Alert! Student requested immediate check-in." })
    });
    updateLiveTripUI(res.trip);
    toast("SOS Alert sent to parent dashboard!");
  } catch (err) {
    toast(err.message);
  }
});

document.getElementById("copyShareBtn").addEventListener("click", async () => {
  if (!activeTrip) return;
  const url = `${location.origin}/pages/track.html?code=${encodeURIComponent(activeTrip.trackingCode)}`;
  try {
    await navigator.clipboard.writeText(url);
    toast("Tracking link copied!");
  } catch {
    prompt("Copy tracking link:", url);
  }
});

window.addEventListener("safarnama:langchange", () => {
  if (route) {
    renderBestPricingPanel(route);
    initSaveButton();
  }
});

resolveRoute().then(r => {
  if (!r) {
    toast("Route not found. Redirecting to search...");
    setTimeout(() => { location.href = "search.html"; }, 1000);
    return;
  }
  renderRoute(r);
});
