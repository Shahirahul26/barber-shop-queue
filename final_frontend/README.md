# GroomNize Angular frontend

This app runs alongside the existing frontend and uses the existing FastAPI backend. The repo's deployment configuration still points at the existing frontend.

## Local development

Use Node.js 24.15 or newer. From this folder, install the locked dependencies and start Angular.

```sh
npm ci
npm start
```

Open http://localhost:4400 with FastAPI running on port 8000. See the repository's main README for backend setup. The development proxy forwards API and static asset requests to FastAPI. Run `npm run build` to produce `dist/groomnize/browser`. A standalone production host must send application routes to `index.html` and forward `/api` and `/static` to FastAPI.

## Implemented workflows

- Customers can sign up with email verification, set an MPIN, sign in, find shops, join queues, book available slots, and view or cancel active visits.
- Staff can sign in with their password or trusted-device MPIN. Password reset, required password changes, and MPIN setup use the existing authentication API.
- Owners and managers can manage the queue, review appointments, add services, and see the team. Receptionists and staff have operational views. Barbers see assigned work with the actions allowed by the backend.
- Shop owners can upload KYC and submit a registration for approval. Platform admins can review shop applications, approve or suspend shops, and toggle appointments.

The role guards control navigation and the bearer interceptor attaches the matching session only to marked API requests. FastAPI enforces permissions. No design credentials are needed by the browser.

## Design reference

The Tailwind theme uses the palette and fonts from the [Salon Queue Management UI Stitch project](https://stitch.withgoogle.com/projects/2903505659404371279). The home page uses the project’s desktop and mobile home layouts and their original images. Customer access, registration, marketplace, and owner queue screens informed the other component layouts. The Angular implementation uses reactive forms and live backend data in place of the design's placeholders.

## Replacement checklist

This is an initial migration. Compare against the existing frontend before switching deployment. Outstanding areas include marketing, help and media pages, Google and phone sign-in, live updates and notifications, customer history and ratings, advanced queue and appointment workflows, shop settings, team invites and editor workflows, analytics, package and offer management, and campaigns.
