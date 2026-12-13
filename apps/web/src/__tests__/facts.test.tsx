/** Your facts in the You sheet: the count line, the grouped page, the no-tag note, and retiring a fact. Fictional facts only. */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type Fact, type FactList } from '@/api/api';
import { ApiError } from '@/api/request';
import { countLine, groupFacts } from '@/app/facts';
import { EMPTY_FACTS, openApp } from './harness';

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const fact = (over: Partial<Fact> = {}): Fact => ({
  id: 'fx-1',
  statement: 'Ran Kubernetes clusters for Example Cloud',
  kind: 'production',
  status: 'verified',
  sourceRef: null,
  allowedUses: ['scoring'],
  tags: ['kubernetes'],
  ...over,
});

const FACTS: Fact[] = [
  fact(),
  fact({
    id: 'fx-2',
    statement: 'Built a lab with Terraform modules for Sample Systems',
    kind: 'lab',
    tags: ['terraform'],
  }),
  fact({ id: 'fx-3', statement: 'Wrote internal guides for the example team', kind: 'project', tags: [] }),
  fact({
    id: 'fx-4',
    statement: 'Ran a second production cluster for Example Cloud',
    kind: 'production',
    tags: ['kubernetes'],
  }),
];

const LIST: FactList = {
  facts: FACTS,
  total: 4,
  counts: { production: 2, project: 1, lab: 1, wip: 0 },
  untagged: 1,
};

/** Opens the You sheet, and the facts page from its section. */
const openFacts = async (data: Parameters<typeof openApp>[1] = {}) => {
  const spies = await openApp('/today', data);
  fireEvent.click(await screen.findByRole('button', { name: 'You' }));
  await screen.findByRole('dialog', { name: 'You' });
  return spies;
};

const openFactsPage = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'See your facts' }));
  return screen.findByRole('dialog', { name: 'Your facts' });
};

describe('the count line', () => {
  it('reads the total and the kinds that have facts, in plain words', () => {
    expect(countLine(LIST)).toBe('4 facts: 2 from production work, 1 from projects, 1 from labs.');
    expect(countLine({ total: 1, counts: { production: 0, project: 0, lab: 0, wip: 1 } })).toBe(
      '1 fact: 1 in progress.',
    );
    expect(countLine(EMPTY_FACTS)).toBe('No facts yet.');
  });

  it('shows the count in the You sheet', async () => {
    await openFacts({ facts: LIST });
    expect(
      await screen.findByText('4 facts: 2 from production work, 1 from projects, 1 from labs.'),
    ).toBeTruthy();
  });

  it('says plainly when loading the facts fails, with Try again', async () => {
    await openFacts({ factsError: new ApiError('database busy', 503, null) });
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not load your facts: database busy.',
    );
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});

describe('the facts page', () => {
  it('groups the facts by kind, in order, and gives no group to a kind with no facts', async () => {
    await openFacts({ facts: LIST });
    const page = await openFactsPage();
    const headings = within(page)
      .getAllByRole('heading', { level: 4 })
      .map((h) => h.textContent);
    expect(headings).toEqual(['Production work', 'Projects', 'Labs']);
    expect(groupFacts(FACTS).map((g) => g.facts.length)).toEqual([2, 1, 1]);
    expect(within(page).queryByText('In progress')).toBeNull();
  });

  it('shows each statement with its tags as small text', async () => {
    await openFacts({ facts: LIST });
    const page = await openFactsPage();
    expect(within(page).getByText('Built a lab with Terraform modules for Sample Systems')).toBeTruthy();
    expect(within(page).getAllByText('kubernetes').length).toBeGreaterThan(0);
  });

  it('gives a fact with no tag the plain note', async () => {
    await openFacts({ facts: LIST });
    const page = await openFactsPage();
    const row = within(page)
      .getByText('Wrote internal guides for the example team')
      .closest('li') as HTMLElement;
    expect(
      within(row).getByText('No skill the app knows, so it does not count toward a match.'),
    ).toBeTruthy();
  });

  it('goes back to the You page with Back', async () => {
    await openFacts({ facts: LIST });
    await openFactsPage();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('button', { name: 'See your facts' })).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'You' })).toBeTruthy();
  });
});

describe('retiring a fact', () => {
  it('asks for a reason, calls the API, then refetches the facts', async () => {
    const retire = vi.spyOn(api, 'retireFact').mockResolvedValue({ id: 'fx-2', version: 2, retired: true });
    const spies = await openFacts({ facts: LIST });
    await openFactsPage();
    fireEvent.click(
      screen.getByRole('button', { name: 'Retire: Built a lab with Terraform modules for Sample Systems' }),
    );

    const submit = screen.getByRole('button', { name: 'Retire fact' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Why retire it? Up to 200 characters.'), {
      target: { value: '  Not a real lab  ' },
    });
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);

    await waitFor(() => expect(retire).toHaveBeenCalledWith('fx-2', 'Not a real lab'));
    await waitFor(() => expect(spies.facts.mock.calls.length).toBeGreaterThan(1));
  });

  it('shows a failure in an alert and keeps the form open', async () => {
    vi.spyOn(api, 'retireFact').mockRejectedValue(
      new ApiError('fact is already retired', 409, 'ALREADY_RETIRED'),
    );
    await openFacts({ facts: LIST });
    await openFactsPage();
    fireEvent.click(
      screen.getByRole('button', { name: 'Retire: Ran Kubernetes clusters for Example Cloud' }),
    );
    fireEvent.change(screen.getByLabelText('Why retire it? Up to 200 characters.'), {
      target: { value: 'Wrong employer' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Retire fact' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not retire it: fact is already retired.',
    );
    expect(screen.getByRole('button', { name: 'Retire fact' })).toBeTruthy();
  });

  it('cancel closes the form without calling the API', async () => {
    const retire = vi.spyOn(api, 'retireFact');
    await openFacts({ facts: LIST });
    await openFactsPage();
    fireEvent.click(
      screen.getByRole('button', { name: 'Retire: Ran Kubernetes clusters for Example Cloud' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('button', { name: 'Retire fact' })).toBeNull();
    expect(retire).not.toHaveBeenCalled();
  });
});
