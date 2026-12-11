import { config } from "../config.js";
import { createTtlCache } from "./ttlCache.js";

const rapidoCache = createTtlCache({ maxSize: 200, ttlMs: 5 * 60 * 1000 });

function buildRapidoExternalLink() {
  return "https://www.rapido.bike/";
}

/**
 * Rapido Fare & Availability Service.
 * - If RAPIDO_API_URL and RAPIDO_API_KEY are set in .env, calls the partner endpoint with timeout & TTL cache.
 * - Otherwise returns clearly labelled "Estimated" fares and external booking links (never fake booking confirmations).
 */
export async function getRapidoQuotes({ origin, destination, distanceKm, durationMins }) {
  const cacheKey = `${origin.name}|${destination.name}|${Math.round(distanceKm)}`;
  const cached = rapidoCache.get(cacheKey);
  if (cached) return cached;

  let warning = null;

  if (config.rapidoApiUrl && config.rapidoApiKey) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(`${config.rapidoApiUrl.replace(/\/$/, "")}/estimates`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${config.rapidoApiKey}`,
          "x-api-key": config.rapidoApiKey
        },
        body: JSON.stringify({
          pickup: { lat: origin.lat, lng: origin.lng, name: origin.name },
          drop: { lat: destination.lat, lng: destination.lng, name: destination.name },
          distanceKm,
          durationMins
        }),
        signal: controller.signal
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.quotes) && data.quotes.length) {
          const verified = {
            source: "Rapido Partner API",
            providerVerified: true,
            priceStatus: "Provider-verified",
            firstMile: data.firstMile || {
              distanceKm: Math.min(8, Math.max(2.5, Math.round(distanceKm * 0.08 * 10) / 10)),
              bikeFare: 30,
              autoFare: 55,
              mins: 12
            },
            quotes: data.quotes.map(q => ({
              ...q,
              priceStatus: "Provider-verified",
              providerVerified: true,
              externalBookingUrl: q.externalBookingUrl || buildRapidoExternalLink()
            }))
          };
          rapidoCache.set(cacheKey, verified);
          return verified;
        }
      }
      warning = "Rapido Partner API returned no quotes; showing estimated fares.";
    } catch {
      warning = "Rapido Partner API request failed or timed out; showing estimated fares.";
    } finally {
      clearTimeout(timer);
    }
  }

  const now = new Date();
  const hour = now.getHours();
  const isPeak = (hour >= 8 && hour <= 11) || (hour >= 17 && hour <= 20);
  const isNight = hour >= 22 || hour < 5;
  const surge = isNight ? 1.2 : isPeak ? 1.12 : 1.0;

  const firstMileKm = Math.min(8, Math.max(2.5, Math.round((distanceKm * 0.08) * 10) / 10));
  const bikeFirstMileFare = Math.round((15 + firstMileKm * 6.5) * surge);
  const autoFirstMileFare = Math.round((25 + firstMileKm * 12) * surge);
  const externalUrl = buildRapidoExternalLink();

  const quotes = [];

  if (distanceKm <= 45) {
    quotes.push({
      provider: "Rapido",
      product: "Rapido Bike Taxi (Estimated)",
      type: "auto",
      fare: Math.max(20, Math.round((18 + distanceKm * 7.5) * surge)),
      etaMins: Math.max(8, Math.round(durationMins * 0.9)),
      waitMins: 6,
      comfort: 1,
      surgeApplied: surge > 1,
      priceStatus: "Estimated",
      providerVerified: false,
      bookingSupported: false,
      externalBookingUrl: externalUrl,
      externalBookingLabel: "Check & Book on Rapido",
      note: "Estimated solo bike fare; verify live ride availability in the Rapido app."
    });
  }

  if (distanceKm <= 120) {
    quotes.push({
      provider: "Rapido",
      product: "Rapido Auto (Estimated)",
      type: "auto",
      fare: Math.max(35, Math.round((30 + distanceKm * 13.5) * surge)),
      etaMins: Math.max(12, Math.round(durationMins * 1.1)),
      waitMins: 8,
      comfort: 2,
      surgeApplied: surge > 1,
      priceStatus: "Estimated",
      providerVerified: false,
      bookingSupported: false,
      externalBookingUrl: externalUrl,
      externalBookingLabel: "Check & Book on Rapido",
      note: "Estimated auto fare; confirm exact fare on Rapido before pickup."
    });

    quotes.push({
      provider: "Local Rural Union",
      product: "Shared Auto / Magic Van (Estimated)",
      type: "auto",
      fare: Math.max(15, Math.round(15 + distanceKm * 2.1)),
      etaMins: Math.max(15, Math.round(durationMins * 1.35)),
      waitMins: 15,
      comfort: 1,
      surgeApplied: false,
      priceStatus: "Estimated",
      providerVerified: false,
      bookingSupported: false,
      externalBookingUrl: `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origin.name)}&destination=${encodeURIComponent(destination.name)}&travelmode=transit`,
      externalBookingLabel: "View Stand Directions on Google Maps",
      note: "Estimated local shared fare; boards at main chauraha/bus stand (cash recommended)."
    });
  }

  quotes.push({
    provider: "Rapido",
    product: "Rapido Cab / Sedan (Estimated)",
    type: "cab",
    fare: Math.max(120, Math.round((85 + distanceKm * 15.5) * surge)),
    etaMins: Math.max(10, Math.round(durationMins * 0.95)),
    waitMins: 10,
    comfort: 3,
    surgeApplied: surge > 1,
    priceStatus: "Estimated",
    providerVerified: false,
    bookingSupported: false,
    externalBookingUrl: externalUrl,
    externalBookingLabel: "Check & Book on Rapido",
    note: "Estimated cab fare — ideal for hostel luggage; verify live fare in Rapido."
  });

  const result = {
    source: "Estimated Rapido Fare Engine (No Partner Key)",
    providerVerified: false,
    priceStatus: "Estimated",
    warning,
    firstMile: {
      distanceKm: firstMileKm,
      bikeFare: bikeFirstMileFare,
      autoFare: autoFirstMileFare,
      mins: Math.max(8, Math.round(firstMileKm * 3.2)),
      externalBookingUrl: externalUrl
    },
    quotes
  };

  rapidoCache.set(cacheKey, result);
  return result;
}
