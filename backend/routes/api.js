import crypto from "node:crypto";
import {
  getAuthUser,
  getUserRelations,
  linkParentToStudent,
  loginUser,
  registerUser,
  revokeUserSessions,
  validatePasswordStrength
} from "../auth.js";
import { config, getProviderStatus } from "../config.js";
import { getDb, hashPassword } from "../db.js";
import { searchPlaces } from "../services/googleMapsService.js";
import { sendPasswordResetOtp } from "../services/otpService.js";
import { getCachedRouteById, planCustomRoute, planRoutes, swapRouteSegment } from "../services/routePlannerService.js";

const MAX_RESET_ATTEMPTS = 5;
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin"
};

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

function isOriginAllowed(origin, req, corsConfig = {}) {
  if (!origin) return true;
  const cleanOrigin = String(origin).trim().replace(/\/+$/, "");
  const host = String(req.headers.host || "").trim();
  if (host && (cleanOrigin === `http://${host}` || cleanOrigin === `https://${host}`)) {
    return true;
  }

  const allowedOrigins = corsConfig.allowedOrigins ?? config.allowedOrigins;
  const isProd = corsConfig.isProduction ?? config.isProduction;

  if (allowedOrigins.length > 0) {
    return allowedOrigins.includes(cleanOrigin);
  }
  if (!isProd) {
    return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(cleanOrigin);
  }
  return false;
}

function getCorsHeaders(req, corsConfig = {}) {
  const headers = { Vary: "Origin" };
  const origin = req.headers.origin;
  if (origin && isOriginAllowed(origin, req, corsConfig)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Credentials"] = "true";
    headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization";
  }
  return headers;
}

function sendJson(res, status, data, extraHeaders = {}, req = null, corsConfig = {}) {
  const payload = JSON.stringify(data);
  const corsHeaders = req ? getCorsHeaders(req, corsConfig) : {};
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...SECURITY_HEADERS,
    ...corsHeaders,
    ...extraHeaders
  });
  res.end(payload);
}

function isHttpsRequest(req) {
  if (req.socket?.encrypted) return true;
  if (config.trustProxy) {
    const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
    return proto === "https";
  }
  return false;
}

function shouldUseSecureCookie(req) {
  return config.cookieSecure || isHttpsRequest(req);
}

function setSessionCookieHeader(req, token) {
  const secureAttr = shouldUseSecureCookie(req) ? "; Secure" : "";
  return `safarnama_token=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 24 * 3600}${secureAttr}`;
}

function clearSessionCookieHeader(req) {
  const secureAttr = shouldUseSecureCookie(req) ? "; Secure" : "";
  return `safarnama_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureAttr}`;
}

function hashResetCode(username, code) {
  return crypto.createHmac("sha256", config.sessionSecret).update(`${username}:${code}`).digest("hex");
}

function verifyResetCodeHash(username, code, expectedHex) {
  const actual = Buffer.from(hashResetCode(username, code), "hex");
  const expected = Buffer.from(String(expectedHex || ""), "hex");
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function isTripOwner(tripRow, user) {
  return Boolean(user && tripRow?.user_id && tripRow.user_id === user.id);
}

function canViewTrip(db, tripRow, user) {
  if (isTripOwner(tripRow, user)) return true;
  if (user?.role === "parent" && tripRow?.user_id && tripRow.share_with_parents !== 0) {
    const link = db
      .prepare("SELECT 1 FROM parent_links WHERE parent_id = ? AND student_id = ?")
      .get(user.id, tripRow.user_id);
    return Boolean(link);
  }
  return false;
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
    trackingConsent: row.tracking_consent !== 0,
    shareWithParents: row.share_with_parents !== 0,
    locationSource: row.location_source || "start",
    travelDate: row.travel_date || "",
    startedAt: row.started_at,
    updatedAt: row.updated_at,
    endedAt: row.ended_at,
    route,
    locations: locations.map(l => ({
      lat: l.lat,
      lng: l.lng,
      speedKmh: l.speed_kmh,
      note: l.note,
      source: l.source || "manual",
      recordedAt: l.recorded_at
    }))
  };
}

function generateTrackingCode() {
  return `TRIP-${crypto.randomInt(1000, 9999)}${crypto.randomBytes(1).toString("hex").toUpperCase()}`;
}

function formatBookingRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    tripId: row.trip_id,
    provider: row.provider,
    mode: row.mode,
    fromName: row.from_name,
    toName: row.to_name,
    fare: row.fare,
    status: row.status,
    priceStatus: row.price_status || "Estimated",
    externalUrl: row.external_url || "",
    travelDate: row.travel_date || "",
    notes: row.notes || "",
    referenceCode: row.reference_code,
    createdAt: row.created_at,
    updatedAt: row.updated_at || row.created_at
  };
}

