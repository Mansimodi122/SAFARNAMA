import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { config, resolveCookieSecure, resolveSessionSecret } from "../backend/config.js";
import { getDb } from "../backend/db.js";
import { createTtlCache } from "../backend/services/ttlCache.js";
import { getRedBusSchedules, normalizeConfirmedBusSchedules } from "../backend/services/redbusService.js";
import { createAppServer } from "../server.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "safarnama-test-"));
const testDbPath = path.join(tmpDir, "test.db");

let server;
let baseUrl;
const capturedResets = [];

test.before(async () => {
  server = createAppServer({
    dbPath: testDbPath,
    onPasswordReset: payload => {
      capturedResets.push(payload);
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  await new Promise(resolve => server.close(resolve));
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch { /* ignore on windows file lock */ }
});

async function reqJson(route, options = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, headers: res.headers, body };
}

test("serves static frontend and protects backend source paths", async () => {
  const home = await fetch(`${baseUrl}/`);
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /Safarnama/);

  const blocked = await fetch(`${baseUrl}/backend/config.js`);
  assert.equal(blocked.status, 403);
});

test("health endpoint reports provider status", async () => {
  const { status, body } = await reqJson("/api/health");
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.ok(body.providers.googleMaps);
  assert.ok(body.providers.rapido);
  assert.ok(body.providers.redbus);
});

test("rural place search and multi-modal route planning work", async () => {
  const places = await reqJson("/api/places/search?q=Kasrawad");
  assert.equal(places.status, 200);
  assert.ok(places.body.places.some(p => p.name === "Kasrawad"));

  const plan = await reqJson("/api/routes/search?from=Bhawarkuan,%20Indore&to=Kasrawad&pref=cheapest");
  assert.equal(plan.status, 200);
  assert.ok(plan.body.distanceKm > 30);
  assert.ok(Array.isArray(plan.body.routes) && plan.body.routes.length >= 4);

  const cheapest = plan.body.routes[0];
  assert.ok(cheapest.fare <= plan.body.routes[1].fare);
  assert.ok(Array.isArray(cheapest.legs) && cheapest.legs.length >= 1);
  assert.ok(Array.isArray(cheapest.checklist) && cheapest.checklist.length >= 3);
  assert.ok(Array.isArray(cheapest.polyline) && cheapest.polyline.length >= 2);

  const gpsPlan = await reqJson("/api/routes/search?from=22.7196%2C75.8577&originSource=browser-gps&to=Kasrawad&pref=balanced&date=2026-12-20");
  assert.equal(gpsPlan.status, 200);
  assert.equal(gpsPlan.body.origin.name, "Current GPS position");
  assert.equal(gpsPlan.body.travelDate, "2026-12-20");
  assert.equal(gpsPlan.body.recommendedRouteIds.length, 2);
  assert.deepEqual(gpsPlan.body.recommendedRouteIds, gpsPlan.body.routes.slice(0, 2).map(r => r.id));
  const multiLeg = gpsPlan.body.routes.find(r => r.legs.some(leg => leg.stage === "intercity_bus"));
  assert.ok(multiLeg);
  assert.deepEqual(multiLeg.legs.map(leg => leg.stage), ["first_mile", "intercity_bus", "last_mile"]);
  assert.equal(multiLeg.fare, multiLeg.legs.reduce((sum, leg) => sum + leg.fare, 0));
  assert.equal(multiLeg.mins, multiLeg.travelMins + multiLeg.waitMins);
  assert.equal(multiLeg.priceStatus, "Estimated");
  assert.equal(multiLeg.scheduleStatus, "Estimated");
  assert.equal(multiLeg.legs[1].availabilityStatus, "Unavailable");
  assert.ok(multiLeg.km >= multiLeg.highwayKm);
});

test("custom multi-modal itinerary honors stops and independent transport modes", async () => {
  const custom = await reqJson("/api/routes/custom", {
    method: "POST",
    body: JSON.stringify({
      waypoints: ["Bhawarkuan, Indore", "Indore", "Kasrawad", "Khargone"],
      segments: ["rapido_bike", "bus", "walking"],
      travelDate: "2026-12-20"
    })
  });
  assert.equal(custom.status, 200);
  assert.equal(custom.body.routes.length, 1);
  const route = custom.body.routes[0];
  assert.equal(route.legs.length, 3);
  assert.deepEqual(route.legs.map(leg => leg.selectedOptionId), ["rapido_bike", "bus", "walking"]);
  assert.equal(route.fare, route.legs.reduce((sum, leg) => sum + leg.fare, 0));
  assert.equal(route.mins, route.travelMins + route.waitMins);
  assert.equal(route.priceStatus, "Estimated");
  assert.ok(route.legs.every(leg => leg.distanceKm >= 0));
  assert.ok(route.legs.every(leg => Array.isArray(leg.swapOptions) && leg.swapOptions.length >= 7));
});

test("bus provider normalization confirms schedule, fare, seats, and requested date independently", async () => {
  const date = "2026-12-20";
  const schedules = normalizeConfirmedBusSchedules([
    {
      scheduleConfirmed: true,
      departureAt: `${date}T10:00:00+05:30`,
      arrivalAt: `${date}T12:00:00+05:30`,
      durationMins: 120,
      fare: 9000,
      fareConfirmed: false,
      seatsAvailable: 40,
      seatAvailabilityConfirmed: false,
      boardingPoint: "Indore Stand",
      droppingPoint: "Kasrawad Stand"
    },
    {
      scheduleConfirmed: false,
      departureAt: `${date}T11:00:00+05:30`,
      arrivalAt: `${date}T13:00:00+05:30`,
      fare: 100,
      fareConfirmed: true,
      seatsAvailable: 8,
      seatAvailabilityConfirmed: true
    },
    {
      scheduleConfirmed: true,
      departureAt: "2026-12-21T10:00:00+05:30",
      arrivalAt: "2026-12-21T12:00:00+05:30",
      fare: 100,
      fareConfirmed: true,
      seatsAvailable: 8,
      seatAvailabilityConfirmed: true
    }
  ], { travelDate: date, distanceKm: 70 });

  assert.equal(schedules.length, 1);
  assert.equal(schedules[0].scheduleStatus, "Provider-confirmed");
  assert.equal(schedules[0].depart, 600);
  assert.equal(schedules[0].fare, 110);
  assert.equal(schedules[0].priceStatus, "Estimated");
  assert.equal(schedules[0].seatsAvailable, null);
  assert.equal(schedules[0].availabilityStatus, "Unavailable");

  const fullyConfirmed = normalizeConfirmedBusSchedules([{
    scheduleConfirmed: true,
    departureAt: `${date}T10:00:00+05:30`,
    arrivalAt: `${date}T12:00:00+05:30`,
    fare: 245,
    fareConfirmed: true,
    seatsAvailable: 3,
    seatAvailabilityConfirmed: true
  }], { travelDate: date, distanceKm: 70 });
  assert.equal(fullyConfirmed[0].fare, 245);
  assert.equal(fullyConfirmed[0].priceStatus, "Provider-verified");
  assert.equal(fullyConfirmed[0].seatsAvailable, 3);
  assert.equal(fullyConfirmed[0].availabilityStatus, "Provider-confirmed seats");
});

test("bus API request includes source, destination, and travel date; outages fall back honestly", async () => {
  const previousUrl = config.redbusApiUrl;
  const previousKey = config.redbusApiKey;
  config.redbusApiUrl = "https://partner.invalid/api";
  config.redbusApiKey = "test-partner-key";
  const origin = { name: "Bus API Test Origin", busStand: "Origin Stand" };
  const destination = { name: "Bus API Test Destination", busStand: "Destination Stand" };
  const date = "2026-12-22";
  let requested;
  try {
    const found = await getRedBusSchedules({
      origin, destination, distanceKm: 65, durationMins: 100, travelDate: date,
      fetchImpl: async url => {
        requested = new URL(url);
        return new Response(JSON.stringify({ schedules: [{
          scheduleConfirmed: true,
          departureAt: `${date}T08:30:00+05:30`,
          arrivalAt: `${date}T10:10:00+05:30`,
          fare: 180,
          fareConfirmed: true,
          seatsAvailable: 5,
          seatAvailabilityConfirmed: true,
          boardingPoint: "Confirmed Origin Stand",
          droppingPoint: "Confirmed Destination Stand"
        }] }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
    });
    assert.equal(requested.searchParams.get("source"), origin.name);
    assert.equal(requested.searchParams.get("destination"), destination.name);
    assert.equal(requested.searchParams.get("date"), date);
    assert.equal(found.schedules[0].priceStatus, "Provider-verified");
    assert.equal(found.schedules[0].seatsAvailable, 5);

    const unavailable = await getRedBusSchedules({
      origin: { name: "Outage Test Origin" },
      destination: { name: "Outage Test Destination" },
      distanceKm: 65,
      durationMins: 100,
      travelDate: date,
      fetchImpl: async () => { throw new Error("simulated provider outage"); }
    });
    assert.match(unavailable.warning, /unavailable or timed out/i);
    assert.equal(unavailable.priceStatus, "Estimated");
    assert.ok(unavailable.schedules.every(s => s.priceStatus === "Estimated" && s.seatsAvailable === null));
  } finally {
    config.redbusApiUrl = previousUrl;
    config.redbusApiKey = previousKey;
  }
});

test("student and parent auth, linking, saved routes, bookings, and authorized live trip tracking", async () => {
  // Register student with strong password
  const studentReg = await reqJson("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({
      username: "neha_student",
      password: "NehaPass#2026",
      fullName: "Neha Verma",
      role: "student"
    })
  });
  assert.equal(studentReg.status, 201);
  assert.ok(studentReg.body.user.linkCode.startsWith("SFR-"));
  const studentToken = studentReg.body.token;
  const studentLinkCode = studentReg.body.user.linkCode;

  // Register parent and link via code
  const parentReg = await reqJson("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({
      username: "meena_parent",
      password: "MeenaParent#2026",
      fullName: "Meena Verma",
      role: "parent",
      studentLinkCode
    })
  });
  assert.equal(parentReg.status, 201);
  assert.equal(parentReg.body.relations.linkedStudents.length, 1);
  assert.equal(parentReg.body.relations.linkedStudents[0].username, "neha_student");
  const parentToken = parentReg.body.token;

  // Register an unrelated second student
  const otherReg = await reqJson("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({
      username: "rohit_other",
      password: "RohitPass#2026",
      fullName: "Rohit Sharma",
      role: "student"
    })
  });
  assert.equal(otherReg.status, 201);
  const otherToken = otherReg.body.token;

  // Plan a route for the student
  const plan = await reqJson("/api/routes/search?from=Indore&to=Khargone&pref=beginner_safe");
  const route = plan.body.routes[0];

  // Unauthenticated trip start must fail
  const guestStart = await reqJson("/api/trips/start", {
    method: "POST",
    body: JSON.stringify({ route })
  });
  assert.equal(guestStart.status, 401);

  // Save route
  const saveRes = await reqJson("/api/saved-routes", {
    method: "POST",
    headers: { Authorization: `Bearer ${studentToken}` },
    body: JSON.stringify({ route })
  });
  assert.equal(saveRes.status, 201);

  const savedList = await reqJson("/api/saved-routes", {
    headers: { Authorization: `Bearer ${studentToken}` }
  });
  assert.equal(savedList.body.routes.length, 1);

  // Create booking
  const bookRes = await reqJson("/api/bookings", {
    method: "POST",
    headers: { Authorization: `Bearer ${studentToken}` },
    body: JSON.stringify({
      provider: route.provider,
      mode: route.type,
      fromName: route.from,
      toName: route.to,
      fare: route.fare
    })
  });
  assert.equal(bookRes.status, 201);
  assert.ok(bookRes.body.booking.referenceCode);

  // Start live journey as student
  const startRes = await reqJson("/api/trips/start", {
    method: "POST",
    headers: { Authorization: `Bearer ${studentToken}` },
    body: JSON.stringify({ route })
  });
  assert.equal(startRes.status, 201);
  const trackingCode = startRes.body.trip.trackingCode;
  assert.ok(trackingCode.startsWith("TRIP-"));

  // Unauthenticated access & mutations must be rejected with 401
  assert.equal((await reqJson(`/api/trips/${trackingCode}`)).status, 401);
  assert.equal((await reqJson(`/api/trips/${trackingCode}/location`, {
    method: "POST",
    body: JSON.stringify({ lat: 22.5, lng: 75.7 })
  })).status, 401);
  assert.equal((await reqJson(`/api/trips/${trackingCode}/simulate-step`, { method: "POST" })).status, 401);
  assert.equal((await reqJson(`/api/trips/${trackingCode}/complete`, { method: "POST" })).status, 401);
  assert.equal((await reqJson(`/api/trips/${trackingCode}/sos`, { method: "POST" })).status, 401);

  // Unrelated user cannot view or mutate another user's trip (403)
  assert.equal((await reqJson(`/api/trips/${trackingCode}`, {
    headers: { Authorization: `Bearer ${otherToken}` }
  })).status, 403);
  assert.equal((await reqJson(`/api/trips/${trackingCode}/location`, {
    method: "POST",
    headers: { Authorization: `Bearer ${otherToken}` },
    body: JSON.stringify({ lat: 22.5, lng: 75.7 })
  })).status, 403);
  assert.equal((await reqJson(`/api/trips/${trackingCode}/simulate-step`, {
    method: "POST",
    headers: { Authorization: `Bearer ${otherToken}` }
  })).status, 403);
  assert.equal((await reqJson(`/api/trips/${trackingCode}/complete`, {
    method: "POST",
    headers: { Authorization: `Bearer ${otherToken}` }
  })).status, 403);
  assert.equal((await reqJson(`/api/trips/${trackingCode}/sos`, {
    method: "POST",
    headers: { Authorization: `Bearer ${otherToken}` }
  })).status, 403);

  // Linked parent can view trip details (200), but cannot mutate traveler's trip (403)
  assert.equal((await reqJson(`/api/trips/${trackingCode}`, {
    headers: { Authorization: `Bearer ${parentToken}` }
  })).status, 200);
  assert.equal((await reqJson(`/api/trips/${trackingCode}/location`, {
    method: "POST",
    headers: { Authorization: `Bearer ${parentToken}` },
    body: JSON.stringify({ lat: 22.5, lng: 75.7 })
  })).status, 403);
  assert.equal((await reqJson(`/api/trips/${trackingCode}/simulate-step`, {
    method: "POST",
    headers: { Authorization: `Bearer ${parentToken}` }
  })).status, 403);
  assert.equal((await reqJson(`/api/trips/${trackingCode}/complete`, {
    method: "POST",
    headers: { Authorization: `Bearer ${parentToken}` }
  })).status, 403);
  assert.equal((await reqJson(`/api/trips/${trackingCode}/sos`, {
    method: "POST",
    headers: { Authorization: `Bearer ${parentToken}` }
  })).status, 403);

  // Invalid coordinates are rejected for trip owner
  const badLoc = await reqJson(`/api/trips/${trackingCode}/location`, {
    method: "POST",
    headers: { Authorization: `Bearer ${studentToken}` },
    body: JSON.stringify({ lat: 999, lng: 75.7 })
  });
  assert.equal(badLoc.status, 400);

  // Owner can simulate travel progress and update GPS
  const simRes = await reqJson(`/api/trips/${trackingCode}/simulate-step`, {
    method: "POST",
    headers: { Authorization: `Bearer ${studentToken}` }
  });
  assert.equal(simRes.status, 200);
  assert.equal(simRes.body.trip.progressPct, 20);

  const locRes = await reqJson(`/api/trips/${trackingCode}/location`, {
    method: "POST",
    headers: { Authorization: `Bearer ${studentToken}` },
    body: JSON.stringify({ lat: 22.4, lng: 75.7, checkpoint: "Crossed Dhamnod" })
  });
  assert.equal(locRes.status, 200);
  assert.equal(locRes.body.trip.lastCheckpoint, "Crossed Dhamnod");

  // Parent dashboard automatically sees student's active trip
  const dashRes = await reqJson("/api/parent/dashboard", {
    headers: { Authorization: `Bearer ${parentToken}` }
  });
  assert.equal(dashRes.status, 200);
  assert.equal(dashRes.body.trips.length, 1);
  assert.equal(dashRes.body.trips[0].trackingCode, trackingCode);
  assert.equal(dashRes.body.trips[0].progressPct, 20);

  // Owner can trigger SOS and mark trip completed
  const sosRes = await reqJson(`/api/trips/${trackingCode}/sos`, {
    method: "POST",
    headers: { Authorization: `Bearer ${studentToken}` },
    body: JSON.stringify({ message: "Need check-in call" })
  });
  assert.equal(sosRes.status, 200);
  assert.equal(sosRes.body.trip.status, "sos");

  const doneRes = await reqJson(`/api/trips/${trackingCode}/complete`, {
    method: "POST",
    headers: { Authorization: `Bearer ${studentToken}` }
  });
  assert.equal(doneRes.status, 200);
  assert.equal(doneRes.body.trip.status, "completed");
  assert.equal(doneRes.body.trip.progressPct, 100);
});

