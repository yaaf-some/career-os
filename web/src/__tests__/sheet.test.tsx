import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sheet } from '@/app/Sheet';

function Harness() {
  const [open, setOpen] = useState(true);
  return (
    <Sheet open={open} onClose={() => setOpen(false)} title="A sheet">
      <p>Body text</p>
    </Sheet>
  );
}

describe('Sheet close', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('keeps its content while it slides away, then unmounts it', () => {
    render(<Harness />);
    expect(screen.getByText('Body text')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close', hidden: true }));
    // Closed, but still mounted so the slide has something to carry.
    expect(screen.getByText('Body text')).toBeTruthy();
    act(() => void vi.advanceTimersByTime(500));
    expect(screen.queryByText('Body text')).toBeNull();
  });
});
