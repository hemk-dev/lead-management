# Lead Manager

Send bulk cold emails to leads, with automatic follow-ups that go only to leads who haven't replied.

- **Leads**: add one at a time or import a CSV. Extra columns become template variables. Tags, notes, and a status per lead: Active, Replied, Interested, Not interested, Disqualified, Bounced, Unsubscribed.
- **Templates**: reusable emails with `{{firstName}}`, `{{company}}`, `{{anyCsvColumn}}` and fallbacks such as `{{firstName|there}}`. Live preview and test send.
- **Campaigns**: a first email plus any number of follow-ups ("day 3", "day 7", counted from the first email). Follow-ups can go as a `Re:` reply in the same thread. Add leads by tag or count (e.g. 100), then start, pause or resume.
- **Reply detection**: the app polls your inbox over IMAP. A reply sets the lead to *Replied* and stops its follow-ups. Bounces set it to *Bounced*. Out-of-office replies are recorded but don't stop follow-ups. You can also change any status by hand, alone or in bulk.
- **Rule**: follow-ups go only to leads whose status is **Active**.
- **Throttling**: a daily send limit, a delay between emails, an optional sending window (hours), and automatic retry with a cap.
- **Login**: one shared username and password from `.env` (optional).

## Setup

```bash
npm install
cp .env.example .env          # then fill in DATABASE_URL, SMTP_*, IMAP_*, ADMIN_*
npx prisma migrate deploy     # creates the tables
npm run build && npm start    # or: npm run dev
```

Gmail and Google Workspace: turn on 2-step verification, create an **App Password**, and use it for `SMTP_PASS` (IMAP reuses the SMTP login unless you set `IMAP_USER` and `IMAP_PASS`).

In production the login cookie only works over HTTPS. If you serve the app over plain http, set `COOKIE_SECURE=false`.

After changing `.env`, restart the server. The **Settings** page shows the active configuration and has buttons to test SMTP, check replies now, and send due emails now.

## How sending works

The app runs background sending in one of two modes, chosen automatically. Force one with `SCHEDULER_MODE`.

