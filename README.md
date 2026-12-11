# Safarnama — Rural & Student Smart Journey Planner

Full-stack web application built to help students and first-time travelers plan affordable, safe multi-modal trips between cities (like Indore) and rural hometowns/villages, with consent-based live Parent Tracking, travel history/calendar, and honest fare estimates.

## Requirements
- Node.js `>= 22.5.0` (tested on Node `v24.13.1`, uses built-in `node:sqlite` — **no `npm install` needed**).

## Quick Start (Local Development)
1. Open a terminal inside `SAFARNAMA-main/safarnama`.
2. (Optional) Copy `.env.example` to `.env` and add credentials:
   - `GOOGLE_MAPS_API_KEY`: Enables Google Places Autocomplete, Geocoding, and Directions APIs.
   - `RAPIDO_API_URL` / `RAPIDO_API_KEY`: Optional partner endpoint for provider-verified Rapido quotes.
   - `REDBUS_API_URL` / `REDBUS_API_KEY`: Optional partner endpoint for provider-verified redBus inventory.
   - `OTP_PROVIDER_URL` / `OTP_PROVIDER_API_KEY` or `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` / `TWILIO_FROM_NUMBER`: Optional SMS/OTP delivery for password reset.
   - *When partner keys are left blank, the backend uses OpenStreetMap Nominatim + OSRM real road routing + curated rural Madhya Pradesh hub index, clearly labels fares as **Estimated**, never invents seat counts or ticket confirmations, and provides external booking links.*
3. Start the server:
   ```bash
   npm start
   ```
   Or watch mode during development:
   ```bash
   npm run dev
   ```
