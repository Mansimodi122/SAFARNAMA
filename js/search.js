const waypointList = document.getElementById("waypointList");
const addStopButton = document.getElementById("addStop");
const swapEndsButton = document.getElementById("swapEnds");
const stopCount = document.getElementById("stopCount");
const planModeBadge = document.getElementById("planModeBadge");
const submitSearchBtn = document.getElementById("submitSearchBtn");
const travelDate = document.getElementById("travelDate");
const error = document.getElementById("error");
const datalist = document.getElementById("places");
const query = new URLSearchParams(location.search);

const MODE_OPTIONS = [
  ["auto_compare", "All Options (Bus, Train, Rapido, Cab)"],
  ["rapido_bike", "Rapido / Bike Taxi"],
  ["auto", "Auto"],
  ["cab", "Cab"],
  ["bus", "Bus (redBus / State)"],
  ["train", "Train (IRCTC)"],
  ["walking", "Walking"],
  ["own_vehicle", "Own Vehicle"],
  ["none", "Transfer / No transport"]
];

let selectedPref = query.get("pref") && ["cheapest", "balanced", "fastest"].includes(query.get("pref"))
  ? query.get("pref")
  : "cheapest";
let originSource = query.get("originSource") || "manual";

let waypoints = [
  { value: query.get("from") || "", mode: "auto_compare" },
  { value: query.get("to") || "", mode: "auto_compare" }
];

if (travelDate) {
  const todayStr = new Date().toISOString().slice(0, 10);
  travelDate.min = todayStr;
  travelDate.value = query.get("date") || todayStr;
}

const fallbackPlaces = Object.keys(typeof PLACES !== "undefined" ? PLACES : {});

function renderSuggestions(items) {
  const names = items.map(p => typeof p === "string" ? p : p.name);
  datalist.innerHTML = [...new Set([...names, ...fallbackPlaces])]
    .map(p => `<option value="${escapeHtml(p)}">`).join("");
}

async function loadPlaces(q = "") {
  try {
    const data = await apiFetch(`/api/places/search?q=${encodeURIComponent(q)}`);
    renderSuggestions(data.places || []);
  } catch {
    renderSuggestions(fallbackPlaces);
  }
}

loadPlaces("");

function isCompareAllMode() {
  return waypoints.length === 2 && waypoints[0].mode === "auto_compare";
}

function updateModeUI() {
  const compareMode = isCompareAllMode();
  if (planModeBadge) {
    planModeBadge.textContent = compareMode
      ? t("quick_mode", "Quick Route Search")
      : t("custom_mode", "Custom Multi-Modal Plan");
    planModeBadge.classList.toggle("custom", !compareMode);
  }
  if (submitSearchBtn) {
    submitSearchBtn.textContent = compareMode
      ? t("btn_find_routes", "Find Routes & Book →")
      : t("btn_custom_plan", "Generate Custom Plan →");
  }
  const pills = document.getElementById("prefPills");
  if (pills) pills.hidden = !compareMode;
}

