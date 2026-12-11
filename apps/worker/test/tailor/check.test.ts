import { describe, expect, it } from 'vitest';
import { checkDraft, compose, type Draft, type DraftRecord, type Result } from '../../src/tailor';
import { DEFAULT_TEMPLATE, input } from './fixtures';

function draft(r: Result<Draft>): Draft {
  if (!r.ok) throw new Error(`refused: ${r.error.code}`);
  return r.value;
}

/** The composed draft and the record a caller would store with it. */
function built() {
  const d = draft(compose(input()));
  const record: DraftRecord = {
    template: DEFAULT_TEMPLATE,
    slots: {
      company: 'Example Co',
      title: 'Platform Engineer',
      why_company: 'Example Co builds tooling I want to work on.',
      closing: 'Happy to talk.',
    },
    cited: d.bullets.map((b) => ({ factId: b.factId, versionId: b.versionId, statement: b.statement })),
  };
  return { d, record };
}

describe('invariant 10: the final checker accepts only what the record accounts for', () => {
  it('accepts the draft compose returned', () => {
    const { d, record } = built();
    expect(checkDraft(d.text, record).ok).toBe(true);
  });

  it('refuses one changed character', () => {
    const { d, record } = built();
    const tampered = d.text.replace('Linux', 'Linus');
    const r = checkDraft(tampered, record);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('untraceable');
  });

  it('refuses an inserted character (a reworded or padded bullet)', () => {
    const { d, record } = built();
    const r = checkDraft(d.text.replace('Ran Linux', 'Ran  Linux'), record);
    expect(r.ok).toBe(false);
  });

  it('refuses extra text appended after the last piece', () => {
    const { d, record } = built();
    const r = checkDraft(d.text + ' Great fit.', record);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('untraceable');
  });

  it('refuses a dropped bullet', () => {
    const { d, record } = built();
    const lines = d.text.split('\n');
    const r = checkDraft(lines.filter((l) => !l.startsWith('- Wrote Terraform')).join('\n'), record);
    expect(r.ok).toBe(false);
  });

  it('refuses bullets in the wrong order', () => {
    const { d, record } = built();
    const swapped = { ...record, cited: [...record.cited].reverse() };
    expect(checkDraft(d.text, swapped).ok).toBe(false);
  });

  it('refuses a recorded statement that does not match the text (a fact edited after composing)', () => {
    const { d, record } = built();
    const edited = {
      ...record,
      cited: record.cited.map((c, i) => (i === 0 ? { ...c, statement: 'Ran Linux servers' } : c)),
    };
    const r = checkDraft(d.text, edited);
    expect(r.ok).toBe(false);
  });

  it('refuses a fact cited twice', () => {
    const { d, record } = built();
    const twice = { ...record, cited: [record.cited[0]!, record.cited[0]!] };
    const r = checkDraft(d.text, twice);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('fact_repeated');
  });

  it('refuses a cited statement that spans lines', () => {
    const { d, record } = built();
    const broken = {
      ...record,
      cited: [{ ...record.cited[0]!, statement: 'Ran Linux\nservers' }, ...record.cited.slice(1)],
    };
    const r = checkDraft(d.text, broken);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('fact_statement_invalid');
  });

  it('refuses a blank slot value', () => {
    const { d, record } = built();
    const r = checkDraft(d.text, { ...record, slots: { ...record.slots, closing: '  ' } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('slot_empty');
  });

  it('refuses a record with no bullet at all', () => {
    const { d, record } = built();
    const r = checkDraft(d.text, { ...record, cited: [] });
    expect(r.ok).toBe(false);
  });

  it('refuses a template that does not parse, even if the text matches', () => {
    const { d, record } = built();
    const r = checkDraft(d.text, {
      ...record,
      template: { ...DEFAULT_TEMPLATE, text: '{{company}} {{nope}} {{bullets}}' },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('template_unknown_slot');
  });

  it('accepts a fact statement that contains slot syntax, because it is literal text', () => {
    const statement = 'Ran {{company}} containers';
    const record: DraftRecord = {
      template: { id: 'x', version: 1, text: 'Hi {{company}}.\n- {{bullets}}' },
      slots: { company: 'Example Co' },
      cited: [{ factId: 'f-x', versionId: 'v-x', statement }],
    };
    expect(checkDraft('Hi Example Co.\n- ' + statement, record).ok).toBe(true);
    // Its text is not re-expanded: a version where the statement is replaced by a company name is refused.
    expect(checkDraft('Hi Example Co.\n- Ran Example Co containers', record).ok).toBe(false);
  });
});