test("password validation rejects weak passwords while preserving legacy demo login", async () => {
  const weakPasswords = [
    "short1A",         // < 8 chars
    "alllowercase1",   // missing uppercase
    "ALLUPPERCASE1",   // missing lowercase
    "NoNumbersHere",   // missing digit
    "Password123",     // common weak password
    "TestUser123"      // contains username
  ];

  for (const pw of weakPasswords) {
    const res = await reqJson("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        username: "testuser",
        password: pw,
        fullName: "Test User",
        role: "student"
      })
    });
    assert.equal(res.status, 400, `Expected 400 for weak password "${pw}"`);
  }

  // Legacy seeded demo account remains functional
  const legacyLogin = await reqJson("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ username: "aarav", password: "student123" })
  });
  assert.equal(legacyLogin.status, 200);
  assert.equal(legacyLogin.body.user.username, "aarav");
});

test("password reset never exposes codes in API, enforces attempts/strength, and revokes old sessions", async () => {
  const reg = await reqJson("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({
      username: "reset_user",
      password: "InitialPass#2026",
      fullName: "Reset User",
      role: "student"
    })
  });
  assert.equal(reg.status, 201);
  const oldToken = reg.body.token;

  // Unknown user returns same generic 200 response (no user enumeration)
  const unknownForgot = await reqJson("/api/auth/forgot-password", {
    method: "POST",
    body: JSON.stringify({ username: "does_not_exist_xyz" })
  });
  assert.equal(unknownForgot.status, 200);
  assert.equal(unknownForgot.body.demoResetCode, undefined);
  assert.equal(unknownForgot.body.code, undefined);

  // Known user forgot-password never exposes reset code
  capturedResets.length = 0;
  const forgot = await reqJson("/api/auth/forgot-password", {
    method: "POST",
    body: JSON.stringify({ username: "reset_user" })
  });
  assert.equal(forgot.status, 200);
  assert.equal(forgot.body.demoResetCode, undefined);
  assert.equal(forgot.body.code, undefined);
  assert.doesNotMatch(JSON.stringify(forgot.body), /\b\d{6}\b/);
  assert.equal(capturedResets.length, 1);

  const generatedCode = capturedResets[0].code;
  assert.match(generatedCode, /^\d{6}$/);

  // Stored code in DB must be hashed, not plaintext
  const db = getDb();
  const storedRow = db.prepare("SELECT code FROM password_resets WHERE username = ?").get("reset_user");
  assert.ok(storedRow && storedRow.code !== generatedCode);

  // Weak new password is rejected
  const weakReset = await reqJson("/api/auth/reset-password", {
    method: "POST",
    body: JSON.stringify({ username: "reset_user", code: generatedCode, newPassword: "weak" })
  });
  assert.equal(weakReset.status, 400);

  // Too many wrong attempts invalidate the reset code
  for (let i = 0; i < 5; i++) {
    const wrong = await reqJson("/api/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ username: "reset_user", code: "000000", newPassword: "UpdatedPass#2026" })
    });
    assert.equal(wrong.status, 400);
  }
  const afterLockout = await reqJson("/api/auth/reset-password", {
    method: "POST",
    body: JSON.stringify({ username: "reset_user", code: generatedCode, newPassword: "UpdatedPass#2026" })
  });
  assert.equal(afterLockout.status, 400);

  // Request a fresh reset code and complete reset
  capturedResets.length = 0;
  await reqJson("/api/auth/forgot-password", {
    method: "POST",
    body: JSON.stringify({ username: "reset_user" })
  });
  const freshCode = capturedResets[0].code;
  const okReset = await reqJson("/api/auth/reset-password", {
    method: "POST",
    body: JSON.stringify({ username: "reset_user", code: freshCode, newPassword: "UpdatedPass#2026" })
  });
  assert.equal(okReset.status, 200);

  // Old session must be revoked after password reset
  const oldMe = await reqJson("/api/auth/me", {
    headers: { Authorization: `Bearer ${oldToken}` }
  });
  assert.equal(oldMe.status, 401);

  // New password works
  const newLogin = await reqJson("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ username: "reset_user", password: "UpdatedPass#2026" })
  });
  assert.equal(newLogin.status, 200);
});

