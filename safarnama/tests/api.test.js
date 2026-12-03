import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAppServer } from "../server.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "safarnama-test-"));
const testDbPath = path.join(tmpDir, "test.db");

let server;
let baseUrl;

test.before(async () => {
  server = createAppServer({ dbPath: testDbPath });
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
  const body = await res.json();
  return { status: res.status, body };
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
});

test("student and parent auth, linking, saved routes, bookings, and live trip tracking", async () => {
  // Register student
  const studentReg = await reqJson("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({
      username: "neha_student",
      password: "pass1234",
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
      password: "pass1234",
      fullName: "Meena Verma",
      role: "parent",
      studentLinkCode
    })
  });
  assert.equal(parentReg.status, 201);
  assert.equal(parentReg.body.relations.linkedStudents.length, 1);
  assert.equal(parentReg.body.relations.linkedStudents[0].username, "neha_student");
  const parentToken = parentReg.body.token;

  // Plan a route for the student
  const plan = await reqJson("/api/routes/search?from=Indore&to=Khargone&pref=beginner_safe");
  const route = plan.body.routes[0];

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

  // Simulate travel progress
  const simRes = await reqJson(`/api/trips/${trackingCode}/simulate-step`, { method: "POST" });
  assert.equal(simRes.status, 200);
  assert.equal(simRes.body.trip.progressPct, 20);

  // Parent dashboard automatically sees student's active trip
  const dashRes = await reqJson("/api/parent/dashboard", {
    headers: { Authorization: `Bearer ${parentToken}` }
  });
  assert.equal(dashRes.status, 200);
  assert.equal(dashRes.body.trips.length, 1);
  assert.equal(dashRes.body.trips[0].trackingCode, trackingCode);
  assert.equal(dashRes.body.trips[0].progressPct, 20);

  // Mark trip completed
  const doneRes = await reqJson(`/api/trips/${trackingCode}/complete`, { method: "POST" });
  assert.equal(doneRes.status, 200);
  assert.equal(doneRes.body.trip.status, "completed");
  assert.equal(doneRes.body.trip.progressPct, 100);
});
