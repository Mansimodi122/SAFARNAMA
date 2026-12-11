const urlParams = new URLSearchParams(location.search);
let selectedCode = (urlParams.get("code") || "").trim().toUpperCase();
let activeTrip = null;
let map = null;
let routeLine = null;
let originMarker = null;
let destMarker = null;
let liveMarker = null;
let pollTimer = null;

function ensureMap() {
  if (map || !window.L) return;
  map = L.map("trackMap", { zoomControl: true });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap contributors"
  }).addTo(map);
}

function formatSourceBadge(source) {
  if (source === "gps") return "REAL GPS";
  if (source === "simulated") return "SIMULATED (DEMO)";
  if (source === "manual") return "MANUAL";
  return "START";
}

function paintTripOnMap(trip) {
  if (!trip || !window.L) return;
  document.getElementById("mapEmpty").hidden = true;
  ensureMap();

  const poly = trip.route?.polyline?.length > 1
    ? trip.route.polyline
    : [[trip.currentLat, trip.currentLng]];
  const origin = trip.route?.originCoords || poly[0];
  const dest = trip.route?.destCoords || poly[poly.length - 1];

  if (routeLine) map.removeLayer(routeLine);
  if (originMarker) map.removeLayer(originMarker);
  if (destMarker) map.removeLayer(destMarker);
  if (liveMarker) map.removeLayer(liveMarker);

  if (poly.length > 1) {
    routeLine = L.polyline(poly, { color: "#3b82f6", weight: 5 }).addTo(map);
  }

  originMarker = L.circleMarker(origin, {
    radius: 8, color: "#fff", weight: 2, fillColor: "#22a447", fillOpacity: 1
  }).addTo(map).bindTooltip(trip.fromName, { direction: "bottom" });

  destMarker = L.circleMarker(dest, {
    radius: 8, color: "#fff", weight: 2, fillColor: "#e53935", fillOpacity: 1
  }).addTo(map).bindTooltip(trip.toName, { direction: "bottom" });

  liveMarker = L.circleMarker([trip.currentLat, trip.currentLng], {
    radius: 12,
    color: "#fff",
    weight: 3,
    fillColor: trip.status === "sos" ? "#d32f2f" : "#fb6a0a",
    fillOpacity: 1
  }).addTo(map).bindTooltip(`${trip.travelerName} (${Math.round(trip.progressPct)}%)`, {
    permanent: true,
    direction: "top"
  });

  if (routeLine) {
    map.fitBounds(routeLine.getBounds(), { padding: [55, 55] });
  } else {
    map.setView([trip.currentLat, trip.currentLng], 12);
  }
}

function renderActiveTrip(trip) {
  activeTrip = trip;
  selectedCode = trip.trackingCode;

  document.getElementById("activeTripCard").hidden = false;
  document.getElementById("historyCard").hidden = false;
  document.getElementById("codeInput").value = trip.trackingCode;

  const pill = document.getElementById("tripStatusPill");
  pill.textContent = trip.trackingConsent === false && trip.status === "active"
    ? "STOPPED"
    : trip.status.toUpperCase();
  pill.className = `pill ${trip.status === "completed" ? "completed" : trip.status === "sos" ? "sos" : ""}`;

  const sourcePill = document.getElementById("tripSourcePill");
  if (sourcePill) {
    sourcePill.textContent = formatSourceBadge(trip.locationSource);
    sourcePill.className = `pill source-pill source-${trip.locationSource || "start"}`;
  }

  document.getElementById("tripRouteTitle").textContent = `${trip.fromName} → ${trip.toName}`;
  document.getElementById("tripTravelerMeta").textContent = `Traveler: ${trip.travelerName} • Code: ${trip.trackingCode} • Updated ${new Date(trip.updatedAt).toLocaleTimeString()}`;
  document.getElementById("tripPctLabel").textContent = `${Math.round(trip.progressPct)}%`;
  document.getElementById("tripProgressBar").style.width = `${Math.min(100, Math.max(4, trip.progressPct))}%`;
  document.getElementById("tripLastCheckpoint").textContent = trip.lastCheckpoint || "Journey active";

  const profile = getCurrentUser();
  const stageControls = document.getElementById("stageControls");
  if (stageControls) {
    stageControls.hidden = !profile || profile.id !== trip.userId;
  }

  const logs = [...(trip.locations || [])].reverse();
  document.getElementById("checkpointLog").innerHTML = logs.map(l => `
    <li>
      <div>
        <strong>${escapeHtml(l.note || "Location update")} <span class="log-source">${formatSourceBadge(l.source)}</span></strong>
        <div>(${l.lat.toFixed(4)}, ${l.lng.toFixed(4)})</div>
      </div>
      <span>${new Date(l.recordedAt).toLocaleTimeString()}</span>
    </li>
  `).join("");

  paintTripOnMap(trip);
}

