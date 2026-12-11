import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.js";

let dbInstance = null;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  const [salt, expectedHex] = String(stored || "").split(":");
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function generateLinkCode() {
  return `SFR-${crypto.randomInt(1000, 9999)}`;
}

export function initDb(customPath = config.dbPath) {
  fs.mkdirSync(path.dirname(customPath), { recursive: true });
  const db = new DatabaseSync(customPath);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      phone TEXT DEFAULT '',
      role TEXT NOT NULL CHECK(role IN ('student', 'parent')),
      password_hash TEXT NOT NULL,
      link_code TEXT UNIQUE,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS parent_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      parent_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      UNIQUE(parent_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      username TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS saved_routes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      route_id TEXT NOT NULL,
      route_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, route_id)
    );

    CREATE TABLE IF NOT EXISTS trips (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tracking_code TEXT NOT NULL UNIQUE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      traveler_name TEXT NOT NULL,
      from_name TEXT NOT NULL,
      to_name TEXT NOT NULL,
      route_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'completed', 'sos')),
      current_leg INTEGER NOT NULL DEFAULT 0,
      progress_pct REAL NOT NULL DEFAULT 0,
      current_lat REAL NOT NULL,
      current_lng REAL NOT NULL,
      last_checkpoint TEXT NOT NULL DEFAULT '',
      started_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      ended_at TEXT
    );

    CREATE TABLE IF NOT EXISTS trip_locations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      speed_kmh REAL DEFAULT 0,
      note TEXT DEFAULT '',
      recorded_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      trip_id INTEGER REFERENCES trips(id) ON DELETE SET NULL,
      provider TEXT NOT NULL,
      mode TEXT NOT NULL,
      from_name TEXT NOT NULL,
      to_name TEXT NOT NULL,
      fare INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'planned',
      reference_code TEXT NOT NULL UNIQUE,
      travel_date TEXT DEFAULT '',
      price_status TEXT NOT NULL DEFAULT 'Estimated',
      external_url TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS parent_notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      parent_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      trip_id INTEGER REFERENCES trips(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      message TEXT NOT NULL,
      read_at TEXT,
      created_at TEXT NOT NULL
    );
  `);

  migrateDb(db);
  seedDemoAccounts(db);
  dbInstance = db;
  return db;
}

function migrateDb(db) {
  const resetCols = db.prepare("PRAGMA table_info(password_resets)").all();
  if (!resetCols.some(col => col.name === "attempts")) {
    db.exec("ALTER TABLE password_resets ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;");
  }

  const tripCols = db.prepare("PRAGMA table_info(trips)").all().map(c => c.name);
  if (!tripCols.includes("tracking_consent")) {
    db.exec("ALTER TABLE trips ADD COLUMN tracking_consent INTEGER NOT NULL DEFAULT 1;");
  }
  if (!tripCols.includes("share_with_parents")) {
    db.exec("ALTER TABLE trips ADD COLUMN share_with_parents INTEGER NOT NULL DEFAULT 1;");
  }
  if (!tripCols.includes("location_source")) {
    db.exec("ALTER TABLE trips ADD COLUMN location_source TEXT NOT NULL DEFAULT 'start';");
  }
  if (!tripCols.includes("travel_date")) {
    db.exec("ALTER TABLE trips ADD COLUMN travel_date TEXT NOT NULL DEFAULT '';");
  }

  const locCols = db.prepare("PRAGMA table_info(trip_locations)").all().map(c => c.name);
  if (!locCols.includes("source")) {
    db.exec("ALTER TABLE trip_locations ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';");
  }

  const bookingCols = db.prepare("PRAGMA table_info(bookings)").all().map(c => c.name);
  if (!bookingCols.includes("travel_date")) {
    db.exec("ALTER TABLE bookings ADD COLUMN travel_date TEXT DEFAULT '';");
  }
  if (!bookingCols.includes("price_status")) {
    db.exec("ALTER TABLE bookings ADD COLUMN price_status TEXT NOT NULL DEFAULT 'Estimated';");
  }
  if (!bookingCols.includes("external_url")) {
    db.exec("ALTER TABLE bookings ADD COLUMN external_url TEXT DEFAULT '';");
  }
  if (!bookingCols.includes("notes")) {
    db.exec("ALTER TABLE bookings ADD COLUMN notes TEXT DEFAULT '';");
  }
  if (!bookingCols.includes("updated_at")) {
    db.exec("ALTER TABLE bookings ADD COLUMN updated_at TEXT DEFAULT '';");
  }
}

function seedDemoAccounts(db) {
  const existing = db.prepare("SELECT COUNT(*) AS count FROM users").get();
  if (existing.count > 0) return;

  const now = new Date().toISOString();
  const insertUser = db.prepare(`
    INSERT INTO users (username, full_name, phone, role, password_hash, link_code, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const studentRes = insertUser.run(
    "aarav",
    "Aarav Patidar",
    "+91-98260-11223",
    "student",
    hashPassword("student123"),
    "SFR-1024",
    now
  );

  const parentRes = insertUser.run(
    "parent_rajesh",
    "Rajesh Patidar",
    "+91-98260-44556",
    "parent",
    hashPassword("parent123"),
    null,
    now
  );

  db.prepare(`
    INSERT INTO parent_links (parent_id, student_id, created_at)
    VALUES (?, ?, ?)
  `).run(parentRes.lastInsertRowid, studentRes.lastInsertRowid, now);
}

export function getDb() {
  if (!dbInstance) {
    return initDb();
  }
  return dbInstance;
}
