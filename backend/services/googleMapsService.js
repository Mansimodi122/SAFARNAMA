import { config } from "../config.js";
import { findLocalHub, findNearestHub, haversineKm, searchLocalHubs } from "../data/ruralHubs.js";
import { createTtlCache } from "./ttlCache.js";

const placeCache = createTtlCache({ maxSize: 300, ttlMs: 15 * 60 * 1000 });
const routeCache = createTtlCache({ maxSize: 300, ttlMs: 15 * 60 * 1000 });

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/* Google Encoded Polyline Decoder */
export function decodePolyline(encoded) {
  if (!encoded) return [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const coordinates = [];

  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let b;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lat += (result & 1) ? ~(result >> 1) : result >> 1;

    result = 0;
    shift = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lng += (result & 1) ? ~(result >> 1) : result >> 1;

    coordinates.push([lat / 1e5, lng / 1e5]);
  }
  return coordinates;
}

export async function searchPlaces(query) {
  const q = String(query || "").trim();
  const localMatches = searchLocalHubs(q, 8).map(h => ({
    name: h.name,
    label: `${h.name}, ${h.district} (${h.type.replace("_", " ")})`,
    district: h.district,
    state: h.state,
    lat: h.lat,
    lng: h.lng,
    busStand: h.busStand,
    source: "rural-hub-index"
  }));

  if (q.length < 2) return localMatches;

  const merged = [...localMatches];
  const seen = new Set(merged.map(m => m.name.toLowerCase()));

  if (config.googleMapsApiKey) {
    try {
      const url = new URL("https://maps.googleapis.com/maps/api/place/autocomplete/json");
      url.searchParams.set("input", q);
      url.searchParams.set("components", "country:in");
      url.searchParams.set("types", "(regions)");
      url.searchParams.set("key", config.googleMapsApiKey);

      const data = await fetchJsonWithTimeout(url.toString());
      if (data.status === "OK" && Array.isArray(data.predictions)) {
        for (const p of data.predictions.slice(0, 6)) {
          const shortName = p.structured_formatting?.main_text || p.description.split(",")[0];
          if (!seen.has(shortName.toLowerCase())) {
            seen.add(shortName.toLowerCase());
            merged.push({
              name: p.description.replace(/, India$/i, ""),
              label: p.description,
              placeId: p.place_id,
              source: "google-maps"
            });
          }
        }
      }
      return merged.slice(0, 10);
    } catch {
      // Fall through to OSM Nominatim
    }
  }

  try {
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("countrycodes", "in");
    url.searchParams.set("limit", "6");
    url.searchParams.set("addressdetails", "1");
    url.searchParams.set("q", q);

    const data = await fetchJsonWithTimeout(url.toString(), {
      headers: { "User-Agent": "Safarnama-Rural-Planner/1.0" }
    });

    if (Array.isArray(data)) {
      for (const item of data) {
        const display = item.display_name.split(",").slice(0, 3).map(s => s.trim()).join(", ");
        const shortName = item.name || display.split(",")[0];
        if (!seen.has(shortName.toLowerCase()) && !seen.has(display.toLowerCase())) {
          seen.add(display.toLowerCase());
          merged.push({
            name: display,
            label: item.display_name,
            district: item.address?.county || item.address?.state_district || "",
            state: item.address?.state || "India",
            lat: Number(item.lat),
            lng: Number(item.lon),
            source: "openstreetmap"
          });
        }
      }
    }
  } catch {
    // Offline or rate-limited: localMatches already populated
  }

  return merged.slice(0, 10);
}

