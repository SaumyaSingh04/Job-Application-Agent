# Architecture

## Layout

npm workspaces monorepo.

| Path | Responsibility |
|---|---|
| `packages/db` | Prisma schema, migrations, database client |
| `packages/core` | Domain logic with no HTTP or queue code: job sources, AI calls, matching, resume parsing, form mapping |
| `apps/api` | Fastify REST API: auth, validation, authorization, enqueueing |
| `apps/worker` | BullMQ workers: one per agent |
| `apps/web` | Next.js dashboard |
| `apps/extension` | Chrome extension (Manifest V3) |

```
web ───────┐
           ├─> api ──> PostgreSQL
extension ─┘    │          ^
                v          │
             Redis ──> worker ──> job APIs, OpenRouter
```

## Agents

Each agent is a queue plus a processor. Orchestration is ordinary code, so runs are
repeatable; the model is used only for language work. Every run is stored in `AgentRun`.

| Agent | Input | Output | Uses AI |
|---|---|---|---|
| Finder | Saved search or company board | New `Job` rows | No |
| Analyzer | Job | Structured requirements | Yes |
| Matcher | Job + profile | Percentage and explanation | Partly |
| Resume | Job + base resume | Tailored resume, ATS report | Yes |
| Application | Job + profile | Cover letter, answers, form plan, interview preparation, email drafts | Yes |
| Tracking | Applications | Follow-up notifications | No |

Quick apply is a Finder run (`apps/worker/src/hunt.ts`) that searches all sources, scores the results and queues an
Application run for each of the best ones.

The match percentage is computed by code from the analyzed requirements. The model extracts
and explains; it does not choose the number. The same input always gives the same score.

## Job sources

| Source | Method |
|---|---|
| Greenhouse, Lever, Ashby (company career pages) | Public job board APIs |
| Hacker News "Who is hiring?" | Public search API without a key. The first line of a post must name company, role and place |
| Himalayas, Remote OK, Remotive, Jobicy | Public APIs without a key. Each job names the site and links to its page, as they require |
| Adzuna | Optional. Official API, requires a key |
| LinkedIn, Indeed, Naukri, Foundit, Wellfound | User-supplied: job-alert email import or manual entry |

The last group is never fetched by the server or read by the extension. LinkedIn
prohibits bots and extensions that copy data or automate activity. Indeed prohibits automated
access and automating Indeed Apply. Foundit and Wellfound restrict crawling or automated
access. Naukri's terms could not be retrieved when this was written, so it is treated the
same way. If a partner API is granted, add it as a new source adapter.

The same job from two sources is recognised by company, title and place (`packages/core/src/duplicates.ts`). The copy from
the company's own page is kept. Remote-site jobs that no longer appear are closed after 14 days.

## Submission safety

Forms are read, filled and submitted by the extension in the user's own browser, never by a
server-side browser. The user is therefore present, and sites' bot protection is respected.
Playwright is used for end-to-end tests.

1. The Application agent produces a form plan: every field, its value and where it came from.
2. The user reviews and may edit it.
3. Approving creates a `SubmissionApproval` tied to a SHA-256 hash of the exact plan. It
   expires and can be used once.
4. Submission recomputes the hash. Any change after approval invalidates it.
5. If the page has a CAPTCHA, the extension fills the form but the user must press submit.
6. Approval requires a dashboard session. An extension token cannot approve anything.

Quick apply approves several applications at once, before their forms have been opened. Instead of a form plan, that
approval covers a fingerprint of everything that may be sent: the user's details and saved answers, the exact
documents and the address of the form (`apps/api/src/plans.ts`).

1. The review screen shows this content. Approval needs a dashboard session, lasts 2 hours and works once.
2. The server fills the form only from the approved content, and only on the approved site. The exception is the company's
   own questions, which are known only once the form is open. The approval also covers answers that AI writes to them from the
   profile and resume (`ApplicationAnswer.automatic`). Sensitive questions, unsupported answers and answers with figures
   found in no source stay empty. The plan hash still blocks any change after the form was filled in.
3. It allows submitting only if every required field is filled and there is no CAPTCHA. It rebuilds the plan first, so a
   value edited in between is refused. In all other cases the user finishes in the open tab.
4. Work permission is answered only when the question names a country the user listed.
5. The daily search runs from 7 in the morning on the worker's clock and puts new jobs on the Apply page. It never approves
   or sends anything.

At most 100 applications can be approved or sent in 24 hours. The user row is locked while counting, so parallel requests cannot
pass the limit.

Demographic, disability, veteran-status and similar questions are never answered by AI. Gender and citizenship come only from what the user saved.

## Emails to companies

1. Addresses come only from the advert or the company's own site, and each is stored with the page it was found on.
   Privacy, sales, no-reply and similar addresses are left out.
2. The site reader accepts only HTTPS on public IP addresses, connects to the address it checked, stays on the same
   site, follows `robots.txt`, and refuses the job sites listed above.
3. Sending needs a dashboard session and a hash of the exact recipient, text and attachment that the user saw.
4. An email is claimed in the database before it is sent and is never resent automatically. If the server stops in
   between, the user checks their Sent folder.
5. The mail server is used only for the account whose address is `MAIL_FROM`.
6. A search drafts applications for jobs without a supported form whose advert asks for them by email. The one-click
   button on the Apply page sends each ticked draft through the same route, hash and limits as a single email.

## Security

- Google sign-in: authorization code with PKCE, state and nonce. Linking Google to an existing address ends its password and sessions.
- Passwords: Argon2id. Sessions: random tokens, stored only as SHA-256 hashes.
- Web uses `HttpOnly`, `SameSite=Lax` cookies with an Origin check on writes. The extension
  uses separate, revocable tokens limited to its own routes.
- Every query on user data is scoped by `userId`.
- Outbound requests go only to an allowlist of hosts, to prevent SSRF. The company-site reader is the exception, with the
  checks described above.
- Job descriptions and emails are untrusted text. They are passed to the model as data, the
  output is schema-validated, and the model has no tools.
- AI resume output is checked against the base resume; invented employers are rejected.

The website connects and starts the extension through a content script (`apps/extension/src/bridge.ts`) that accepts messages
only from the configured Job Agent address. Starting only works through applications the user already approved.

## Data retention

Resume content is sent to OpenRouter when the user starts an AI feature, and when the daily search drafts emails. Requests set
`data_collection: deny`, so OpenRouter routes them only to providers it lists as not collecting
user data. A provider may still keep data for a limited time for safety checks.

Uploaded resumes are stored in Cloudinary as authenticated raw assets, or on disk when
Cloudinary is not configured. They have no public address: the API checks ownership, then
downloads the file itself. Deleting an account cascades to all rows.

## Phases

1. Foundation: workspaces, schema, migrations, auth, profile, resume upload
2. Job sources, queues, Finder agent
3. Analyzer, Matcher, Resume and Application agents
4. Form plans, approval, tracking, notifications
5. Dashboard
6. Extension
7. Docker, documentation, full verification
