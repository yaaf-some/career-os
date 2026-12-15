# The baseline CV: why it looks the way it does, and which facts go where

The baseline is a starting frame for your default CV template (the Sail loft in the Port → Start from the baseline). It is built for two readers: the parser in an applicant tracking system (ATS), which turns your file into fields, and the recruiter who then looks at it for a few seconds. The template text is in `apps/web/src/app/cvBaseline.ts`; it holds placeholders only. Your words go into D1 through the app, never into the repository.

## 1. What the research says (December 2026)

Sources are named in §5. Where only resume-tool vendors say something, it is marked as such.

**How filtering works now.**
- Auto-rejection by formatting or missing keywords is rare. What does reject applications automatically are **knockout questions** the employer sets (work authorization, location, licences). Greenhouse documents that auto-reject comes from screening-question rules, not from its match score. A small, vendor-run recruiter survey (Enhancv, 25 recruiters) found 92% of their systems do not auto-reject on format or keywords. The often-quoted "75% of resumes are rejected by ATS" has no traceable study behind it: treat it as a myth.
- **Ranking is real.** Greenhouse Talent Matching (optional, Plus and Pro tiers) sorts applicants into Strong, Good, Partial and Limited against criteria the hiring team calibrates (skills, experience, titles), and maps related terms to each skill, so repeating a keyword does not raise the score. Workday HiredScore grades A to D; its August 2026 release notes say a large language model now checks **each qualification separately** against the parsed resume and shows a Fit and Gap view. A recruiter facing hundreds of applicants reads the top of that list first.
- So the job of the file is: **parse cleanly, so the ranking sees everything**, and **state each qualification plainly in a bullet**, so a per-requirement check finds it. Keyword stuffing, hidden white text and keyword blocks do not help with matchers that map meaning, and a human sees them.

