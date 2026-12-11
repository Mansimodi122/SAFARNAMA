import { config } from "../config.js";
import { createTtlCache } from "./ttlCache.js";

const redbusCache = createTtlCache({ maxSize: 200, ttlMs: 5 * 60 * 1000 });

function toSlug(name) {
  return String(name || "")
    .split(",")[0]
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function buildRedBusExternalUrl(originName, destName) {
  const fromSlug = toSlug(originName);
  const toSlugStr = toSlug(destName);
  if (fromSlug && toSlugStr) {
    return `https://www.redbus.in/bus-tickets/${fromSlug}-to-${toSlugStr}`;
  }
  return "https://www.redbus.in/";
}

function indiaDateAndMinute(value) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date(value));
  const part = key => parts.find(p => p.type === key)?.value;
  return {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    minute: Number(part("hour")) * 60 + Number(part("minute")),
    timestamp: Date.parse(value)
  };
}

// Provider contract: a schedule requires explicit schedule confirmation and dated ISO timestamps.
// Fare and seat fields are separately trusted only when their matching confirmation flags are true.
export function normalizeConfirmedBusSchedules(schedules, { travelDate = "", distanceKm = 0, externalUrl = "" } = {}) {
  if (!Array.isArray(schedules)) return [];
  return schedules.flatMap(schedule => {
    if (!schedule || schedule.scheduleConfirmed !== true) return [];
    const departure = indiaDateAndMinute(schedule.departureAt);
    const arrival = indiaDateAndMinute(schedule.arrivalAt);
    if (!departure || !arrival || arrival.timestamp <= departure.timestamp) return [];
    if (travelDate && (departure.date !== travelDate || arrival.date < departure.date)) return [];

    const duration = Number.isFinite(Number(schedule.durationMins)) && Number(schedule.durationMins) > 0
      ? Math.round(Number(schedule.durationMins))
      : Math.max(1, Math.round((arrival.timestamp - departure.timestamp) / 60000));
    const providerFare = schedule.fareConfirmed === true && Number.isFinite(Number(schedule.fare)) && Number(schedule.fare) >= 0
      ? Math.round(Number(schedule.fare))
      : null;
    const estimatedFare = Math.max(20, Math.round((15 + Math.max(0, distanceKm) * 1.38) / 5) * 5);
    const seatsConfirmed = schedule.seatAvailabilityConfirmed === true && Number.isInteger(schedule.seatsAvailable) && schedule.seatsAvailable >= 0;

    return [{
      provider: String(schedule.provider || "Authorized Bus Provider"),
      operator: String(schedule.operator || "Bus service"),
      name: String(schedule.name || schedule.operator || "Bus service"),
      type: "bus",
      depart: departure.minute,
      arrival: arrival.minute,
      departureAt: schedule.departureAt,
      arrivalAt: schedule.arrivalAt,
      mins: duration,
      waitMins: Number.isFinite(Number(schedule.waitMins)) ? Math.max(0, Math.round(Number(schedule.waitMins))) : 0,
      fare: providerFare ?? estimatedFare,
      priceStatus: providerFare === null ? "Estimated" : "Provider-verified",
      fareAvailability: providerFare === null ? "Estimated fare" : "Provider-confirmed fare",
      comfort: Number.isFinite(Number(schedule.comfort)) ? Number(schedule.comfort) : 2,
      seatsAvailable: seatsConfirmed ? schedule.seatsAvailable : null,
      availabilityStatus: seatsConfirmed ? (schedule.seatsAvailable > 0 ? "Provider-confirmed seats" : "Provider-confirmed sold out") : "Unavailable",
      scheduleStatus: "Provider-confirmed",
      providerVerified: true,
      boardingPoint: String(schedule.boardingPoint || "Boarding point unavailable"),
      droppingPoint: String(schedule.droppingPoint || "Drop point unavailable"),
      bookingSupported: false,
      externalBookingUrl: schedule.externalBookingUrl || externalUrl,
      externalBookingLabel: schedule.externalBookingLabel || "Continue to provider",
      safetyNote: "Schedule confirmed by provider. Fare and seat details are confirmed only where explicitly marked."
    }];
  });
}

/**
 * redBus & Rural State Bus Corridor Service.
 * - If REDBUS_API_URL and REDBUS_API_KEY are configured, queries partner inventory with timeout & cache.
 * - Otherwise returns clearly labelled "Estimated" corridor options and external redBus booking links.
 *   Never invents seat availability or confirmed timetables.
 */
