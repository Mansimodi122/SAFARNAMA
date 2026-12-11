function toSlug(name) {
  return String(name || "")
    .split(",")[0]
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function encodePlace(name) {
  return encodeURIComponent(String(name || "").trim());
}

/**
 * Generates direct external booking platform links for a given transport mode and endpoints.
 * Returned links never claim confirmed inventory; they take travelers straight to the booking site.
 */
export function buildBookingOptions({ mode = "", from = "", to = "", travelDate = "" } = {}) {
  const normalized = String(mode || "").toLowerCase();
  const fromSlug = toSlug(from);
  const toSlugStr = toSlug(to);
  const options = [];

  if (normalized === "bus") {
    const redbusUrl = fromSlug && toSlugStr
      ? `https://www.redbus.in/bus-tickets/${fromSlug}-to-${toSlugStr}${travelDate ? `?onward=${encodeURIComponent(travelDate)}` : ""}`
      : "https://www.redbus.in/";
    const abhibusUrl = fromSlug && toSlugStr
      ? `https://www.abhibus.com/bus_search/${encodePlace(fromSlug)}/${encodePlace(toSlugStr)}`
      : "https://www.abhibus.com/";
    options.push(
      { id: "redbus", platform: "redBus", label: "Book on redBus", url: redbusUrl, category: "bus", primary: true },
      { id: "abhibus", platform: "AbhiBus", label: "Book on AbhiBus", url: abhibusUrl, category: "bus", primary: false },
      { id: "ixigo_bus", platform: "ixigo Bus", label: "Check on ixigo", url: "https://www.ixigo.com/buses", category: "bus", primary: false }
    );
  } else if (normalized === "train") {
    options.push(
      { id: "irctc", platform: "IRCTC", label: "Book on IRCTC", url: "https://www.irctc.co.in/nget/train-search", category: "train", primary: true },
      { id: "confirmtkt", platform: "ConfirmTkt", label: "Check on ConfirmTkt", url: "https://www.confirmtkt.com/rbooking-d/trains", category: "train", primary: false },
      { id: "ixigo_train", platform: "ixigo Trains", label: "Check on ixigo Trains", url: "https://www.ixigo.com/trains", category: "train", primary: false }
    );
  } else if (normalized === "rapido_bike" || normalized === "auto" || normalized === "bike") {
    options.push(
      { id: "rapido", platform: "Rapido", label: "Book on Rapido", url: "https://www.rapido.bike/", category: "ride", primary: true },
      { id: "uber", platform: "Uber", label: "Book on Uber", url: "https://m.uber.com/looking", category: "ride", primary: false },
      { id: "ola", platform: "Ola", label: "Book on Ola", url: "https://book.olacabs.com/", category: "ride", primary: false }
    );
  } else if (normalized === "cab") {
    options.push(
      { id: "uber", platform: "Uber", label: "Book on Uber", url: "https://m.uber.com/looking", category: "cab", primary: true },
      { id: "ola", platform: "Ola", label: "Book on Ola", url: "https://book.olacabs.com/", category: "cab", primary: false },
      { id: "rapido_cab", platform: "Rapido Cab", label: "Book on Rapido", url: "https://www.rapido.bike/", category: "cab", primary: false }
    );
  } else if (normalized === "walk" || normalized === "walking" || normalized === "own_vehicle") {
    const travelMode = normalized.startsWith("walk") ? "walking" : "driving";
    const mapsUrl = from && to
      ? `https://www.google.com/maps/dir/?api=1&origin=${encodePlace(from)}&destination=${encodePlace(to)}&travelmode=${travelMode}`
      : "https://www.google.com/maps";
    options.push({
      id: "gmaps",
      platform: "Google Maps",
      label: "Open Route Map",
      url: mapsUrl,
      category: "maps",
      primary: true
    });
  }

  return options;
}

/**
 * Aggregates unique, sorted platform booking buttons across all legs of a route.
 */
export function collectRouteBookingOptions(route) {
  const legs = Array.isArray(route?.legs) ? route.legs : [];
  const seen = new Set();
  const collected = [];

  for (const leg of legs) {
    const legOpts = Array.isArray(leg.bookingOptions) && leg.bookingOptions.length
      ? leg.bookingOptions
      : buildBookingOptions({
          mode: leg.selectedOptionId === "rapido_bike" ? "rapido_bike" : leg.mode,
          from: leg.fromLabel || route.from,
          to: leg.toLabel || route.to,
          travelDate: route.travelDate
        });

    for (const opt of legOpts) {
      if (!opt?.url || opt.category === "maps") continue;
      const key = `${opt.platform}|${opt.category}`;
      if (seen.has(key)) continue;
      seen.add(key);
      collected.push({
        ...opt,
        forSegment: leg.provider || leg.mode
      });
    }
  }

  if (!collected.length && route?.externalBookingUrl) {
    collected.push({
      id: "external",
      platform: route.provider || "Provider",
      label: route.externalBookingLabel || "Book Online",
      url: route.externalBookingUrl,
      category: route.type || "bus",
      primary: true
    });
  }

  return collected;
}

function getSurgeFactor() {
  const hour = new Date().getHours();
  if (hour >= 22 || hour < 5) return 1.18;
  if ((hour >= 8 && hour <= 11) || (hour >= 17 && hour <= 20)) return 1.1;
  return 1.0;
}

/**
 * Calculates estimated cross-platform pricing for a route so passengers can immediately see
 * which app/platform offers the lowest estimated fare without checking each app manually.
 */
export function buildBestPricingComparison(route) {
  const km = Math.max(1, Number(route?.highwayKm || route?.km || 10));
  const baseMins = Math.max(10, Number(route?.mins || Math.round(km * 2)));
  const from = route?.from || "";
  const to = route?.to || "";
  const travelDate = route?.travelDate || "";
  const surge = getSurgeFactor();

  const fromSlug = toSlug(from);
  const toSlugStr = toSlug(to);
  const redbusUrl = fromSlug && toSlugStr
    ? `https://www.redbus.in/bus-tickets/${fromSlug}-to-${toSlugStr}${travelDate ? `?onward=${encodeURIComponent(travelDate)}` : ""}`
    : "https://www.redbus.in/";
  const abhibusUrl = fromSlug && toSlugStr
    ? `https://www.abhibus.com/bus_search/${encodePlace(fromSlug)}/${encodePlace(toSlugStr)}`
    : "https://www.abhibus.com/";

  const candidates = [];
  const routeType = String(route?.type || "").toLowerCase();
  const legs = Array.isArray(route?.legs) ? route.legs : [];
  const firstLastAddon = legs
    .filter(l => l.stage === "first_mile" || l.stage === "last_mile")
    .reduce((sum, l) => sum + Math.max(0, Number(l.fare || 0)), 0);

  if (routeType === "bus" || legs.some(l => l.mode === "bus")) {
    const baseBusFare = Math.max(20, Math.round((15 + km * 1.45) / 5) * 5);
    const expressFare = Math.max(30, Math.round((20 + km * 1.65) / 5) * 5);
    candidates.push(
      {
        platform: "redBus",
        product: "redBus Intercity + Local",
        category: "bus",
        fare: baseBusFare + firstLastAddon,
        mins: baseMins,
        url: redbusUrl,
        priceStatus: "Estimated",
        note: "Direct bus ticket + first/last-mile estimate"
      },
      {
        platform: "AbhiBus",
        product: "AbhiBus Seater + Local",
        category: "bus",
        fare: expressFare + firstLastAddon + 5,
        mins: Math.max(15, baseMins - 4),
        url: abhibusUrl,
        priceStatus: "Estimated",
        note: "Includes typical platform fee estimate"
      },
      {
        platform: "ixigo Bus",
        product: "ixigo Bus + Local",
        category: "bus",
        fare: expressFare + firstLastAddon + 10,
        mins: baseMins,
        url: "https://www.ixigo.com/buses",
        priceStatus: "Estimated",
        note: "Estimated intercity bus fare"
      }
    );
  }

  if (routeType === "train" || legs.some(l => l.mode === "train") || km >= 8) {
    const railFare = Math.max(20, Math.round((15 + km * 0.95) / 5) * 5);
    const railMins = Math.max(18, Math.round((km / 55) * 60 + 28));
    candidates.push(
      {
        platform: "IRCTC",
        product: "IRCTC Rail + Local",
        category: "train",
        fare: railFare + firstLastAddon,
        mins: railMins,
        url: "https://www.irctc.co.in/nget/train-search",
        priceStatus: "Estimated",
        note: "Lowest rail booking charge (official)"
      },
      {
        platform: "ConfirmTkt",
        product: "ConfirmTkt Rail + Local",
        category: "train",
        fare: railFare + firstLastAddon + 15,
        mins: railMins,
        url: "https://www.confirmtkt.com/rbooking-d/trains",
        priceStatus: "Estimated",
        note: "Includes partner convenience estimate"
      },
      {
        platform: "ixigo Trains",
        product: "ixigo Rail + Local",
        category: "train",
        fare: railFare + firstLastAddon + 20,
        mins: railMins,
        url: "https://www.ixigo.com/trains",
        priceStatus: "Estimated",
        note: "Includes zero-PG / agent fee estimate"
      }
    );
  }

  // Ride-hailing comparisons (Rapido vs Uber vs Ola)
  if (km <= 45) {
    candidates.push({
      platform: "Rapido",
      product: "Rapido Bike Taxi",
      category: "ride",
      fare: Math.max(20, Math.round((18 + km * 7.5) * surge)),
      mins: Math.max(8, Math.round(km * 1.9)),
      url: "https://www.rapido.bike/",
      priceStatus: "Estimated",
      note: "Fastest solo ride for 1 traveler"
    });
  }
  if (km <= 120) {
    candidates.push(
      {
        platform: "Rapido Auto",
        product: "Rapido Auto",
        category: "ride",
        fare: Math.max(35, Math.round((30 + km * 13.5) * surge)),
        mins: Math.max(10, Math.round(km * 2.1)),
        url: "https://www.rapido.bike/",
        priceStatus: "Estimated",
        note: "Door-to-door auto estimate"
      },
      {
        platform: "Uber",
        product: "Uber Auto / Go",
        category: "ride",
        fare: Math.max(42, Math.round((36 + km * 14.8) * surge)),
        mins: Math.max(10, Math.round(km * 2.05)),
        url: "https://m.uber.com/looking",
        priceStatus: "Estimated",
        note: "Estimated Uber fare (check live surge)"
      },
      {
        platform: "Ola",
        product: "Ola Auto / Mini",
        category: "ride",
        fare: Math.max(45, Math.round((38 + km * 15.4) * surge)),
        mins: Math.max(10, Math.round(km * 2.1)),
        url: "https://book.olacabs.com/",
        priceStatus: "Estimated",
        note: "Estimated Ola fare (check live availability)"
      }
    );
  }
  if (routeType === "cab" || km > 35) {
    candidates.push(
      {
        platform: "Uber Cab",
        product: "Uber Go / Sedan",
        category: "cab",
        fare: Math.max(125, Math.round((90 + km * 16.0) * surge)),
        mins: Math.max(10, Math.round(km * 1.75)),
        url: "https://m.uber.com/looking",
        priceStatus: "Estimated",
        note: "Private cab for luggage / family"
      },
      {
        platform: "Ola Cab",
        product: "Ola Mini / Prime",
        category: "cab",
        fare: Math.max(130, Math.round((95 + km * 16.5) * surge)),
        mins: Math.max(10, Math.round(km * 1.8)),
        url: "https://book.olacabs.com/",
        priceStatus: "Estimated",
        note: "Private cab estimate"
      }
    );
  }

  candidates.sort((a, b) => a.fare - b.fare || a.mins - b.mins);
  const maxFare = candidates.length ? Math.max(...candidates.map(c => c.fare)) : 0;
  const fastestItem = [...candidates].sort((a, b) => a.mins - b.mins || a.fare - b.fare)[0] || null;

  const ranked = candidates.map((item, idx) => {
    const savingsVsMax = Math.max(0, maxFare - item.fare);
    const badge = idx === 0
      ? "Best Price"
      : (fastestItem && item.platform === fastestItem.platform && item.product === fastestItem.product)
        ? "Fastest"
        : "";
    return {
      ...item,
      rank: idx + 1,
      savingsVsMax,
      badge
    };
  });

  const best = ranked[0] || null;
  return {
    calculatedAt: new Date().toISOString(),
    priceStatus: "Estimated",
    bestPlatform: best,
    fastestPlatform: fastestItem,
    options: ranked,
    summary: best
      ? `Best estimated price on ${best.platform} (~₹${best.fare})${best.savingsVsMax > 0 ? ` — save up to ₹${best.savingsVsMax}` : ""}`
      : "No platform comparison available"
  };
}
