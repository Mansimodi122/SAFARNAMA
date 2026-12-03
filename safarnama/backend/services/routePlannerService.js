import crypto from "node:crypto";
import { geocodePlace, getDirections } from "./googleMapsService.js";
import { getRapidoQuotes } from "./rapidoService.js";
import { getRedBusSchedules } from "./redbusService.js";

const routeByIdCache = new Map();

function rememberRoute(route) {
  if (routeByIdCache.size > 400) {
    const oldestKey = routeByIdCache.keys().next().value;
    routeByIdCache.delete(oldestKey);
  }
  routeByIdCache.set(route.id, route);
}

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
    `Keep ₹100-₹200 in small cash notes (₹10/₹20/₹50) for rural shared autos & village stands where UPI network may drop.`,
    `Board at ${origin.busStand || origin.name} and verify the bus board says "${destination.nearestMajorHub || destination.name}" before keeping luggage.`,
    `Tap "Start Journey" on Safarnama so your parents can see your live GPS location & checkpoints from their Parent account.`,
    origin.beginnerTip || `Arrive 15 mins early at the main bus stand during evening hours.`,
    destination.beginnerTip || `Ask the conductor to call out your drop point 5 mins before arrival.`
  ];
}

export async function planRoutes({ from, to, preference = "balanced" }) {
  const [origin, destination] = await Promise.all([
    geocodePlace(from),
    geocodePlace(to)
  ]);

  if (!origin) {
    const err = new Error(`Could not find location "${from}". Try adding district or state (e.g. "Kasrawad, MP").`);
    err.statusCode = 404;
    throw err;
  }
  if (!destination) {
    const err = new Error(`Could not find location "${to}". Try adding district or state (e.g. "Khargone, MP").`);
    err.statusCode = 404;
    throw err;
  }

  const directions = await getDirections(origin, destination);
  const { distanceKm, durationMins, polyline, summary, provider: mapsProvider } = directions;

  const [rapidoData, redbusData] = await Promise.all([
    getRapidoQuotes({ origin, destination, distanceKm, durationMins }),
    getRedBusSchedules({ origin, destination, distanceKm, durationMins })
  ]);

  const firstMile = rapidoData.firstMile || { distanceKm: 3, bikeFare: 30, autoFare: 55, mins: 12 };
  const lastMileKm = destination.nearestHubDistanceKm && destination.nearestHubDistanceKm > 2
    ? Math.min(18, destination.nearestHubDistanceKm)
    : 1.5;
  const lastMileFare = lastMileKm > 3 ? Math.round(15 + lastMileKm * 2.5) : 20;
  const lastMileMins = lastMileKm > 3 ? Math.round(lastMileKm * 2.8) : 10;

  const now = new Date();
  const baseDepart = now.getHours() * 60 + now.getMinutes();

  const routes = [];

  // 1. Multi-modal Bus routes (Rapido / Walk first-mile + redBus / Rural bus + Shared auto last-mile)
  for (const bus of redbusData.schedules) {
    const isCheapestBus = bus.comfort === 1;
    const useFirstMileBike = !isCheapestBus;
    const firstLegFare = isCheapestBus ? 15 : firstMile.bikeFare;
    const firstLegMins = isCheapestBus ? 15 : firstMile.mins;
    const totalFare = firstLegFare + bus.fare + lastMileFare;
    const totalMins = firstLegMins + bus.mins + lastMileMins;

    const legs = [
      {
        mode: isCheapestBus ? "walk" : "auto",
        provider: isCheapestBus ? "Local City Bus / Walk" : "Rapido Bike / Auto",
        title: `Reach ${bus.boardingPoint}`,
        subtitle: isCheapestBus
          ? `Walk or local city auto (~${firstMile.distanceKm} km)`
          : `Rapido Bike (${firstMile.distanceKm} km) directly to stand`,
        depart: (bus.depart - firstLegMins + 1440) % 1440,
        mins: firstLegMins,
        fare: firstLegFare,
        tip: origin.beginnerTip || `Ask driver to drop at main boarding gate of ${bus.boardingPoint}.`
      },
      {
        mode: "bus",
        provider: bus.provider,
        title: `${bus.name} • ${bus.operator}`,
        subtitle: `${bus.boardingPoint} → ${bus.droppingPoint} (${distanceKm} km)`,
        depart: bus.depart,
        mins: bus.mins,
        fare: bus.fare,
        seatsLeft: bus.seatsLeft,
        tip: bus.safetyNote
      },
      {
        mode: lastMileKm > 3 ? "auto" : "walk",
        provider: "Local Shared Auto / Magic Van",
        title: `Last mile to ${destination.name}`,
        subtitle: `~${lastMileKm} km from ${bus.droppingPoint}`,
        depart: (bus.depart + bus.mins) % 1440,
        mins: lastMileMins,
        fare: lastMileFare,
        tip: destination.beginnerTip || `Wait at main stand auto queue; confirm fare (₹${lastMileFare}) before sitting.`
      }
    ];

    const route = {
      id: makeRouteId(origin.name, destination.name, bus.name),
      from: origin.name,
      to: destination.name,
      fromFull: origin.formattedAddress,
      toFull: destination.formattedAddress,
      originCoords: [origin.lat, origin.lng],
      destCoords: [destination.lat, destination.lng],
      km: distanceKm,
      type: "bus",
      name: bus.name,
      provider: bus.provider,
      depart: legs[0].depart,
      mins: totalMins,
      fare: totalFare,
      comfort: bus.comfort,
      safetyScore: bus.comfort >= 2 ? 96 : 90,
      beginnerFriendly: true,
      bookingSupported: bus.bookingSupported,
      summary: `${legs[0].provider} + ${bus.name} + Local Auto`,
      legs,
      checklist: buildBeginnerChecklist(origin, destination),
      polyline,
      mapsProvider
    };

    routes.push(route);
    rememberRoute(route);
  }

  // 2. Rapido / Shared Auto / Cab options
  for (const quote of rapidoData.quotes) {
    const isWalkAutoCombo = quote.product.includes("Shared Auto");
    const type = isWalkAutoCombo ? "walk" : quote.type;
    const depart = (baseDepart + 10) % 1440;

    const legs = isWalkAutoCombo
      ? [
          {
            mode: "walk",
            provider: "Walk",
            title: `Walk to ${origin.name} Main Chauraha / Stand`,
            subtitle: "10 min walk to shared auto pickup point",
            depart,
            mins: 10,
            fare: 0,
            tip: "Ask locals for the shared Magic/Auto stand toward your highway."
          },
          {
            mode: "auto",
            provider: quote.provider,
            title: `${quote.product} → ${destination.name}`,
            subtitle: `${distanceKm} km local corridor`,
            depart: (depart + 10) % 1440,
            mins: quote.etaMins,
            fare: quote.fare,
            tip: quote.note
          }
        ]
      : [
          {
            mode: quote.type,
            provider: quote.provider,
            title: `${quote.product} (Door-to-Door)`,
            subtitle: `${origin.name} → ${destination.name} (${distanceKm} km)`,
            depart,
            mins: quote.etaMins,
            fare: quote.fare,
            tip: quote.note
          }
        ];

    const totalMins = legs.reduce((s, l) => s + l.mins, 0);
    const route = {
      id: makeRouteId(origin.name, destination.name, quote.product),
      from: origin.name,
      to: destination.name,
      fromFull: origin.formattedAddress,
      toFull: destination.formattedAddress,
      originCoords: [origin.lat, origin.lng],
      destCoords: [destination.lat, destination.lng],
      km: distanceKm,
      type,
      name: isWalkAutoCombo ? "Walk + Shared Auto" : quote.product,
      provider: quote.provider,
      depart,
      mins: totalMins,
      fare: quote.fare,
      comfort: quote.comfort,
      safetyScore: quote.provider === "Rapido" ? 94 : 84,
      beginnerFriendly: quote.provider === "Rapido",
      bookingSupported: quote.bookingSupported,
      summary,
      legs,
      checklist: buildBeginnerChecklist(origin, destination),
      polyline,
      mapsProvider
    };

    routes.push(route);
    rememberRoute(route);
  }

  // Sort based on preference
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
  if (routes[0]) {
    routes[0].recommended = true;
    rememberRoute(routes[0]);
  }

  return {
    origin,
    destination,
    distanceKm,
    durationMins,
    preference,
    providers: {
      maps: mapsProvider,
      rapido: rapidoData.source,
      redbus: redbusData.source
    },
    updatedAt: new Date().toISOString(),
    routes
  };
}