export async function geocodePlace(placeQuery, { displayName = "" } = {}) {
  const raw = String(placeQuery || "").trim();
  if (!raw) return null;

  const cacheKey = raw.toLowerCase();
  const cached = placeCache.get(cacheKey);
  if (cached) return displayName ? { ...cached, name: displayName } : cached;

  const coordinateMatch = raw.match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
  if (coordinateMatch) {
    const lat = Number(coordinateMatch[1]);
    const lng = Number(coordinateMatch[2]);
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      const nearest = findNearestHub(lat, lng);
      const name = displayName || "Selected map point";
      const resolved = {
        name,
        formattedAddress: `${name} (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
        lat,
        lng,
        district: nearest.hub.district,
        state: nearest.hub.state,
        type: "selected_location",
        busStand: nearest.distanceKm <= 8 ? nearest.hub.busStand : `${nearest.hub.name} Transit Point`,
        busStandLat: nearest.distanceKm <= 8 ? nearest.hub.busStandLat : lat,
        busStandLng: nearest.distanceKm <= 8 ? nearest.hub.busStandLng : lng,
        nearestMajorHub: nearest.hub.name,
        nearestHubDistanceKm: nearest.distanceKm,
        source: "coordinates"
      };
      placeCache.set(cacheKey, resolved);
      return resolved;
    }
    return null;
  }

  const local = findLocalHub(raw);
  if (local) {
    const resolved = {
      name: local.name,
      formattedAddress: `${local.name}, ${local.district}, ${local.state}`,
      lat: local.lat,
      lng: local.lng,
      district: local.district,
      state: local.state,
      type: local.type,
      busStand: local.busStand,
      busStandLat: local.busStandLat,
      busStandLng: local.busStandLng,
      beginnerTip: local.beginnerTip,
      source: "rural-hub-index"
    };
    placeCache.set(cacheKey, resolved);
    return resolved;
  }

  if (config.googleMapsApiKey) {
    try {
      const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
      url.searchParams.set("address", `${raw}, India`);
      url.searchParams.set("region", "in");
      url.searchParams.set("key", config.googleMapsApiKey);

      const data = await fetchJsonWithTimeout(url.toString());
      if (data.status === "OK" && data.results?.length) {
        const top = data.results[0];
        const lat = top.geometry.location.lat;
        const lng = top.geometry.location.lng;
        const nearest = findNearestHub(lat, lng);
        const resolved = {
        name: raw,
          formattedAddress: top.formatted_address,
          lat,
          lng,
          district: nearest.hub.district,
          state: nearest.hub.state,
          type: "rural_locality",
          busStand: `${raw} Local Stand / ${nearest.hub.busStand}`,
          busStandLat: nearest.distanceKm < 5 ? nearest.hub.busStandLat : lat,
          busStandLng: nearest.distanceKm < 5 ? nearest.hub.busStandLng : lng,
          nearestMajorHub: nearest.hub.name,
          nearestHubDistanceKm: nearest.distanceKm,
          beginnerTip: `Nearest major transit hub is ${nearest.hub.name} (${nearest.distanceKm} km). ${nearest.hub.beginnerTip}`,
          source: "google-maps"
        };
        placeCache.set(cacheKey, resolved);
        return resolved;
      }
    } catch {
      // Fallback to Nominatim
    }
  }

  try {
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("countrycodes", "in");
    url.searchParams.set("limit", "1");
    url.searchParams.set("addressdetails", "1");
    url.searchParams.set("q", raw);

    const data = await fetchJsonWithTimeout(url.toString(), {
      headers: { "User-Agent": "Safarnama-Rural-Planner/1.0" }
    });

    if (Array.isArray(data) && data.length > 0) {
      const item = data[0];
      const lat = Number(item.lat);
      const lng = Number(item.lon);
      const nearest = findNearestHub(lat, lng);
      const resolved = {
        name: raw.split(",")[0].trim(),
        formattedAddress: item.display_name,
        lat,
        lng,
        district: item.address?.state_district || item.address?.county || nearest.hub.district,
        state: item.address?.state || "India",
        type: item.type || "rural_locality",
        busStand: nearest.distanceKm <= 8 ? nearest.hub.busStand : `${raw.split(",")[0].trim()} Bus Point`,
        busStandLat: nearest.distanceKm <= 8 ? nearest.hub.busStandLat : lat,
        busStandLng: nearest.distanceKm <= 8 ? nearest.hub.busStandLng : lng,
        nearestMajorHub: nearest.hub.name,
        nearestHubDistanceKm: nearest.distanceKm,
        beginnerTip:
          nearest.distanceKm <= 12
            ? `Board or connect via ${nearest.hub.busStand}. ${nearest.hub.beginnerTip}`
            : `Travel via ${nearest.hub.name} highway corridor (${nearest.distanceKm} km away) for frequent buses.`,
        source: "openstreetmap"
      };
      placeCache.set(cacheKey, resolved);
      return resolved;
    }
  } catch {
    // Offline fallback failed
  }

  return null;
}

export async function getDirections(origin, destination) {
  const key = `${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}->${destination.lat.toFixed(4)},${destination.lng.toFixed(4)}`;
  const cached = routeCache.get(key);
  if (cached) return cached;

  let warning = null;

  if (config.googleMapsApiKey) {
    try {
      const url = new URL("https://maps.googleapis.com/maps/api/directions/json");
      url.searchParams.set("origin", `${origin.lat},${origin.lng}`);
      url.searchParams.set("destination", `${destination.lat},${destination.lng}`);
      url.searchParams.set("region", "in");
      url.searchParams.set("key", config.googleMapsApiKey);

      const data = await fetchJsonWithTimeout(url.toString(), {}, 5000);
      if (data.status === "OK" && data.routes?.length) {
        const leg = data.routes[0].legs[0];
        const polyline = decodePolyline(data.routes[0].overview_polyline?.points);
        const result = {
          distanceKm: Math.max(1, Math.round((leg.distance.value / 1000) * 10) / 10),
          durationMins: Math.max(5, Math.round(leg.duration.value / 60)),
          polyline,
          summary: data.routes[0].summary || `${origin.name} to ${destination.name}`,
          provider: "Google Maps Directions API",
          estimatedFallback: false
        };
        routeCache.set(key, result);
        return result;
      }
      warning = `Google Directions returned ${data.status}; fell back to OSRM.`;
    } catch {
      warning = "Google Directions request timed out or failed; fell back to OSRM.";
    }
  }

  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?overview=full&geometries=geojson`;
    const data = await fetchJsonWithTimeout(url, {}, 4500);
    if (data.code === "Ok" && data.routes?.length) {
      const route = data.routes[0];
      const polyline = route.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
      const result = {
        distanceKm: Math.max(1, Math.round((route.distance / 1000) * 10) / 10),
        durationMins: Math.max(5, Math.round(route.duration / 60)),
        polyline,
        summary: `${origin.name} → ${destination.name} Highway Route`,
        provider: "OSRM Real Road Routing",
        estimatedFallback: false,
        warning
      };
      routeCache.set(key, result);
      return result;
    }
  } catch {
    warning = "Live road routing service unavailable; using offline distance corridor estimate.";
  }

  const straightKm = haversineKm(origin.lat, origin.lng, destination.lat, destination.lng);
  const roadKm = Math.max(2, Math.round(straightKm * 1.28 * 10) / 10);
  const durationMins = Math.max(10, Math.round((roadKm / 42) * 60));
  const midLat = (origin.lat + destination.lat) / 2 + 0.015;
  const midLng = (origin.lng + destination.lng) / 2 - 0.015;
  const polyline = Array.from({ length: 25 }, (_, i) => {
    const t = i / 24;
    return [
      (1 - t) ** 2 * origin.lat + 2 * (1 - t) * t * midLat + t ** 2 * destination.lat,
      (1 - t) ** 2 * origin.lng + 2 * (1 - t) * t * midLng + t ** 2 * destination.lng
    ];
  });

  const fallback = {
    distanceKm: roadKm,
    durationMins,
    polyline,
    summary: `${origin.name} → ${destination.name} (Estimated Road Corridor)`,
    provider: "Offline Distance Estimator",
    estimatedFallback: true,
    warning: warning || "Using offline distance corridor estimate."
  };
  routeCache.set(key, fallback, 2 * 60 * 1000);
  return fallback;
}