function notifyLinkedParents(db, studentId, tripId, type, message) {
  if (!studentId) return;
  const parents = db.prepare("SELECT parent_id FROM parent_links WHERE student_id = ?").all(studentId);
  if (!parents.length) return;
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO parent_notifications (parent_id, student_id, trip_id, type, message, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  for (const p of parents) {
    stmt.run(p.parent_id, studentId, tripId || null, type, message, now);
  }
}

export async function handleApiRequest(req, res, url, options = {}) {
  const pathname = url.pathname;
  const method = req.method.toUpperCase();
  const corsConfig = options.corsConfig || {};
  const reply = (status, data, extraHeaders = {}) => sendJson(res, status, data, extraHeaders, req, corsConfig);

  if (method === "OPTIONS") {
    const origin = req.headers.origin;
    if (origin && !isOriginAllowed(origin, req, corsConfig)) {
      return reply(403, { error: "Origin not allowed by CORS policy." });
    }
    res.writeHead(204, { ...SECURITY_HEADERS, ...getCorsHeaders(req, corsConfig) });
    res.end();
    return;
  }
  const db = getDb();

  try {
    // Health & Provider Status
    if (method === "GET" && pathname === "/api/health") {
      return reply(200, {
        ok: true,
        service: "Safarnama Backend",
        timestamp: new Date().toISOString(),
        providers: getProviderStatus()
      });
    }

    if (method === "GET" && pathname === "/api/config/public") {
      return reply(200, {
        providers: getProviderStatus()
      });
    }

    // Auth endpoints
    const checkAuthRateLimit = (bucket, maxHits) => {
      if (!options.rateLimiter) return false;
      const status = options.rateLimiter.check(req, bucket, maxHits);
      if (!status.allowed) {
        reply(
          429,
          { error: "Too many attempts. Please wait and try again." },
          { "Retry-After": String(status.retryAfterSec) }
        );
        return true;
      }
      return false;
    };

    if (method === "POST" && pathname === "/api/auth/register") {
      if (checkAuthRateLimit("auth-register", 25)) return;
      const body = await readJsonBody(req);
      const result = registerUser(body);
      return reply(201, result, { "Set-Cookie": setSessionCookieHeader(req, result.token) });
    }

    if (method === "POST" && pathname === "/api/auth/login") {
      if (checkAuthRateLimit("auth-login", 25)) return;
      const body = await readJsonBody(req);
      const result = loginUser(body);
      return reply(200, result, { "Set-Cookie": setSessionCookieHeader(req, result.token) });
    }

    if (method === "POST" && pathname === "/api/auth/logout") {
      const auth = getAuthUser(req);
      if (auth?.tokenHash) {
        db.prepare("DELETE FROM sessions WHERE token = ?").run(auth.tokenHash);
      }
      return reply(200, { ok: true }, { "Set-Cookie": clearSessionCookieHeader(req) });
    }

    if (method === "GET" && pathname === "/api/auth/me") {
      const auth = getAuthUser(req);
      if (!auth) return reply(401, { error: "Not authenticated" });
      return reply(200, {
        user: auth.user,
        relations: getUserRelations(auth.user)
      });
    }

    if (method === "POST" && pathname === "/api/auth/forgot-password") {
      if (checkAuthRateLimit("auth-forgot", 10)) return;
      const body = await readJsonBody(req);
      const username = String(body.username || "").trim().toLowerCase();
      if (!username) return reply(400, { error: "Enter your username first." });

      const user = db.prepare("SELECT id, username, phone FROM users WHERE username = ?").get(username);
      if (user) {
        const code = String(crypto.randomInt(100000, 1000000));
        const codeHash = hashResetCode(username, code);
        const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
        db.prepare(`
          INSERT INTO password_resets (username, code, expires_at, attempts)
          VALUES (?, ?, ?, 0)
          ON CONFLICT(username) DO UPDATE SET
            code = excluded.code,
            expires_at = excluded.expires_at,
            attempts = 0
        `).run(username, codeHash, expiresAt);

        await sendPasswordResetOtp({
          username,
          phone: user.phone,
          code,
          expiresAt,
          onPasswordReset: options.onPasswordReset
        });
      }

      return reply(200, {
        ok: true,
        message: "If an account exists for that username, a password reset code has been generated and sent."
      });
    }

    if (method === "POST" && pathname === "/api/auth/reset-password") {
      if (checkAuthRateLimit("auth-reset", 15)) return;
      const body = await readJsonBody(req);
      const username = String(body.username || "").trim().toLowerCase();
      const code = String(body.code || "").trim();
      const newPassword = body.newPassword;

      if (!username || !/^\d{6}$/.test(code)) {
        return reply(400, { error: "Provide username and a valid 6-digit reset code." });
      }
      validatePasswordStrength(newPassword, username);

      const row = db.prepare("SELECT * FROM password_resets WHERE username = ?").get(username);
      if (!row || new Date(row.expires_at).getTime() < Date.now() || row.attempts >= MAX_RESET_ATTEMPTS) {
        if (row) db.prepare("DELETE FROM password_resets WHERE username = ?").run(username);
        return reply(400, { error: "Invalid or expired reset code." });
      }

      if (!verifyResetCodeHash(username, code, row.code)) {
        const nextAttempts = (row.attempts || 0) + 1;
        if (nextAttempts >= MAX_RESET_ATTEMPTS) {
          db.prepare("DELETE FROM password_resets WHERE username = ?").run(username);
        } else {
          db.prepare("UPDATE password_resets SET attempts = ? WHERE username = ?").run(nextAttempts, username);
        }
        return reply(400, { error: "Invalid or expired reset code." });
      }

      const userRow = db.prepare("SELECT id FROM users WHERE username = ?").get(username);
      if (!userRow) {
        db.prepare("DELETE FROM password_resets WHERE username = ?").run(username);
        return reply(400, { error: "Invalid or expired reset code." });
      }

      db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(newPassword), userRow.id);
      db.prepare("DELETE FROM password_resets WHERE username = ?").run(username);
      revokeUserSessions(userRow.id);
      return reply(200, { ok: true, message: "Password updated. You can now log in." });
    }

    // Parent-Student Linking
    if (method === "POST" && pathname === "/api/parent/link") {
      const auth = getAuthUser(req);
      if (!auth) return reply(401, { error: "Please log in to link an account." });
      if (auth.user.role !== "parent") {
        return reply(403, { error: "Only Parent accounts can link a student." });
      }
      const body = await readJsonBody(req);
      const linked = linkParentToStudent(auth.user.id, body.studentIdentifier || body.linkCode);
      return reply(200, {
        ok: true,
        linkedStudent: linked,
        relations: getUserRelations(auth.user)
      });
    }

    // Places Search (Rural Villages, Tehsils, Cities)
    if (method === "GET" && pathname === "/api/places/search") {
      const q = url.searchParams.get("q") || "";
      const places = await searchPlaces(q);
      return reply(200, { places });
    }

    // Route Planning (Google Maps / OSRM + Rapido + redBus)
    if (method === "GET" && pathname === "/api/routes/search") {
      const from = url.searchParams.get("from") || "";
      const to = url.searchParams.get("to") || "";
      const pref = url.searchParams.get("pref") || "balanced";
      const travelDate = url.searchParams.get("date") || "";
      const originSource = url.searchParams.get("originSource") || "manual";

      if (!from.trim() || !to.trim() || from.trim().toLowerCase() === to.trim().toLowerCase()) {
        return reply(400, { error: "Please provide two different places." });
      }

      const plan = await planRoutes({ from, to, preference: pref, travelDate, originSource });
      return reply(200, plan);
    }

    if (method === "POST" && pathname === "/api/routes/customize") {
      const body = await readJsonBody(req);
      const baseRoute = body.route || getCachedRouteById(body.routeId);
      if (!baseRoute) {
        return reply(404, { error: "Route not found. Please search again." });
      }
      const updated = swapRouteSegment(baseRoute, Number(body.legIndex), String(body.optionId || ""));
      return reply(200, { route: updated });
    }

    if (method === "POST" && pathname === "/api/routes/custom") {
      const body = await readJsonBody(req);
      const waypoints = Array.isArray(body.waypoints) ? body.waypoints : [];
      const segments = Array.isArray(body.segments) ? body.segments : [];
      const route = await planCustomRoute({
        waypoints,
        segments,
        travelDate: String(body.travelDate || "")
      });
      return reply(200, route);
    }

    if (method === "GET" && pathname.startsWith("/api/routes/")) {
      const routeId = decodeURIComponent(pathname.slice("/api/routes/".length));
      const cached = getCachedRouteById(routeId);
      if (cached) return reply(200, { route: cached });

      const savedRow = db.prepare("SELECT route_json FROM saved_routes WHERE route_id = ? LIMIT 1").get(routeId);
      if (savedRow) {
        return reply(200, { route: JSON.parse(savedRow.route_json) });
      }
      return reply(404, { error: "Route session expired. Please search again." });
    }

    // Saved Routes
    if (method === "GET" && pathname === "/api/saved-routes") {
      const auth = getAuthUser(req);
      if (!auth) return reply(401, { error: "Not authenticated" });
      const rows = db.prepare("SELECT route_id, route_json, created_at FROM saved_routes WHERE user_id = ? ORDER BY created_at DESC").all(auth.user.id);
      return reply(200, {
        routes: rows.map(r => ({ routeId: r.route_id, route: JSON.parse(r.route_json), createdAt: r.created_at }))
      });
    }

    if (method === "POST" && pathname === "/api/saved-routes") {
      const auth = getAuthUser(req);
      if (!auth) return reply(401, { error: "Log in to save routes to your account." });
      const body = await readJsonBody(req);
      const route = body.route || getCachedRouteById(body.routeId);
      if (!route?.id) return reply(400, { error: "Missing route data." });

      db.prepare(`
        INSERT INTO saved_routes (user_id, route_id, route_json, created_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(user_id, route_id) DO UPDATE SET route_json = excluded.route_json
      `).run(auth.user.id, route.id, JSON.stringify(route), new Date().toISOString());

      return reply(201, { ok: true, routeId: route.id });
    }

    if (method === "DELETE" && pathname.startsWith("/api/saved-routes/")) {
      const auth = getAuthUser(req);
      if (!auth) return reply(401, { error: "Not authenticated" });
      const routeId = decodeURIComponent(pathname.slice("/api/saved-routes/".length));
      db.prepare("DELETE FROM saved_routes WHERE user_id = ? AND route_id = ?").run(auth.user.id, routeId);
      return reply(200, { ok: true });
    }

    // Bookings (Honest Planned Trip Records & External Booking Links)
    if (method === "GET" && pathname === "/api/bookings") {
      const auth = getAuthUser(req);
      if (!auth) return reply(401, { error: "Authentication required to view booking records." });
      const rows = db.prepare("SELECT * FROM bookings WHERE user_id = ? ORDER BY created_at DESC").all(auth.user.id);
      return reply(200, { bookings: rows.map(formatBookingRow) });
    }

    if (method === "POST" && pathname === "/api/bookings") {
      const auth = getAuthUser(req);
      if (!auth) return reply(401, { error: "Please log in to save a booking record." });
      const body = await readJsonBody(req);
      let tripId = null;
      if (body.tripId !== undefined && body.tripId !== null) {
        const trip = db.prepare("SELECT id, user_id FROM trips WHERE id = ?").get(Number(body.tripId));
        if (!trip) return reply(404, { error: "Trip not found." });
        if (!isTripOwner(trip, auth.user)) return reply(403, { error: "You are not authorized for this trip." });
        tripId = trip.id;
      }

      const isProviderVerified = body.providerVerified === true && Boolean(body.providerConfirmationCode);
      const prefix = String(body.provider || "").toLowerCase().includes("rapido") ? "PLAN-RPD" : "PLAN-RED";
      const referenceCode = isProviderVerified
        ? String(body.providerConfirmationCode).trim()
        : `${prefix}-${crypto.randomInt(100000, 999999)}`;
      const status = isProviderVerified ? "confirmed" : "planned";
      const priceStatus = isProviderVerified ? "Provider-verified" : "Estimated";
      const externalUrl = String(body.externalUrl || "");
      const travelDate = typeof body.travelDate === "string" ? body.travelDate.trim().slice(0, 10) : "";
      const notes = String(body.notes || "").trim().slice(0, 300);
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO bookings (
          user_id, trip_id, provider, mode, from_name, to_name, fare, status,
          reference_code, travel_date, price_status, external_url, notes, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        auth.user.id,
        tripId,
        String(body.provider || "redBus / MP Bus"),
        String(body.mode || "bus"),
        String(body.fromName || ""),
        String(body.toName || ""),
        Math.max(0, Number(body.fare || 0)),
        status,
        referenceCode,
        travelDate,
        priceStatus,
        externalUrl,
        notes,
        now,
        now
      );

      const created = db.prepare("SELECT * FROM bookings WHERE reference_code = ?").get(referenceCode);
      return reply(201, {
        ok: true,
        booking: formatBookingRow(created)
      });
    }

    const bookingMatch = pathname.match(/^\/api\/bookings\/([A-Za-z0-9-]+)$/);
    if (bookingMatch) {
      const auth = getAuthUser(req);
      if (!auth) return reply(401, { error: "Authentication required." });
      const refCode = bookingMatch[1].toUpperCase();
      const row = db.prepare("SELECT * FROM bookings WHERE UPPER(reference_code) = ?").get(refCode);
      if (!row) return reply(404, { error: "Booking record not found." });
      if (row.user_id !== auth.user.id) return reply(403, { error: "You are not authorized for this booking." });

      if (method === "PATCH") {
        const body = await readJsonBody(req);
        const allowedStatuses = new Set(["planned", "cancelled", "completed"]);
        const nextStatus = typeof body.status === "string" && allowedStatuses.has(body.status)
          ? body.status
          : row.status;
        const nextDate = typeof body.travelDate === "string" ? body.travelDate.trim().slice(0, 10) : row.travel_date;
        const nextNotes = typeof body.notes === "string" ? body.notes.trim().slice(0, 300) : row.notes;
        const now = new Date().toISOString();

        db.prepare(`
          UPDATE bookings
          SET status = ?, travel_date = ?, notes = ?, updated_at = ?
          WHERE id = ?
        `).run(nextStatus, nextDate, nextNotes, now, row.id);

        const updated = db.prepare("SELECT * FROM bookings WHERE id = ?").get(row.id);
        return reply(200, { ok: true, booking: formatBookingRow(updated) });
      }

      if (method === "DELETE") {
        db.prepare("DELETE FROM bookings WHERE id = ?").run(row.id);
        return reply(200, { ok: true });
      }
    }

    // Travel History & Calendar View
    if (method === "GET" && pathname === "/api/history") {
      const auth = getAuthUser(req);
      if (!auth) return reply(401, { error: "Please log in to view your travel history." });
      const dateFilter = (url.searchParams.get("date") || "").trim();
      const today = new Date().toISOString().slice(0, 10);

      const tripRows = db.prepare("SELECT * FROM trips WHERE user_id = ? ORDER BY started_at DESC LIMIT 50").all(auth.user.id);
      const allTrips = tripRows.map(t => {
        const locs = db.prepare("SELECT * FROM trip_locations WHERE trip_id = ? ORDER BY id ASC").all(t.id);
        return formatTripRow(t, locs);
      });

      const filteredTrips = dateFilter
        ? allTrips.filter(t => (t.travelDate || t.startedAt.slice(0, 10)) === dateFilter)
        : allTrips;

      const upcomingTrips = filteredTrips.filter(t =>
        t.status !== "completed" && (!t.travelDate || t.travelDate >= today)
      );
      const pastTrips = filteredTrips.filter(t =>
        t.status === "completed" || (t.travelDate && t.travelDate < today)
      );

      const savedRows = db.prepare("SELECT route_id, route_json, created_at FROM saved_routes WHERE user_id = ? ORDER BY created_at DESC").all(auth.user.id);
      const savedRoutes = savedRows.map(r => ({ routeId: r.route_id, route: JSON.parse(r.route_json), createdAt: r.created_at }));

      const bookingRows = db.prepare("SELECT * FROM bookings WHERE user_id = ? ORDER BY created_at DESC LIMIT 50").all(auth.user.id);
      const bookings = bookingRows
        .map(formatBookingRow)
        .filter(b => !dateFilter || (b.travelDate || b.createdAt.slice(0, 10)) === dateFilter);

      return reply(200, {
        dateFilter,
        upcomingTrips,
        pastTrips,
        savedRoutes,
        bookings
      });
    }

    // Live Trips & Parent Tracking
    if (method === "POST" && pathname === "/api/trips/start") {
      const auth = getAuthUser(req);
      if (!auth) {
        return reply(401, { error: "Please log in to start a live tracked journey." });
      }

      const body = await readJsonBody(req);
      const route = body.route || getCachedRouteById(body.routeId);
      if (!route) return reply(400, { error: "Route details required to start journey." });

      const originCoords = route.originCoords || route.polyline?.[0] || [22.7196, 75.8577];
      const lat = Number.isFinite(body.lat) ? Number(body.lat) : originCoords[0];
      const lng = Number.isFinite(body.lng) ? Number(body.lng) : originCoords[1];
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
        return reply(400, { error: "Valid starting coordinates are required." });
      }

      const trackingCode = generateTrackingCode();
      const now = new Date().toISOString();
      const travelerName = auth.user.fullName || auth.user.username;
      const firstLegTitle = route.legs?.[0]?.title || `Departed from ${route.from}`;
      const trackingConsent = body.trackingConsent === false ? 0 : 1;
      const shareWithParents = body.shareWithParents === false ? 0 : 1;
      const initialSource = body.locationSource === "gps" ? "gps" : body.locationSource === "manual" ? "manual" : "start";
      const travelDate = typeof body.travelDate === "string" ? body.travelDate.trim().slice(0, 10) : "";

      const insertTrip = db.prepare(`
        INSERT INTO trips (
          tracking_code, user_id, traveler_name, from_name, to_name, route_json,
          status, current_leg, progress_pct, current_lat, current_lng,
          last_checkpoint, tracking_consent, share_with_parents, location_source, travel_date,
          started_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, 'active', 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        trackingCode,
        auth.user.id,
        travelerName,
        route.from,
        route.to,
        JSON.stringify(route),
        lat,
        lng,
        `Started journey: ${firstLegTitle}`,
        trackingConsent,
        shareWithParents,
        initialSource,
        travelDate,
        now,
        now
      );

      db.prepare(`
        INSERT INTO trip_locations (trip_id, lat, lng, speed_kmh, note, source, recorded_at)
        VALUES (?, ?, ?, 0, ?, ?, ?)
      `).run(insertTrip.lastInsertRowid, lat, lng, `Journey started at ${route.from}`, initialSource, now);

      const tripRow = db.prepare("SELECT * FROM trips WHERE id = ?").get(insertTrip.lastInsertRowid);
      if (shareWithParents === 1) {
        notifyLinkedParents(
          db,
          auth.user.id,
          tripRow.id,
          "trip_started",
          `${travelerName} started a journey from ${route.from} to ${route.to} (${trackingCode}).`
        );
      }
      const locs = db.prepare("SELECT * FROM trip_locations WHERE trip_id = ? ORDER BY id ASC").all(tripRow.id);
      return reply(201, { trip: formatTripRow(tripRow, locs) });
    }

    // Parent / Student Dashboard
    if (method === "GET" && pathname === "/api/parent/dashboard") {
      const auth = getAuthUser(req);
      if (!auth) return reply(401, { error: "Please log in to view your tracking dashboard." });

      const relations = getUserRelations(auth.user);
      let trips = [];

      if (auth.user.role === "parent") {
        const studentIds = relations.linkedStudents.map(s => s.id);
        if (studentIds.length > 0) {
          const placeholders = studentIds.map(() => "?").join(",");
          trips = db.prepare(`
            SELECT * FROM trips
            WHERE user_id IN (${placeholders}) AND share_with_parents = 1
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

      const notifications = auth.user.role === "parent"
        ? db.prepare(`
            SELECT pn.*, u.full_name AS student_name
            FROM parent_notifications pn
            JOIN users u ON u.id = pn.student_id
            WHERE pn.parent_id = ?
            ORDER BY pn.created_at DESC
            LIMIT 30
          `).all(auth.user.id).map(n => ({
            id: n.id,
            studentId: n.student_id,
            studentName: n.student_name,
            tripId: n.trip_id,
            type: n.type,
            message: n.message,
            readAt: n.read_at,
            createdAt: n.created_at
          }))
        : [];

      return reply(200, {
        user: auth.user,
        relations,
        trips: formatted,
        notifications,
        unreadCount: notifications.filter(n => !n.readAt).length
      });
    }

    if (method === "POST" && pathname === "/api/parent/notifications/read-all") {
      const auth = getAuthUser(req);
      if (!auth) return reply(401, { error: "Not authenticated" });
      if (auth.user.role !== "parent") return reply(403, { error: "Parent account required." });
      db.prepare("UPDATE parent_notifications SET read_at = ? WHERE parent_id = ? AND read_at IS NULL")
        .run(new Date().toISOString(), auth.user.id);
      return reply(200, { ok: true });
    }

    const notifReadMatch = pathname.match(/^\/api\/parent\/notifications\/(\d+)\/read$/);
    if (method === "POST" && notifReadMatch) {
      const auth = getAuthUser(req);
      if (!auth) return reply(401, { error: "Not authenticated" });
      if (auth.user.role !== "parent") return reply(403, { error: "Parent account required." });
      const notifId = Number(notifReadMatch[1]);
      const row = db.prepare("SELECT id, parent_id FROM parent_notifications WHERE id = ?").get(notifId);
      if (!row) return reply(404, { error: "Notification not found." });
      if (row.parent_id !== auth.user.id) return reply(403, { error: "Not authorized for this notification." });
      db.prepare("UPDATE parent_notifications SET read_at = ? WHERE id = ?").run(new Date().toISOString(), notifId);
      return reply(200, { ok: true });
    }

    // Trip-specific actions: /api/trips/:code...
    const tripMatch = pathname.match(/^\/api\/trips\/([A-Za-z0-9-]+)(?:\/([a-z-]+))?$/);
    if (tripMatch) {
      const auth = getAuthUser(req);
      if (!auth) {
        return reply(401, { error: "Authentication required to access or update trips." });
      }

      const trackingCode = tripMatch[1].toUpperCase();
      const action = tripMatch[2] || "";
      const tripRow = db.prepare("SELECT * FROM trips WHERE UPPER(tracking_code) = ?").get(trackingCode);
      if (!tripRow) return reply(404, { error: `Trip "${trackingCode}" not found.` });

      if (method === "GET" && !action) {
        if (!canViewTrip(db, tripRow, auth.user)) {
          return reply(403, { error: "You are not authorized to view this trip." });
        }
        const locs = db.prepare("SELECT * FROM trip_locations WHERE trip_id = ? ORDER BY id ASC").all(tripRow.id);
        return reply(200, { trip: formatTripRow(tripRow, locs) });
      }

      if (method === "POST" && ["location", "simulate-step", "complete", "sos", "stop-tracking", "consent"].includes(action)) {
        if (!isTripOwner(tripRow, auth.user)) {
          return reply(403, { error: "Only the trip owner can modify this trip." });
        }
      }

      if (method === "POST" && action === "consent") {
        const body = await readJsonBody(req);
        const now = new Date().toISOString();
        const trackingConsent = typeof body.trackingConsent === "boolean"
          ? (body.trackingConsent ? 1 : 0)
          : tripRow.tracking_consent;
        const shareWithParents = typeof body.shareWithParents === "boolean"
          ? (body.shareWithParents ? 1 : 0)
          : tripRow.share_with_parents;

        db.prepare(`
          UPDATE trips
          SET tracking_consent = ?, share_with_parents = ?, updated_at = ?
          WHERE id = ?
        `).run(trackingConsent, shareWithParents, now, tripRow.id);

        const updated = db.prepare("SELECT * FROM trips WHERE id = ?").get(tripRow.id);
        const locs = db.prepare("SELECT * FROM trip_locations WHERE trip_id = ? ORDER BY id ASC").all(tripRow.id);
        return reply(200, { trip: formatTripRow(updated, locs) });
      }

      if (method === "POST" && action === "stop-tracking") {
        const now = new Date().toISOString();
        const note = "Location tracking stopped by traveler";
        db.prepare(`
          UPDATE trips
          SET tracking_consent = 0, last_checkpoint = ?, location_source = 'manual', updated_at = ?
          WHERE id = ?
        `).run(note, now, tripRow.id);

        db.prepare(`
          INSERT INTO trip_locations (trip_id, lat, lng, speed_kmh, note, source, recorded_at)
          VALUES (?, ?, ?, 0, ?, 'manual', ?)
        `).run(tripRow.id, tripRow.current_lat, tripRow.current_lng, note, now);

        if (tripRow.share_with_parents !== 0) {
          notifyLinkedParents(
            db,
            tripRow.user_id,
            tripRow.id,
            "tracking_stopped",
            `${tripRow.traveler_name} stopped live location sharing for ${tripRow.tracking_code}.`
          );
        }

        const updated = db.prepare("SELECT * FROM trips WHERE id = ?").get(tripRow.id);
        const locs = db.prepare("SELECT * FROM trip_locations WHERE trip_id = ? ORDER BY id ASC").all(tripRow.id);
        return reply(200, { trip: formatTripRow(updated, locs) });
      }

      if (method === "POST" && action === "location") {
        const body = await readJsonBody(req);
        if (tripRow.tracking_consent === 0 && body.resumeConsent !== true) {
          return reply(409, { error: "Location tracking is stopped. Enable consent to resume live updates." });
        }
        const lat = Number(body.lat);
        const lng = Number(body.lng);
        if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
          return reply(400, { error: "Valid lat (-90..90) and lng (-180..180) are required." });
        }
        const source = body.source === "gps" ? "gps" : "manual";
        const now = new Date().toISOString();
        const progressPct = Number.isFinite(body.progressPct)
          ? Math.max(0, Math.min(100, Number(body.progressPct)))
          : tripRow.progress_pct;
        const currentLeg = Number.isInteger(body.currentLeg) ? body.currentLeg : tripRow.current_leg;
        const checkpoint = String(
          body.checkpoint || (source === "gps" ? "Live browser GPS update" : "Manual location check-in")
        );

        db.prepare(`
          UPDATE trips
          SET current_lat = ?, current_lng = ?, progress_pct = ?, current_leg = ?,
              last_checkpoint = ?, location_source = ?, tracking_consent = 1, updated_at = ?
          WHERE id = ?
        `).run(lat, lng, progressPct, currentLeg, checkpoint, source, now, tripRow.id);

        db.prepare(`
          INSERT INTO trip_locations (trip_id, lat, lng, speed_kmh, note, source, recorded_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(tripRow.id, lat, lng, Number(body.speedKmh || (source === "gps" ? 35 : 0)), checkpoint, source, now);

        const updated = db.prepare("SELECT * FROM trips WHERE id = ?").get(tripRow.id);
        const locs = db.prepare("SELECT * FROM trip_locations WHERE trip_id = ? ORDER BY id ASC").all(tripRow.id);
        return reply(200, { trip: formatTripRow(updated, locs) });
      }

      if (method === "POST" && action === "simulate-step") {
        if (tripRow.status === "completed") {
          const locs = db.prepare("SELECT * FROM trip_locations WHERE trip_id = ? ORDER BY id ASC").all(tripRow.id);
          return reply(200, { trip: formatTripRow(tripRow, locs) });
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
          ? `[SIMULATED] Arrived at ${tripRow.to_name}`
          : legs[legIdx]
            ? `[SIMULATED] Demo step (${Math.round(nextProgress)}%): ${legs[legIdx].title}`
            : `[SIMULATED] Demo progress (${Math.round(nextProgress)}%)`;
        const now = new Date().toISOString();

        db.prepare(`
          UPDATE trips
          SET current_lat = ?, current_lng = ?, progress_pct = ?, current_leg = ?,
              last_checkpoint = ?, location_source = 'simulated', status = ?, updated_at = ?, ended_at = ?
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
          INSERT INTO trip_locations (trip_id, lat, lng, speed_kmh, note, source, recorded_at)
          VALUES (?, ?, ?, ?, ?, 'simulated', ?)
        `).run(tripRow.id, lat, lng, isDone ? 0 : 42, checkpoint, now);

        const updated = db.prepare("SELECT * FROM trips WHERE id = ?").get(tripRow.id);
        const locs = db.prepare("SELECT * FROM trip_locations WHERE trip_id = ? ORDER BY id ASC").all(tripRow.id);
        return reply(200, { trip: formatTripRow(updated, locs) });
      }

      if (method === "POST" && action === "complete") {
        const route = JSON.parse(tripRow.route_json);
        const dest = route.destCoords || [tripRow.current_lat, tripRow.current_lng];
        const now = new Date().toISOString();
        const checkpoint = `Arrived safely at ${tripRow.to_name}!`;

        db.prepare(`
          UPDATE trips
          SET status = 'completed', progress_pct = 100, current_lat = ?, current_lng = ?,
              last_checkpoint = ?, location_source = 'manual', updated_at = ?, ended_at = ?
          WHERE id = ?
        `).run(dest[0], dest[1], checkpoint, now, now, tripRow.id);

        db.prepare(`
          INSERT INTO trip_locations (trip_id, lat, lng, speed_kmh, note, source, recorded_at)
          VALUES (?, ?, ?, 0, ?, 'manual', ?)
        `).run(tripRow.id, dest[0], dest[1], checkpoint, now);

        if (tripRow.share_with_parents !== 0) {
          notifyLinkedParents(
            db,
            tripRow.user_id,
            tripRow.id,
            "arrived",
            `${tripRow.traveler_name} arrived safely at ${tripRow.to_name} (${tripRow.tracking_code}).`
          );
        }

        const updated = db.prepare("SELECT * FROM trips WHERE id = ?").get(tripRow.id);
        const locs = db.prepare("SELECT * FROM trip_locations WHERE trip_id = ? ORDER BY id ASC").all(tripRow.id);
        return reply(200, { trip: formatTripRow(updated, locs) });
      }

      if (method === "POST" && action === "sos") {
        const body = await readJsonBody(req);
        const now = new Date().toISOString();
        const lat = Number.isFinite(body.lat) ? Number(body.lat) : tripRow.current_lat;
        const lng = Number.isFinite(body.lng) ? Number(body.lng) : tripRow.current_lng;
        if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
          return reply(400, { error: "Valid lat (-90..90) and lng (-180..180) are required." });
        }
        const source = body.source === "gps" ? "gps" : "manual";
        const note = String(body.message || "SOS Emergency triggered by traveler!");

        db.prepare(`
          UPDATE trips
          SET status = 'sos', current_lat = ?, current_lng = ?, last_checkpoint = ?, location_source = ?, updated_at = ?
          WHERE id = ?
        `).run(lat, lng, note, source, now, tripRow.id);

        db.prepare(`
          INSERT INTO trip_locations (trip_id, lat, lng, speed_kmh, note, source, recorded_at)
          VALUES (?, ?, ?, 0, ?, ?, ?)
        `).run(tripRow.id, lat, lng, note, source, now);

        notifyLinkedParents(
          db,
          tripRow.user_id,
          tripRow.id,
          "sos",
          `SOS ALERT from ${tripRow.traveler_name} (${tripRow.tracking_code}): ${note}`
        );

        const updated = db.prepare("SELECT * FROM trips WHERE id = ?").get(tripRow.id);
        const locs = db.prepare("SELECT * FROM trip_locations WHERE trip_id = ? ORDER BY id ASC").all(tripRow.id);
        return reply(200, { trip: formatTripRow(updated, locs) });
      }
    }

    return reply(404, { error: "API endpoint not found." });
  } catch (err) {
    const status = err.statusCode || 500;
    return reply(status, { error: err.message || "Internal server error" });
  }
}
