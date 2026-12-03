const params = new URLSearchParams(location.search);
const from = params.get("from") || "Bhawarkuan, Indore";
const to = params.get("to") || "Khargone";
const pref = params.get("pref") || "cheapest";

const PREFS = {
  balanced: { labels: ["Budget: Friendly", "Comfort: Standard", "Walking: Minimal"] },
  cheapest: { labels: ["Budget: Lowest (Student)", "Comfort: Basic", "Walking: Allowed"], sort: (a, b) => a.fare - b.fare },
  beginner_safe: { labels: ["Safety: Priority", "Stands: Verified Hubs", "Parent Tracking: Ready"], sort: (a, b) => b.safetyScore - a.safetyScore || a.fare - b.fare },
  fastest: { labels: ["Budget: Flexible", "Comfort: Standard", "Walking: Minimal"], sort: (a, b) => a.mins - b.mins },
  comfort: { labels: ["Budget: Flexible", "Comfort: High", "Walking: Minimal"], sort: (a, b) => b.comfort - a.comfort || a.mins - b.mins }
};
const chosen = PREFS[pref] || PREFS.balanced;

document.getElementById("title").textContent = `Routes from ${from} to ${to}`;
document.getElementById("updated").textContent = "Calculating real-time fares...";
document.getElementById("back").href = "search.html?" + new URLSearchParams({ from, to, pref });
document.getElementById("edit").href = document.getElementById("back").href;
["wallet", "seat", "walk"].forEach((name, i) => {
  document.getElementById("prefList").insertAdjacentHTML("beforeend", `<li>${icon(name)}${chosen.labels[i]}</li>`);
});

let trips = [];
let recommendedId = null;
let currentType = "all";

function renderList(type) {
  currentType = type;
  const list = trips.filter(r => type === "all" || r.type === type);
  document.getElementById("list").innerHTML = list.map(r => `
    <article class="route">
      ${r.id === recommendedId ? '<span class="tag">Recommended</span>' : ""}
      <div><div class="time">${formatTime(r.depart)}</div><div class="place">${escapeHtml(r.from)}</div></div>
      <div class="line">${icon(r.type)}</div>
      <div class="end"><div class="time">${formatTime(r.depart + r.mins)}</div><div class="place">${escapeHtml(r.to)}</div></div>
      <div class="info">
        <div class="name">${escapeHtml(r.name)} ${r.provider ? `<span class="provider-pill">${escapeHtml(r.provider)}</span>` : ""}</div>
        <div class="meta">${formatDuration(r.mins)} • ${r.km} km • ${escapeHtml(r.summary || "")}</div>
        ${r.safetyScore ? `<div class="safety-note">Safety Score: ${r.safetyScore}% • Beginner Friendly</div>` : ""}
      </div>
      <div class="price"><strong>₹${r.fare}</strong><a class="view" href="details.html?${new URLSearchParams({ id: r.id, from, to, pref })}">View Details →</a></div>
    </article>`).join("") || '<p class="empty">No routes available for this transport filter. Try "All Routes".</p>';
}

async function loadRoutes() {
  document.getElementById("list").innerHTML = '<p class="empty">Fetching real-time distances, Rapido &amp; redBus fares...</p>';
  try {
    const data = await apiFetch(`/api/routes/search?${new URLSearchParams({ from, to, pref })}`);
    trips = data.routes || [];
    recommendedId = trips.find(r => r.recommended)?.id || trips[0]?.id;
    try {
      sessionStorage.setItem("safarnamaLastRoutes", JSON.stringify(trips));
    } catch { /* ignore */ }
    const mapsLabel = data.providers?.maps?.includes("Google") ? "Google Maps" : "OSM/OSRM";
    document.getElementById("updated").textContent = `Live Fares • ${mapsLabel} + Rapido + redBus`;
    renderList(currentType);
  } catch (err) {
    // Fallback to static sample data if backend isn't reachable
    if (typeof ROUTES !== "undefined") {
      trips = ROUTES.filter(r => r.from.toLowerCase() === from.toLowerCase() && r.to.toLowerCase() === to.toLowerCase());
      if (chosen.sort) trips.sort(chosen.sort);
      recommendedId = trips[0]?.id;
      if (trips.length) {
        document.getElementById("updated").textContent = "Offline sample fallback";
        renderList(currentType);
        return;
      }
    }
    document.getElementById("updated").textContent = "Location lookup error";
    document.getElementById("list").innerHTML = `<p class="empty">${escapeHtml(err.message || "Could not find routes for this search.")}</p>`;
  }
}

document.querySelectorAll(".tab").forEach(tab => tab.addEventListener("click", () => {
  document.querySelector(".tab.active").classList.remove("active");
  tab.classList.add("active");
  renderList(tab.dataset.type);
}));

loadRoutes();