export async function getRedBusSchedules({ origin, destination, distanceKm, durationMins, travelDate = "", fetchImpl = globalThis.fetch }) {
  const cacheKey = `${origin.name}|${destination.name}|${Math.round(distanceKm)}|${travelDate}`;
  const cached = redbusCache.get(cacheKey);
  if (cached) return cached;

  const externalUrl = buildRedBusExternalUrl(origin.name, destination.name);
  let warning = null;

  if (config.redbusApiUrl && config.redbusApiKey) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const url = new URL(`${config.redbusApiUrl.replace(/\/$/, "")}/trips`);
      url.searchParams.set("source", origin.name);
      url.searchParams.set("destination", destination.name);
      url.searchParams.set("distanceKm", String(distanceKm));
      if (travelDate) url.searchParams.set("date", travelDate);

      const res = await fetchImpl(url.toString(), {
        headers: {
          "Authorization": `Bearer ${config.redbusApiKey}`,
          "x-api-key": config.redbusApiKey
        },
        signal: controller.signal
      });
      if (res.ok) {
        const data = await res.json();
        const schedules = normalizeConfirmedBusSchedules(data?.schedules, { travelDate, distanceKm, externalUrl });
        if (schedules.length) {
          const verified = {
            source: "redBus Partner API",
            providerVerified: schedules.some(s => s.priceStatus === "Provider-verified"),
            priceStatus: schedules.every(s => s.priceStatus === "Provider-verified") ? "Provider-verified" : "Estimated",
            schedules
          };
          redbusCache.set(cacheKey, verified);
          return verified;
        }
        warning = "Bus provider returned no explicitly confirmed schedules for this date; showing estimates only.";
      } else {
        warning = `Bus provider request failed (${res.status}); showing estimates only.`;
      }
    } catch {
      warning = "Bus provider is unavailable or timed out; showing estimates only.";
    } finally {
      clearTimeout(timer);
    }
  }

  const now = new Date();
  const baseMins = now.getHours() * 60 + now.getMinutes();
  const nextSlot = offsetMins => Math.ceil((baseMins + offsetMins) / 15) * 15 % (24 * 60);

  const ordinaryBusMins = Math.max(20, Math.round(durationMins * 1.25));
  const expressBusMins = Math.max(18, Math.round(durationMins * 1.12));
  const acBusMins = Math.max(15, Math.round(durationMins * 1.08));
  const tempoMins = Math.max(15, Math.round(durationMins * 1.05));

  const ordinaryFare = Math.max(20, Math.round((15 + distanceKm * 1.38) / 5) * 5);
  const expressFare = Math.max(30, Math.round((20 + distanceKm * 1.65) / 5) * 5);
  const acFare = Math.max(45, Math.round((30 + distanceKm * 2.15) / 5) * 5);
  const tempoFare = Math.max(40, Math.round((25 + distanceKm * 2.45) / 5) * 5);

  const originStand = origin.busStand || `${origin.name} Bus Stand`;
  const destStand = destination.busStand || `${destination.name} Bus Stand`;

  const schedules = [
    {
      provider: "redBus / Chartered",
      operator: "Intercity AC Seater (Estimated)",
      name: "AC Intercity Bus",
      type: "bus",
      depart: nextSlot(25),
      mins: acBusMins,
      waitMins: 15,
      fare: acFare,
      comfort: 3,
      seatsAvailable: null,
      priceStatus: "Estimated",
      providerVerified: false,
      scheduleStatus: "Estimated",
      availabilityStatus: "Unavailable",
      boardingPoint: originStand,
      droppingPoint: destStand,
      bookingSupported: false,
      externalBookingUrl: externalUrl,
      externalBookingLabel: "Check Live Seats & Book on redBus",
      safetyNote: "Estimated fare & duration. Check live departures and seat availability on redBus."
    },
    {
      provider: "MP State / Rural Bus",
      operator: "Ordinary Rural Bus (Estimated)",
      name: "Non-AC Rural Bus",
      type: "bus",
      depart: nextSlot(15),
      mins: ordinaryBusMins,
      waitMins: 12,
      fare: ordinaryFare,
      comfort: 1,
      seatsAvailable: null,
      priceStatus: "Estimated",
      providerVerified: false,
      scheduleStatus: "Estimated",
      availabilityStatus: "Unavailable",
      boardingPoint: originStand,
      droppingPoint: destStand,
      bookingSupported: false,
      externalBookingUrl: externalUrl,
      externalBookingLabel: "Search Corridor Buses on redBus",
      safetyNote: "Estimated student budget fare; tickets usually purchased on board or at the stand."
    },
    {
      provider: "redBus",
      operator: "Express Seater (Estimated)",
      name: "Express Seater Bus",
      type: "bus",
      depart: nextSlot(45),
      mins: expressBusMins,
      waitMins: 20,
      fare: expressFare,
      comfort: 2,
      seatsAvailable: null,
      priceStatus: "Estimated",
      providerVerified: false,
      scheduleStatus: "Estimated",
      availabilityStatus: "Unavailable",
      boardingPoint: originStand,
      droppingPoint: destStand,
      bookingSupported: false,
      externalBookingUrl: externalUrl,
      externalBookingLabel: "Check Live Seats & Book on redBus",
      safetyNote: "Estimated highway transit fare & timing; confirm live departure on redBus."
    },
    {
      provider: "Local Tempo / Van",
      operator: "Highway Tempo Traveller (Estimated)",
      name: "Tempo Traveller",
      type: "bus",
      depart: nextSlot(35),
      mins: tempoMins,
      waitMins: 15,
      fare: tempoFare,
      comfort: 2,
      seatsAvailable: null,
      priceStatus: "Estimated",
      providerVerified: false,
      scheduleStatus: "Estimated",
      availabilityStatus: "Unavailable",
      boardingPoint: originStand,
      droppingPoint: destStand,
      bookingSupported: false,
      externalBookingUrl: `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(originStand)}&destination=${encodeURIComponent(destStand)}&travelmode=transit`,
      externalBookingLabel: "View Corridor on Google Maps",
      safetyNote: "Estimated semi-private van fare; verify departure at the bus stand."
    }
  ];

  const result = {
    source: "Estimated Bus Corridor Engine (No Partner Key)",
    providerVerified: false,
    priceStatus: "Estimated",
    warning,
    schedules
  };

  redbusCache.set(cacheKey, result);
  return result;
}