test("session cookies, hashed tokens, secrets validation, and CORS policy work securely", async () => {
  const loginRes = await reqJson("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ username: "aarav", password: "student123" })
  });
  assert.equal(loginRes.status, 200);

  const setCookie = loginRes.headers.get("set-cookie") || "";
  assert.match(setCookie, /safarnama_token=/);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);

  // Raw session token must not be stored in DB; cookie auth must still work
  const db = getDb();
  const rawTokenMatch = setCookie.match(/safarnama_token=([^;]+)/);
  const rawToken = decodeURIComponent(rawTokenMatch[1]);
  const rawLookup = db.prepare("SELECT token FROM sessions WHERE token = ?").get(rawToken);
  assert.equal(rawLookup, undefined);

  const cookieMe = await reqJson("/api/auth/me", {
    headers: { Cookie: `safarnama_token=${encodeURIComponent(rawToken)}` }
  });
  assert.equal(cookieMe.status, 200);
  assert.equal(cookieMe.body.user.username, "aarav");

  // Security headers present
  assert.equal(cookieMe.headers.get("x-content-type-options"), "nosniff");
  assert.equal(cookieMe.headers.get("x-frame-options"), "DENY");

  // CORS rejects untrusted origins and never returns wildcard '*'
  const evilPreflight = await fetch(`${baseUrl}/api/health`, {
    method: "OPTIONS",
    headers: { Origin: "https://evil.example" }
  });
  assert.equal(evilPreflight.status, 403);
  assert.equal(evilPreflight.headers.get("access-control-allow-origin"), null);

  const evilGet = await fetch(`${baseUrl}/api/health`, {
    headers: { Origin: "https://evil.example" }
  });
  assert.equal(evilGet.headers.get("access-control-allow-origin"), null);

  const localGet = await fetch(`${baseUrl}/api/health`, {
    headers: { Origin: "http://localhost:5500" }
  });
  assert.equal(localGet.headers.get("access-control-allow-origin"), "http://localhost:5500");

  // Production secret validation fails closed on missing or weak secrets
  assert.throws(() => resolveSessionSecret({ NODE_ENV: "production", SESSION_SECRET: "" }));
  assert.throws(() => resolveSessionSecret({ NODE_ENV: "production", SESSION_SECRET: "change-this-secret-in-production" }));
  assert.throws(() => resolveSessionSecret({ NODE_ENV: "production", SESSION_SECRET: "too-short" }));
  const strongSecret = "0123456789abcdef0123456789abcdef";
  assert.equal(resolveSessionSecret({ NODE_ENV: "production", SESSION_SECRET: strongSecret }), strongSecret);

  // Secure cookies are mandatory in production; development may opt in or use HTTP.
  assert.equal(resolveCookieSecure({ NODE_ENV: "production" }), true);
  assert.equal(resolveCookieSecure({ NODE_ENV: "production", COOKIE_SECURE: "true" }), true);
  assert.throws(() => resolveCookieSecure({ NODE_ENV: "production", COOKIE_SECURE: "false" }));
  assert.equal(resolveCookieSecure({ NODE_ENV: "development" }), false);
  assert.equal(resolveCookieSecure({ NODE_ENV: "development", COOKIE_SECURE: "true" }), true);
  assert.equal(resolveCookieSecure({ NODE_ENV: "development", COOKIE_SECURE: "false" }), false);
});