**What breaks parsing.** Every vendor agrees on the basics, though most detail comes from secondary guides:
- Images or image-based text (Workday's admin guide: no images or image-based styles; Lever: if you cannot highlight the text, it will not parse). Scanned PDFs.
- Two columns, tables and text boxes: text is read across rather than down, so a sidebar scrambles the chronology (Roche careers FAQ, university career centres, vendor guides).
- Contact details in the page header or footer: some parsers drop them (Roche careers FAQ).
- Unusual section names and date formats: parsers match headings against a dictionary and dates strictly (secondary guides on Workday and Taleo).
- File type: Greenhouse, Lever, Workday and Taleo all accept DOCX and PDF. Anecdotes and vendor guides say older Taleo and iCIMS set-ups do worse with some PDFs; send the Word file when a portal is known to be old or the PDF's parsed fields come out wrong. Greenhouse cannot parse very large files; ours are about 10 to 30 KB.

**What a human reader looks for.** TheLadders' eye-tracking studies (2012, 2018; company research) found recruiters' first look lasts about 6 to 7 seconds and goes to the name, the current title and employer, the previous title and employer, the dates, and education. Two pages are fine for an experienced candidate if the first page earns the second.

**Professional norms for a US search:** US Letter paper, no photo, no date of birth or marital status, no "References available on request", a city and state rather than a street address, a LinkedIn URL, one or two pages, and plain past-tense bullets that start with what you did and end with the result, with a number where you have one.

**Myths to ignore.** "ATS cannot read PDFs" (the four big systems list PDF as supported). "Use exactly 1 page" (two is normal with experience). "Paste keywords in white text" (it is seen by the parser and the recruiter, and reads as gaming). "Use a special ATS font" (any standard font in real text works; ours are Roboto in the PDF and Calibri in Word).

## 2. What the baseline does about it

- One column of real text, top to bottom: name, then one contact line in the body (city, state, phone, email, LinkedIn), never in a page header.
- Standard headings, each a `# ` line: Summary, Skills, Experience, Projects, Education, Certifications.
- Experience in reverse order. Each role is two plain lines, `Title, Employer, City, ST` and `Mon YYYY – Mon YYYY` (or `– Present`), then its bullets. Use the same date form everywhere; write job titles in full.
- No tables, columns, images, icons, skill bars or text boxes. The export cannot make them, by design.
- The export (checked 2026-12-10, `pdftotext` on the PDF and the Word file's XML, plus a LibreOffice render of the Word file): every line extracts in reading order, with no ligature glyphs, embedded fonts with Unicode maps, the en dash intact, and the name and title lines as ordinary text. The file is US Letter, the name is larger, each role's title line is bold, a heading never ends a page, and the author property is your name (Word files used to say "Un-named"). The file is named `Your Name - Company - Role - CV`.

## 3. Load it (owner steps, about 15 minutes)

1. You → Tailored CV → Templates → **Start from the baseline**. Replace every `<…>`: your name, the contact line, each role's title, employer, place and dates, your degree and certifications. Delete a whole block you do not need (a third role, Projects, Certifications), including its `{{section:…}}` line. Save refuses while a `<…>` is left.
2. Sections → **Add the baseline sections**. This adds `summary` (1 line), `skills` (6), `current_role` (5), `previous_role` (4), `earlier_role` (3) and `projects` (3). Remove any whose block you deleted from the template, so the two match.
3. Put each fact in its section (guide below), in the order you want when a job does not ask for it. Save sections.
4. Write the CV for one job, read it, approve it, and export both files. Open the PDF and select all the text: if it highlights, it parses.

A section the template names must have at least one fact a CV may cite (verified, current, allowed for `cv`), or the CV is refused with `section_empty`. A role with nothing to say yet is better cut from the template than left empty.

## 4. Which facts go where

Each bullet is one fact, word for word. The app chooses which ones appear for a job; you choose what each fact says and where it lives.

| Section | What belongs there | How to write the fact |
|---|---|---|
| `summary` (limit 1) | One line that says who you are for this kind of role: your title, years, domain, and the strongest proof. | One or two sentences, no "I", no adjectives you cannot back ("results-driven", "passionate"). Add a banned phrase for any you catch yourself using. With a limit of 1 it prints as a paragraph, not a bullet. You may keep several summaries in the section, tagged by skill: the one that answers the job's requirements goes first, so it is the one shown. |
| `skills` (limit 6) | Grouped skill lines: `Cloud: AWS, Cloudflare Workers, Terraform`. | Use the posting's own words where they are true (Kubernetes, not "K8s"; both if you use both). Tag each line with the skills in it, so a job's requirements pull it up. No proficiency bars or ratings. |
| `current_role`, `previous_role`, `earlier_role` | What you did in that job: outcomes first. | Past tense (present for the current role is also fine, but pick one), start with a verb, end with the result and a number: "Cut deploy time from 40 to 6 minutes by moving 30 services to one CI pipeline." One claim per fact. Name the tools in the sentence, since a per-requirement check reads the bullet, not a keyword list. |
| `projects` | Side projects, labs or open source that show a skill your roles do not. | Same shape as a role bullet; say what it is and what it proves. |

Education and certifications are template text, not facts: they do not change from job to job.

The order inside a section is your fallback; for each job the facts that answer its requirements move to the top. If a job's `unused` list says `not_in_cv`, the fact that would answer it is in no section: place it.

## 5. Sources

- Greenhouse: supported file types, unsuccessful resume parse, Talent Matching data-processing FAQ, "How does Greenhouse use AI?" (support.greenhouse.io, my.greenhouse.com).
- Lever: "Understanding Resume Parsing" (help.lever.co).
- Workday: Recruiting admin guide on resume parsing; HiredScore grades and the 5 August 2026 release notes (doc.workday.com).
- Oracle Taleo: attachment file types (docs.oracle.com); parsing issues are Customer Connect anecdotes.
- Roche careers, Resume Parsing FAQ; Santa Clara University career centre (secondary).
- TheLadders eye-tracking studies, 2012 and 2018 (company research).
- Enhancv recruiter survey, 2025 (vendor, 25 recruiters; suggestive only).

The Greenhouse and Lever pages could not be fetched from the cloud session (their hosts are outside its network allowlist); their content here comes from search summaries of those pages.
