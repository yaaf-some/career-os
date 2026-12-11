/** Marking the owner's facts into the posting text. */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { StripItem } from '@/api/api';
import { MarkedPosting } from '@/app/MarkedPosting';
import { markedCounts, markParagraph } from '@/app/mark';

afterEach(cleanup);

const item = (skill: string, coverage: StripItem['coverage'], quote: string): StripItem => ({
  skill,
  level: 'must',
  quote,
  tags: [],
  coverage,
});

const TEXT = 'You will run Kubernetes clusters, write Terraform and take a share of on-call.';
const ITEMS = [
  item('Kubernetes', 'covered', 'run Kubernetes clusters'),
  item('Terraform', 'stretch', 'write Terraform'),
  item('On-call', 'missing', 'take a share of on-call'),
  item('Mystery', 'unknown', 'You will'),
];

describe('markParagraph', () => {
  it('marks each quote in place and keeps every character', () => {
    const runs = markParagraph(TEXT, ITEMS);
    expect(runs.map((r) => r.text).join('')).toBe(TEXT);
    expect(runs.filter((r) => r.mark).map((r) => [r.text, r.mark?.kind])).toEqual([
      ['run Kubernetes clusters', 'covered'],
      ['write Terraform', 'stretch'],
      ['take a share of on-call', 'missing'],
    ]);
  });

  it('leaves out unknown labels, missing quotes and overlaps', () => {
    const runs = markParagraph(TEXT, [
      item('Kubernetes', 'covered', 'run Kubernetes clusters'),
      item('K8s', 'covered', 'Kubernetes'),
      item('Go', 'missing', 'Some Go'),
    ]);
    expect(runs.filter((r) => r.mark).map((r) => r.mark?.skill)).toEqual(['Kubernetes']);
  });

  it('counts each skill once across paragraphs', () => {
    expect(markedCounts([TEXT, TEXT], ITEMS)).toEqual({ covered: 1, stretch: 1, missing: 1 });
  });
});

describe('MarkedPosting', () => {
  it('shows marks as text with their kind in words, never as markup', () => {
    render(<MarkedPosting paragraphs={['<b>run Kubernetes clusters</b> daily']} items={ITEMS} />);
    const mark = document.querySelector('mark')!;
    expect(mark.getAttribute('data-s')).toBe('covered');
    expect(mark.textContent).toBe('run Kubernetes clusters (Kubernetes, covered)');
    expect(document.querySelector('b')).toBeNull();
    expect(screen.getByText('1 covered')).toBeTruthy();
  });
});
