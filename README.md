# tika-web — TIKA Mobile Dog Grooming

A single, responsive React implementation of the TIKA mobile dog grooming site,
built from the Google Stitch exports in the parent folder (kept untouched as
visual references) and the design tokens in `../premium_canine_wellness/DESIGN.md`.

The app uses **Supabase** (Postgres + Auth) as its backend: real accounts,
service catalog, bookings, a customer area, a staff dashboard and admin tools.
Authorization is enforced in the database with Row Level Security.

- Architecture and security model: [`docs/supabase-architecture.md`](docs/supabase-architecture.md)
- Implementation, tests and setup: [`docs/supabase-implementation.md`](docs/supabase-implementation.md)
- Database migrations: [`supabase/migrations/`](supabase/migrations/)
- Tests: [`supabase/tests/README.md`](supabase/tests/README.md) (`npm run test:unit` for the frontend unit tests)
- Production release procedure: [`docs/production-release.md`](docs/production-release.md)

## Running it

Requires Node.js 18+ and npm.

```bash
cd tika-web
npm install
cp .env.example .env.local   # then fill in the project URL and PUBLISHABLE key
npm run dev      # http://localhost:5173/tika-web/
npm run build    # production build to dist/
npm run preview  # serve the production build locally
npm run test:unit  # frontend unit tests (no network)
```

Only the Supabase **publishable** key goes in `.env.local`. It is public by
design (it ships in the bundle); never put a secret / `service_role` key there.

## What's implemented

**Public site** — `/`, `/services`, `/how-it-works`, `/about`, `/faq`, responsive
from mobile to desktop. Services, prices and durations come from the database.

**Accounts** — sign up, sign in, sign out, password reset and email confirmation
with Supabase Auth (PKCE, compatible with `HashRouter` and GitHub Pages).

**Booking flow** — `/booking/service` → `/booking/pet-info` → `/booking/schedule`
→ `/booking/review` → `/booking/confirmation/:id`. Visitors can fill in every
step; confirming requires an account. Availability, price, booking ID and status
are decided by the database.

**Customer area** — `/account/bookings`, `/account/pets`, `/account/profile`:
bookings, rescheduling, address changes, cancellation, pets and contact data.

**Staff / admin** — `/staff` (assigned appointments, status workflow, internal
notes, history), `/admin/services` and `/admin/users` (admins only).

## Project structure

```
src/
├─ lib/             # supabase client, auth redirect handling, API modules, formatting, errors
├─ context/          # AuthContext, ServicesContext, BookingContext
├─ hooks/            # useSlotAvailability, useBookingRules, useActiveBookingLimit, useClock
├─ data/             # booking rules mirrored from the DB, staff list logic, UI option lists
├─ utils/            # validation.js
├─ components/
│  ├─ layout/         # TopNavBar, Footer, PublicLayout, BookingHeader, StaffTopBar, AccountLayout, AdminLayout, AuthCard
│  ├─ auth/           # RequireAuth
│  ├─ booking/        # StatusHistory, RescheduleForm, PriceAdjustments, ActiveLimitAlert
│  ├─ account/        # PetForm
│  ├─ staff/          # StaffNotes, AdminBookingControls
│  └─ ui/              # Button, ServiceCard, FormField, TimeSlotGroup, StatusBadge, Alert, …
└─ pages/
   ├─ public/  auth/  booking/  account/  staff/  admin/
```