4. Open [http://localhost:3000](http://localhost:3000) in your browser.

## Demo Accounts & Password Policy
- **Demo Student**: `aarav` / `student123` (Parent Link Code: `SFR-1024`)
- **Demo Parent**: `parent_rajesh` / `parent123` (linked to `aarav`)
- **New Accounts / Password Reset**: Require at least 8 characters including uppercase, lowercase, and a number (no common passwords or username substrings).

## Key Features
- **Multi-Modal Planner:** `Hostel/Origin → Local Transport → Origin Bus Stand → Intercity Bus → Destination Stand → Local Transport → Home` with segment-wise distance, travel time, waiting/transfer time, Cheapest/Fastest/Balanced sorting, and interactive segment swapping.
- **Origin GPS & Recommendations:** Search can request browser location with user permission or accept a typed place/coordinate; results rank the best two options and support Balanced, Cheapest, and Fastest preferences.
- **Bus schedules and fares:** The partner adapter sends source, destination, and travel date to `${REDBUS_API_URL}/trips`. It accepts a schedule only when the response has `scheduleConfirmed: true` and dated ISO `departureAt`/`arrivalAt` values. Fare and seats are trusted only when the respective `fareConfirmed: true` and `seatAvailabilityConfirmed: true` flags accompany valid values. First/last-mile totals remain estimates. There are no provider credentials in this repository; fallback mode is explicitly estimated and never reports seats as available.
- **Consent-Based Location & Parent Safety:** Real browser GPS (`watchPosition`), manual landmark/coordinate check-in, and clearly tagged `[SIMULATED]` demo steps (never shown as real GPS), plus a visible **Stop Tracking** button, parent sharing consent toggle, and persistent parent safety notifications (SOS, trip start, arrival).
- **Travel Calendar, Saved Routes & Planned Bookings:** Filter trips and bookings by date (`pages/history.html`), update dates, cancel or delete planned booking records, and open external provider booking links.

## Automated Tests
```bash
npm test
```
(Runs `node tests/api.test.js` against isolated temporary SQLite databases.)

## Production Deployment (HTTPS)
1. Set `NODE_ENV=production` in `.env` or your host environment.
2. Generate and set a strong `SESSION_SECRET` (at least 32 random characters).
3. Set `ALLOWED_ORIGINS` to your deployed frontend origin(s), e.g. `https://app.safarnama.in`.
4. Terminate TLS (HTTPS) at your reverse proxy (Nginx, Caddy, Cloudflare, Render, Railway) and set `TRUST_PROXY=true` (and `COOKIE_SECURE=true`) so session cookies carry `HttpOnly; SameSite=Lax; Secure`.
5. Back up `data/safarnama.db` (along with `-wal`/`-shm` or via SQLite online backup) before upgrades.

## AWS Terraform Deployment

The deployment files in `infra/terraform/` build a single EC2 app host behind an HTTPS Application Load Balancer. SQLite stays on a dedicated encrypted EBS volume, which keeps its WAL database on a local block volume; daily EBS backups are retained for 14 days. The app host has no inbound SSH rule and is administered through Systems Manager. This is a single-host deployment, so it does not provide application high availability. AWS resources (load balancer, EC2, EBS, backups, logs, and network traffic) can incur charges.

The Terraform setup requires Terraform 1.10 or newer, Docker, AWS CLI access, an ACM certificate in the chosen AWS region, a DNS hostname, and app secrets already stored in AWS Secrets Manager. The deployment requires an existing database snapshot so the live instance does not silently initialize a new account database. The S3 snapshot object must be private, use ordinary SSE-S3 encryption unless you separately grant KMS decrypt permission, and contain a consistent SQLite database created after stopping the local app or using SQLite's backup facility. Never upload the live `.db` while Safarnama is writing to it.

1. From `infra/terraform-state`, create the private, versioned Terraform state bucket:

   ```powershell
   terraform init
   terraform apply -var="aws_region=ap-south-1" -var="state_bucket_name=YOUR_GLOBALLY_UNIQUE_BUCKET_NAME"
   ```

2. Copy `infra/terraform/backend.s3.tfbackend.example` to `backend.s3.tfbackend`, set the bucket name and region, then run the app stack from `infra/terraform`:

   ```powershell
   Copy-Item backend.s3.tfbackend.example backend.s3.tfbackend
   Copy-Item terraform.tfvars.example terraform.tfvars
   terraform init -backend-config=backend.s3.tfbackend
   terraform validate
   ```

   Edit `terraform.tfvars` with the certificate ARN, allowed HTTPS origin, secret ARNs, and the private S3 URI plus exact object ARN for the existing SQLite snapshot. `SESSION_SECRET` must be a strong value stored in Secrets Manager; only its ARN goes in this file. Keep both local state-bootstrap state and Terraform plan files private.

3. Create the ECR repository once, build and push the immutable initial image tag, then apply the remaining infrastructure:

   ```powershell
   terraform apply -target=aws_ecr_repository.app
   $region = "ap-south-1"
   $repository = terraform output -raw ecr_repository_url
   $registry = ($repository -split "/")[0]
   aws ecr get-login-password --region $region | docker login --username AWS --password-stdin $registry
   docker build -t "${repository}:release-1" ..\..
   docker push "${repository}:release-1"
   terraform apply
   ```

   The one-time `-target` is only to create ECR before pushing the image. The full apply creates the HTTPS load balancer, app host, persistent disk, snapshot backup plan, logs, and recovery alarm. Point your hostname at the resulting `load_balancer_hostname` output.

4. For future releases, push a new immutable ECR tag and use Systems Manager to update `/etc/safarnama/release` on the instance, then restart `safarnama.service`. Do not replace the EBS data volume. Before changing the Terraform stack, review the plan for any database volume replacement; `prevent_destroy` blocks it by default.

The Terraform and Docker setup was added but could not be validated or applied in this workspace because Terraform, Docker, AWS credentials, an ACM certificate, and the required private database snapshot are not available here. No cloud resources were created. Provider credentials, DNS, and the production database import remain deployment inputs.

Provider integration is an authorized partner endpoint contract, not a bundled redBus credential or a direct consumer API. Configure only an endpoint and API key issued for your account. Provider errors fall back to estimated route options and a warning; they do not create confirmed bookings.
