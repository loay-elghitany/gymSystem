# نظام إدارة الجيمات — Multi-Tenant Gym SaaS

Arabic/English gym-management SaaS MVP built with Node.js, SQLite, and a responsive browser client. The UI switches language instantly, applies RTL/LTR direction, and supports persisted light/dark themes. Gym workflows derive tenant scope from the authenticated account.

## Architecture and tenant isolation

SQLite is the persistence layer. The global platform registry is `gyms`; gym-owned data is keyed by a required `gym_id`. API handlers derive the tenant from the authenticated user and include it in tenant-owned reads, writes, joins, and relationship checks. Client-supplied gym IDs are not used to authorize or scope gym data. Composite foreign keys prevent records from referencing users, plans, members, or exercises in another gym. Super-admin operations are the only cross-tenant workflows.

- `gyms`: platform status, subscription dates/cycle/price, member quota, and the static reception QR token.
- `users`, `members`: platform and gym users, role identities, trainer assignments.
- `plans`, `subscriptions`, `payments`: unlimited, fixed-session, and weekly attendance packages; memberships and revenue records.
- `checkins`, `checkin_attempts`, `staff_attendance`: member check-ins and tenant-scoped staff QR check-in/out logs.
- `exercises`, `exercise_alternatives`, `workout_templates`, `workout_plans`, `workout_exercises`, `workout_logs`: bilingual exercise library, reusable templates, personalized workouts, and completed-set history.
- `foods`, `nutrition_plans`, `nutrition_meals`, `nutrition_items`: bilingual food catalog, per-100-gram macro data, serving weights, meal plans, alternatives, and daily targets.
- `complaints`: member feedback and owner/reception follow-up.
- `store_products`, `store_sales`, `store_sale_items`: bilingual inventory, net sales after invoice discounts, staff buyers/sales attribution, payment methods, and immutable sale-time cost snapshots.
- `suppliers`, `supplier_purchases`, `supplier_payments`: supplier accounts with invoice allocations, account-wide payments, and debit/credit balances.
- `staff_compensation`, `leave_requests`, `payroll_adjustments`, `payroll_payments`: compensation profiles, reviewed leave history, monthly adjustments, and paid payroll records.
- `operating_expenses`, `subscription_freezes`: operating-cost ledger entries and freeze/resume history; payroll payments are also recorded as ledger expenses.

Authentication uses bearer tokens. Every protected route applies role checks; gym APIs scope data to the authenticated user's `gym_id`. The super admin can manage gyms and their subscription/quota settings but cannot use gym-scoped routes as a cross-tenant data browser.

## API overview

- Authentication: `POST /api/auth/login`, `GET /api/auth/me`
- Platform admin: `GET/POST /api/admin/gyms`, `PATCH /api/admin/gyms/:id`
- Dashboard and memberships: `GET /api/dashboard`, `GET/POST /api/plans`, `PATCH /api/plans/:id`, `GET/POST /api/members`, `PATCH /api/members/:id`, `POST /api/members/:id/subscriptions`, `GET /api/renewals`, `GET /api/members/:id/debts`, `POST /api/debts/:id/payments`
- Staff: `GET/POST /api/users`, `PATCH /api/users/:id`, `GET/POST /api/leaves`, owner review via `PATCH /api/leaves/:id`
- Store and POS: `GET/POST /api/store/products`, `PATCH /api/store/products/:id`, `GET/POST /api/store/sales`, trainer orders via `POST /api/store/orders`, and trainer lookup via `GET /api/store/trainers`
- Suppliers: `GET/POST /api/suppliers`, `PATCH /api/suppliers/:id`, `POST /api/suppliers/:id/payments`, `GET/POST /api/supplier-purchases`
- Payroll and expenses: `GET /api/payroll?month=YYYY-MM`, `POST /api/payroll/adjustments`, `POST /api/payroll/:staffId/pay`, `GET/POST /api/expenses`
- Subscription freeze: `POST /api/members/:id/freeze`, `POST /api/members/:id/unfreeze`
- Reception and attendance: `GET /api/reception/qr`, `POST /api/check-in`, `POST /api/reception/manual-check-in`, `POST /api/staff/attendance/scan`, `GET /api/staff/attendance`, `GET /api/checkins/recent`, member-only `GET /api/checkins/mine`, `GET /api/occupancy`
- Training: `GET /api/exercise-catalog?q=...`, `POST /api/exercises/import`, `GET/POST/PATCH /api/exercises`, `GET/POST /api/workout-templates`, `POST /api/workout-templates/:id/apply`, `GET/POST /api/members/:id/workouts`, `PATCH /api/workouts/:id`, `POST /api/workouts/:id/exercises/:exerciseId/log`
- Nutrition: `GET /api/foods/catalog?q=...`, `POST /api/foods/import`, `GET/POST /api/foods`, `GET/POST /api/members/:id/nutrition`, `PATCH /api/nutrition/:id`
- Complaints and reporting: `GET/POST /api/complaints`, `PATCH /api/complaints/:id`, `GET /api/reports/financial?from=YYYY-MM-DD&to=YYYY-MM-DD`

Role capabilities are enforced server-side. Super admins manage gym status, billing cycle, subscription fee/dates, and member quota in a tabbed platform workspace with quota/renewal alerts; its monthly-equivalent plan value is the sum of monthly fees plus annual fees divided by 12. Owners manage packages, members, staff roles and compensation, leave approvals, monthly payroll, operating expenses, supplier account settlements, the store, and date-filtered financial reports with net store revenue. Reception can onboard/renew/freeze members, manage inventory and POS discounts, attribute sales to trainers, view supplier balances, and record payments against supplier accounts. Trainers can manage assigned members' plans, use the gym store, submit leave requests, and scan the gym QR token to record their own check-in/out. Store checkout deducts stock atomically, rejects shortages, applies validated invoice-level discounts, and calculates trainer incentives from discounted net sales. Three gym-scoped starter workout templates are seeded idempotently for each trainer. Members get a compact occupancy/subscription/QR hero, workout/nutrition/support tabs, a camera dialog, persistent set-rest timer, and their own tenant-scoped attendance history.

