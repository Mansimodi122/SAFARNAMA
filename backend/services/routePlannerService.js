import crypto from "node:crypto";
import { haversineKm, searchLocalHubs } from "../data/ruralHubs.js";
import { buildBestPricingComparison, buildBookingOptions, collectRouteBookingOptions } from "./bookingLinksService.js";
import { geocodePlace, getDirections } from "./googleMapsService.js";
import { getRapidoQuotes } from "./rapidoService.js";
import { getRedBusSchedules } from "./redbusService.js";
import { createTtlCache } from "./ttlCache.js";

const routeByIdCache = createTtlCache({ maxSize: 400, ttlMs: 30 * 60 * 1000 });

export function getCachedRouteById(id) {
  return routeByIdCache.get(id) || null;
}

function makeRouteId(fromName, toName, tag) {
  const slug = `${fromName}-${toName}-${tag}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const shortHash = crypto.createHash("sha1").update(`${fromName}|${toName}|${tag}`).digest("hex").slice(0, 6);
  return `${slug}-${shortHash}`;
}

function buildBeginnerChecklist(origin, destination) {
  return [
    `Keep ₹100–₹200 in small cash notes (₹10/₹20/₹50) for rural shared autos & village stands where UPI network may drop.`,
    `Board at ${origin.busStand || origin.name} and verify the bus board says "${destination.nearestMajorHub || destination.name}" before keeping luggage.`,
    `Tap "Start Journey" and enable GPS only if you consent to sharing live updates with your linked parents.`,
    origin.beginnerTip || `Arrive 15 mins early at the main bus stand during evening hours.`,
    destination.beginnerTip || `Ask the conductor to call out your drop point 5 mins before arrival.`
  ];
}

function buildFirstMileSwapOptions(origin, boardingPoint, firstMile) {
  const walkMins = Math.max(10, Math.round(firstMile.distanceKm * 12));
  return [
    {
      id: "first_walk",
      mode: "walk",
      provider: "Walk",
      title: `Walk from ${origin.name} to ${boardingPoint}`,
      subtitle: `~${firstMile.distanceKm} km walk`,
      mins: walkMins,
      waitMins: 0,
      fare: 0,
      priceStatus: "Estimated",
      distanceKm: firstMile.distanceKm,
      tip: "Free option if luggage is light and daytime."
    },
    {
      id: "first_city_auto",
      mode: "auto",
      provider: "Local City Bus / Shared Auto",
      title: `Reach ${boardingPoint} via Local Auto`,
      subtitle: `~${firstMile.distanceKm} km shared ride`,
      mins: Math.max(10, Math.round(firstMile.mins * 1.15)),
      waitMins: 8,
      fare: 15,
      priceStatus: "Estimated",
      distanceKm: firstMile.distanceKm,
      tip: "Confirm ₹15-₹20 shared fare before sitting."
    },
    {
      id: "first_rapido_bike",
      mode: "auto",
      provider: "Rapido Bike",
      title: `Rapido Bike to ${boardingPoint}`,
      subtitle: `~${firstMile.distanceKm} km fast solo ride`,
      mins: firstMile.mins,
      waitMins: 5,
      fare: firstMile.bikeFare,
      priceStatus: "Estimated",
      distanceKm: firstMile.distanceKm,
      externalBookingUrl: firstMile.externalBookingUrl || "https://www.rapido.bike/",
      externalBookingLabel: "Book on Rapido",
      bookingOptions: buildBookingOptions({ mode: "rapido_bike", from: origin.name, to: boardingPoint }),
      tip: origin.beginnerTip || `Ask rider to drop at main gate of ${boardingPoint}.`
    },
    {
      id: "first_rapido_auto",
      mode: "auto",
      provider: "Rapido Auto",
      title: `Rapido Auto to ${boardingPoint}`,
      subtitle: `~${firstMile.distanceKm} km with backpack/bag`,
      mins: Math.max(8, firstMile.mins + 2),
      waitMins: 6,
      fare: firstMile.autoFare,
      priceStatus: "Estimated",
      distanceKm: firstMile.distanceKm,
      externalBookingUrl: firstMile.externalBookingUrl || "https://www.rapido.bike/",
      externalBookingLabel: "Book on Rapido",
      bookingOptions: buildBookingOptions({ mode: "auto", from: origin.name, to: boardingPoint }),
      tip: "Best if carrying heavy hostel luggage."
    }
  ];
}

function buildLastMileSwapOptions(destination, droppingPoint, lastMileKm, lastMileFare, lastMileMins) {
  const walkMins = Math.max(12, Math.round(lastMileKm * 12));
  const privateAutoFare = Math.max(30, Math.round(25 + lastMileKm * 13));
  return [
    {
      id: "last_shared_auto",
      mode: lastMileKm > 2 ? "auto" : "walk",
      provider: "Local Shared Auto / Magic Van",
      title: `Last mile to ${destination.name} (Home)`,
      subtitle: `~${lastMileKm} km from ${droppingPoint}`,
      mins: lastMileMins,
      waitMins: 10,
      fare: lastMileFare,
      priceStatus: "Estimated",
      distanceKm: lastMileKm,
      tip: destination.beginnerTip || `Wait at main stand auto queue; confirm fare (₹${lastMileFare} est.) before sitting.`
    },
    {
      id: "last_private_auto",
      mode: "auto",
      provider: "Direct Auto / E-Rickshaw",
      title: `Direct Auto to ${destination.name} (Home)`,
      subtitle: `~${lastMileKm} km door-to-door`,
      mins: Math.max(6, Math.round(lastMileMins * 0.75)),
      waitMins: 3,
      fare: privateAutoFare,
      priceStatus: "Estimated",
      distanceKm: lastMileKm,
      tip: "Direct drop to home/landmark without waiting for shared seats."
    },
    {
      id: "last_walk",
      mode: "walk",
      provider: "Walk / Family Pickup",
      title: `Walk or Family Pickup to ${destination.name}`,
      subtitle: `~${lastMileKm} km from ${droppingPoint}`,
      mins: walkMins,
      waitMins: 0,
      fare: 0,
      priceStatus: "Estimated",
      distanceKm: lastMileKm,
      tip: "Zero cost if within walking distance or family picks up at the stand."
    }
  ];
}

function buildIntercitySwapOptions(schedules, distanceKm, originName = "", destName = "", travelDate = "") {
  return schedules.map((s, idx) => ({
    id: `bus_opt_${idx}`,
    mode: "bus",
    provider: s.provider,
    title: `${s.name} • ${s.operator}`,
    subtitle: `${s.boardingPoint} → ${s.droppingPoint} (${distanceKm} km)`,
    mins: s.mins,
    waitMins: s.waitMins ?? 15,
    fare: s.fare,
    depart: s.depart,
    priceStatus: s.priceStatus || "Estimated",
    distanceKm,
    externalBookingUrl: s.externalBookingUrl || null,
    externalBookingLabel: s.externalBookingLabel || "Book on redBus",
    bookingOptions: buildBookingOptions({ mode: "bus", from: originName || s.boardingPoint, to: destName || s.droppingPoint, travelDate }),
    tip: s.safetyNote
  }));
}

function buildStagesSummary(origin, destination, legs) {
  if (legs.length === 3) {
    const [first, bus, last] = legs;
    return [
      { step: 1, label: `${origin.name} (Hostel / Start)`, detail: "Departure point", mins: 0, waitMins: 0, fare: 0 },
      { step: 2, label: first.provider, detail: first.title, mins: first.mins, waitMins: first.waitMins || 0, fare: first.fare },
      { step: 3, label: bus.boardingPoint || origin.busStand || "Origin Bus Stand", detail: "Stand transfer & boarding", mins: 0, waitMins: bus.waitMins || 15, fare: 0 },
      { step: 4, label: bus.provider, detail: bus.title, mins: bus.mins, waitMins: 0, fare: bus.fare },
      { step: 5, label: bus.droppingPoint || destination.busStand || "Destination Bus Stand", detail: "Stand arrival & local transfer", mins: 0, waitMins: last.waitMins || 10, fare: 0 },
      { step: 6, label: last.provider, detail: last.title, mins: last.mins, waitMins: 0, fare: last.fare },
      { step: 7, label: `${destination.name} (Home / Destination)`, detail: "Final arrival", mins: 0, waitMins: 0, fare: 0 }
    ];
  }
  return legs.map((leg, i) => ({
    step: i + 1,
    label: leg.provider || leg.mode,
    detail: leg.title,
    mins: leg.mins || 0,
    waitMins: leg.waitMins || 0,
    fare: leg.fare || 0
  }));
}

const CUSTOM_MODES = {
  rapido_bike: {
    label: "Rapido / Bike Taxi",
    provider: "Rapido (estimated)",
    mode: "auto",
    externalUrl: "https://www.rapido.bike/",
    externalLabel: "Check live ride on Rapido"
  },
  auto: {
    label: "Auto",
    provider: "Auto / Rapido Auto (estimated)",
    mode: "auto",
    externalUrl: "https://www.rapido.bike/",
    externalLabel: "Book Auto on Rapido"
  },
  cab: {
    label: "Cab",
    provider: "Cab (estimated)",
    mode: "cab",
    externalUrl: "https://m.uber.com/looking",
    externalLabel: "Book Cab on Uber / Ola"
  },
  bus: {
    label: "Bus",
    provider: "Bus (estimated)",
    mode: "bus",
    externalUrl: "https://www.redbus.in/",
    externalLabel: "Book Bus on redBus"
  },
  train: {
    label: "Train",
    provider: "Train (estimated)",
    mode: "train",
    externalUrl: "https://www.irctc.co.in/nget/train-search",
    externalLabel: "Book Train on IRCTC"
  },
  walking: { label: "Walking", provider: "Walking", mode: "walk" },
  own_vehicle: { label: "Own Vehicle", provider: "Own Vehicle (fuel estimate)", mode: "cab" }
};

function estimateCustomMode(mode, distanceKm, roadMins) {
  if (mode === "none") {
    return { fare: 0, mins: 0, waitMins: 0 };
  }
  if (mode === "rapido_bike") {
    return { fare: Math.max(20, Math.round(18 + distanceKm * 7.5)), mins: Math.max(5, Math.round(roadMins * 0.9)), waitMins: 6 };
  }
  if (mode === "auto") {
    return { fare: Math.max(35, Math.round(30 + distanceKm * 13.5)), mins: Math.max(8, Math.round(roadMins * 1.1)), waitMins: 8 };
  }
  if (mode === "cab") {
    return { fare: Math.max(120, Math.round(85 + distanceKm * 15.5)), mins: Math.max(8, Math.round(roadMins * 0.95)), waitMins: 10 };
  }
  if (mode === "bus") {
    return { fare: Math.max(20, Math.round(25 + distanceKm * 1.6)), mins: Math.max(15, Math.round(distanceKm / 32 * 60 + 15)), waitMins: 15 };
  }
  if (mode === "train") {
    return { fare: Math.max(25, Math.round(20 + distanceKm * 1.1)), mins: Math.max(20, Math.round(distanceKm / 55 * 60 + 20)), waitMins: 20 };
  }
  if (mode === "walking") {
    return { fare: 0, mins: Math.max(10, Math.round(distanceKm / 5 * 60)), waitMins: 0 };
  }
  if (mode === "own_vehicle") {
    return { fare: Math.max(0, Math.round(distanceKm * 8)), mins: Math.max(5, Math.round(roadMins * 0.95)), waitMins: 0 };
  }
  throw Object.assign(new Error("Unknown transport mode."), { statusCode: 400 });
}

export async function planCustomRoute({ waypoints = [], segments = [], travelDate = "" }) {
  if (!Array.isArray(waypoints) || waypoints.length < 2) {
    throw Object.assign(new Error("Add at least a pickup and drop location."), { statusCode: 400 });
  }
  const cleanedWaypoints = waypoints.map(w => String(w || "").trim()).filter(Boolean);
  if (cleanedWaypoints.length !== waypoints.length || cleanedWaypoints.length < 2) {
    throw Object.assign(new Error("Every stop must have a location name."), { statusCode: 400 });
  }
  if (segments.length !== cleanedWaypoints.length - 1) {
    throw Object.assign(new Error("One transport selection is required for every segment."), { statusCode: 400 });
  }

  const resolved = await Promise.all(cleanedWaypoints.map((name, index) =>
    geocodePlace(name, { displayName: index === 0 ? name : "" })
  ));
  const missingIndex = resolved.findIndex(place => !place);
  if (missingIndex >= 0) {
    throw Object.assign(new Error(`Could not locate "${cleanedWaypoints[missingIndex]}".`), { statusCode: 404 });
  }

  const legs = [];
  const polylines = [];
  const mapsProviders = new Set();
  let totalRoadKm = 0;

  for (let i = 0; i < resolved.length - 1; i++) {
    const from = resolved[i];
    const to = resolved[i + 1];
    const chosenMode = String(segments[i] || "none").trim();
    const directions = await getDirections(from, to);
    const distanceKm = directions.distanceKm;
    totalRoadKm += distanceKm;
    if (directions.polyline?.length) polylines.push(...directions.polyline);
    mapsProviders.add(directions.provider);

    const chosenEstimate = estimateCustomMode(chosenMode, distanceKm, directions.durationMins);
    const selectedInfo = chosenMode === "none"
      ? { label: "No transport selected", provider: "Transfer / No service", mode: "pin" }
      : CUSTOM_MODES[chosenMode];

    const swapOptions = ["none", ...Object.keys(CUSTOM_MODES)].map(id => {
      if (id === "none") {
        return {
          id,
          mode: "pin",
          provider: "No transport",
          title: "No transport selected",
          subtitle: "Transfer or walk separately",
          ...estimateCustomMode("none", distanceKm, directions.durationMins),
          distanceKm,
          priceStatus: "Estimated"
        };
      }
      const info = CUSTOM_MODES[id];
      const estimate = estimateCustomMode(id, distanceKm, directions.durationMins);
      const legBookingOptions = buildBookingOptions({ mode: id, from: from.name, to: to.name, travelDate });
      return {
        id,
        mode: info.mode,
        provider: info.provider,
        title: `${info.label} · ${from.name} → ${to.name}`,
        subtitle: `${distanceKm} km route`,
        ...estimate,
        distanceKm,
        priceStatus: "Estimated",
        externalBookingUrl: legBookingOptions[0]?.url || info.externalUrl || null,
        externalBookingLabel: legBookingOptions[0]?.label || info.externalLabel || null,
        bookingOptions: legBookingOptions,
        tip: "Availability and fare are estimates. Verify with the provider before travel."
      };
    });

    const selectedBookingOptions = chosenMode === "none"
      ? []
      : buildBookingOptions({ mode: chosenMode, from: from.name, to: to.name, travelDate });

    legs.push({
      stage: "custom",
      selectedOptionId: chosenMode,
      mode: selectedInfo.mode,
      provider: selectedInfo.provider,
      title: `${selectedInfo.label || selectedInfo.provider} · ${from.name} → ${to.name}`,
      subtitle: `${distanceKm} km`,
      fromLabel: from.name,
      toLabel: to.name,
      distanceKm,
      depart: null,
      mins: chosenEstimate.mins,
      waitMins: chosenEstimate.waitMins,
      fare: chosenEstimate.fare,
      priceStatus: "Estimated",
      externalBookingUrl: chosenMode === "none" ? null : (selectedBookingOptions[0]?.url || selectedInfo.externalUrl || null),
      externalBookingLabel: chosenMode === "none" ? null : (selectedBookingOptions[0]?.label || selectedInfo.externalLabel || null),
      bookingOptions: selectedBookingOptions,
      tip: chosenMode === "none"
        ? "No transport cost or duration is added for this segment."
        : "Estimated option only. Confirm live availability and price with the provider.",
      swapOptions
    });
  }

  const routeId = makeRouteId(cleanedWaypoints[0], cleanedWaypoints.at(-1), `custom-${segments.join("-")}`);
  const route = recalculateRouteTotals({
    id: routeId,
    from: cleanedWaypoints[0],
    to: cleanedWaypoints.at(-1),
    fromFull: resolved[0].formattedAddress,
    toFull: resolved.at(-1).formattedAddress,
    originCoords: [resolved[0].lat, resolved[0].lng],
    destCoords: [resolved.at(-1).lat, resolved.at(-1).lng],
    km: Math.round(totalRoadKm * 10) / 10,
    type: "custom",
    name: "Custom Multi-Modal Journey",
    provider: "Safarnama Custom Planner",
    depart: null,
    arrival: null,
    scheduleStatus: "Unavailable",
    comfort: 2,
    safetyScore: 90,
    beginnerFriendly: true,
    bookingSupported: false,
    travelDate,
    legs,
    checklist: [
      "Verify each selected transport and fare with the provider before boarding.",
      "Allow extra transfer time for stops and local transport.",
      "Keep emergency and parent tracking details available."
    ],
    polyline: polylines,
    mapsProvider: [...mapsProviders].join(" + ") || "Offline Distance Estimator",
    estimatedFallback: true
  });
  route.custom = true;
  routeByIdCache.set(routeId, route);
  return {
    origin: resolved[0],
    destination: resolved.at(-1),
    waypoints: cleanedWaypoints,
    distanceKm: route.km,
    travelDate,
    preference: "custom",
    warnings: ["Custom journey values are estimates. Live availability, train/bus seats, prices and bookings are not confirmed."],
    providers: { maps: route.mapsProvider, rapido: "Estimated only", redbus: "Estimated only" },
    cheapestRouteId: routeId,
    fastestRouteId: routeId,
    recommendedRouteIds: [routeId],
    updatedAt: new Date().toISOString(),
    routes: [route]
  };
}

export function recalculateRouteTotals(route) {
  const legs = Array.isArray(route.legs) ? route.legs : [];
  const travelMins = legs.reduce((sum, leg) => sum + Math.max(0, Number(leg.mins || 0)), 0);
  const waitMins = legs.reduce((sum, leg) => sum + Math.max(0, Number(leg.waitMins || 0)), 0);
  const mins = travelMins + waitMins;
  const fare = legs.reduce((sum, leg) => sum + Math.max(0, Number(leg.fare || 0)), 0);
  const allVerified = legs.filter(l => (l.fare || 0) > 0).every(l => l.priceStatus === "Provider-verified");
  const priceStatus = legs.some(l => (l.fare || 0) > 0) && allVerified ? "Provider-verified" : "Estimated";
  const depart = route.scheduleStatus === "Unavailable" ? null : route.depart;

  const updated = {
    ...route,
    depart,
    arrival: Number.isFinite(depart) ? (depart + mins) % (24 * 60) : null,
    arrivalStatus: route.scheduleStatus === "Provider-confirmed" ? "Estimated arrival based on journey legs" : "Estimate only",
    travelMins,
    waitMins,
    mins,
    fare,
    priceStatus,
    summary: legs.map(l => l.provider).filter(Boolean).join(" + "),
    stages: buildStagesSummary({ name: route.from, busStand: route.originBusStand }, { name: route.to, busStand: route.destBusStand }, legs)
  };
  updated.bookingOptions = collectRouteBookingOptions(updated);
  updated.bestPricing = buildBestPricingComparison(updated);
  if (!updated.externalBookingUrl && updated.bookingOptions.length) {
    updated.externalBookingUrl = updated.bookingOptions[0].url;
    updated.externalBookingLabel = updated.bookingOptions[0].label;
  }
  return updated;
}

export function swapRouteSegment(route, legIndex, optionId) {
  if (!route || !Array.isArray(route.legs) || !route.legs[legIndex]) {
    throw Object.assign(new Error("Invalid route segment."), { statusCode: 400 });
  }
  const targetLeg = route.legs[legIndex];
  const choice = (targetLeg.swapOptions || []).find(opt => opt.id === optionId);
  if (!choice) {
    throw Object.assign(new Error("Selected swap option is not available for this segment."), { statusCode: 400 });
  }

  const nextLegs = route.legs.map((leg, idx) => {
    if (idx !== legIndex) return leg;
    return {
      ...leg,
      selectedOptionId: choice.id,
      mode: choice.mode,
      provider: choice.provider,
      title: choice.title,
      subtitle: choice.subtitle,
      mins: choice.mins,
      waitMins: choice.waitMins ?? leg.waitMins ?? 0,
      fare: choice.fare,
      depart: choice.depart ?? leg.depart,
      priceStatus: choice.priceStatus || "Estimated",
      distanceKm: choice.distanceKm ?? leg.distanceKm,
      externalBookingUrl: choice.externalBookingUrl ?? leg.externalBookingUrl,
      externalBookingLabel: choice.externalBookingLabel ?? leg.externalBookingLabel,
      bookingOptions: choice.bookingOptions ?? leg.bookingOptions,
      tip: choice.tip || leg.tip
    };
  });

  const updated = recalculateRouteTotals({ ...route, legs: nextLegs });
  routeByIdCache.set(updated.id, updated);
  return updated;
}

export async function planRoutes({ from, to, preference = "balanced", travelDate = "", originSource = "manual" }) {
  const [origin, destination] = await Promise.all([
    geocodePlace(from, { displayName: originSource === "browser-gps" ? "Current GPS position" : "Selected location" }),
    geocodePlace(to)
  ]);

  if (!origin) {
    const suggestions = searchLocalHubs(from, 3).map(h => h.name);
    const hint = suggestions.length ? ` Closest matches: ${suggestions.join(", ")}.` : "";
    const err = new Error(`No route found: could not locate "${from}". Try adding district or state.${hint}`);
    err.statusCode = 404;
    throw err;
  }
  if (!destination) {
    const suggestions = searchLocalHubs(to, 3).map(h => h.name);
    const hint = suggestions.length ? ` Closest matches: ${suggestions.join(", ")}.` : "";
    const err = new Error(`No route found: could not locate "${to}". Try adding district or state.${hint}`);
    err.statusCode = 404;
    throw err;
  }

  const directions = await getDirections(origin, destination);
  const { distanceKm, durationMins, polyline, provider: mapsProvider } = directions;

  const [rapidoData, redbusData] = await Promise.all([
    getRapidoQuotes({ origin, destination, distanceKm, durationMins }),
    getRedBusSchedules({ origin, destination, distanceKm, durationMins, travelDate })
  ]);

  const warnings = [directions.warning, rapidoData.warning, redbusData.warning].filter(Boolean);
  if (!rapidoData.providerVerified || redbusData.priceStatus !== "Provider-verified") {
    warnings.push("Unconfirmed fares and schedules are estimates. Seat availability is shown only when the bus provider confirms it; check the provider before travel.");
  }
  warnings.push("First-mile and last-mile fares and arrival times are estimates; total cost combines these with the bus fare.");

  const originBusStandCoords = [origin.busStandLat ?? origin.lat, origin.busStandLng ?? origin.lng];
  const destBusStandCoords = [destination.busStandLat ?? destination.lat, destination.busStandLng ?? destination.lng];
  const firstMileKm = Math.round(haversineKm(origin.lat, origin.lng, ...originBusStandCoords) * 10) / 10;
  const firstMile = {
    ...(rapidoData.firstMile || { bikeFare: 30, autoFare: 55, mins: 12 }),
    distanceKm: firstMileKm
  };
  const lastMileKm = Math.round(haversineKm(destination.lat, destination.lng, ...destBusStandCoords) * 10) / 10;
  const lastMileFare = lastMileKm > 3 ? Math.round(15 + lastMileKm * 2.5) : 20;
  const lastMileMins = lastMileKm > 3 ? Math.round(lastMileKm * 2.8) : 10;

  const now = new Date();
  const baseDepart = now.getHours() * 60 + now.getMinutes();

  const intercitySwapOptions = buildIntercitySwapOptions(redbusData.schedules || [], distanceKm, origin.name, destination.name, travelDate);
  const routes = [];

  // 1. Multi-modal Bus routes (Hostel -> Local -> Bus Stand -> Intercity Bus -> Stand -> Local -> Home)
  for (const [busIdx, bus] of (redbusData.schedules || []).entries()) {
    const isCheapestBus = bus.comfort === 1;
    const firstOptions = buildFirstMileSwapOptions(origin, bus.boardingPoint, firstMile);
    const chosenFirst = isCheapestBus ? firstOptions[1] : firstOptions[2];
    const lastOptions = buildLastMileSwapOptions(destination, bus.droppingPoint, lastMileKm, lastMileFare, lastMileMins);
    const chosenLast = lastOptions[0];

    const legs = [
      {
        stage: "first_mile",
        selectedOptionId: chosenFirst.id,
        mode: chosenFirst.mode,
        provider: chosenFirst.provider,
        title: chosenFirst.title,
        subtitle: chosenFirst.subtitle,
        fromLabel: `${origin.name} (Hostel / Start)`,
        toLabel: bus.boardingPoint,
        distanceKm: chosenFirst.distanceKm,
        depart: (bus.depart - chosenFirst.mins - chosenFirst.waitMins + 1440) % 1440,
        mins: chosenFirst.mins,
        waitMins: chosenFirst.waitMins,
        fare: chosenFirst.fare,
        priceStatus: chosenFirst.priceStatus,
        externalBookingUrl: chosenFirst.externalBookingUrl || null,
        externalBookingLabel: chosenFirst.externalBookingLabel || null,
        bookingOptions: chosenFirst.bookingOptions || buildBookingOptions({ mode: chosenFirst.mode, from: origin.name, to: bus.boardingPoint, travelDate }),
        tip: chosenFirst.tip,
        swapOptions: firstOptions
      },
      {
        stage: "intercity_bus",
        selectedOptionId: `bus_opt_${busIdx}`,
        mode: "bus",
        provider: bus.provider,
        title: `${bus.name} • ${bus.operator}`,
        subtitle: `${bus.boardingPoint} → ${bus.droppingPoint} (${distanceKm} km)`,
        fromLabel: bus.boardingPoint,
        toLabel: bus.droppingPoint,
        boardingPoint: bus.boardingPoint,
        droppingPoint: bus.droppingPoint,
        distanceKm,
        depart: bus.depart,
        mins: bus.mins,
        waitMins: bus.waitMins ?? 15,
        fare: bus.fare,
        seatsAvailable: bus.seatsAvailable ?? null,
        availabilityStatus: bus.availabilityStatus || "Unavailable",
        scheduleStatus: bus.scheduleStatus || "Estimated",
        priceStatus: bus.priceStatus || "Estimated",
        externalBookingUrl: bus.externalBookingUrl || null,
        externalBookingLabel: bus.externalBookingLabel || "Book on redBus",
        bookingOptions: buildBookingOptions({ mode: "bus", from: origin.name, to: destination.name, travelDate }),
        tip: bus.safetyNote,
        swapOptions: intercitySwapOptions
      },
      {
        stage: "last_mile",
        selectedOptionId: chosenLast.id,
        mode: chosenLast.mode,
        provider: chosenLast.provider,
        title: chosenLast.title,
        subtitle: chosenLast.subtitle,
        fromLabel: bus.droppingPoint,
        toLabel: `${destination.name} (Home / End)`,
        distanceKm: lastMileKm,
        depart: (bus.depart + bus.mins) % 1440,
        mins: chosenLast.mins,
        waitMins: chosenLast.waitMins,
        fare: chosenLast.fare,
        priceStatus: chosenLast.priceStatus,
        bookingOptions: buildBookingOptions({ mode: chosenLast.mode, from: bus.droppingPoint, to: destination.name, travelDate }),
        tip: chosenLast.tip,
        swapOptions: lastOptions
      }
    ];

    const route = recalculateRouteTotals({
      id: makeRouteId(origin.name, destination.name, bus.name),
      from: origin.name,
      to: destination.name,
      fromFull: origin.formattedAddress,
      toFull: destination.formattedAddress,
      originBusStand: bus.boardingPoint,
      destBusStand: bus.droppingPoint,
      originBusStandCoords,
      destBusStandCoords,
      originCoords: [origin.lat, origin.lng],
      destCoords: [destination.lat, destination.lng],
      km: Math.round((distanceKm + firstMile.distanceKm + lastMileKm) * 10) / 10,
      highwayKm: distanceKm,
      type: "bus",
      name: bus.name,
      provider: bus.provider,
      depart: legs[0].depart,
      busDepart: bus.depart,
      scheduleStatus: bus.scheduleStatus || "Estimated",
      comfort: bus.comfort,
      safetyScore: bus.comfort >= 2 ? 96 : 90,
      beginnerFriendly: true,
      bookingSupported: Boolean(bus.bookingSupported),
      externalBookingUrl: bus.externalBookingUrl || null,
      externalBookingLabel: bus.externalBookingLabel || "Check External Booking",
      travelDate,
      legs,
      checklist: buildBeginnerChecklist(origin, destination),
      polyline,
      mapsProvider,
      estimatedFallback: Boolean(directions.estimatedFallback)
    });

    routes.push(route);
    routeByIdCache.set(route.id, route);
  }

  // 3. Intercity / Passenger Train option (when corridor >= 8 km)
  if (distanceKm >= 8) {
    const trainBookingOptions = buildBookingOptions({ mode: "train", from: origin.name, to: destination.name, travelDate });
    const trainStationOrigin = `${origin.name} Railway Station`;
    const trainStationDest = `${destination.name} Railway Station`;
    const firstOptions = buildFirstMileSwapOptions(origin, trainStationOrigin, firstMile);
    const chosenFirst = firstOptions[2];
    const lastOptions = buildLastMileSwapOptions(destination, trainStationDest, lastMileKm, lastMileFare, lastMileMins);
    const chosenLast = lastOptions[0];
    const trainMins = Math.max(18, Math.round((distanceKm / 55) * 60 + 10));
    const trainFare = Math.max(20, Math.round((15 + distanceKm * 0.95) / 5) * 5);
    const trainDepart = (Math.ceil((baseDepart + 30) / 15) * 15) % (24 * 60);

    const trainLegs = [
      {
        stage: "first_mile",
        selectedOptionId: chosenFirst.id,
        mode: chosenFirst.mode,
        provider: chosenFirst.provider,
        title: chosenFirst.title,
        subtitle: chosenFirst.subtitle,
        fromLabel: `${origin.name} (Start)`,
        toLabel: trainStationOrigin,
        distanceKm: chosenFirst.distanceKm,
        depart: (trainDepart - chosenFirst.mins - chosenFirst.waitMins + 1440) % 1440,
        mins: chosenFirst.mins,
        waitMins: chosenFirst.waitMins,
        fare: chosenFirst.fare,
        priceStatus: "Estimated",
        externalBookingUrl: chosenFirst.externalBookingUrl || "https://www.rapido.bike/",
        externalBookingLabel: "Book on Rapido",
        bookingOptions: chosenFirst.bookingOptions || buildBookingOptions({ mode: "rapido_bike", from: origin.name, to: trainStationOrigin, travelDate }),
        tip: chosenFirst.tip,
        swapOptions: firstOptions
      },
      {
        stage: "intercity_train",
        selectedOptionId: "train_express",
        mode: "train",
        provider: "Indian Railways (IRCTC)",
        title: `Express / MEMU Train • ${origin.name} → ${destination.name}`,
        subtitle: `${trainStationOrigin} → ${trainStationDest} (${distanceKm} km)`,
        fromLabel: trainStationOrigin,
        toLabel: trainStationDest,
        distanceKm,
        depart: trainDepart,
        mins: trainMins,
        waitMins: 20,
        fare: trainFare,
        scheduleStatus: "Estimated",
        availabilityStatus: "Check on IRCTC / ConfirmTkt",
        priceStatus: "Estimated",
        externalBookingUrl: trainBookingOptions[0].url,
        externalBookingLabel: trainBookingOptions[0].label,
        bookingOptions: trainBookingOptions,
        tip: "Check live train schedule & seat availability on IRCTC or ConfirmTkt before heading to the station.",
        swapOptions: []
      },
      {
        stage: "last_mile",
        selectedOptionId: chosenLast.id,
        mode: chosenLast.mode,
        provider: chosenLast.provider,
        title: chosenLast.title,
        subtitle: chosenLast.subtitle,
        fromLabel: trainStationDest,
        toLabel: `${destination.name} (Destination)`,
        distanceKm: lastMileKm,
        depart: (trainDepart + trainMins) % 1440,
        mins: chosenLast.mins,
        waitMins: chosenLast.waitMins,
        fare: chosenLast.fare,
        priceStatus: "Estimated",
        bookingOptions: buildBookingOptions({ mode: chosenLast.mode, from: trainStationDest, to: destination.name, travelDate }),
        tip: chosenLast.tip,
        swapOptions: lastOptions
      }
    ];

    const trainRoute = recalculateRouteTotals({
      id: makeRouteId(origin.name, destination.name, "train"),
      from: origin.name,
      to: destination.name,
      fromFull: origin.formattedAddress,
      toFull: destination.formattedAddress,
      originCoords: [origin.lat, origin.lng],
      destCoords: [destination.lat, destination.lng],
      originBusStand: trainStationOrigin,
      destBusStand: trainStationDest,
      originBusStandCoords,
      destBusStandCoords,
      km: Math.round((distanceKm + firstMile.distanceKm + lastMileKm) * 10) / 10,
      highwayKm: distanceKm,
      type: "train",
      name: "Train + Local Ride",
      provider: "IRCTC / Indian Railways",
      depart: trainLegs[0].depart,
      scheduleStatus: "Estimated",
      comfort: 2,
      safetyScore: 95,
      beginnerFriendly: true,
      bookingSupported: false,
      externalBookingUrl: trainBookingOptions[0].url,
      externalBookingLabel: trainBookingOptions[0].label,
      travelDate,
      legs: trainLegs,
      checklist: buildBeginnerChecklist(origin, destination),
      polyline,
      mapsProvider,
      estimatedFallback: Boolean(directions.estimatedFallback)
    });

    routes.push(trainRoute);
    routeByIdCache.set(trainRoute.id, trainRoute);
  }

  // 2. Direct / Shared Auto / Cab options
  for (const quote of rapidoData.quotes || []) {
    const isWalkAutoCombo = quote.product.includes("Shared Auto");
    const type = isWalkAutoCombo ? "walk" : quote.type;
    const depart = (baseDepart + 10) % 1440;

    const legs = isWalkAutoCombo
      ? [
          {
            stage: "first_mile",
            selectedOptionId: "shared_walk",
            mode: "walk",
            provider: "Walk",
            title: `Walk to ${origin.name} Main Chauraha / Stand`,
            subtitle: "10 min walk to shared auto pickup point",
            fromLabel: `${origin.name} (Start)`,
            toLabel: `${origin.name} Chauraha`,
            distanceKm: 0.8,
            depart,
            mins: 10,
            waitMins: 0,
            fare: 0,
            priceStatus: "Estimated",
            tip: "Ask locals for the shared Magic/Auto stand toward your highway.",
            swapOptions: buildFirstMileSwapOptions(origin, `${origin.name} Chauraha`, firstMile)
          },
          {
            stage: "direct",
            selectedOptionId: "shared_auto",
            mode: "auto",
            provider: quote.provider,
            title: `${quote.product} → ${destination.name}`,
            subtitle: `${distanceKm} km local corridor`,
            fromLabel: `${origin.name} Chauraha`,
            toLabel: `${destination.name} (Home)`,
            distanceKm,
            depart: (depart + 10) % 1440,
            mins: quote.etaMins,
            waitMins: quote.waitMins ?? 15,
            fare: quote.fare,
            priceStatus: quote.priceStatus || "Estimated",
            externalBookingUrl: quote.externalBookingUrl || null,
            externalBookingLabel: quote.externalBookingLabel || null,
            bookingOptions: buildBookingOptions({ mode: "auto", from: origin.name, to: destination.name, travelDate }),
            tip: quote.note,
            swapOptions: []
          }
        ]
      : [
          {
            stage: "direct",
            selectedOptionId: "direct_ride",
            mode: quote.type,
            provider: quote.provider,
            title: `${quote.product} (Door-to-Door)`,
            subtitle: `${origin.name} → ${destination.name} (${distanceKm} km)`,
            fromLabel: `${origin.name} (Hostel / Start)`,
            toLabel: `${destination.name} (Home / End)`,
            distanceKm,
            depart,
            mins: quote.etaMins,
            waitMins: quote.waitMins ?? 6,
            fare: quote.fare,
            priceStatus: quote.priceStatus || "Estimated",
            externalBookingUrl: quote.externalBookingUrl || null,
            externalBookingLabel: quote.externalBookingLabel || null,
            bookingOptions: buildBookingOptions({ mode: quote.type, from: origin.name, to: destination.name, travelDate }),
            tip: quote.note,
            swapOptions: []
          }
        ];

    const route = recalculateRouteTotals({
      id: makeRouteId(origin.name, destination.name, quote.product),
      from: origin.name,
      to: destination.name,
      fromFull: origin.formattedAddress,
      toFull: destination.formattedAddress,
      originCoords: [origin.lat, origin.lng],
      destCoords: [destination.lat, destination.lng],
      originBusStand: origin.busStand,
      destBusStand: destination.busStand,
      originBusStandCoords,
      destBusStandCoords,
      km: distanceKm,
      type,
      name: isWalkAutoCombo ? "Walk + Shared Auto" : quote.product,
      provider: quote.provider,
      depart: null,
      scheduleStatus: "Unavailable",
      comfort: quote.comfort,
      safetyScore: quote.provider === "Rapido" ? 94 : 84,
      beginnerFriendly: quote.provider === "Rapido",
      bookingSupported: Boolean(quote.bookingSupported),
      externalBookingUrl: quote.externalBookingUrl || null,
      externalBookingLabel: quote.externalBookingLabel || "Check External Ride",
      travelDate,
      legs,
      checklist: buildBeginnerChecklist(origin, destination),
      polyline,
      mapsProvider,
      estimatedFallback: Boolean(directions.estimatedFallback)
    });

    routes.push(route);
    routeByIdCache.set(route.id, route);
  }

  // 3. Intercity / Passenger Train option (when corridor >= 8 km)
  if (distanceKm >= 8) {
    const trainBookingOptions = buildBookingOptions({ mode: "train", from: origin.name, to: destination.name, travelDate });
    const trainStationOrigin = `${origin.name} Railway Station`;
    const trainStationDest = `${destination.name} Railway Station`;
    const firstOptions = buildFirstMileSwapOptions(origin, trainStationOrigin, firstMile);
    const chosenFirst = firstOptions[2];
    const lastOptions = buildLastMileSwapOptions(destination, trainStationDest, lastMileKm, lastMileFare, lastMileMins);
    const chosenLast = lastOptions[0];
    const trainMins = Math.max(18, Math.round((distanceKm / 55) * 60 + 10));
    const trainFare = Math.max(20, Math.round((15 + distanceKm * 0.95) / 5) * 5);
    const trainDepart = (Math.ceil((baseDepart + 30) / 15) * 15) % (24 * 60);

    const trainLegs = [
      {
        stage: "first_mile",
        selectedOptionId: chosenFirst.id,
        mode: chosenFirst.mode,
        provider: chosenFirst.provider,
        title: chosenFirst.title,
        subtitle: chosenFirst.subtitle,
        fromLabel: `${origin.name} (Start)`,
        toLabel: trainStationOrigin,
        distanceKm: chosenFirst.distanceKm,
        depart: (trainDepart - chosenFirst.mins - chosenFirst.waitMins + 1440) % 1440,
        mins: chosenFirst.mins,
        waitMins: chosenFirst.waitMins,
        fare: chosenFirst.fare,
        priceStatus: "Estimated",
        externalBookingUrl: chosenFirst.externalBookingUrl || "https://www.rapido.bike/",
        externalBookingLabel: "Book on Rapido",
        bookingOptions: chosenFirst.bookingOptions || buildBookingOptions({ mode: "rapido_bike", from: origin.name, to: trainStationOrigin, travelDate }),
        tip: chosenFirst.tip,
        swapOptions: firstOptions
      },
      {
        stage: "intercity_train",
        selectedOptionId: "train_express",
        mode: "train",
        provider: "Indian Railways (IRCTC)",
        title: `Express / MEMU Train • ${origin.name} → ${destination.name}`,
        subtitle: `${trainStationOrigin} → ${trainStationDest} (${distanceKm} km)`,
        fromLabel: trainStationOrigin,
        toLabel: trainStationDest,
        distanceKm,
        depart: trainDepart,
        mins: trainMins,
        waitMins: 20,
        fare: trainFare,
        scheduleStatus: "Estimated",
        availabilityStatus: "Check on IRCTC / ConfirmTkt",
        priceStatus: "Estimated",
        externalBookingUrl: trainBookingOptions[0].url,
        externalBookingLabel: trainBookingOptions[0].label,
        bookingOptions: trainBookingOptions,
        tip: "Check live train schedule & seat availability on IRCTC or ConfirmTkt before heading to the station.",
        swapOptions: []
      },
      {
        stage: "last_mile",
        selectedOptionId: chosenLast.id,
        mode: chosenLast.mode,
        provider: chosenLast.provider,
        title: chosenLast.title,
        subtitle: chosenLast.subtitle,
        fromLabel: trainStationDest,
        toLabel: `${destination.name} (Destination)`,
        distanceKm: lastMileKm,
        depart: (trainDepart + trainMins) % 1440,
        mins: chosenLast.mins,
        waitMins: chosenLast.waitMins,
        fare: chosenLast.fare,
        priceStatus: "Estimated",
        bookingOptions: buildBookingOptions({ mode: chosenLast.mode, from: trainStationDest, to: destination.name, travelDate }),
        tip: chosenLast.tip,
        swapOptions: lastOptions
      }
    ];

    const trainRoute = recalculateRouteTotals({
      id: makeRouteId(origin.name, destination.name, "train"),
      from: origin.name,
      to: destination.name,
      fromFull: origin.formattedAddress,
      toFull: destination.formattedAddress,
      originCoords: [origin.lat, origin.lng],
      destCoords: [destination.lat, destination.lng],
      originBusStand: trainStationOrigin,
      destBusStand: trainStationDest,
      originBusStandCoords,
      destBusStandCoords,
      km: Math.round((distanceKm + firstMile.distanceKm + lastMileKm) * 10) / 10,
      highwayKm: distanceKm,
      type: "train",
      name: "Train + Local Ride",
      provider: "IRCTC / Indian Railways",
      depart: trainLegs[0].depart,
      scheduleStatus: "Estimated",
      comfort: 2,
      safetyScore: 95,
      beginnerFriendly: true,
      bookingSupported: false,
      externalBookingUrl: trainBookingOptions[0].url,
      externalBookingLabel: trainBookingOptions[0].label,
      travelDate,
      legs: trainLegs,
      checklist: buildBeginnerChecklist(origin, destination),
      polyline,
      mapsProvider,
      estimatedFallback: Boolean(directions.estimatedFallback)
    });

    routes.push(trainRoute);
    routeByIdCache.set(trainRoute.id, trainRoute);
  }

  const sorters = {
    cheapest: (a, b) => a.fare - b.fare || a.mins - b.mins,
    fastest: (a, b) => a.mins - b.mins || a.fare - b.fare,
    comfort: (a, b) => b.comfort - a.comfort || a.mins - b.mins,
    beginner_safe: (a, b) => b.safetyScore - a.safetyScore || a.fare - b.fare,
    balanced: (a, b) => {
      const score = r => r.fare * 0.45 + r.mins * 0.9 - r.safetyScore * 1.5;
      return score(a) - score(b);
    }
  };

  routes.sort(sorters[preference] || sorters.balanced);

  const cheapestRoute = [...routes].sort(sorters.cheapest)[0] || null;
  const fastestRoute = [...routes].sort(sorters.fastest)[0] || null;
  const recommendedRoutes = routes.slice(0, 2);

  recommendedRoutes.forEach((route, index) => {
    route.recommended = true;
    route.recommendationRank = index + 1;
    routeByIdCache.set(route.id, route);
  });

  return {
    origin,
    destination,
    distanceKm,
    durationMins,
    preference,
    travelDate,
    cheapestRouteId: cheapestRoute?.id || null,
    fastestRouteId: fastestRoute?.id || null,
    recommendedRouteIds: recommendedRoutes.map(route => route.id),
    warnings,
    providers: {
      maps: mapsProvider,
      rapido: rapidoData.source,
      redbus: redbusData.source
    },
    updatedAt: new Date().toISOString(),
    routes
  };
}