test("safe database migration adds missing columns while preserving existing accounts", () => {
  const legacyDbPath = path.join(tmpDir, "legacy.db");
  const legacyDb = new DatabaseSync(legacyDbPath);
  legacyDb.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      phone TEXT DEFAULT '',
      role TEXT NOT NULL CHECK(role IN ('student', 'parent')),
      password_hash TEXT NOT NULL,
      link_code TEXT UNIQUE,
      created_at TEXT NOT NULL
    );
    CREATE TABLE password_resets (
      username TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
  `);
  legacyDb.prepare(`
    INSERT INTO users (username, full_name, phone, role, password_hash, link_code, created_at)
    VALUES ('existing_student', 'Existing Student', '', 'student', 'salt:hash', 'SFR-9999', '2026-01-01T00:00:00.000Z')
  `).run();
  legacyDb.close();

  const migratedServer = createAppServer({ dbPath: legacyDbPath });
  migratedServer.close();

  const verifyDb = new DatabaseSync(legacyDbPath, { readOnly: true });
  const cols = verifyDb.prepare("PRAGMA table_info(password_resets)").all();
  assert.ok(cols.some(c => c.name === "attempts"));
  const preservedUser = verifyDb.prepare("SELECT username, link_code FROM users WHERE username = 'existing_student'").get();
  assert.equal(preservedUser.link_code, "SFR-9999");
  verifyDb.close();
});

test("multi-modal planner, segment swap, honest estimated fares, TTL cache, and API error handling", async () => {
  // Same origin and destination -> 400
  const samePlace = await reqJson("/api/routes/search?from=Indore&to=Indore");
  assert.equal(samePlace.status, 400);

  // Unknown location -> 404 graceful error
  const unknownPlace = await reqJson("/api/routes/search?from=Indore&to=AtlantisUnknownPlaceXYZ999");
  assert.equal(unknownPlace.status, 404);
  assert.match(unknownPlace.body.error, /No route found/i);

  // Fastest vs Cheapest ordering and 7-stage multi-modal details
  const fastestPlan = await reqJson("/api/routes/search?from=Bhawarkuan,%20Indore&to=Kasrawad&pref=fastest&date=2026-12-20");
  assert.equal(fastestPlan.status, 200);
  assert.ok(fastestPlan.body.fastestRouteId);
  assert.ok(fastestPlan.body.cheapestRouteId);
  assert.equal(fastestPlan.body.recommendedRouteIds.length, 2);
  assert.deepEqual(fastestPlan.body.recommendedRouteIds, fastestPlan.body.routes.slice(0, 2).map(r => r.id));
  assert.ok(Array.isArray(fastestPlan.body.warnings) && fastestPlan.body.warnings.length >= 1);
  assert.ok(fastestPlan.body.routes[0].mins <= fastestPlan.body.routes[1].mins);

  const busRoute = fastestPlan.body.routes.find(r => r.type === "bus");
  assert.ok(busRoute);
  assert.equal(busRoute.priceStatus, "Estimated");
  assert.equal(busRoute.travelDate, "2026-12-20");
  assert.equal(busRoute.stages.length, 7);
  assert.ok(busRoute.waitMins > 0);
  assert.ok(busRoute.externalBookingUrl && busRoute.externalBookingUrl.startsWith("https://"));
  assert.equal(busRoute.legs[1].seatsAvailable, null);

  // Swap first-mile segment to Walk (free) and verify totals recalculate
  const swapped = await reqJson("/api/routes/customize", {
    method: "POST",
    body: JSON.stringify({ route: busRoute, legIndex: 0, optionId: "first_walk" })
  });
  assert.equal(swapped.status, 200);
  assert.equal(swapped.body.route.legs[0].fare, 0);
  assert.equal(swapped.body.route.legs[0].mode, "walk");
  assert.equal(swapped.body.route.fare, busRoute.fare - busRoute.legs[0].fare);

  // TTL cache expires entries cleanly
  const cache = createTtlCache({ maxSize: 2, ttlMs: 20 });
  cache.set("a", 1);
  cache.set("b", 2);
  cache.set("c", 3);
  assert.equal(cache.get("a"), undefined);
  assert.equal(cache.get("c"), 3);
  await new Promise(r => setTimeout(r, 30));
  assert.equal(cache.get("c"), undefined);
});

test("location GPS vs simulated labeling, stop tracking, parent consent, notifications, and travel history/bookings", async () => {
  const stu = await reqJson("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({
      username: "kavya_stu",
      password: "KavyaPass#2026",
      fullName: "Kavya Joshi",
      role: "student"
    })
  });
  assert.equal(stu.status, 201);
  const stuToken = stu.body.token;
  const linkCode = stu.body.user.linkCode;

  const par = await reqJson("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({
      username: "sunita_par",
      password: "SunitaPar#2026",
      fullName: "Sunita Joshi",
      role: "parent",
      studentLinkCode: linkCode
    })
  });
  assert.equal(par.status, 201);
  const parToken = par.body.token;

  // Private history & bookings endpoints reject unauthenticated callers
  assert.equal((await reqJson("/api/history")).status, 401);
  assert.equal((await reqJson("/api/bookings")).status, 401);
  assert.equal((await reqJson("/api/bookings", { method: "POST", body: "{}" })).status, 401);

  const plan = await reqJson("/api/routes/search?from=Indore&to=Maheshwar&pref=cheapest&date=2026-12-25");
  const route = plan.body.routes[0];

  // Unverified booking saves as 'planned' + 'Estimated' (never fake confirmed)
  const bookRes = await reqJson("/api/bookings", {
    method: "POST",
    headers: { Authorization: `Bearer ${stuToken}` },
    body: JSON.stringify({
      provider: route.provider,
      mode: route.type,
      fromName: route.from,
      toName: route.to,
      fare: route.fare,
      travelDate: "2026-12-25",
      externalUrl: route.externalBookingUrl || "https://www.redbus.in/"
    })
  });
  assert.equal(bookRes.status, 201);
  assert.equal(bookRes.body.booking.status, "planned");
  assert.equal(bookRes.body.booking.priceStatus, "Estimated");
  const bookingRef = bookRes.body.booking.referenceCode;

  // Non-owner cannot update or delete booking
  assert.equal((await reqJson(`/api/bookings/${bookingRef}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${parToken}` },
    body: JSON.stringify({ status: "cancelled" })
  })).status, 403);

  // Owner updates travelDate and cancels booking
  const patchBook = await reqJson(`/api/bookings/${bookingRef}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${stuToken}` },
    body: JSON.stringify({ travelDate: "2026-12-26", status: "cancelled" })
  });
  assert.equal(patchBook.status, 200);
  assert.equal(patchBook.body.booking.travelDate, "2026-12-26");
  assert.equal(patchBook.body.booking.status, "cancelled");

  // Start trip for 2026-12-26
  const startRes = await reqJson("/api/trips/start", {
    method: "POST",
    headers: { Authorization: `Bearer ${stuToken}` },
    body: JSON.stringify({ route, travelDate: "2026-12-26" })
  });
  assert.equal(startRes.status, 201);
  const code = startRes.body.trip.trackingCode;

  // Real browser GPS update vs simulated step
  const gpsRes = await reqJson(`/api/trips/${code}/location`, {
    method: "POST",
    headers: { Authorization: `Bearer ${stuToken}` },
    body: JSON.stringify({ lat: 22.35, lng: 75.65, source: "gps", checkpoint: "Live GPS ping" })
  });
  assert.equal(gpsRes.status, 200);
  assert.equal(gpsRes.body.trip.locationSource, "gps");
  assert.equal(gpsRes.body.trip.locations.at(-1).source, "gps");

  const simRes = await reqJson(`/api/trips/${code}/simulate-step`, {
    method: "POST",
    headers: { Authorization: `Bearer ${stuToken}` }
  });
  assert.equal(simRes.status, 200);
  assert.equal(simRes.body.trip.locationSource, "simulated");
  assert.equal(simRes.body.trip.locations.at(-1).source, "simulated");
  assert.match(simRes.body.trip.lastCheckpoint, /^\[SIMULATED\]/);

  // Stop tracking blocks subsequent location pings until resumed
  const stopRes = await reqJson(`/api/trips/${code}/stop-tracking`, {
    method: "POST",
    headers: { Authorization: `Bearer ${stuToken}` }
  });
  assert.equal(stopRes.status, 200);
  assert.equal(stopRes.body.trip.trackingConsent, false);

  const blockedPing = await reqJson(`/api/trips/${code}/location`, {
    method: "POST",
    headers: { Authorization: `Bearer ${stuToken}` },
    body: JSON.stringify({ lat: 22.3, lng: 75.6, source: "gps" })
  });
  assert.equal(blockedPing.status, 409);

  // Student revokes parent sharing consent -> parent loses access
  const hideRes = await reqJson(`/api/trips/${code}/consent`, {
    method: "POST",
    headers: { Authorization: `Bearer ${stuToken}` },
    body: JSON.stringify({ shareWithParents: false })
  });
  assert.equal(hideRes.status, 200);
  assert.equal((await reqJson(`/api/trips/${code}`, {
    headers: { Authorization: `Bearer ${parToken}` }
  })).status, 403);
  const hiddenDash = await reqJson("/api/parent/dashboard", {
    headers: { Authorization: `Bearer ${parToken}` }
  });
  assert.equal(hiddenDash.body.trips.length, 0);

  // Student re-enables parent sharing and sends SOS -> parent sees trip + unread SOS notification
  await reqJson(`/api/trips/${code}/consent`, {
    method: "POST",
    headers: { Authorization: `Bearer ${stuToken}` },
    body: JSON.stringify({ shareWithParents: true })
  });
  await reqJson(`/api/trips/${code}/sos`, {
    method: "POST",
    headers: { Authorization: `Bearer ${stuToken}` },
    body: JSON.stringify({ message: "Bus delayed at Dhamnod" })
  });

  const parDash = await reqJson("/api/parent/dashboard", {
    headers: { Authorization: `Bearer ${parToken}` }
  });
  assert.equal(parDash.status, 200);
  assert.equal(parDash.body.trips.length, 1);
  assert.ok(parDash.body.unreadCount >= 1);
  const sosNotif = parDash.body.notifications.find(n => n.type === "sos");
  assert.ok(sosNotif);

  // Student cannot acknowledge parent's notification (403)
  assert.equal((await reqJson(`/api/parent/notifications/${sosNotif.id}/read`, {
    method: "POST",
    headers: { Authorization: `Bearer ${stuToken}` }
  })).status, 403);

  // Parent acknowledges notification
  assert.equal((await reqJson(`/api/parent/notifications/${sosNotif.id}/read`, {
    method: "POST",
    headers: { Authorization: `Bearer ${parToken}` }
  })).status, 200);

  // History calendar filtering returns upcoming trip & booking for 2026-12-26
  const hist = await reqJson("/api/history?date=2026-12-26", {
    headers: { Authorization: `Bearer ${stuToken}` }
  });
  assert.equal(hist.status, 200);
  assert.equal(hist.body.upcomingTrips.length, 1);
  assert.equal(hist.body.bookings.length, 1);

  // Delete booking record
  const delBook = await reqJson(`/api/bookings/${bookingRef}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${stuToken}` }
  });
  assert.equal(delBook.status, 200);
});

test("auth endpoints enforce rate limiting with 429 and Retry-After", async () => {
  const rlDbPath = path.join(tmpDir, "ratelimit.db");
  const rlServer = createAppServer({
    dbPath: rlDbPath,
    rateLimitConfig: { windowMs: 60_000, max: 2 }
  });
  await new Promise(resolve => rlServer.listen(0, "127.0.0.1", resolve));
  const rlUrl = `http://127.0.0.1:${rlServer.address().port}`;

  try {
    for (let i = 0; i < 2; i++) {
      const r = await fetch(`${rlUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "aarav", password: "wrong" })
      });
      assert.equal(r.status, 401);
    }
    const blocked = await fetch(`${rlUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "aarav", password: "wrong" })
    });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get("retry-after")) >= 1);
  } finally {
    await new Promise(resolve => rlServer.close(resolve));
  }
});