## QR check-in and occupancy rules

Each gym has a persistent QR URL containing a high-entropy token. A logged-in member submits its token; the API verifies tenant match, active gym/member, an active and in-date membership, and available total-session or weekly allowance. A frozen subscription blocks check-ins until resumed; resuming extends its end date by the recorded freeze duration. Successful check-in runs in a database transaction, decrements session-based packages exactly once, records attendance, and creates a reception-feed approval containing membership details. Rejections are also recorded for reception visibility. A successful repeat scan within 30 minutes is rejected. Occupancy is the count of successful check-ins in the previous 90 minutes, scoped to the current gym; no scheduled cleanup task is required. Reception's manual check-in calls the same validation path and does not override limits.

## Exercise and nutrition catalogs

Each gym receives a tenant-owned bilingual starter catalog on database initialization or gym creation: structured exercises span chest, back, shoulders, biceps, triceps, legs, and core, and foods cover common regional/international staples. Exercise instructions and starter macros are curated locally; food values are stored per 100 g with serving-weight metadata and are starter references, not medical advice. Trainers can search/import USDA FoodData Central foods with `USDA_API_KEY` set; imported nutrient values are stored per 100 g, while the local seeded catalog remains available when the key is absent or USDA is offline. Without a key, external food lookup is disabled by design.

Trainers can search/import exercise text data from the public wger API; only results with explicit license metadata can be imported, and the source, license, author, and license link are retained and displayed for attribution. Imported descriptions, muscles, and equipment are stored within the current gym. Third-party exercise photos/GIFs are never imported or displayed. Every exercise uses the locally-authored `/assets/male-athlete.svg` illustration; exercise API writes force this vetted male-athlete visual, and the startup migration replaces existing external/custom image URLs. This deliberately avoids unverified media and ensures external dataset images cannot violate the male-only media rule. If USDA or wger is unavailable, the seeded local catalog remains usable.

Meal portions can be entered in grams or servings and the client previews calories/protein/carbs/fats per meal and per day. The server independently recalculates totals from the tenant-owned food catalog when saving and returning plans. Optional daily calorie and macro targets render progress indicators and alternative-food macro comparisons.

## Localization and UI

Unauthenticated visitors see a bilingual public landing page with feature and plan summaries; sign-in opens in a focused modal, while gym provisioning remains a platform-admin action. `public/locales.js` contains the Arabic/English UI message catalogs; the language toggle updates `lang` and `dir` (`ar`/`rtl`, `en`/`ltr`) and re-renders role views. Theme preference is stored in the browser. Seeded exercise and food labels include Arabic and English names; user-entered names remain as authored.

Member camera scanning uses the bundled `html5-qrcode` package with the rear-facing camera preference. Camera access requires browser permission and HTTPS outside localhost. The interface provides a manual QR URL/token fallback when the library/camera is unavailable or permission is denied.

## Run locally

Requires Node.js 22.5+ (uses built-in `node:sqlite`).

```powershell
npm install
npm start
```

Open `http://localhost:3000`. The first run seeds local demo accounts:

| Role | Username | Password |
|---|---|---|
| Super admin | `admin` | `Admin123!` |
| Gym owner | `owner` | `Owner123!` |
| Receptionist | `reception` | `Reception123!` |
| Trainer | `trainer` | `Trainer123!` |
| Member | `member` | `Member123!` |

These are local demonstration credentials only. Configure `TOKEN_SECRET`, `PUBLIC_URL`, and `PORT` before deployment. Production startup requires a strong secret (at least 32 bytes and 12 distinct characters) and an HTTPS `PUBLIC_URL`. Login, attendance, and receipt submission endpoints have per-process IP/account rate limits and return `429` with `Retry-After`; `GET /api/health` reports application/database availability without exposing internal details.

Production mode does not seed demonstration accounts. On an empty production database, set `BOOTSTRAP_ADMIN_USERNAME` and a `BOOTSTRAP_ADMIN_PASSWORD` of at least 12 characters; the initial platform administrator is created once. Set `PUBLIC_URL` to the public HTTPS origin so the reception QR points to the correct app URL. Set `USDA_API_KEY` to enable USDA search/import; local food seeds work without it.

### Render persistent storage and SQLite backups

Attach a Render Persistent Disk to the service (for example, mounted at `/var/data`) and set `DB_PATH=/var/data/gym.sqlite`. Keep `DB_PATH` on the mounted disk so deploys/restarts do not replace the live database. Back up with `npm run backup`; by default this writes a timestamped, integrity-checked snapshot to `BACKUP_DIR` or `backups/`. You can choose another directory with `npm run backup -- --dir /var/data/backups`. Schedule backups and copy them off the service/disk for disaster recovery; a backup on the same disk is not an independent backup.

To restore, stop the service, preserve the current database, copy the chosen snapshot to the configured `DB_PATH`, then verify it before restarting:

```powershell
node -e "const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync(process.env.DB_PATH); console.log(db.prepare('PRAGMA integrity_check').get()); db.close()"
```

The result must be `{ integrity_check: 'ok' }`. Restart the service and confirm `GET /api/health` returns `200` with `{"status":"ok","database":"ok"}`.

Run automated tests with `npm test`. Set `DB_PATH` to select a database file; tests use isolated temporary databases.
