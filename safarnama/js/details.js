const params = new URLSearchParams(location.search);
const routeId = params.get("id");
const fromParam = params.get("from") || "Bhawarkuan, Indore";
const toParam = params.get("to") || "Khargone";
const pref = params.get("pref") || "cheapest";

let route = null;
let map = null;
let travelerMarker = null;
let activeTrip = null;

function findCachedLocalRoute() {
  try {
    const list = JSON.parse(sessionStorage.getItem("safarnamaLastRoutes") || "[]");
    const found = list.find(r => r.id === routeId);
    if (found) return found;
  } catch { /* ignore */ }
  if (typeof ROUTES !== "undefined") {
    return ROUTES.find(r => r.id === routeId) || ROUTES[0];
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

  try {
    const planned = await apiFetch(`/api/routes/search?${new URLSearchParams({ from: fromParam, to: toParam, pref })}`);
    const match = (planned.routes || []).find(r => r.id === routeId) || planned.routes?.[0];
    if (match) return match;
  } catch { /* ignore */ }

  return local;
}

function renderRoute(r) {
  route = r;
  const total = formatDuration(route.mins);
  document.getElementById("back").href = "results.html?" + new URLSearchParams({ from: route.from, to: route.to, pref });
  document.getElementById("badge").hidden = !(route.recommended || (route.id && route.id.endsWith("-0") && pref === "balanced"));

  document.getElementById("stats").innerHTML = [
    ["clock", total, "Total Time"],
    ["pin", `${route.km} km`, "Road Distance"],
    ["rupee", `₹${route.fare}`, "Total Cost"]
  ].map(([i, value, label]) => `<div class="stat">${icon(i)}<div><strong>${value}</strong><small>${label}</small></div></div>`).join("");

  const legs = Array.isArray(route.legs) && route.legs.length
    ? route.legs
    : [
        {
          mode: route.type === "walk" ? "auto" : route.type,
          provider: route.provider || "Transport",
          title: `${formatTime(route.depart)} - Depart from ${route.from}`,
          subtitle: route.name,
          fare: route.fare,
          mins: route.mins,
          tip: "Verify destination board before boarding."
        },
        {
          mode: "walk",
          provider: "Last Mile",
          title: `${formatTime(route.depart + route.mins)} - Reach ${route.to}`,
          subtitle: "Auto / Walking (~1.5 km)",
          fare: 20,
          mins: 10
        }
      ];

  document.getElementById("timeline").innerHTML = legs.map(leg => `
    <li>
      <span class="dot"></span>
      ${icon(leg.mode || "bus")}
      <div>
        <strong>${escapeHtml(leg.title)} <span class="leg-meta">${escapeHtml(leg.provider || "")} • ₹${leg.fare ?? 0}</span></strong>
        <p>${leg.depart !== undefined ? `${formatTime(leg.depart)} • ` : ""}${formatDuration(leg.mins || 0)} • ${escapeHtml(leg.subtitle || "")}</p>
        ${leg.tip ? `<p class="leg-tip">Tip: ${escapeHtml(leg.tip)}</p>` : ""}
      </div>
    </li>
  `).join("");

  if (Array.isArray(route.checklist) && route.checklist.length) {
    document.getElementById("checklistPanel").hidden = false;
    document.getElementById("checklist").innerHTML = route.checklist.map(item => `<li>${escapeHtml(item)}</li>`).join("");
  }

  initSaveButton();
  renderMap();
}

function initSaveButton() {
  const save = document.getElementById("save");
  const saved = () => store.getJson("safarnamaSaved", []);
  function paintSave() {
    save.innerHTML = icon("bookmark") + (saved().includes(route.id) ? "Saved ✓" : "Save Route");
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
        toast(isSaved ? "Removed from saved routes." : "Route saved to your account!");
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

  document.getElementById("mapProvider").textContent = route.mapsProvider || "Real Road Route";

  if (window.L) {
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
    const midPoint = poly[Math.floor(poly.length / 2)];
    L.tooltip({ permanent: true, direction: "top" }).setLatLng(midPoint).setContent(`<b>${total} • ${route.km} km</b>`).addTo(map);
    map.fitBounds(line.getBounds(), { padding: [70, 70] });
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
  document.getElementById("liveBox").hidden = false;
  document.getElementById("trackingCode").textContent = trip.trackingCode;
  document.getElementById("tripProgress").textContent = `${Math.round(trip.progressPct)}% complete • Status: ${trip.status.toUpperCase()}`;
  document.getElementById("tripCheckpoint").textContent = trip.lastCheckpoint || "Journey active";
  document.getElementById("openTrackerLink").href = `track.html?code=${encodeURIComponent(trip.trackingCode)}`;

  if (map && window.L && Number.isFinite(trip.currentLat) && Number.isFinite(trip.currentLng)) {
    if (!travelerMarker) {
      travelerMarker = L.circleMarker([trip.currentLat, trip.currentLng], {
        radius: 11,
        color: "#fff",
        weight: 3,
        fillColor: "#fb6a0a",
        fillOpacity: 1
      }).addTo(map).bindTooltip("You (Live)", { permanent: true, direction: "top" });
    } else {
      travelerMarker.setLatLng([trip.currentLat, trip.currentLng]);
    }
  }
}

document.getElementById("start").addEventListener("click", async () => {
  if (!route) return;
  try {
    const startBtn = document.getElementById("start");
    startBtn.disabled = true;
    const res = await apiFetch("/api/trips/start", {
      method: "POST",
      body: JSON.stringify({
        route,
        travelerName: store.get("safarnamaUser") || "Guest Traveler"
      })
    });
    updateLiveTripUI(res.trip);
    toast(`Journey started! Tracking code: ${res.trip.trackingCode}`);
  } catch (err) {
    toast(err.message || "Could not start live tracking.");
  } finally {
    document.getElementById("start").disabled = false;
  }
});

document.getElementById("bookBtn").addEventListener("click", async () => {
  if (!route) return;
  try {
    const res = await apiFetch("/api/bookings", {
      method: "POST",
      body: JSON.stringify({
        provider: route.provider || "redBus / MP Bus",
        mode: route.type,
        fromName: route.from,
        toName: route.to,
        fare: route.fare,
        tripId: activeTrip?.id || null
      })
    });
    toast(`Booking Confirmed! Ref: ${res.booking.referenceCode} (${res.booking.provider} • ₹${res.booking.fare})`);
  } catch (err) {
    toast(err.message || "Booking failed.");
  }
});

document.getElementById("simulateStepBtn").addEventListener("click", async () => {
  if (!activeTrip) return;
  try {
    const res = await apiFetch(`/api/trips/${encodeURIComponent(activeTrip.trackingCode)}/simulate-step`, { method: "POST" });
    updateLiveTripUI(res.trip);
    toast(res.trip.lastCheckpoint);
  } catch (err) {
    toast(err.message);
  }
});

document.getElementById("sendGpsBtn").addEventListener("click", () => {
  if (!activeTrip) return;
  if (!navigator.geolocation) {
    toast("Browser geolocation unavailable. Use Simulate Next Stop.");
    return;
  }
  navigator.geolocation.getCurrentPosition(
    async pos => {
      try {
        const res = await apiFetch(`/api/trips/${encodeURIComponent(activeTrip.trackingCode)}/location`, {
          method: "POST",
          body: JSON.stringify({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            checkpoint: "Live GPS ping from student device"
          })
        });
        updateLiveTripUI(res.trip);
        toast("Live GPS coordinates updated for parents!");
      } catch (err) {
        toast(err.message);
      }
    },
    () => toast("Location permission denied. Use Simulate Next Stop instead.")
  );
});

document.getElementById("completeTripBtn").addEventListener("click", async () => {
  if (!activeTrip) return;
  try {
    const res = await apiFetch(`/api/trips/${encodeURIComponent(activeTrip.trackingCode)}/complete`, { method: "POST" });
    updateLiveTripUI(res.trip);
    toast("Marked safely arrived! Parents notified.");
  } catch (err) {
    toast(err.message);
  }
});

document.getElementById("sosBtn").addEventListener("click", async () => {
  if (!activeTrip) return;
  try {
    const res = await apiFetch(`/api/trips/${encodeURIComponent(activeTrip.trackingCode)}/sos`, {
      method: "POST",
      body: JSON.stringify({ message: "SOS Alert! Student requested immediate parent check-in." })
    });
    updateLiveTripUI(res.trip);
    toast("SOS Alert sent to linked parent dashboard!");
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
    prompt("Copy this tracking link for your parents:", url);
  }
});

resolveRoute().then(r => {
  if (!r) {
    toast("Route not found. Redirecting to search...");
    setTimeout(() => { location.href = "search.html"; }, 1200);
    return;
  }
  renderRoute(r);
});
