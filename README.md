# Job Agent

Finds jobs, scores them against your profile, tailors your resume and cover letter, fills in
application forms and tracks every application. Nothing is submitted without your approval.

<p>
  <img src="docs/images/linkedin-1-apply.png" width="49%" alt="The Apply page: a list of matching jobs with one button to apply to the ticked ones">
  <img src="docs/images/linkedin-2-extension.png" width="49%" alt="The Chrome extension next to a filled-in form, with a notification asking the user to press Submit">
</p>

The pictures show demo data.

User guide in Hinglish: [docs/GUIDE.md](docs/GUIDE.md)

Design and security decisions: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)

## Run it locally

Needs Node.js 22 or later. Docker is not required.

```bash
npm install
cp .env.example .env        # then add the keys described below
npm run db:generate
npm run services            # PostgreSQL and Redis. Keep this terminal open.
```

In a second terminal, create the tables:

```bash
npm run db:deploy
```

On Windows, double-click `start.cmd` from now on. It starts everything and opens the app. Close the four "Job Agent"
windows to stop it. After changing `.env`, stop it and start it again.

To start the parts yourself, run each of these in its own terminal and open http://localhost:3000:

```bash
npm run dev:api
npm run dev:worker
npm run dev:web
```

### Keys

| Variable | Needed for |
|---|---|
| `OPENROUTER_API_KEY` | Job analysis, resumes, cover letters, answers. Billed by OpenRouter: https://openrouter.ai/keys |
| `OPENROUTER_MODEL` | Optional. Any model with structured outputs and reasoning. Default: `anthropic/claude-opus-5.6` |
| `CLOUDINARY_URL` | Storing uploaded resumes in Cloudinary. Without it they are stored on disk in `STORAGE_DIR`. |
| `SMTP_URL`, `MAIL_FROM` | Optional. Sending approved emails to companies from your own mailbox. See below |
| `ADZUNA_APP_ID`, `ADZUNA_APP_KEY` | Optional extra job source with a small free allowance |

Run `npm run check:keys` to test the OpenRouter and Cloudinary keys.

Choose the storage before uploading resumes: files are not moved when `CLOUDINARY_URL` changes.

All other job sources are free and need no key, account or card.

### Sign in with Google

Create an OAuth client of the type "Web application" at https://console.cloud.google.com/apis/credentials, put its ID and
secret in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and add this authorized redirect URI:

```
http://localhost:3000/api/auth/google/callback
```

While the consent screen is in testing, also add your address under test users. The first Google sign-in to an account
that had a password removes that password.

### Chrome extension

1. Run `npm run build -w @job-agent/extension`.
2. In `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and select `apps/extension/dist`.
3. Open the Apply page. The extension connects to the signed-in account by itself.

### Applying

1. Open **Apply**, type a job and places, and press **Find jobs**. Your resume and details are used from your profile.
2. Suitable jobs are ticked. Press **Apply to N jobs** (up to 40 at a time, 100 in 24 hours).
3. The extension opens and fills in each form. AI answers the company's questions from your profile and resume; anything it
   cannot know stays empty for you. Gender and citizenship are filled in only if you saved them in your profile. It submits a form only when your saved details complete it and the page has no
   CAPTCHA. Otherwise the tab stays open: finish it and press its Submit button. The tab then closes and the next one is shown.
   Chrome shows a notification for each form that needs you; click it to open the form. At most five tabs wait at a time,
   and jobs that need nobody are submitted in the meantime.

Every Greenhouse, Lever and Ashby form checked on 2026-12-28 had a CAPTCHA, so expect to press Submit in each tab.

Your resume is sent unchanged, which uses no AI. Under **Change**, **Resume and options** you can have a resume and letter written for each job.
AI requests go to the free models in `OPENROUTER_FREE_MODELS` first, and to the paid `OPENROUTER_MODEL` when those are
rate limited or fail. The free models listed there accept requests that may not be used for training; most others do not.

The same job found on two sites is shown once, and a job you already applied to through another advert cannot be sent again.
Applying sets a follow-up reminder for a week later.

To apply to any other job: open its form, choose **Read this form** in the extension, review and approve it in the
dashboard, then choose **Submit approved application**.

### Places

Apply and the job list can be limited to countries, cities or Remote, for example `India`, `Delhi` or `London`.
A country in `packages/core/src/role.ts` also finds its main cities. Jobs on the remote job sites are searched when you choose Remote, a
whole country or no place, and only those open to the country you work from are kept.

### Interview preparation

On an application, **Prepare me** writes likely questions, the points from your resume that answer them, what to
revise and what to ask.

### Emailing a company

On an application, enter the company's website under **Email the company**. The app reads a few of its public pages, as
its `robots.txt` allows, and lists the addresses published there or in the advert. It never guesses an address. You read
and edit each draft, and nothing is sent until you press send. Limits: 20 emails in 24 hours, and one email to an
address in 30 days. **Never write here** blocks an address for good. Do that when someone asks you to stop.

**Apply by email** on the Apply page does this for many jobs at once. When a good match asks for applications by email,
the search writes a short one (up to 10 per search). You read them, untick what you do not want, and one click sends the
rest with your resume and marks those jobs as applied. Addresses for disability support or fraud reports are never used.

Without mail settings, the draft opens in your own email program and you attach the resume yourself. To send from the
app with Gmail, turn on 2-step verification, create an app password, and set these (write `@` as `%40`):

```bash
SMTP_URL=smtps://you%40gmail.com:app-password@smtp.gmail.com
MAIL_FROM=you@gmail.com        # must be the address you sign in to Job Agent with
```

## Where jobs come from

| Source | How |
|---|---|
| Company pages on Greenhouse, Lever and Ashby | Apply searches 80 boards (listed in `packages/core/src/role.ts`) and your saved ones. Saved searches run every six hours |
| Hacker News "Who is hiring?" | Free public API. The monthly thread, only posts open to your country. Many ask for an application by email |
| Himalayas, Remote OK, Remotive, Jobicy | Free public APIs for remote jobs, used by Apply. The site is named on each job, and you apply through its page |
| Adzuna | Optional, with a key. These jobs open on other sites, so you apply there yourself |
| LinkedIn, Naukri, Indeed, Wellfound, Foundit | Import a job-alert email or add a job by hand |

The last group is not searched automatically because those sites restrict automated access.

## Tests

`npm run services` must be running. Migrate the test database once, and after every new migration:

```bash
DATABASE_URL=postgresql://jobagent:jobagent@127.0.0.1:55432/jobagent_test npm run db:deploy
```

In PowerShell, set it first with `$env:DATABASE_URL = "..."`.

```bash
npm run typecheck
npm test
npx playwright install chromium       # once
npm run build && npm run test:e2e     # ports 3000 and 4000 must be free
npx tsx scripts/check-sources.ts      # checks the live job APIs
npx tsx scripts/check-feeds.ts        # checks the remote job sites
npx tsx scripts/smoke.ts              # live search and one real AI application, uses a few cents of credit
```

## Deploy with Docker

Set these in `.env`: `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `OPENROUTER_API_KEY`, `CLOUDINARY_URL`, optionally
`SMTP_URL` and `MAIL_FROM`, and for a public server `WEB_ORIGIN=https://your-domain` and `COOKIE_SECURE=true`. Then:

```bash
docker compose up -d --build
```

Migrations run before the API starts. The web app listens on 127.0.0.1:3000; put a TLS proxy in
front of it. With that extra proxy, set `TRUSTED_PROXIES=2` so that rate limits see real addresses.
Back up the `postgres` volume, and `uploads` if you do not use Cloudinary.

## License

[MIT](LICENSE)
