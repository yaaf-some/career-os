/**
 * The baseline CV: a starting frame for the owner's default CV template, and the sections it
 * names (`docs/runbooks/cv-baseline.md` has the research and the guide behind it). It holds
 * placeholders only, never the owner's facts: each `<...>` is for the owner to replace, and the
 * editor will not save a template that still has one.
 *
 * Shape, for applicant tracking systems and a human reader alike: one column of plain lines,
 * contact details in the body (not a page header), standard section headings, reverse
 * chronological roles with the title, employer and dates on their own lines, and no tables,
 * columns or images. A line starting `# ` is a heading in the PDF and Word export.
 */

export const CV_BASELINE_TEMPLATE = `<First Last>
<City, ST> | <phone> | you@example.com | linkedin.com/in/<handle>

# Summary
{{section:summary}}

# Skills
- {{section:skills}}

# Experience
<Job Title>, <Employer>, <City, ST or Remote>
<Mon YYYY> – Present
- {{section:current_role}}

<Job Title>, <Employer>, <City, ST or Remote>
<Mon YYYY> – <Mon YYYY>
- {{section:previous_role}}

<Job Title>, <Employer>, <City, ST or Remote>
<Mon YYYY> – <Mon YYYY>
- {{section:earlier_role}}

# Projects
- {{section:projects}}

# Education
<Degree>, <Field>, <School>, <YYYY>

# Certifications
<Certification>, <Issuer>, <YYYY>
`;

/** The sections the baseline names, with the limit each starts with (one page to two). */
export const CV_BASELINE_SECTIONS: readonly { key: string; maxBullets: number }[] = [
  { key: 'summary', maxBullets: 1 },
  { key: 'skills', maxBullets: 6 },
  { key: 'current_role', maxBullets: 5 },
  { key: 'previous_role', maxBullets: 4 },
  { key: 'earlier_role', maxBullets: 3 },
  { key: 'projects', maxBullets: 3 },
];

/** A `<...>` placeholder left in the text: a letter right after `<`, no line break inside. */
const PLACEHOLDER = /<[A-Za-z][^<>\n]{0,60}>/;

/** The first placeholder still in a template, or null when there is none. */
export function placeholderLeft(text: string): string | null {
  return PLACEHOLDER.exec(text)?.[0] ?? null;
}
