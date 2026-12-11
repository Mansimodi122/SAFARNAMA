import crypto from "node:crypto";
import { generateLinkCode, getDb, hashPassword, verifyPassword } from "./db.js";

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const COMMON_WEAK_PASSWORDS = new Set([
  "password",
  "password1",
  "password123",
  "12345678",
  "123456789",
  "1234567890",
  "qwerty123",
  "student123",
  "parent123",
  "safarnama123",
  "admin123",
  "welcome1",
  "letmein1",
  "pass1234",
  "abc12345"
]);

export function hashToken(token) {
  return crypto.createHash("sha256").update(String(token || "")).digest("hex");
}

export function validatePasswordStrength(password, username = "") {
  if (typeof password !== "string" || !password || !password.trim()) {
    throw Object.assign(new Error("Password is required."), { statusCode: 400 });
  }
  if (/[\x00-\x1f\x7f]/.test(password)) {
    throw Object.assign(new Error("Password contains invalid control characters."), { statusCode: 400 });
  }
  if (password.length < 8) {
    throw Object.assign(
      new Error("Password must be at least 8 characters and include uppercase, lowercase, and a number."),
      { statusCode: 400 }
    );
  }
  if (password.length > 128) {
    throw Object.assign(new Error("Password must not exceed 128 characters."), { statusCode: 400 });
  }
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    throw Object.assign(
      new Error("Password must include at least one uppercase letter, one lowercase letter, and one number."),
      { statusCode: 400 }
    );
  }
  const cleanUser = String(username || "").trim().toLowerCase();
  if (cleanUser.length >= 3 && password.toLowerCase().includes(cleanUser)) {
    throw Object.assign(new Error("Password must not contain your username."), { statusCode: 400 });
  }
  if (COMMON_WEAK_PASSWORDS.has(password.toLowerCase())) {
    throw Object.assign(new Error("Password is too common. Please choose a stronger password."), { statusCode: 400 });
  }
}

export function revokeUserSessions(userId) {
  const db = getDb();
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
}

export function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    phone: row.phone || "",
    role: row.role,
    linkCode: row.link_code || null,
    createdAt: row.created_at
  };
}

export function createSession(userId) {
  const db = getDb();
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  db.prepare(`
    INSERT INTO sessions (token, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(tokenHash, userId, expiresAt, now.toISOString());
  return { token, expiresAt };
}

export function extractToken(req) {
  const authHeader = req.headers.authorization || "";
  if (authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }
  const cookieHeader = req.headers.cookie || "";
  for (const part of cookieHeader.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === "safarnama_token") {
      try {
        return decodeURIComponent(rest.join("="));
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function getAuthUser(req) {
  const token = extractToken(req);
  if (!token) return null;
  const db = getDb();
  const tokenHash = hashToken(token);
  const row = db.prepare(`
    SELECT u.*, s.expires_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token = ?
  `).get(tokenHash);

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare("DELETE FROM sessions WHERE token = ?").run(tokenHash);
    return null;
  }
  return { user: sanitizeUser(row), token, tokenHash };
}

export function getUserRelations(user) {
  const db = getDb();
  if (!user) return { linkedStudents: [], linkedParents: [] };

  if (user.role === "parent") {
    const students = db.prepare(`
      SELECT u.id, u.username, u.full_name, u.phone, u.link_code
      FROM parent_links pl
      JOIN users u ON u.id = pl.student_id
      WHERE pl.parent_id = ?
      ORDER BY pl.created_at DESC
    `).all(user.id);
    return {
      linkedStudents: students.map(s => ({
        id: s.id,
        username: s.username,
        fullName: s.full_name,
        phone: s.phone,
        linkCode: s.link_code
      })),
      linkedParents: []
    };
  }

  const parents = db.prepare(`
    SELECT u.id, u.username, u.full_name, u.phone
    FROM parent_links pl
    JOIN users u ON u.id = pl.parent_id
    WHERE pl.student_id = ?
    ORDER BY pl.created_at DESC
  `).all(user.id);

  return {
    linkedStudents: [],
    linkedParents: parents.map(p => ({
      id: p.id,
      username: p.username,
      fullName: p.full_name,
      phone: p.phone
    }))
  };
}

export function registerUser({ username, password, fullName, phone = "", role = "student", studentLinkCode = "" }) {
  const db = getDb();
  const cleanUsername = String(username || "").trim().toLowerCase();
  const cleanRole = role === "parent" ? "parent" : "student";
  const cleanName = String(fullName || username || "").trim();

  if (!cleanUsername || cleanUsername.length < 3 || !/^[a-z0-9_.-]{3,32}$/.test(cleanUsername)) {
    throw Object.assign(
      new Error("Username must be 3-32 characters (letters, numbers, _, ., or -)."),
      { statusCode: 400 }
    );
  }
  validatePasswordStrength(password, cleanUsername);

  const exists = db.prepare("SELECT id FROM users WHERE username = ?").get(cleanUsername);
  if (exists) {
    throw Object.assign(new Error("Username is already taken. Try logging in or pick another."), { statusCode: 409 });
  }

  const now = new Date().toISOString();
  let linkCode = cleanRole === "student" ? generateLinkCode() : null;
  while (linkCode && db.prepare("SELECT id FROM users WHERE link_code = ?").get(linkCode)) {
    linkCode = generateLinkCode();
  }

  const result = db.prepare(`
    INSERT INTO users (username, full_name, phone, role, password_hash, link_code, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(cleanUsername, cleanName, String(phone || "").trim(), cleanRole, hashPassword(password), linkCode, now);

  const userRow = db.prepare("SELECT * FROM users WHERE id = ?").get(result.lastInsertRowid);
  const user = sanitizeUser(userRow);

  if (cleanRole === "parent" && studentLinkCode) {
    linkParentToStudent(user.id, studentLinkCode);
  }

  const session = createSession(user.id);
  return { user, token: session.token, relations: getUserRelations(user) };
}

export function loginUser({ username, password }) {
  const db = getDb();
  const cleanUsername = String(username || "").trim().toLowerCase();
  if (!cleanUsername || typeof password !== "string" || !password || password.length > 256) {
    throw Object.assign(new Error("Please enter both username and password."), { statusCode: 400 });
  }

  const userRow = db.prepare("SELECT * FROM users WHERE username = ?").get(cleanUsername);
  if (!userRow || !verifyPassword(password, userRow.password_hash)) {
    throw Object.assign(new Error("Invalid username or password."), { statusCode: 401 });
  }

  const user = sanitizeUser(userRow);
  const session = createSession(user.id);
  return { user, token: session.token, relations: getUserRelations(user) };
}

export function linkParentToStudent(parentId, identifier) {
  const db = getDb();
  const needle = String(identifier || "").trim();
  if (!needle) {
    throw Object.assign(new Error("Enter a student Link Code (e.g. SFR-1024) or username."), { statusCode: 400 });
  }

  const student = db.prepare(`
    SELECT id, username, full_name, phone, link_code
    FROM users
    WHERE role = 'student' AND (UPPER(link_code) = UPPER(?) OR LOWER(username) = LOWER(?))
  `).get(needle, needle);

  if (!student) {
    throw Object.assign(new Error(`No student account found for "${needle}".`), { statusCode: 404 });
  }

  db.prepare(`
    INSERT OR IGNORE INTO parent_links (parent_id, student_id, created_at)
    VALUES (?, ?, ?)
  `).run(parentId, student.id, new Date().toISOString());

  return {
    id: student.id,
    username: student.username,
    fullName: student.full_name,
    phone: student.phone,
    linkCode: student.link_code
  };
}