test("Jabalpur to Bhedaghat includes bus, train, ride routes and multi-platform booking options", async () => {
  const plan = await reqJson("/api/routes/search?from=Jabalpur&to=Bhedaghat&pref=balanced&date=2026-12-20");
  assert.equal(plan.status, 200);
  assert.ok(plan.body.routes.length >= 5);

  const busRoute = plan.body.routes.find(r => r.type === "bus");
  const trainRoute = plan.body.routes.find(r => r.type === "train");
  assert.ok(busRoute);
  assert.ok(trainRoute);

  assert.ok(Array.isArray(busRoute.bookingOptions) && busRoute.bookingOptions.some(o => o.platform === "redBus"));
  assert.ok(Array.isArray(trainRoute.bookingOptions) && trainRoute.bookingOptions.some(o => o.platform === "IRCTC"));
  assert.ok(trainRoute.bookingOptions.some(o => o.platform === "Rapido"));

  assert.ok(busRoute.bestPricing && busRoute.bestPricing.bestPlatform);
  assert.ok(Array.isArray(busRoute.bestPricing.options) && busRoute.bestPricing.options.length >= 4);
  assert.ok(busRoute.bestPricing.options[0].fare <= busRoute.bestPricing.options[1].fare);
  assert.equal(busRoute.bestPricing.options[0].badge, "Best Price");
});
