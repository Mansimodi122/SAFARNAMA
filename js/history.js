const dateInput = document.getElementById("historyDateFilter");
const clearDateBtn = document.getElementById("clearDateBtn");
const guestNotice = document.getElementById("guestNotice");
const historyContent = document.getElementById("historyContent");

function renderTrips(containerId, list, emptyMsg) {
  const el = document.getElementById(containerId);
  if (!list.length) {
    el.innerHTML = `<p class="muted">${escapeHtml(emptyMsg)}</p>`;
    return;
  }
  el.innerHTML = list.map(t => {
    const dateLabel = t.travelDate || t.startedAt.slice(0, 10);
    return `
      <article class="hist-item">
        <div class="hist-top">
          <strong>${escapeHtml(t.fromName)} → ${escapeHtml(t.toName)}</strong>
          <span class="pill ${t.status === "completed" ? "completed" : t.status === "sos" ? "sos" : ""}">${escapeHtml(t.status.toUpperCase())}</span>
        </div>
        <div class="hist-meta">Code: <code>${escapeHtml(t.trackingCode)}</code> • Date: ${escapeHtml(dateLabel)} • ${Math.round(t.progressPct)}%</div>
        <div class="hist-meta">${escapeHtml(t.lastCheckpoint || "")}</div>
        <div class="hist-actions">
          <a class="link-inline" href="track.html?code=${encodeURIComponent(t.trackingCode)}">Open Live Tracker →</a>
        </div>
      </article>
    `;
  }).join("");
}

function renderSavedRoutes(list) {
  const el = document.getElementById("savedRoutesList");
  if (!list.length) {
    el.innerHTML = '<p class="muted">No saved routes yet. Plan a route and click Save Route.</p>';
    return;
  }
  el.innerHTML = list.map(item => {
    const r = item.route;
    const q = new URLSearchParams({ id: r.id, from: r.from, to: r.to, pref: "balanced" });
    return `
      <article class="hist-item">
        <div class="hist-top">
          <strong>${escapeHtml(r.from)} → ${escapeHtml(r.to)}</strong>
          <span class="pill">${escapeHtml(r.priceStatus || "Estimated")} • ₹${r.fare}</span>
        </div>
        <div class="hist-meta">${escapeHtml(r.name)} • ${formatDuration(r.mins)} • ${r.km} km</div>
        <div class="hist-actions">
          <a class="link-inline" href="details.html?${q}">View Itinerary →</a>
          <button type="button" class="btn-mini danger" data-remove-route="${escapeHtml(r.id)}">Remove</button>
        </div>
      </article>
    `;
  }).join("");

  el.querySelectorAll("[data-remove-route]").forEach(btn => {
    btn.addEventListener("click", async () => {
      try {
        await apiFetch(`/api/saved-routes/${encodeURIComponent(btn.dataset.removeRoute)}`, { method: "DELETE" });
        toast("Saved route removed.");
        await loadHistory();
      } catch (err) {
        toast(err.message);
      }
    });
  });
}

function renderBookings(list) {
  const el = document.getElementById("bookingsList");
  if (!list.length) {
    el.innerHTML = '<p class="muted">No planned or confirmed booking records yet.</p>';
    return;
  }
  el.innerHTML = list.map(b => `
    <article class="hist-item">
      <div class="hist-top">
        <strong>${escapeHtml(b.fromName)} → ${escapeHtml(b.toName)}</strong>
        <span class="pill ${b.status === "cancelled" ? "sos" : b.status === "confirmed" ? "completed" : ""}">${escapeHtml(b.status.toUpperCase())}</span>
      </div>
      <div class="hist-meta">Ref: <code>${escapeHtml(b.referenceCode)}</code> • ${escapeHtml(b.provider)} • ₹${b.fare} (${escapeHtml(b.priceStatus)})</div>
      <div class="hist-meta">Travel Date: ${escapeHtml(b.travelDate || b.createdAt.slice(0, 10))}</div>
      <div class="hist-actions">
        ${b.externalUrl ? `<a class="link-inline" href="${escapeHtml(b.externalUrl)}" target="_blank" rel="noopener noreferrer">External Provider ↗</a>` : ""}
        <input type="date" class="inline-date" value="${escapeHtml(b.travelDate || "")}" data-date-ref="${escapeHtml(b.referenceCode)}" aria-label="Travel Date">
        <button type="button" class="btn-mini" data-update-ref="${escapeHtml(b.referenceCode)}">Save Date</button>
        ${b.status !== "cancelled" ? `<button type="button" class="btn-mini warn" data-cancel-ref="${escapeHtml(b.referenceCode)}">Cancel</button>` : ""}
        <button type="button" class="btn-mini danger" data-delete-ref="${escapeHtml(b.referenceCode)}">Delete</button>
      </div>
    </article>
  `).join("");

  el.querySelectorAll("[data-update-ref]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const ref = btn.dataset.updateRef;
      const input = el.querySelector(`[data-date-ref="${ref}"]`);
      try {
        await apiFetch(`/api/bookings/${encodeURIComponent(ref)}`, {
          method: "PATCH",
          body: JSON.stringify({ travelDate: input?.value || "" })
        });
        toast("Booking date updated.");
        await loadHistory();
      } catch (err) {
        toast(err.message);
      }
    });
  });

  el.querySelectorAll("[data-cancel-ref]").forEach(btn => {
    btn.addEventListener("click", async () => {
      try {
        await apiFetch(`/api/bookings/${encodeURIComponent(btn.dataset.cancelRef)}`, {
          method: "PATCH",
          body: JSON.stringify({ status: "cancelled" })
        });
        toast("Booking marked cancelled.");
        await loadHistory();
      } catch (err) {
        toast(err.message);
      }
    });
  });

  el.querySelectorAll("[data-delete-ref]").forEach(btn => {
    btn.addEventListener("click", async () => {
      try {
        await apiFetch(`/api/bookings/${encodeURIComponent(btn.dataset.deleteRef)}`, {
          method: "DELETE"
        });
        toast("Booking record deleted.");
        await loadHistory();
      } catch (err) {
        toast(err.message);
      }
    });
  });
}

async function loadHistory() {
  if (!store.get("safarnamaToken")) {
    guestNotice.hidden = false;
    historyContent.hidden = true;
    return;
  }

  try {
    const q = dateInput.value ? `?date=${encodeURIComponent(dateInput.value)}` : "";
    const data = await apiFetch(`/api/history${q}`);
    guestNotice.hidden = true;
    historyContent.hidden = false;
    renderTrips("upcomingTripsList", data.upcomingTrips || [], "No upcoming or active trips.");
    renderTrips("pastTripsList", data.pastTrips || [], "No completed trips yet.");
    renderSavedRoutes(data.savedRoutes || []);
    renderBookings(data.bookings || []);
  } catch (err) {
    if (err.status === 401) {
      clearAuthSession();
      guestNotice.hidden = false;
      historyContent.hidden = true;
      return;
    }
    toast(err.message || "Could not load travel history.");
  }
}

dateInput.addEventListener("change", loadHistory);
clearDateBtn.addEventListener("click", () => {
  dateInput.value = "";
  loadHistory();
});

loadHistory();