function renderWaypoints() {
  waypointList.innerHTML = waypoints.map((waypoint, index) => {
    const isFirst = index === 0;
    const isLast = index === waypoints.length - 1;
    const label = isFirst
      ? t("label_pickup", "Pickup")
      : isLast
        ? t("label_destination", "Destination")
        : `${t("label_stop", "Stop")} ${index}`;
    const placeholder = isFirst
      ? t("ph_pickup", "Enter pickup location")
      : isLast
        ? t("ph_destination", "Enter destination")
        : t("ph_stop", "Enter intermediate stop");

    const controls = `
      ${isFirst ? `<button type="button" class="gps-chip" id="useGpsBtn" title="Use current GPS">GPS</button>` : ""}
      ${waypoint.value ? `<button type="button" class="waypoint-clear" data-action="clear" data-index="${index}" aria-label="Clear">×</button>` : ""}
      ${index > 0 && !isLast ? `<button type="button" class="waypoint-move" data-action="up" data-index="${index}" aria-label="Move stop up">↑</button>` : ""}
      ${index < waypoints.length - 1 && !isFirst ? `<button type="button" class="waypoint-move" data-action="down" data-index="${index}" aria-label="Move stop down">↓</button>` : ""}
      ${!isFirst && !isLast ? `<button type="button" class="waypoint-remove" data-action="remove" data-index="${index}" aria-label="Remove stop">×</button>` : ""}
    `;

    const availableModes = waypoints.length > 2
      ? MODE_OPTIONS.filter(([val]) => val !== "auto_compare")
      : MODE_OPTIONS;

    const currentMode = waypoints.length > 2 && waypoint.mode === "auto_compare"
      ? "bus"
      : waypoint.mode;
    if (waypoints.length > 2 && waypoint.mode === "auto_compare") {
      waypoint.mode = "bus";
    }

    const segment = !isLast ? `
      <div class="segment-mode">
        <span>${waypoints.length === 2 ? "Travel Mode" : `Leg ${index + 1} Mode`}</span>
        <select class="mode-select" data-mode-index="${index}" aria-label="Transport for segment ${index + 1}">
          ${availableModes.map(([value, labelText]) =>
            `<option value="${value}" ${currentMode === value ? "selected" : ""}>${labelText}</option>`
          ).join("")}
        </select>
      </div>
    ` : "";

    return `
      <div class="waypoint-row ${isFirst ? "pickup" : isLast ? "drop" : "stop"}" data-waypoint-index="${index}">
        <div class="waypoint-dot">${isFirst ? "A" : isLast ? "B" : String(index)}</div>
        <div class="waypoint-field">
          <label for="waypoint-${index}">${label}</label>
          <input id="waypoint-${index}" list="places" value="${escapeHtml(waypoint.value)}"
            placeholder="${placeholder}" autocomplete="off">
        </div>
        <div class="waypoint-actions">${controls}</div>
        ${segment}
      </div>
    `;
  }).join("");

  stopCount.textContent = `${waypoints.length} stops`;
  updateModeUI();

  let searchTimer;
  waypointList.querySelectorAll(".waypoint-field input").forEach(input => {
    input.addEventListener("input", () => {
      const idx = Number(input.id.split("-")[1]);
      waypoints[idx].value = input.value;
      if (idx === 0) originSource = "manual";
      error.hidden = true;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => loadPlaces(input.value), 220);
    });
  });

  waypointList.querySelectorAll(".mode-select").forEach(select => {
    select.addEventListener("change", () => {
      waypoints[Number(select.dataset.modeIndex)].mode = select.value;
      updateModeUI();
    });
  });

  waypointList.querySelectorAll(".waypoint-clear").forEach(btn => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.index);
      waypoints[idx].value = "";
      if (idx === 0) originSource = "manual";
      window.addEventListener("safarnama:langchange", () => {
  renderWaypoints();
});

renderWaypoints();
      document.getElementById(`waypoint-${idx}`)?.focus();
    });
  });

  waypointList.querySelectorAll(".waypoint-move").forEach(button => {
    button.addEventListener("click", () => {
      const index = Number(button.dataset.index);
      const target = button.dataset.action === "up" ? index - 1 : index + 1;
      if (target < 1 || target >= waypoints.length - 1) return;
      [waypoints[index], waypoints[target]] = [waypoints[target], waypoints[index]];
      window.addEventListener("safarnama:langchange", () => {
  renderWaypoints();
});

renderWaypoints();
    });
  });

  waypointList.querySelectorAll(".waypoint-remove").forEach(button => {
    button.addEventListener("click", () => {
      waypoints.splice(Number(button.dataset.index), 1);
      if (waypoints.length === 2 && !waypoints[0].mode) {
        waypoints[0].mode = "auto_compare";
      }
      window.addEventListener("safarnama:langchange", () => {
  renderWaypoints();
});

renderWaypoints();
    });
  });

  const gpsBtn = document.getElementById("useGpsBtn");
  if (gpsBtn) {
    gpsBtn.addEventListener("click", () => {
      if (!navigator.geolocation) {
        toast("GPS unavailable in this browser.");
        return;
      }
      gpsBtn.disabled = true;
      gpsBtn.textContent = "…";
      navigator.geolocation.getCurrentPosition(
        pos => {
          waypoints[0].value = `${pos.coords.latitude.toFixed(5)},${pos.coords.longitude.toFixed(5)}`;
          originSource = "browser-gps";
          window.addEventListener("safarnama:langchange", () => {
  renderWaypoints();
});

renderWaypoints();
          toast("Current GPS pickup added!");
        },
        () => {
          gpsBtn.disabled = false;
          gpsBtn.textContent = "GPS";
          toast("Location permission denied.");
        },
        { enableHighAccuracy: true, timeout: 8000 }
      );
    });
  }
}

