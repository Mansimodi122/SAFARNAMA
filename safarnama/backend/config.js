import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, "..");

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

export const config = {
  port: Number(process.env.PORT || 3000),
  sessionSecret: process.env.SESSION_SECRET || "safarnama-dev-secret-key-2026",
  googleMapsApiKey: (process.env.GOOGLE_MAPS_API_KEY || "").trim(),
  rapidoApiUrl: (process.env.RAPIDO_API_URL || "").trim(),
  rapidoApiKey: (process.env.RAPIDO_API_KEY || "").trim(),
  redbusApiUrl: (process.env.REDBUS_API_URL || "").trim(),
  redbusApiKey: (process.env.REDBUS_API_KEY || "").trim(),
  dbPath: process.env.SAFARNAMA_DB_PATH || path.join(ROOT_DIR, "data", "safarnama.db")
};

export function getProviderStatus() {
  return {
    googleMaps: {
      configured: Boolean(config.googleMapsApiKey),
      mode: config.googleMapsApiKey ? "Google Maps Platform API" : "OpenStreetMap + OSRM + Rural Hub Index"
    },
    rapido: {
      configured: Boolean(config.rapidoApiUrl && config.rapidoApiKey),
      mode: config.rapidoApiUrl && config.rapidoApiKey ? "Rapido Partner API" : "Dynamic Rapido Rural/First-Mile Fare Engine"
    },
    redbus: {
      configured: Boolean(config.redbusApiUrl && config.redbusApiKey),
      mode: config.redbusApiUrl && config.redbusApiKey ? "redBus Partner API" : "Dynamic Rural & Intercity Bus Schedule Engine"
    }
  };
}
