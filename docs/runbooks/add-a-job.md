# Add a job you found

A job found outside the scanners (LinkedIn, Indeed, a referral, a company's site) goes in through **Add a job**: open the chart in the corner of the sea and tap "Add a job you found". The code is `apps/web/src/app/AddJob.tsx` (the sheet), `apps/web/src/app/parsePosting.ts` (reading what was pasted), and `apps/worker/src/intake/` with `apps/worker/src/routes/intake.ts` (the checks and the save).

## What the owner does

1. Copy the job: its link, the share text, or the whole posting.
2. Open Add a job and tap **Paste** (or long-press the box and Paste). Paste again to add the posting's text under a link.
3. Role, Company, Where and the link fill in from what was pasted. Check them; anything typed by hand is kept when more is pasted.
4. Tap **Add job**.

### LinkedIn

LinkedIn does not allow its pages to be read by a program, and the app never fetches them. Paste the link (Share → Copy link), then the posting's text: on the LinkedIn page, select the description and copy it. The sheet says so when a LinkedIn link has no text with it. With only the link, fill in the role and company: the job is still checked against the boards, and a find there brings the full posting.

### Sharing straight to the app

- **Android and desktop Chrome** (installed app): the app is a share target (`share_target` in `apps/web/public/manifest.webmanifest`). Share a page or text to Career OS and Add a job opens with it.
- **iPhone:** Safari does not support share targets for installed web apps (WebKit bug 194593, open since 2019). Copy and Paste is the quick way. Optionally, a Shortcut can open the app's address with what was shared: in Shortcuts, make one that "Receives URLs and Text from the Share Sheet", URL-encodes the Shortcut Input, and opens `https://career.example.com/?add=1&text=<encoded input>` (the real host in place of the placeholder). It opens in Safari, which needs its own Access sign-in, so Paste in the installed app is usually faster.

`/?add=1&url=…&text=…&title=…` on Today opens the sheet with those values and then takes them off the address.

## What the Worker checks (in order)

1. **The link**, cleaned: tracking parameters off (`lib/canonical.ts`), and LinkedIn and Indeed links reduced to the one posting (`/jobs/view/<id>`, `viewjob?jk=<id>`), so two shares of one posting are one job.
2. **Already in the search?** (`intake/match.ts`, `findSameJob`): the same link; the same Greenhouse, Lever or Ashby posting behind another link (`gh_jid` on a company site counts); or the same company (legal suffixes off), the same title words (Sr → Senior, a bracketed place dropped) and two known places that can be the same. Any of these is certain: nothing is saved, and a missing posting text is filled in. A title this close (0.6 of its words shared) at the same company and place, or the same title with a place unknown, is **close**: the sheet asks "Is this the job already in your search?", and **Add as a new job** saves it anyway.
3. **On a scanned board?** (`intake/boards.ts`): the company's board from `sources`, or the board a Greenhouse/Lever/Ashby link names. Only providers whose policy row is open, within the daily cap, through the discovery client, counted in `usage_daily`; at most two boards a job. A posting with the same id, or the same title at a place that can be the same, is saved with the board's link, title and full text; the link it came by is kept as a job note ("Also posted at …"), and the job is tagged `board:<provider>`.
4. **Saved** as `manual` (never hidden by the score or place rules), tagged `via:linkedin`, `via:indeed` and so on. With posting text, the Worker reads and scores it right after answering (the same daily budget as the Cron), so its match shows within a minute.

## Read what happened

- `SELECT tag, count(*) FROM job_tags WHERE tag LIKE 'via:%' OR tag LIKE 'board:%' GROUP BY tag`
- `SELECT * FROM audit_log WHERE action = 'job.create' ORDER BY created_at DESC LIMIT 20` (detail: source, via, foundOn).
