import { config } from "../config.js";

/**
 * Rapido Fare & Availability Service.
 * - If RAPIDO_API_URL and RAPIDO_API_KEY are set in .env, calls the partner endpoint.
 * - Otherwise calculates realistic dynamic Rapido Bike, Rapido Auto, Shared Auto, and Cab
 *   fares calibrated to Indian city-to-bus-stand & rural last-mile rates.
 */
export async function getRapidoQuotes({ origin, destination, distanceKm, durationMins }) {
  if (config.rapidoApiUrl && config.rapidoApiKey) {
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
        })
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.quotes) && data.quotes.length) {
          return { source: "Rapido Partner API", quotes: data.quotes };
        }
      }
    } catch {
      // Fall through to dynamic fare calculator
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

  const quotes = [];

  if (distanceKm <= 45) {
    quotes.push({
      provider: "Rapido",
      product: "Rapido Bike Taxi",
      type: "auto",
      fare: Math.max(20, Math.round((18 + distanceKm * 7.5) * surge)),
      etaMins: Math.max(8, Math.round(durationMins * 0.9)),
      comfort: 1,
      surgeApplied: surge > 1,
      bookingSupported: true,
      note: "Fastest budget ride for solo students with a backpack (helmet provided)."
    });
  }

  if (distanceKm <= 120) {
    quotes.push({
      provider: "Rapido",
      product: "Rapido Auto (Direct)",
      type: "auto",
      fare: Math.max(35, Math.round((30 + distanceKm * 13.5) * surge)),
      etaMins: Math.max(12, Math.round(durationMins * 1.1)),
      comfort: 2,
      surgeApplied: surge > 1,
      bookingSupported: true,
      note: "Door-to-door auto with live ride PIN and shareable tracking."
    });

    quotes.push({
      provider: "Local Rural Union",
      product: "Shared Auto / Magic Van",
      type: "auto",
      fare: Math.max(15, Math.round(15 + distanceKm * 2.1)),
      etaMins: Math.max(15, Math.round(durationMins * 1.35)),
      comfort: 1,
      surgeApplied: false,
      bookingSupported: false,
      note: "Cheapest local option; boards near main chauraha/bus stand once seats fill."
    });
  }

  quotes.push({
    provider: "Rapido",
    product: "Rapido Cab / Outstation Sedan",
    type: "cab",
    fare: Math.max(120, Math.round((85 + distanceKm * 15.5) * surge)),
    etaMins: Math.max(10, Math.round(durationMins * 0.95)),
    comfort: 3,
    surgeApplied: surge > 1,
    bookingSupported: true,
    note: "Private AC cab — ideal if carrying heavy hostel luggage or traveling late."
  });

  return {
    source: "Rapido Dynamic Fare Engine",
    firstMile: {
      distanceKm: firstMileKm,
      bikeFare: bikeFirstMileFare,
      autoFare: autoFirstMileFare,
      mins: Math.max(8, Math.round(firstMileKm * 3.2))
    },
    quotes
  };
}
