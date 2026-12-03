import crypto from "node:crypto";
import {
  getAuthUser,
  getUserRelations,
  linkParentToStudent,
  loginUser,
  registerUser
} from "../auth.js";
import { getProviderStatus } from "../config.js";
import { getDb, hashPassword } from "../db.js";
import { searchPlaces } from "../services/googleMapsService.js";
import { getCachedRouteById, planRoutes } from "../services/routePlannerService.js";

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error("Payload too large"), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("Invalid JSON body"), { statusCode: 400 }));
      }
    });
    req.on("error", reject);
  });
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization"
};

function sendJson(res, status, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...CORS_HEADERS,
    ...extraHeaders
  });
  res.end(payload);
}

function setSessionCookieHeader(token) {
  return `safarnama_token=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 24 * 3600}`;
}

function clearSessionCookieHeader() {
  return "safarnama_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0";
}

function formatTripRow(row, locations = []) {
  if (!row) return null;
  let route = null;
  try {
    route = JSON.parse(row.route_json);
  } catch {
    route = null;
  }
  return {
    id: row.id,
    trackingCode: row.tracking_code,
    userId: row.user_id,
    travelerName: row.traveler_name,
    fromName: row.from_name,
    toName: row.to_name,
    status: row.status,
    currentLeg: row.current_leg,
    progressPct: row.progress_pct,
    currentLat: row.current_lat,
    currentLng: row.current_lng,
    lastCheckpoint: row.last_checkpoint,
    startedAt: row.started_at,
    updatedAt: row.updated_at,
    endedAt: row.ended_at,
    route,
    locations: locations.map(l => ({
      lat: l.lat,
      lng: l.lng,
      speedKmh: l.speed_kmh,
      note: l.note,
      recordedAt: l.recorded_at
    }))
  };
}

function generateTrackingCode() {
  return `TRIP-${crypto.randomInt(1000, 9999)}${crypto.randomBytes(1).toString("hex").toUpperCase()}`;
}

