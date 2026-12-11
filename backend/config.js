import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, "..");

const WEAK_SESSION_SECRETS = new Set([
  "",
  "change-this-secret-in-production",
  "safarnama-dev-secret-key-2026",
  "secret",
  "dev-secret",
  "changeme"
]);

function loadEnvFile() {
  const envPath = path.join(ROOT_DIR, ".env");
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadEnvFile();

export function resolveSessionSecret(env = process.env) {
  const isProd = (env.NODE_ENV || "").trim().toLowerCase() === "production";
  const raw = (env.SESSION_SECRET || "").trim();
  const isWeak = WEAK_SESSION_SECRETS.has(raw.toLowerCase()) || raw.length < 32;

  if (isProd && isWeak) {
    throw new Error(
      "SESSION_SECRET must be set to a strong, non-default secret (at least 32 characters) in production."
    );
  }
  if (!raw || WEAK_SESSION_SECRETS.has(raw.toLowerCase())) {
    return crypto.randomBytes(32).toString("hex");
  }
  return raw;
}

export function parseAllowedOrigins(raw = process.env.ALLOWED_ORIGINS || "") {
  return String(raw)
    .split(",")
    .map(item => item.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

export function resolveCookieSecure(env = process.env) {
  const isProd = (env.NODE_ENV || "").trim().toLowerCase() === "production";
  const setting = (env.COOKIE_SECURE || "").trim().toLowerCase();
  if (isProd && setting === "false") {
    throw new Error("COOKIE_SECURE cannot be disabled in production.");
  }
  if (isProd || setting === "true") return true;
  if (setting === "false") return false;
  return false;
}

const nodeEnv = (process.env.NODE_ENV || "development").trim().toLowerCase();
const isProduction = nodeEnv === "production";

export const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv,
  isProduction,
  trustProxy: (process.env.TRUST_PROXY || "").trim().toLowerCase() === "true",
  allowedOrigins: parseAllowedOrigins(),
  cookieSecure: resolveCookieSecure(process.env),
  sessionSecret: resolveSessionSecret(),
  googleMapsApiKey: (process.env.GOOGLE_MAPS_API_KEY || "").trim(),
  rapidoApiUrl: (process.env.RAPIDO_API_URL || "").trim(),
  rapidoApiKey: (process.env.RAPIDO_API_KEY || "").trim(),
  redbusApiUrl: (process.env.REDBUS_API_URL || "").trim(),
  redbusApiKey: (process.env.REDBUS_API_KEY || "").trim(),
  otpProviderUrl: (process.env.OTP_PROVIDER_URL || "").trim(),
  otpProviderApiKey: (process.env.OTP_PROVIDER_API_KEY || "").trim(),
  twilioAccountSid: (process.env.TWILIO_ACCOUNT_SID || "").trim(),
  twilioAuthToken: (process.env.TWILIO_AUTH_TOKEN || "").trim(),
  twilioFromNumber: (process.env.TWILIO_FROM_NUMBER || "").trim(),
  dbPath: process.env.SAFARNAMA_DB_PATH || path.join(ROOT_DIR, "data", "safarnama.db")
};

export function getProviderStatus() {
  const otpConfigured = Boolean(
    (config.twilioAccountSid && config.twilioAuthToken && config.twilioFromNumber) ||
    (config.otpProviderUrl && config.otpProviderApiKey)
  );
  return {
    googleMaps: {
      configured: Boolean(config.googleMapsApiKey),
      mode: config.googleMapsApiKey ? "Google Maps Platform API" : "OpenStreetMap + OSRM + Rural Hub Index"
    },
    rapido: {
      configured: Boolean(config.rapidoApiUrl && config.rapidoApiKey),
      mode: config.rapidoApiUrl && config.rapidoApiKey ? "Rapido Partner API" : "Estimated Rapido Fare Engine (No Partner Key)"
    },
    redbus: {
      configured: Boolean(config.redbusApiUrl && config.redbusApiKey),
      mode: config.redbusApiUrl && config.redbusApiKey ? "redBus Partner API" : "Estimated Bus Fare & Corridor Schedule (No Partner Key)"
    },
    otp: {
      configured: otpConfigured,
      mode: otpConfigured ? "Configured External OTP Provider" : "Not Configured (Requires Twilio or OTP_PROVIDER_URL)"
    }
  };
}
