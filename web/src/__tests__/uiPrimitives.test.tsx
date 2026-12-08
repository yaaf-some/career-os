/** Design tokens (primitives), phase 2: the new ui/ primitives. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ButtonLink, SegmentedControl, SourceLine } from '@/components/ui';

afterEach(cleanup);

function Density() {
  const [value, setValue] = useState<'a' | 'b'>('a');
  return (
    <SegmentedControl
      ariaLabel="Density"
      value={value}
      onValueChange={setValue}
      options={[
        { value: 'a', label: 'Comfortable' },
        { value: 'b', label: 'Compact' },
      ]}
    />
  );
}

describe('SegmentedControl', () => {
  it('moves the choice with the arrow keys and keeps one tab stop', async () => {
    render(<Density />);
    const first = screen.getByRole('radio', { name: 'Comfortable' });
    const second = screen.getByRole('radio', { name: 'Compact' });
    expect(first.getAttribute('tabindex')).toBe('0');
    expect(second.getAttribute('tabindex')).toBe('-1');

    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });

    await waitFor(() => expect(second.getAttribute('aria-checked')).toBe('true'));
    expect(document.activeElement).toBe(second);
    expect(first.getAttribute('aria-checked')).toBe('false');
  });
});

describe('SourceLine', () => {
  it('states the source and its detail', () => {
    render(<SourceLine source="Job boards" detail="found 3d ago" />);
    expect(screen.getByText('Job boards · found 3d ago')).toBeTruthy();
  });

  it('renders nothing without a real source', () => {
    const { container } = render(<SourceLine source="" detail="found 3d ago" />);
    expect(container.firstChild).toBeNull();
  });
});

describe('ButtonLink', () => {
  it('stays a link', () => {
    render(<ButtonLink href="https://example.com/jobs/1">Posting</ButtonLink>);
    expect(screen.getByRole('link', { name: 'Posting' }).getAttribute('href')).toBe(
      'https://example.com/jobs/1',
    );
  });
});