function renderNotifications(notifications = [], unreadCount = 0) {
  const card = document.getElementById("notificationsCard");
  const listEl = document.getElementById("notificationsList");
  const badge = document.getElementById("unreadNotifBadge");
  if (!card || !listEl) return;

  card.hidden = false;
  if (badge) badge.textContent = String(unreadCount);

  if (!notifications.length) {
    listEl.innerHTML = '<p class="muted">No safety alerts or journey updates yet.</p>';
    return;
  }

  listEl.innerHTML = notifications.map(n => `
    <div class="notif-item ${n.readAt ? "" : "unread"} ${n.type === "sos" ? "sos" : ""}">
      <div class="notif-top">
        <strong>${escapeHtml(n.type.replace("_", " ").toUpperCase())}</strong>
        <span>${new Date(n.createdAt).toLocaleTimeString()}</span>
      </div>
      <p>${escapeHtml(n.message)}</p>
      ${n.readAt ? "" : `<button type="button" class="refresh-btn" data-read-notif="${n.id}">Acknowledge</button>`}
    </div>
  `).join("");

  listEl.querySelectorAll("[data-read-notif]").forEach(btn => {
    btn.addEventListener("click", async () => {
      try {
        await apiFetch(`/api/parent/notifications/${btn.dataset.readNotif}/read`, { method: "POST" });
        await loadDashboard();
      } catch (err) {
        toast(err.message);
      }
    });
  });
}

function renderTripsList(trips) {
  const container = document.getElementById("tripsList");
  if (!trips.length) {
    container.innerHTML = '<p class="muted">No trips found yet. Start a journey from Route Details or enter a Trip Code above.</p>';
    return;
  }
  container.innerHTML = trips.map(t => `
    <button type="button" class="trip-item ${t.trackingCode === selectedCode ? "active" : ""}" data-code="${escapeHtml(t.trackingCode)}">
      <div class="trip-item-top">
        <strong>${escapeHtml(t.fromName)} → ${escapeHtml(t.toName)}</strong>
        <span class="pill ${t.status === "completed" ? "completed" : t.status === "sos" ? "sos" : ""}">${t.status.toUpperCase()}</span>
      </div>
      <small>${escapeHtml(t.travelerName)} • ${escapeHtml(t.trackingCode)} • ${Math.round(t.progressPct)}%</small>
    </button>
  `).join("");

  container.querySelectorAll(".trip-item").forEach(btn => {
    btn.addEventListener("click", () => loadTripByCode(btn.dataset.code));
  });
}

async function loadTripByCode(code) {
  if (!code) return;
  try {
    const data = await apiFetch(`/api/trips/${encodeURIComponent(code)}`);
    renderActiveTrip(data.trip);
    document.querySelectorAll(".trip-item").forEach(el => {
      el.classList.toggle("active", el.dataset.code === data.trip.trackingCode);
    });
  } catch (err) {
    toast(err.message || "Trip code not found.");
  }
}

async function loadDashboard() {
  const token = store.get("safarnamaToken");
  if (!token) {
    document.getElementById("accountTitle").textContent = "Login Required for Live Tracking";
    document.getElementById("accountSubtitle").innerHTML = 'Trip tracking is protected. <a href="../index.html" class="link-inline">Log in as a linked Parent or Student</a> to view live locations.';
    return;
  }

  try {
    const data = await apiFetch("/api/parent/dashboard");
    const { user, relations, trips } = data;
    document.getElementById("accountTitle").textContent = user.role === "parent"
      ? `Parent Portal • ${user.fullName}`
      : `Student Tracker • ${user.fullName}`;
    document.getElementById("accountSubtitle").textContent = user.role === "parent"
      ? "Watching live journeys of your linked students."
      : "Your linked parents automatically see your live trips.";

    if (user.role === "student" && user.linkCode) {
      document.getElementById("studentCodeBanner").hidden = false;
      document.getElementById("myLinkCode").textContent = user.linkCode;
      document.getElementById("linkStudentForm").hidden = true;
    } else if (user.role === "parent") {
      document.getElementById("studentCodeBanner").hidden = true;
      document.getElementById("linkStudentForm").hidden = false;
    }

    const linkedList = document.getElementById("linkedList");
    if (user.role === "parent") {
      linkedList.innerHTML = relations.linkedStudents.length
        ? relations.linkedStudents.map(s => `<div class="linked-item"><strong>${escapeHtml(s.fullName)}</strong><span>@${escapeHtml(s.username)} • Code: ${escapeHtml(s.linkCode || "")}</span></div>`).join("")
        : '<p class="muted">No students linked yet. Enter their code above (demo: <strong>SFR-1024</strong>).</p>';
    } else {
      linkedList.innerHTML = relations.linkedParents.length
        ? relations.linkedParents.map(p => `<div class="linked-item"><strong>Parent: ${escapeHtml(p.fullName)}</strong><span>@${escapeHtml(p.username)}</span></div>`).join("")
        : '<p class="muted">No parent linked yet. Ask your parent to register/login and enter code <strong>' + escapeHtml(user.linkCode || "") + '</strong>.</p>';
    }

    renderTripsList(trips);
    if (user.role === "parent") {
      renderNotifications(data.notifications || [], data.unreadCount || 0);
    } else {
      const card = document.getElementById("notificationsCard");
      if (card) card.hidden = true;
    }
    if (selectedCode) {
      await loadTripByCode(selectedCode);
    } else if (trips.length > 0) {
      renderActiveTrip(trips[0]);
    }
  } catch (err) {
    if (err.status === 401) {
      clearAuthSession();
    }
    if (selectedCode) await loadTripByCode(selectedCode);
  }
}

