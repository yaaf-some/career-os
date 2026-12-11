/** The cover-note page in You: templates (load, save a version, parse refusals) and settings (round trip, baseline, UNKNOWN_FACT). Placeholder data only. */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  api,
  DEFAULT_SETTINGS,
  type Fact,
  type FactList,
  type TailorSettings,
  type Template,
} from '@/api/api';
import { ApiError } from '@/api/request';
import { openApp } from './harness';

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: q.includes('reduce'),
    media: q,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const DEFAULT_TEMPLATE: Template = {
  id: 't1',
  family: 'default',
  version: 2,
  text: 'Dear {{company}} team,\n- {{bullets}}\n{{closing}}',
  createdAt: '2026-12-09T00:00:00Z',
};

const fact = (over: Partial<Fact> = {}): Fact => ({
  id: 'fx-1',
  statement: 'Ran a placeholder cluster for an example team',
  kind: 'production',
  status: 'verified',
  sourceRef: null,
  allowedUses: ['cover'],
  tags: ['kubernetes'],
  ...over,
});

const FACTS: Fact[] = [
  fact(),
  fact({
    id: 'fx-2',
    statement: 'Built a placeholder lab on sample modules',
    kind: 'lab',
    tags: ['terraform'],
  }),
  fact({ id: 'fx-3', statement: 'Wrote a placeholder guide for the sample team', kind: 'project', tags: [] }),
];

const FACT_LIST: FactList = {
  facts: FACTS,
  total: 3,
  counts: { production: 1, project: 1, lab: 1, wip: 0 },
  untagged: 1,
};

/** Opens the You sheet, then the cover-note page from its section. */
const openCover = async (data: Parameters<typeof openApp>[1] = {}) => {
  const spies = await openApp('/today', data);
  fireEvent.click(await screen.findByRole('button', { name: 'You' }));
  await screen.findByRole('dialog', { name: 'You' });
  fireEvent.click(screen.getByRole('button', { name: 'Edit cover note' }));
  const page = await screen.findByRole('dialog', { name: 'Cover note' });
  await screen.findByRole('button', { name: 'Save settings' });
  return { ...spies, page };
};

const field = (name: string) => screen.getByLabelText(name) as HTMLTextAreaElement;

describe('loading the templates', () => {
  it('shows each family with its current text and version, and "No template yet" where there is none', async () => {
    await openCover({ templates: [DEFAULT_TEMPLATE] });
    expect(screen.getByText('Version 2')).toBeTruthy();
    expect(field('Default template').value).toBe(DEFAULT_TEMPLATE.text);
    expect(field('Platform template').value).toBe('');
    expect(screen.getAllByText('No template yet')).toHaveLength(2);
    expect(screen.getAllByText(/Optional\. A job in this family uses Default/)).toHaveLength(2);
  });

  it('names the slots the template may use', async () => {
    await openCover({ templates: [DEFAULT_TEMPLATE] });
    expect(screen.getAllByText(/\{\{company\}\}/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\{\{bullets\}\}/).length).toBeGreaterThan(0);
  });
});

