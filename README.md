# Rally · Campus badminton

One captain books the court. If the captain disappears, the first eligible player on standby gets a timed offer. The sports desk can explain every handoff.

[![Rally — Campus Badminton Demo Walkthrough](docs/rally-thumbnail.jpg)](https://www.youtube.com/watch?v=mMRWvsXALjI)

| Judge access | Status |
|---|---|
| Live app | [https://rally-campus.vercel.app](https://rally-campus.vercel.app) |
| Walkthrough | [Watch the 2:18 walkthrough on YouTube](https://www.youtube.com/watch?v=mMRWvsXALjI) · narrated demo with live concurrency race & automatic handoff |
| Project documentation | [The workflow, why it fails and how Rally works](docs/workflow.md) |
| Sample login | Tap **Demo login**, then choose a sample identity. No password or personal data required. |
| Team | Atharva Kanojia · Jaydeep Uday Gunji · Tutika Sandeep |

## Try the handoff

1. Use two separate browser profiles. Choose **Kavya Rao** and **Ishaan Sen**. **Noor Das** is a third student. **Meera Jain** is the desk admin. The other two fictional profiles populate the initial schedule.
2. Choose the same available court and time. Press **Book** together. Only one sees **Confirm**. On the other screen, choose **Join waitlist**.
3. Let the 45-second hold lapse. The next player receives a fresh hold after the worker runs. Confirm, reload and open **My bookings**.
4. Switch to Meera, find the booking and choose **Check in**. Use a sample reason such as “Captain present at desk”. Choose **Release**, enter “Players finished early” and inspect **Audit log** after reloading.
5. For a simpler path, share a slot, open the link as a guest and choose **Book → Noor Das → Confirm**. Guests need no account to check availability.

The demo is shared. Use another future slot if the first is occupied. A ban is reversible from the desk. A cooldown expires after 24 hours. Never enter real details in a reason or report.

## Why switch?

A WhatsApp message can recruit a fourth player. A signup receipt is a poor way to allocate the last half-hour. [Google documents simultaneous submissions exceeding a form limit](https://support.google.com/docs/answer/139706?hl=en). A lab overrun may reach one friend while the desk still sees the original roster. Rally leaves conversation where it is, gives everyone a public link, and puts the exclusive claim, expiry, queue position and check-in on one calendar. Start with one recreational block that a desk agrees to honour. Our demo uses fictional Kaveri Sports Hall sessions and makes no claim of campus adoption.

## Architecture and stack

```mermaid
flowchart LR
  Chat[WhatsApp or email] -->|shared slot URL| UI[React mobile PWA]
  UI -->|JSON and sealed cookie| API[Node API on Vercel]
  API -->|Zod validated commands| PG[(Supabase PostgreSQL)]
  API -->|college mode only| Auth[Supabase Auth]
  Cron[pg_cron] -->|tick every 5 seconds| PG
  PG -->|board and inbox through API| UI
  UI -->|optional 10 minute alarm| Calendar[Calendar file]
```

- The frontend uses React 19, Vite, TypeScript, CSS, native dialogs and Lucide. A web manifest and network-first navigation fallback support installation on HTTPS. Offline reservations are disabled.
- The four handlers use Node 24, Zod, iron-session and node-postgres. The role comes from PostgreSQL. There is no role parameter in an action.
- Supabase supplies PostgreSQL, the transaction pooler and Cron. [The SQL migration](db/001_schema.sql) holds the legal transitions, guards, indexes, command routine and deadline worker. The React client never receives database credentials.
- Read the [project documentation](docs/workflow.md), then follow [the request handler](api/action.ts) → [the state guard](server/state.ts) → `command` → `booking_guard` and `booking_record`.

## Run locally

Use Node 24, npm and an empty dedicated PostgreSQL database (16 or later recommended) with permission to create `btree_gist`. The database owner runs migration and local queries. Create database `rally` first. In PowerShell, from the directory containing this README, run the following.

```powershell
npm ci
Copy-Item .env.example .env
node -e "console.log(require('node:crypto').randomBytes(36).toString('hex'))"
```

Put the generated secret in `SESSION_PASSWORD`. Set `DATABASE_URL` to the local database URI and `TEST_DATABASE_URL` to a loopback PostgreSQL maintenance database where your role may create databases. The test creates and removes only its own random database. Keep `APP_ORIGIN=http://127.0.0.1:4317` and `DEMO_MODE=true`. Do not overwrite an existing configured `.env`. Never commit that file.

```powershell
npm run migrate
npm run seed
npm run build
npm start
```

Open [the local app](http://127.0.0.1:4317). This serves the production bundle and runs `tick()` every two seconds. Rebuild after frontend changes and restart after server changes. In another terminal run the tests.

```powershell
npm test
npm test -- 80
npm run verify -- http://127.0.0.1:4317
```

[The race suite](tests/race.ts) uses the real HTTP handlers, a disposable local DB and independent signed test sessions. It checks exactly one 200 and N−1 conflicts, a single SQL holder, request replay, FIFO promotion, four simultaneous ticks, one reminder, denied overrides, audit visibility and privacy. Choose 3–90 contenders to stay within the test IP budget. [SQL fixtures](db/checks.sql) run inside rollback and use valid past-deadline test rows. No test endpoint ships in production.

## Deploy on the free tier

Use a **new isolated demo database**. Keep accounts and inventory fictional. Use a qualifying [personal Vercel Hobby project](https://vercel.com/legal/terms) and [Supabase Free](https://supabase.com/pricing). No developer laptop is needed to keep a hosted deployment running.

| Variable | Where | Value |
|---|---|---|
| `DATABASE_URL` | Vercel and trusted release shell | Supabase Connect → shared transaction pooler, port 6543. Encode special password characters. Use only a trusted server connection |
| `MIGRATION_DATABASE_URL` | Trusted release shell only | Same database, direct or session pooler on port 5432 |
| `DATABASE_CA` | Optional, server and release shell | PEM certificate if the provider chain requires an additional CA. Use literal `\n` for line breaks. TLS verification stays enabled remotely |
| `SESSION_PASSWORD` | Vercel | A new random secret of at least 32 characters, different from the local sample |
| `APP_ORIGIN` | Vercel | Exact HTTPS production origin, no trailing slash. Other origins fail CSRF checks |
| `DEMO_MODE` | Vercel and release shell | Literal `true` for the fictional deployment |
| `TEST_DATABASE_URL` | Local tests only | Never set this on Vercel |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `COLLEGE_DOMAIN` | Separate college installation only | Leave unset for the demo |

1. Create a **new public GitHub repository after the problem statement release**. Push this repository's history from its own root. Check your team's GitHub identities and review every commit. Keep private planning files, local databases and secrets outside the repo.
2. Create a Supabase project in a nearby region. Enable **Cron** under integrations. Copy both URIs from [Connect](https://supabase.com/docs/guides/database/connecting-to-postgres). In a trusted release shell set the release variables above and confirm both hosts refer to the same fresh demo project. Keep these settings separate from the local development environment.
3. Run `npm ci`, `npm run build` and `npm run release:demo` **before** promoting the first deployment. Repeat the release step for later schema deployments. It runs the migration, seed and hosted schedule in order. The migration ledger, advisory lock, idempotent seed and named cron jobs enable retries. Future schema changes need a new versioned migration registered in the runner. Keep release credentials out of preview builds.
4. Import the repository as a Vite project. Use its root, Node 24, build `npm run build` and output `dist`. [vercel.json](vercel.json) selects Mumbai and response headers. Set the production variables above. If Vercel assigns a different hostname, correct `APP_ORIGIN` and redeploy. Check that production access is public and that no protection login blocks judges.
5. Visit `/api/health`. Expect HTTP 200 and `{"ok":true,"mode":"demo"}`. Run `npm run verify -- https://YOUR-PRODUCTION-HOST`. The verifier rejects redirects, checks the public board omits user data, then signs into each sample role without changing bookings. It cannot prove timer liveness. Inspect [Supabase Cron](https://supabase.com/docs/guides/cron/quickstart) and let one real hold lapse on production.
6. Replace the pending links above with the working app URL and accessible video. Retest both from an incognito phone. Free Supabase projects can pause after a week of inactivity. Restore well before judging, verify the latest job run, and test a cold page load. Vercel Hobby cron is daily, so minute-sensitive work runs inside PostgreSQL. Check DB size and job history periodically.

```sql
-- Supabase SQL editor, after db/cron.sql
select j.jobname, r.status, r.start_time, r.end_time
from cron.job j join cron.job_run_details r on r.jobid = j.jobid
where j.jobname = 'rally-deadlines'
order by r.start_time desc limit 5;
```

### Optional college sign-in

Use another project with `DEMO_MODE=false`. Run migration and schedule without seed. Set the three auth values above. Use the exact email domain without @. Enable email confirmation, limit provider signups, set the Site URL to the HTTPS origin, allow that redirect, and configure **both** signup and magic-link email templates with the link below. [Supabase token verification](https://supabase.com/docs/guides/auth/auth-email-passwordless) consumes the hash server-side. The fragment keeps the token out of HTTP access logs. A student ID and pseudonym are created after verified domain matching. Only a trusted operator may provision a desk role. The built-in [test mailer](https://supabase.com/docs/guides/auth/auth-smtp) cannot deliver general campus email. Configure approved SMTP before a consent-based pilot.

```html
<a href="{{ .SiteURL }}/#token_hash={{ .TokenHash }}">Sign in to Rally</a>
```

Publish staffed slots by inserting court, start and end into `slots`. Have the designated desk operator complete sign-in once, verify identity independently and grant only that UUID the admin role in the database. Use institutional consent and onboarding procedures before any real deployment. Never add real students to the competition demo.

## Database and failure behaviour

| Table or constraint | Invariant |
|---|---|
| `users`, `slots`, `bookings` | A slot is one court and half-open time range. A booking is an attempt. GiST excludes overlapping court sessions and overlapping active player commitments, including queues |
| `one_holder`, `one_place` | One holder per slot and one live place per captain per slot. The API locks the slot before deciding, including when no booking yet exists |
| `transitions` | Same legal edges govern the server and trigger. Students can only modify their own live attempts. Desk actions check role, expected holder and reason |
| `idempotency_keys` | Successful writes and receipts commit together. A key reused with different content is rejected |
| `notifications`, `audit_log` | One inbox row per booking and kind. Actor, before, after, reason and timestamp persist for each change. Audit updates and deletes are blocked |
| `reports`, `rate_limits` | Three distinct open reports hide a slot until reviewed. SQL counters rate-limit requests per user and IP |
| `demo_calendar` | Only seeded demo databases auto-create rolling hourly sessions. The expiry job locks up to 100 due slots with SKIP LOCKED. Within a slot promotion follows FIFO |

- Unconfirmed offers expire at 45 seconds without penalty. A confirmed booking needs check-in by five minutes after the later of start or confirmation, capped at closing. Every second missed arrival causes a 24-hour cooldown. Trust is a simple desk indicator, max(0, 100 − 20 × strikes).
- Missing confirmations, cancellation and desk release offer the court to the next eligible player. Check-in closes the queue. The demo allows early desk check-in for rehearsal. A non-demo calendar permits it only from five minutes before start.
- All writes use the database clock. The board displays IST. Students can use the inbox, save a ten-minute calendar alarm for future sessions or manually share a public URL by email or WhatsApp. A network interruption can be retried with the original action key.
- [Recovery metrics](db/evidence.sql) distinguish vacated slots, replacement confirmations and actual desk check-ins. Run on a bounded pilot dataset with known closures excluded. Demo data provides no evidence of adoption.

## Known limits and trade-offs

This is a scoped competition implementation. Public demo accounts share authority and history. Only fake data belongs here. The sample desk can ban users, reverse bans and release claims, including other judges’ sample bookings. A ban blocks new commands while current reservations require review. A database owner is trusted. A production rollout needs scoped DB roles, independent audit retention, consent and an appeals process.

A desk must honour the roster. No one can guarantee an absent group will be replaced. A 45-second window suits a live demonstration and nearby standby players. An unattended phone can miss the offer. Automatic outbound email and Web Push delivery are absent. Calendar exports do not resynchronise on cancellation. The schedule is capped at 120 rows, desk profiles at 100 and recent events at 40. A campus rollout needs pagination, better congestion controls, a retention policy and per-desk onboarding. Three-second signed-in polling and shared IP limits trade simplicity for scale.

## Team

- **Atharva Kanojia**
- **Jaydeep Uday Gunji**
- **Tutika Sandeep**

## Credits

Original application and court graphics. No imported app template. The implementation uses [React and React DOM](https://react.dev/), [Vite](https://vite.dev/), [TypeScript](https://www.typescriptlang.org/), [Node.js](https://nodejs.org/), [Lucide](https://lucide.dev/), [node-postgres](https://node-postgres.com/), [Zod](https://zod.dev/), [iron-session](https://github.com/vvo/iron-session), [Supabase JS](https://github.com/supabase/supabase-js), [PostgreSQL](https://www.postgresql.org/) with btree_gist, [pg_cron](https://github.com/citusdata/pg_cron), [tsx](https://tsx.is/), [sirv](https://github.com/lukeed/sirv) and [DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped). The lockfile records package versions. Local validation and recording used embedded-postgres, Playwright, Chrome and FFmpeg. The walkthrough has original captions, fictional data and a procedural non-AI soundtrack/SFX.

## AI tools used

OpenAI Codex with ChatGPT agents assisted with initial research, product selection, SQL design, TypeScript implementation, UI graphics, tests, debugging, documentation and scripted screen capture. Google Antigravity assisted with Supabase and Vercel deployment, hourly IST slot alignment, desk slot blocking, daily booking caps, verification and video animation/audio polish. No model makes booking or moderation decisions. All team members reviewed the code and architecture before submission.
