# Safarnama — Rural & Student Smart Journey Planner

Full-stack web application built to help students and first-time travelers plan affordable, safe multi-modal trips between cities (like Indore) and rural hometowns/villages, with live Parent Tracking.

## Requirements
- Node.js `>= 22.5.0` (tested on Node `v24.2.0`, uses built-in `node:sqlite` — **no `npm install` needed**).

## Quick Start
1. Open a terminal inside the `safarnama` folder.
2. (Optional) Copy `.env.example` to `.env` and add your API keys:
   - `GOOGLE_MAPS_API_KEY`: Enables Google Places Autocomplete, Geocoding, and Directions APIs.
   - `RAPIDO_API_URL` / `RAPIDO_API_KEY`: Optional partner endpoint for live Rapido quotes.
   - `REDBUS_API_URL` / `REDBUS_API_KEY`: Optional partner endpoint for live redBus inventory.
   - *When keys are left blank, the backend automatically uses OpenStreetMap Nominatim + OSRM real road routing + curated rural Madhya Pradesh hub index + dynamic Rapido/redBus fare engines so everything works immediately out of the box.*
3. Start the server:
   ```bash
   node server.js
   ```
4. Open [http://localhost:3000](http://localhost:3000) in your browser.

## Demo Accounts
- **Student**: `aarav` / `student123` (Parent Link Code: `SFR-1024`)
- **Parent**: `parent_rajesh` / `parent123` (linked to `aarav`)
- Or click **Create Account** to register a new Student or Parent account.

## Run Automated Tests
```bash
node tests/api.test.js
```