describe('saving a template', () => {
  it('appends a version and says so', async () => {
    const save = vi.spyOn(api, 'saveTemplate').mockResolvedValue({ id: 't2', family: 'default', version: 3 });
    await openCover({ templates: [DEFAULT_TEMPLATE] });
    fireEvent.change(field('Default template'), { target: { value: 'Hello {{company}}\n- {{bullets}}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Default template' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith('default', 'Hello {{company}}\n- {{bullets}}'));
    expect(await screen.findByText('Saved as version 3.')).toBeTruthy();
  });

  it('keeps Save disabled while the text is blank', async () => {
    await openCover({ templates: [DEFAULT_TEMPLATE] });
    fireEvent.change(field('Default template'), { target: { value: '   ' } });
    expect(
      (screen.getByRole('button', { name: 'Save Default template' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it.each([
    ['template_unknown_slot', '"nope" is not a slot', '"nope" is not a slot you can use'],
    [
      'template_bullets_slot',
      'the bullets slot must appear exactly once, found 2',
      'must appear exactly once',
    ],
    ['template_malformed_slot', '"{{" at offset 4 does not form a slot', 'does not start a slot you can use'],
  ])('shows a plain line for %s and keeps the text', async (code, workerMessage, line) => {
    vi.spyOn(api, 'saveTemplate').mockRejectedValue(new ApiError(workerMessage, 400, code));
    await openCover({ templates: [DEFAULT_TEMPLATE] });
    const typed = 'Dear {{company}} {{nope}}\n- {{bullets}}';
    fireEvent.change(field('Default template'), { target: { value: typed } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Default template' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(line);
    expect(field('Default template').value).toBe(typed);
  });
});

describe('the settings', () => {
  const SAVED: TailorSettings = {
    bannedPhrases: ['placeholder phrase'],
    baselineFactIds: ['fx-1'],
    maxBullets: 6,
  };

  it('loads the saved settings and saves the whole object back', async () => {
    const save = vi.spyOn(api, 'saveSettings').mockImplementation((s) => Promise.resolve(s));
    await openCover({ facts: FACT_LIST, settings: SAVED });
    expect(field('Banned phrases, one per line').value).toBe('placeholder phrase');
    expect((screen.getByLabelText('Most bullets in a cover note') as HTMLInputElement).value).toBe('6');

    fireEvent.change(field('Banned phrases, one per line'), {
      target: { value: '  placeholder phrase  \n\n  second phrase\n' },
    });
    fireEvent.change(screen.getByLabelText('Most bullets in a cover note'), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        bannedPhrases: ['placeholder phrase', 'second phrase'],
        baselineFactIds: ['fx-1'],
        maxBullets: 8,
      }),
    );
    expect(await screen.findByText('Saved.')).toBeTruthy();
  });

  it('says how many phrases are in the field', async () => {
    await openCover({ facts: FACT_LIST, settings: DEFAULT_SETTINGS });
    fireEvent.change(field('Banned phrases, one per line'), { target: { value: 'a\nb\n\nc' } });
    expect(screen.getByText(/You have 3 now/)).toBeTruthy();
  });

  it('refuses a bullet limit outside 1 to 12 without calling the Worker', async () => {
    const save = vi.spyOn(api, 'saveSettings');
    await openCover({ facts: FACT_LIST, settings: DEFAULT_SETTINGS });
    fireEvent.change(screen.getByLabelText('Most bullets in a cover note'), { target: { value: '13' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect((await screen.findByRole('alert')).textContent).toContain('from 1 to 12');
    expect(save).not.toHaveBeenCalled();
  });

  it('names the fact in plain words on UNKNOWN_FACT, and keeps the baseline', async () => {
    vi.spyOn(api, 'saveSettings').mockRejectedValue(
      new ApiError('a baseline fact is not in the fact bank', 400, 'UNKNOWN_FACT', { factId: 'fx-2' }),
    );
    await openCover({ facts: FACT_LIST, settings: { ...DEFAULT_SETTINGS, baselineFactIds: ['fx-2'] } });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Built a placeholder lab on sample modules');
    expect(alert.textContent).toContain('is not in your facts any more');
    expect(screen.getByRole('button', { name: /Remove: Built a placeholder lab/ })).toBeTruthy();
  });

  it('shows a line for a fact that is not on the list, without its id', async () => {
    vi.spyOn(api, 'saveSettings').mockRejectedValue(
      new ApiError('x', 400, 'UNKNOWN_FACT', { factId: 'fx-gone' }),
    );
    await openCover({ facts: FACT_LIST, settings: DEFAULT_SETTINGS });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('A fact in the baseline is not in your facts any more');
    expect(alert.textContent).not.toContain('fx-gone');
  });
});

describe('the baseline picker', () => {
  it('adds, reorders and removes, then saves the order', async () => {
    const save = vi.spyOn(api, 'saveSettings').mockImplementation((s) => Promise.resolve(s));
    await openCover({ facts: FACT_LIST, settings: { ...DEFAULT_SETTINGS, baselineFactIds: ['fx-1'] } });

    fireEvent.change(screen.getByLabelText('Add a fact'), { target: { value: 'fx-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to baseline' }));
    fireEvent.change(screen.getByLabelText('Add a fact'), { target: { value: 'fx-3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to baseline' }));

    // Order is now fx-1, fx-2, fx-3. Move fx-3 up, so fx-1, fx-3, fx-2.
    fireEvent.click(screen.getByRole('button', { name: /Move up: Wrote a placeholder guide/ }));
    // Remove fx-1: fx-3, fx-2.
    fireEvent.click(screen.getByRole('button', { name: /Remove: Ran a placeholder cluster/ }));

    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]![0].baselineFactIds).toEqual(['fx-3', 'fx-2']);
  });

  it('offers only facts not already in the baseline, and disables Move up on the first and Move down on the last', async () => {
    await openCover({
      facts: FACT_LIST,
      settings: { ...DEFAULT_SETTINGS, baselineFactIds: ['fx-1', 'fx-2'] },
    });
    const select = screen.getByLabelText('Add a fact') as HTMLSelectElement;
    const values = within(select)
      .getAllByRole('option')
      .map((o) => (o as HTMLOptionElement).value);
    expect(values).toEqual(['', 'fx-3']);
    expect(
      (screen.getByRole('button', { name: /Move up: Ran a placeholder cluster/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByRole('button', { name: /Move down: Built a placeholder lab/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it('shows each baseline fact with its statement and kind, as text', async () => {
    await openCover({ facts: FACT_LIST, settings: { ...DEFAULT_SETTINGS, baselineFactIds: ['fx-2'] } });
    expect(screen.getByText('Built a placeholder lab on sample modules')).toBeTruthy();
    expect(screen.getByText('Labs')).toBeTruthy();
  });
});

describe('the cover-note page', () => {
  it('goes back to the You page and returns focus to the section button', async () => {
    await openCover({ templates: [DEFAULT_TEMPLATE] });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await screen.findByRole('dialog', { name: 'You' });
    expect(document.activeElement?.textContent).toBe('Edit cover note');
  });
});