addStopButton.addEventListener("click", () => {
  const drop = waypoints.pop();
  if (waypoints[0].mode === "auto_compare") {
    waypoints[0].mode = "rapido_bike";
  }
  waypoints.push({ value: "", mode: "bus" });
  waypoints.push(drop);
  window.addEventListener("safarnama:langchange", () => {
  renderWaypoints();
});

renderWaypoints();
  const lastStopIndex = waypoints.length - 2;
  document.getElementById(`waypoint-${lastStopIndex}`)?.focus();
});

swapEndsButton?.addEventListener("click", () => {
  const lastIdx = waypoints.length - 1;
  const firstVal = waypoints[0].value;
  waypoints[0].value = waypoints[lastIdx].value;
  waypoints[lastIdx].value = firstVal;
  originSource = "manual";
  window.addEventListener("safarnama:langchange", () => {
  renderWaypoints();
});

renderWaypoints();
});

document.querySelectorAll(".pref-pill").forEach(btn => {
  btn.classList.toggle("active", btn.dataset.pref === selectedPref);
  btn.addEventListener("click", () => {
    selectedPref = btn.dataset.pref;
    document.querySelectorAll(".pref-pill").forEach(b => b.classList.toggle("active", b === btn));
  });
});

document.querySelectorAll(".chip").forEach(chip => {
  chip.addEventListener("click", () => {
    waypoints = [
      { value: chip.dataset.from || "", mode: "auto_compare" },
      { value: chip.dataset.to || "", mode: "auto_compare" }
    ];
    originSource = "manual";
    error.hidden = true;
    window.addEventListener("safarnama:langchange", () => {
  renderWaypoints();
});

renderWaypoints();
  });
});

document.getElementById("searchForm").addEventListener("submit", async event => {
  event.preventDefault();
  const names = waypoints.map((item, index) =>
    String(document.getElementById(`waypoint-${index}`)?.value || item.value).trim()
  );
  if (names.some(name => !name)) {
    error.textContent = "Please enter both Pickup and Destination.";
    error.hidden = false;
    return;
  }
  const unique = names.map(name => name.toLowerCase());
  if (new Set(unique).size !== unique.length) {
    error.textContent = "Pickup, stops and destination must be different.";
    error.hidden = false;
    return;
  }

  // Quick Route Search: compare Bus, Train, Rapido, Auto, Cab on results.html
  if (isCompareAllMode()) {
    const searchObj = {
      from: names[0],
      to: names[1],
      pref: selectedPref
    };
    if (originSource === "browser-gps") searchObj.originSource = originSource;
    if (travelDate?.value) searchObj.date = travelDate.value;
    location.href = `results.html?${new URLSearchParams(searchObj)}`;
    return;
  }

  const segments = waypoints.slice(0, -1).map((item, index) => {
    const select = document.querySelector(`[data-mode-index="${index}"]`);
    const val = select?.value || item.mode || "none";
    return val === "auto_compare" ? "bus" : val;
  });

  const submit = submitSearchBtn;
  if (submit) {
    submit.disabled = true;
    submit.textContent = "Building Plan…";
  }

  try {
    const plan = await apiFetch("/api/routes/custom", {
      method: "POST",
      body: JSON.stringify({
        waypoints: names,
        segments,
        travelDate: travelDate?.value || ""
      })
    });
    const route = plan.routes?.[0];
    if (!route) throw new Error("No itinerary was generated.");
    sessionStorage.setItem("safarnamaLastRoutes", JSON.stringify(plan.routes));
    sessionStorage.setItem(`safarnamaRoute:${route.id}`, JSON.stringify(route));
    location.href = `details.html?id=${encodeURIComponent(route.id)}&from=${encodeURIComponent(names[0])}&to=${encodeURIComponent(names.at(-1))}&pref=custom&date=${encodeURIComponent(travelDate?.value || "")}`;
  } catch (err) {
    error.textContent = err.message || "Could not generate your travel plan.";
    error.hidden = false;
  } finally {
    if (submit) {
      submit.disabled = false;
      updateModeUI();
    }
  }
});

window.addEventListener("safarnama:langchange", () => {
  renderWaypoints();
});

renderWaypoints();