- **Interval** (your own server or a VPS) is the default outside Vercel. It is described in this section.
- **Queue** (Vercel / serverless) is the default on Vercel. See [Deploying to Vercel](#deploying-to-vercel-hobby-plan--neon) below.

In interval mode, a background scheduler starts with the server (`instrumentation.ts`) and runs two independent loops:

1. **Replies**: every `IMAP_POLL_MINUTES` it checks the inbox for replies and bounces. This keeps running during long send batches.
2. **Sending**: every `SCHEDULER_INTERVAL_SECONDS` it sends due emails for **running** campaigns, one at a time and `SEND_DELAY_SECONDS` apart, within the sending window, until `DAILY_SEND_LIMIT` is reached. Emails left over go out the next day. Each lead's status is checked again right before its email is sent.

If sending fails:

- **The SMTP server has a problem** (connection, login, rate limit or other temporary errors): sending pauses for 5 minutes and retries. No lead is penalised, and the error shows on the dashboard.
- **The recipient's server rejects the mailbox** (5xx on RCPT): the lead is marked *Bounced* immediately.
- **Other per-recipient errors**: retried every 30 minutes, up to `SEND_MAX_FAILURES` times.
- **The server crashes in the middle of a send**: that email is put back in the queue after 15 minutes. If the crash came after the email was already handed to SMTP, the lead may receive it twice. This is rare.

Each lead in a campaign remembers when its first email went out, so follow-up *N* is sent on `first email + dayOffset days`. If you edit a campaign's sequence, pending emails are rescheduled. Changing a lead back to *Active* resumes sequences that were stopped only because of its status.

In interval mode, run the app as a single long-running process (e.g. `pm2 start npm --name leads -- start`). Only one sender runs at a time, even across several instances, because it holds a lock in the database. Each send is also claimed first, so two instances never send the same email.

## Tests

```bash
npm test
```

The tests run the real app code against a throwaway local Postgres (started with `prisma dev`), a fake SMTP server and a fake IMAP inbox. No real emails are sent and your `DATABASE_URL` is never touched. To use another disposable database, set `TEST_DATABASE_URL` (it is wiped on every run).

They cover:
- templates: create, edit, duplicate, delete and test send
- leads: add and CSV import
- a full campaign: first email, follow-ups on days 3 and 7 threaded as replies, a disqualified lead skipped, then completion
- safeguards: pause and resume, daily limit, bounces, SMTP outage and back-off, worker hand-off, no double sends, crash recovery
- the daily cron: replies, out-of-office, bounces, manual statuses kept, follow-ups only to active leads, and secret protection

## Deploying to Vercel (Hobby plan) + Neon

On Vercel there is no always-running server, so the app runs in **queue mode** without any outside services:

- **The queue is the database.** Every lead in a campaign has a "next send time".
- **The worker** (`/api/queue/process`) sends emails for about 4 minutes (`WORKER_BUDGET_SECONDS`, kept under Hobby's 5-minute function limit). If emails are still due, it calls itself again, and so on until the queue is empty. With `SEND_DELAY_SECONDS=30`, each run sends about 8 emails, so 100 emails take about an hour.
- **When the worker starts:**
  - immediately when you **start/resume a campaign**, **add leads to a running campaign**, save a running campaign, or click **Send due emails now**;
  - **once a day** from Vercel Cron (`/api/cron/daily`, set in `vercel.json`). This run **checks replies first**, then sends **every follow-up due that day**. Hobby crons run at most once per day and may fire anywhere within the scheduled hour.
- **The daily limit** is counted in the database. Emails left over when the limit is reached go out with the next day's cron run.
- **If a run is cut off**, nothing is lost: the queue stays in the database, and the next trigger continues where it stopped.

**Follow-up timing on Hobby.** Follow-ups go out at the daily cron time on the day they're due. Example: if the first email went out on Monday afternoon, the "day 3" follow-up goes out on Thursday at the cron time. Replies are detected at that same daily run, just before follow-ups are sent. You can also click **Settings → Check replies now** at any time.

### Steps

1. **Neon**: create a database. Copy the **pooled** connection string (host contains `-pooler`) and the **direct** one.
2. **Create the tables** from your computer:
   ```bash
   DIRECT_URL="<neon direct url>" npx prisma migrate deploy
   ```
3. **Vercel**: import the Git repository and add these environment variables:

   | Variable | Value |
   | --- | --- |
   | `DATABASE_URL` | Neon **pooled** URL |
   | `CRON_SECRET` | a long random string (e.g. `openssl rand -hex 32`) |
   | `TIMEZONE` | your IANA zone, e.g. `Asia/Kolkata` (Vercel runs in UTC) |
   | `SMTP_*`, `IMAP_*` | as in `.env.example` |
   | `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `AUTH_SECRET` | dashboard login |
   | `SEND_DELAY_SECONDS` | e.g. `15`–`30` |
   | `APP_URL` | optional; defaults to the production domain. Set it if you use a custom domain. |

4. **Set the cron time.** The time in `vercel.json` is **UTC**. It's set to `"30 17 * * *"`, which is 17:30 UTC = **11:00 PM in India**. On Hobby the run may come anywhere within that hour, so expect roughly 10:30–11:30 PM IST. Set `TIMEZONE=Asia/Kolkata` so "follow-ups due today" means today in India.
5. **Deploy.** Open **Settings** in the dashboard and check that "Background sending" says *queue worker + daily cron* and that "Worker secret" shows *set*.

Notes:
- Keep Vercel **Deployment Protection** on its default setting. The worker calls the production domain, which isn't protected by default. If you turn on protection for production too, the worker's calls will be blocked.
- The worker and cron URLs don't use the dashboard login. They require `Authorization: Bearer <CRON_SECRET>` instead, which Vercel Cron sends automatically.

## Project layout

| Path | What |
| --- | --- |
| `prisma/schema.prisma` | Data model (Lead, Template, Campaign, CampaignStep, Enrollment, EmailLog, Reply) |
| `lib/engine.ts` | Sending and follow-up scheduling logic |
| `lib/replies.ts` | IMAP reply and bounce detection |
| `lib/scheduler.ts`, `instrumentation.ts` | Interval mode (long-running server) |
| `lib/queue.ts`, `app/api/queue/process`, `app/api/cron/daily`, `vercel.json` | Queue mode (Vercel): worker, daily cron |
| `lib/time.ts` | Time-zone helpers (`TIMEZONE`) |
| `lib/mailer.ts`, `lib/config.ts` | SMTP and env configuration |
| `app/actions.ts` | All server actions |
| `app/(app)/…` | Dashboard pages |
| `proxy.ts`, `lib/auth.ts` | Optional login |
