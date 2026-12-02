# GroomNize – Barber Queue PWA

GroomNize is a zero-cost-first MVP for managing barber-shop queues. Customers open
the PWA from a shop QR code, inspect the live queue, join it, and track their
position. Staff use a protected dashboard to add walk-ins and advance the queue.

## Stack

- **Backend:** FastAPI, SQLAlchemy and SQLite locally
- **Production database:** PostgreSQL on Supabase's free tier
- **Frontend:** Angular 22.3 PWA with a FastAPI fallback for Python-only development
- **Live updates:** FastAPI WebSockets
- **Deployment:** Render/Koyeb-compatible FastAPI service or another free container
- **Notifications:** standards-based Web Push with VAPID

SQLite makes the first phase run without a cloud account. Set `DATABASE_URL` to a
PostgreSQL URL when deploying; no application code needs to change.

The current local configuration uses PostgreSQL database `barber` on
`localhost:5432`, user `postgres`. The application reads the ignored `.env`
file automatically; `.env.example` is only a safe template.

## Complete Local Setup (Backend + Angular Frontend)

### Prerequisites

- **Python:** 3.10 – 3.14
- **Node.js:** `v22.22.3+` or `v24.15.0+` (required by Angular CLI 22.3; if your system has Node 20, use the `npx node@24.15.0` commands shown below)
- **Package manager:** `npm` (included with Node.js) or `pnpm`

### 1. Backend setup (FastAPI)

From the project root:

```powershell
python -m venv virtual
.\virtual\Scripts\Activate.ps1
pip install -r requirements.txt
```

Copy `.env.example` to `.env` if you don't already have a `.env` file and configure `DATABASE_URL` (or leave SQLite for local testing) and SMTP settings.

### 2. Angular frontend setup

FastAPI automatically checks for the compiled Angular bundle at `frontend/dist/groomnize/browser/index.html`.
If that folder does not exist, FastAPI falls back to the legacy HTML/JS files in `app/static/`.

To build Angular so `http://127.0.0.1:8000` serves the **Angular app**:

```powershell
cd frontend
npm install
npm run build
cd ..
```

> **If your system Node.js is older than v22.22.3 (e.g., Node v20.x):**
> ```powershell
> cd frontend
> npm install
> npx --yes node@24.15.0 ./node_modules/@angular/cli/bin/ng.js build
> cd ..
> ```

### 3. Run the entire project

#### Option A: Single server (FastAPI serves Angular on port 8000)

After running `npm run build` in `frontend/`:

```powershell
.\virtual\Scripts\Activate.ps1
uvicorn app.main:app --reload
```

Open <http://127.0.0.1:8000>. FastAPI serves the compiled Angular application at `/`, `/customer`, `/staff`, `/admin`, `/demo`, `/visiting-card`, and `/presentation`.

#### Option B: Separate Angular live-reload dev server (port 4300 + port 8000)

Terminal 1 (Backend API):
```powershell
.\virtual\Scripts\Activate.ps1
uvicorn app.main:app --reload --port 8000
```

Terminal 2 (Angular dev server):
```powershell
cd frontend
npm start
# Or if system Node is v20.x:
# npx --yes node@24.15.0 ./node_modules/@angular/cli/bin/ng.js serve
```

Open <http://localhost:4300> (not `:8000`) to use the live-reloading Angular dev server. `proxy.conf.json` automatically proxies `/api/**`, `/static/**`, `/ws/**`, `/manifest.webmanifest`, `/sw.js`, and PDF routes to FastAPI on `127.0.0.1:8000`.

### Default development credentials & LAN QR testing

- **Platform Admin / Demo Shop:** `owner@example.com` / `ChangeMe123!` (production startup rejects this default password).
- **Phone QR testing on local Wi-Fi:** Start Uvicorn with `--host 0.0.0.0`, open `http://<YOUR_LAN_IP>:8000/staff` (or `:4300`), and scan the generated QR code from the Shop Details tab.

## Test

```powershell
pytest
```

## Phase plan

### Phase 1 – one-shop pilot (implemented)

- One shop and one active queue
- Customer joins using name and service
- Live position and estimated wait
- Staff adds walk-ins, starts, completes, skips or cancels entries
- Installable PWA shell and printable shop QR URL
- SQLite locally, PostgreSQL-ready data layer

### Phase 2 – reliable shop operation (implemented)

- JWT staff authentication with Argon2 password hashing
- Multiple barbers, assignment and barber-aware wait estimates
- Opening hours and queue pause/resume controls
- WebSocket customer/staff updates
- Web Push plus in-page two-ahead and next alerts
- PostgreSQL support and Alembic migrations
- Docker, health checks and production secret validation

See docs/DEPLOYMENT.md for the complete Supabase and Render deployment flow.

### Phase 3 – multi-shop marketplace

- Shop registeion and owner approval
- Nearby-shop search using latitude/longitude
- Appointment slots alongside walk-ins
- Supabase PostgreSQL and object storage
- Notification delivery logs and optional FCM integration
- Analytics and audit logs

### Phase 4 – production and business features

- Payment integration if required
- Plans for shop owners
- Monitoring, backups and rate limiting
- Privacy policy, data deletion and consent management
- Optional native application only after the PWA is validated

## Project map

```text
app/
  main.py          FastAPI routes and application startup
  database.py      SQLAlchemy engine and session lifecycle
  models.py        Database tables
  schemas.py       Request/response validation
  queue_service.py Queue ordering and waiting-time rules
  security.py      Argon2 passwords and JWT authentication
  realtime.py      WebSocket connection manager
  notifications.py Web Push milestone delivery
  static/           PWA HTML, CSS, JavaScript and manifest
frontend/          Angular workspace and route components
tests/
  test_queue.py     Queue API behaviour
docs/
  ARCHITECTURE.md   Detailed frontend/backend explanation
  DEPLOYMENT.md     Supabase and Render deployment runbook
```