document.getElementById("codeForm").addEventListener("submit", event => {
  event.preventDefault();
  if (!store.get("safarnamaToken")) {
    toast("Please log in as a linked Parent or Student to view trip details.");
    return;
  }
  const code = document.getElementById("codeInput").value.trim().toUpperCase();
  if (!code) return;
  loadTripByCode(code);
});

document.getElementById("linkStudentForm").addEventListener("submit", async event => {
  event.preventDefault();
  const val = document.getElementById("studentIdentifier").value.trim();
  if (!val) return;
  try {
    const res = await apiFetch("/api/parent/link", {
      method: "POST",
      body: JSON.stringify({ studentIdentifier: val })
    });
    toast(`Linked ${res.linkedStudent.fullName} successfully!`);
    document.getElementById("studentIdentifier").value = "";
    await loadDashboard();
  } catch (err) {
    toast(err.message || "Could not link student.");
  }
});

document.getElementById("refreshBtn").addEventListener("click", loadDashboard);

document.getElementById("markAllReadBtn")?.addEventListener("click", async () => {
  try {
    await apiFetch("/api/parent/notifications/read-all", { method: "POST" });
    await loadDashboard();
  } catch (err) {
    toast(err.message);
  }
});

document.getElementById("trackGpsBtn")?.addEventListener("click", () => {
  if (!activeTrip) return;
  if (!navigator.geolocation) {
    toast("Browser geolocation is unavailable on this device.");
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
            source: "gps",
            resumeConsent: true,
            checkpoint: `Live GPS (±${Math.round(pos.coords.accuracy || 0)}m)`
          })
        });
        renderActiveTrip(res.trip);
        toast("Real browser GPS location updated!");
      } catch (err) {
        toast(err.message || "Could not update GPS location.");
      }
    },
    () => toast("Location permission denied.")
  );
});

document.getElementById("trackStopBtn")?.addEventListener("click", async () => {
  if (!activeTrip) return;
  try {
    const res = await apiFetch(`/api/trips/${encodeURIComponent(activeTrip.trackingCode)}/stop-tracking`, {
      method: "POST"
    });
    renderActiveTrip(res.trip);
    toast("Location tracking stopped.");
  } catch (err) {
    toast(err.message || "Could not stop tracking.");
  }
});

document.getElementById("trackSimulateBtn").addEventListener("click", async () => {
  if (!activeTrip) return;
  try {
    const res = await apiFetch(`/api/trips/${encodeURIComponent(activeTrip.trackingCode)}/simulate-step`, { method: "POST" });
    renderActiveTrip(res.trip);
    toast(res.trip.lastCheckpoint);
  } catch (err) {
    toast(err.message || "Could not update trip.");
  }
});

document.getElementById("trackCompleteBtn").addEventListener("click", async () => {
  if (!activeTrip) return;
  try {
    const res = await apiFetch(`/api/trips/${encodeURIComponent(activeTrip.trackingCode)}/complete`, { method: "POST" });
    renderActiveTrip(res.trip);
    toast("Trip marked completed — Arrived Safely!");
  } catch (err) {
    toast(err.message || "Could not complete trip.");
  }
});

document.getElementById("trackSosBtn").addEventListener("click", async () => {
  if (!activeTrip) return;
  try {
    const res = await apiFetch(`/api/trips/${encodeURIComponent(activeTrip.trackingCode)}/sos`, {
      method: "POST",
      body: JSON.stringify({ message: "SOS Alert triggered from tracker!" })
    });
    renderActiveTrip(res.trip);
    toast("SOS status active!");
  } catch (err) {
    toast(err.message || "Could not send SOS alert.");
  }
});

loadDashboard();
pollTimer = setInterval(() => {
  if (selectedCode && store.get("safarnamaToken")) loadTripByCode(selectedCode);
}, 5000);
window.addEventListener("beforeunload", () => clearInterval(pollTimer));