export async function handleApiRequest(req, res, url) {
  const pathname = url.pathname;
  const method = req.method.toUpperCase();
  if (method === "OPTIONS") {
    res.writeHead(204, CORS_HEADERS);
    res.end();
    return;
  }
  const db = getDb();

  try {
    // Health & Provider Status
    if (method === "GET" && pathname === "/api/health") {
      return sendJson(res, 200, {
        ok: true,
        service: "Safarnama Backend",
        timestamp: new Date().toISOString(),
        providers: getProviderStatus()
      });
    }

    if (method === "GET" && pathname === "/api/config/public") {
      return sendJson(res, 200, {
        providers: getProviderStatus()
      });
    }

    // Auth endpoints
    if (method === "POST" && pathname === "/api/auth/register") {
      const body = await readJsonBody(req);
      const result = registerUser(body);
      return sendJson(res, 201, result, { "Set-Cookie": setSessionCookieHeader(result.token) });
    }

    if (method === "POST" && pathname === "/api/auth/login") {
      const body = await readJsonBody(req);
      const result = loginUser(body);
      return sendJson(res, 200, result, { "Set-Cookie": setSessionCookieHeader(result.token) });
    }

    if (method === "POST" && pathname === "/api/auth/logout") {
      const auth = getAuthUser(req);
      if (auth?.token) {
        db.prepare("DELETE FROM sessions WHERE token = ?").run(auth.token);
      }
      return sendJson(res, 200, { ok: true }, { "Set-Cookie": clearSessionCookieHeader() });
    }

    if (method === "GET" && pathname === "/api/auth/me") {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: "Not authenticated" });
      return sendJson(res, 200, {
        user: auth.user,
        relations: getUserRelations(auth.user)
      });
    }

    if (method === "POST" && pathname === "/api/auth/forgot-password") {
      const body = await readJsonBody(req);
      const username = String(body.username || "").trim().toLowerCase();
      if (!username) return sendJson(res, 400, { error: "Enter your username first." });
      const user = db.prepare("SELECT id FROM users WHERE username = ?").get(username);
      if (!user) return sendJson(res, 404, { error: "No account found with that username." });

      const code = String(crypto.randomInt(100000, 999999));
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      db.prepare(`
        INSERT INTO password_resets (username, code, expires_at)
        VALUES (?, ?, ?)
        ON CONFLICT(username) DO UPDATE SET code = excluded.code, expires_at = excluded.expires_at
      `).run(username, code, expiresAt);

      return sendJson(res, 200, {
        ok: true,
        message: "Reset code generated.",
        demoResetCode: code
      });
    }

    if (method === "POST" && pathname === "/api/auth/reset-password") {
      const body = await readJsonBody(req);
      const username = String(body.username || "").trim().toLowerCase();
      const code = String(body.code || "").trim();
      const newPassword = String(body.newPassword || "");

      if (!username || !code || newPassword.length < 4) {
        return sendJson(res, 400, { error: "Provide username, 6-digit code, and a new password (min 4 chars)." });
      }
      const row = db.prepare("SELECT * FROM password_resets WHERE username = ?").get(username);
      if (!row || row.code !== code || new Date(row.expires_at).getTime() < Date.now()) {
        return sendJson(res, 400, { error: "Invalid or expired reset code." });
      }

      db.prepare("UPDATE users SET password_hash = ? WHERE username = ?").run(hashPassword(newPassword), username);
      db.prepare("DELETE FROM password_resets WHERE username = ?").run(username);
      return sendJson(res, 200, { ok: true, message: "Password updated. You can now log in." });
    }

    // Parent-Student Linking
    if (method === "POST" && pathname === "/api/parent/link") {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: "Please log in to link an account." });
      if (auth.user.role !== "parent") {
        return sendJson(res, 403, { error: "Only Parent accounts can link a student." });
      }
      const body = await readJsonBody(req);
      const linked = linkParentToStudent(auth.user.id, body.studentIdentifier || body.linkCode);
      return sendJson(res, 200, {
        ok: true,
        linkedStudent: linked,
        relations: getUserRelations(auth.user)
      });
    }

    // Places Search (Rural Villages, Tehsils, Cities)
    if (method === "GET" && pathname === "/api/places/search") {
      const q = url.searchParams.get("q") || "";
      const places = await searchPlaces(q);
      return sendJson(res, 200, { places });
    }

    // Route Planning (Google Maps / OSRM + Rapido + redBus)
    if (method === "GET" && pathname === "/api/routes/search") {
      const from = url.searchParams.get("from") || "";
      const to = url.searchParams.get("to") || "";
      const pref = url.searchParams.get("pref") || "balanced";

      if (!from.trim() || !to.trim() || from.trim().toLowerCase() === to.trim().toLowerCase()) {
        return sendJson(res, 400, { error: "Please provide two different places." });
      }

      const plan = await planRoutes({ from, to, preference: pref });
      return sendJson(res, 200, plan);
    }

    if (method === "GET" && pathname.startsWith("/api/routes/")) {
      const routeId = decodeURIComponent(pathname.slice("/api/routes/".length));
      const cached = getCachedRouteById(routeId);
      if (cached) return sendJson(res, 200, { route: cached });

      const savedRow = db.prepare("SELECT route_json FROM saved_routes WHERE route_id = ? LIMIT 1").get(routeId);
      if (savedRow) {
        return sendJson(res, 200, { route: JSON.parse(savedRow.route_json) });
      }
      return sendJson(res, 404, { error: "Route session expired. Please search again." });
    }

    // Saved Routes
    if (method === "GET" && pathname === "/api/saved-routes") {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: "Not authenticated" });
      const rows = db.prepare("SELECT route_id, route_json, created_at FROM saved_routes WHERE user_id = ? ORDER BY created_at DESC").all(auth.user.id);
      return sendJson(res, 200, {
        routes: rows.map(r => ({ routeId: r.route_id, route: JSON.parse(r.route_json), createdAt: r.created_at }))
      });
    }

    if (method === "POST" && pathname === "/api/saved-routes") {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: "Log in to save routes to your account." });
      const body = await readJsonBody(req);
      const route = body.route || getCachedRouteById(body.routeId);
      if (!route?.id) return sendJson(res, 400, { error: "Missing route data." });

      db.prepare(`
        INSERT INTO saved_routes (user_id, route_id, route_json, created_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(user_id, route_id) DO UPDATE SET route_json = excluded.route_json
      `).run(auth.user.id, route.id, JSON.stringify(route), new Date().toISOString());

      return sendJson(res, 201, { ok: true, routeId: route.id });
    }

    if (method === "DELETE" && pathname.startsWith("/api/saved-routes/")) {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: "Not authenticated" });
      const routeId = decodeURIComponent(pathname.slice("/api/saved-routes/".length));
      db.prepare("DELETE FROM saved_routes WHERE user_id = ? AND route_id = ?").run(auth.user.id, routeId);
      return sendJson(res, 200, { ok: true });
    }

    // Bookings (Rapido / redBus Handoff)
    if (method === "POST" && pathname === "/api/bookings") {
      const auth = getAuthUser(req);
      const body = await readJsonBody(req);
      const prefix = String(body.provider || "").toLowerCase().includes("rapido") ? "RPD" : "RED";
      const referenceCode = `${prefix}-${crypto.randomInt(100000, 999999)}`;
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO bookings (user_id, trip_id, provider, mode, from_name, to_name, fare, status, reference_code, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?)
      `).run(
        auth?.user.id || null,
        body.tripId || null,
        String(body.provider || "redBus / MP Bus"),
        String(body.mode || "bus"),
        String(body.fromName || ""),
        String(body.toName || ""),
        Math.max(0, Number(body.fare || 0)),
        referenceCode,
        now
      );

      return sendJson(res, 201, {
        ok: true,
        booking: {
          referenceCode,
          provider: body.provider || "redBus / MP Bus",
          mode: body.mode || "bus",
          fare: Number(body.fare || 0),
          status: "confirmed",
          createdAt: now
        }
      });
    }

    // Live Trips & Parent Tracking
    if (method === "POST" && pathname === "/api/trips/start") {
      const auth = getAuthUser(req);
      const body = await readJsonBody(req);
      const route = body.route || getCachedRouteById(body.routeId);
      if (!route) return sendJson(res, 400, { error: "Route details required to start journey." });

      const originCoords = route.originCoords || route.polyline?.[0] || [22.7196, 75.8577];
      const lat = Number.isFinite(body.lat) ? Number(body.lat) : originCoords[0];
      const lng = Number.isFinite(body.lng) ? Number(body.lng) : originCoords[1];
      const trackingCode = generateTrackingCode();
      const now = new Date().toISOString();
      const travelerName = auth?.user.fullName || body.travelerName || "Guest Traveler";
      const firstLegTitle = route.legs?.[0]?.title || `Departed from ${route.from}`;

      const insertTrip = db.prepare(`
        INSERT INTO trips (
          tracking_code, user_id, traveler_name, from_name, to_name, route_json,
          status, current_leg, progress_pct, current_lat, current_lng,
          last_checkpoint, started_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, 'active', 0, 0, ?, ?, ?, ?, ?)
      `).run(
        trackingCode,
        auth?.user.id || null,
        travelerName,
        route.from,
        route.to,
        JSON.stringify(route),
        lat,
        lng,
        `Started journey: ${firstLegTitle}`,
        now,
        now
      );

      db.prepare(`
        INSERT INTO trip_locations (trip_id, lat, lng, speed_kmh, note, recorded_at)
        VALUES (?, ?, ?, 0, ?, ?)
      `).run(insertTrip.lastInsertRowid, lat, lng, `Journey started at ${route.from}`, now);

      const tripRow = db.prepare("SELECT * FROM trips WHERE id = ?").get(insertTrip.lastInsertRowid);
      const locs = db.prepare("SELECT * FROM trip_locations WHERE trip_id = ? ORDER BY id ASC").all(tripRow.id);
      return sendJson(res, 201, { trip: formatTripRow(tripRow, locs) });
    }

    // Parent / Student Dashboard
    if (method === "GET" && pathname === "/api/parent/dashboard") {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(res, 401, { error: "Please log in to view your tracking dashboard." });

      const relations = getUserRelations(auth.user);
      let trips = [];

      if (auth.user.role === "parent") {
        const studentIds = relations.linkedStudents.map(s => s.id);
        if (studentIds.length > 0) {
          const placeholders = studentIds.map(() => "?").join(",");
          trips = db.prepare(`
            SELECT * FROM trips
            WHERE user_id IN (${placeholders})
            ORDER BY updated_at DESC
            LIMIT 20
          `).all(...studentIds);
        }
      } else {
        trips = db.prepare(`
          SELECT * FROM trips
          WHERE user_id = ?
          ORDER BY updated_at DESC
          LIMIT 20
        `).all(auth.user.id);
      }

      const formatted = trips.map(t => {
        const locs = db.prepare("SELECT * FROM trip_locations WHERE trip_id = ? ORDER BY id ASC").all(t.id);
        return formatTripRow(t, locs);
      });

      return sendJson(res, 200, {
        user: auth.user,
        relations,
        trips: formatted
      });
    }

    // Trip-specific actions: /api/trips/:code...
    const tripMatch = pathname.match(/^\/api\/trips\/([A-Za-z0-9-]+)(?:\/([a-z-]+))?$/);
    if (tripMatch) {
      const trackingCode = tripMatch[1].toUpperCase();
      const action = tripMatch[2] || "";
      const tripRow = db.prepare("SELECT * FROM trips WHERE UPPER(tracking_code) = ?").get(trackingCode);
      if (!tripRow) return sendJson(res, 404, { error: `Trip "${trackingCode}" not found.` });

      if (method === "GET" && !action) {
        const locs = db.prepare("SELECT * FROM trip_locations WHERE trip_id = ? ORDER BY id ASC").all(tripRow.id);
        return sendJson(res, 200, { trip: formatTripRow(tripRow, locs) });
      }

      if (method === "POST" && action === "location") {
        const body = await readJsonBody(req);
        const lat = Number(body.lat);
        const lng = Number(body.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          return sendJson(res, 400, { error: "Valid lat and lng are required." });
        }
        const now = new Date().toISOString();
        const progressPct = Number.isFinite(body.progressPct)
          ? Math.max(0, Math.min(100, Number(body.progressPct)))
          : tripRow.progress_pct;
        const currentLeg = Number.isInteger(body.currentLeg) ? body.currentLeg : tripRow.current_leg;
        const checkpoint = String(body.checkpoint || tripRow.last_checkpoint);

        db.prepare(`
          UPDATE trips
          SET current_lat = ?, current_lng = ?, progress_pct = ?, current_leg = ?, last_checkpoint = ?, updated_at = ?
          WHERE id = ?
        `).run(lat, lng, progressPct, currentLeg, checkpoint, now, tripRow.id);

        db.prepare(`
          INSERT INTO trip_locations (trip_id, lat, lng, speed_kmh, note, recorded_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(tripRow.id, lat, lng, Number(body.speedKmh || 38), checkpoint, now);

        const updated = db.prepare("SELECT * FROM trips WHERE id = ?").get(tripRow.id);
        const locs = db.prepare("SELECT * FROM trip_locations WHERE trip_id = ? ORDER BY id ASC").all(tripRow.id);
        return sendJson(res, 200, { trip: formatTripRow(updated, locs) });
      }

      if (method === "POST" && action === "simulate-step") {
        if (tripRow.status === "completed") {
          const locs = db.prepare("SELECT * FROM trip_locations WHERE trip_id = ? ORDER BY id ASC").all(tripRow.id);
          return sendJson(res, 200, { trip: formatTripRow(tripRow, locs) });
        }

        const route = JSON.parse(tripRow.route_json);
        const poly = Array.isArray(route.polyline) && route.polyline.length > 1
          ? route.polyline
          : [route.originCoords || [22.7196, 75.8577], route.destCoords || [21.8234, 75.6139]];

        const nextProgress = Math.min(100, Math.round((tripRow.progress_pct + 20) * 10) / 10);
        const idx = Math.min(poly.length - 1, Math.floor((nextProgress / 100) * (poly.length - 1)));
        const [lat, lng] = poly[idx];
        const legs = route.legs || [];
        const legIdx = legs.length
          ? Math.min(legs.length - 1, Math.floor((nextProgress / 100) * legs.length))
          : 0;
        const isDone = nextProgress >= 100;
        const checkpoint = isDone
          ? `Arrived safely at ${tripRow.to_name}!`
          : legs[legIdx]
            ? `In progress (${Math.round(nextProgress)}%): ${legs[legIdx].title}`
            : `En route to ${tripRow.to_name} (${Math.round(nextProgress)}%)`;
        const now = new Date().toISOString();

        db.prepare(`
          UPDATE trips
          SET current_lat = ?, current_lng = ?, progress_pct = ?, current_leg = ?,
              last_checkpoint = ?, status = ?, updated_at = ?, ended_at = ?
          WHERE id = ?
        `).run(
          lat,
          lng,
          nextProgress,
          legIdx,
          checkpoint,
          isDone ? "completed" : tripRow.status,
          now,
          isDone ? now : null,
          tripRow.id
        );

        db.prepare(`
          INSERT INTO trip_locations (trip_id, lat, lng, speed_kmh, note, recorded_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(tripRow.id, lat, lng, isDone ? 0 : 42, checkpoint, now);

        const updated = db.prepare("SELECT * FROM trips WHERE id = ?").get(tripRow.id);
        const locs = db.prepare("SELECT * FROM trip_locations WHERE trip_id = ? ORDER BY id ASC").all(tripRow.id);
        return sendJson(res, 200, { trip: formatTripRow(updated, locs) });
      }

      if (method === "POST" && action === "complete") {
        const route = JSON.parse(tripRow.route_json);
        const dest = route.destCoords || [tripRow.current_lat, tripRow.current_lng];
        const now = new Date().toISOString();
        const checkpoint = `Arrived safely at ${tripRow.to_name}!`;

        db.prepare(`
          UPDATE trips
          SET status = 'completed', progress_pct = 100, current_lat = ?, current_lng = ?,
              last_checkpoint = ?, updated_at = ?, ended_at = ?
          WHERE id = ?
        `).run(dest[0], dest[1], checkpoint, now, now, tripRow.id);

        db.prepare(`
          INSERT INTO trip_locations (trip_id, lat, lng, speed_kmh, note, recorded_at)
          VALUES (?, ?, ?, 0, ?, ?)
        `).run(tripRow.id, dest[0], dest[1], checkpoint, now);

        const updated = db.prepare("SELECT * FROM trips WHERE id = ?").get(tripRow.id);
        const locs = db.prepare("SELECT * FROM trip_locations WHERE trip_id = ? ORDER BY id ASC").all(tripRow.id);
        return sendJson(res, 200, { trip: formatTripRow(updated, locs) });
      }

      if (method === "POST" && action === "sos") {
        const body = await readJsonBody(req);
        const now = new Date().toISOString();
        const lat = Number.isFinite(body.lat) ? Number(body.lat) : tripRow.current_lat;
        const lng = Number.isFinite(body.lng) ? Number(body.lng) : tripRow.current_lng;
        const note = String(body.message || "SOS Emergency triggered by traveler!");

        db.prepare(`
          UPDATE trips
          SET status = 'sos', current_lat = ?, current_lng = ?, last_checkpoint = ?, updated_at = ?
          WHERE id = ?
        `).run(lat, lng, note, now, tripRow.id);

        db.prepare(`
          INSERT INTO trip_locations (trip_id, lat, lng, speed_kmh, note, recorded_at)
          VALUES (?, ?, ?, 0, ?, ?)
        `).run(tripRow.id, lat, lng, note, now);

        const updated = db.prepare("SELECT * FROM trips WHERE id = ?").get(tripRow.id);
        const locs = db.prepare("SELECT * FROM trip_locations WHERE trip_id = ? ORDER BY id ASC").all(tripRow.id);
        return sendJson(res, 200, { trip: formatTripRow(updated, locs) });
      }
    }

    return sendJson(res, 404, { error: "API endpoint not found." });
  } catch (err) {
    const status = err.statusCode || 500;
    return sendJson(res, status, { error: err.message || "Internal server error" });
  }
}
