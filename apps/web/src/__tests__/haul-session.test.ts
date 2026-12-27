import { describe, expect, it } from 'vitest';
import { createHaulSession } from '../app/world/haulSession';

const a = { jobId: 'same-title-a', occurrence: 'a1' };
const b = { jobId: 'same-title-b', occurrence: 'b1' };
const nextB = { ...b, occurrence: 'b2' };
const c = { jobId: 'third', occurrence: 'c1' };

describe('physical receiving table', () => {
  it('opens the second real occurrence, not the oldest, and put-back changes no slots', () => {
    const h = createHaulSession();
    h.reconcile([a, b]);
    h.open();
    const map = h.snapshot();
    expect(h.begin(1, map.revision, 9)).toBe(true);
    expect(h.snapshot().selection?.catch).toEqual(b);
    expect(h.begin(0, map.revision, 8)).toBe(false);
    expect(h.finish(8)).toBe(false);
    expect(h.finish(9)).toBe(true);
    expect(h.snapshot().selection?.phase).toBe('inspect');
    expect(h.putBack()).toBe(true);
    expect(h.snapshot().slots).toEqual([a, b, null, null]);
  });

  it('keeps the physical slot of survivors and invalidates a replaced occurrence', () => {
    const h = createHaulSession();
    h.reconcile([a, b, c]);
    h.open();
    const revision = h.snapshot().revision;
    h.select(1, revision);
    h.reconcile([c, a, b]);
    expect(h.snapshot().revision).toBe(revision);
    expect(h.snapshot().selection?.catch).toEqual(b);
    h.reconcile([c, a, nextB]);
    const newer = h.snapshot();
    expect(newer.slots).toEqual([a, nextB, c, null]);
    expect(newer.selection).toBeNull();
    expect(h.select(1, revision)).toBe(false);
    expect(h.select(1, newer.revision)).toBe(true);
    expect(h.snapshot().selection?.catch).toEqual(nextB);
  });

  it('cannot finish a cancelled or replaced pointer and clears only the selected occurrence', () => {
    const h = createHaulSession();
    h.reconcile([a, b]);
    h.open();
    h.begin(1, h.snapshot().revision, 1);
    expect(h.cancel(2)).toBe(false);
    expect(h.cancel(1)).toBe(true);
    expect(h.finish(1)).toBe(false);
    h.begin(0, h.snapshot().revision, 2);
    h.reconcile([b]);
    expect(h.finish(2)).toBe(false);
    expect(h.snapshot().slots).toEqual([null, b, null, null]);
    h.close();
    expect(h.select(1, h.snapshot().revision)).toBe(false);
  });

  it('does not change authoritative slots from a local close or duplicate input', () => {
    const h = createHaulSession();
    h.reconcile([a, b]);
    h.open();
    expect(h.select(1, h.snapshot().revision)).toBe(true);
    expect(h.select(1, h.snapshot().revision)).toBe(false);
    const selected = h.snapshot().selection;
    h.close();
    h.open();
    expect(h.snapshot().slots).toEqual([a, b, null, null]);
    expect(h.snapshot().selection).toBeNull();
    expect(h.select(1, h.snapshot().revision)).toBe(true);
    expect(h.snapshot().selection?.epoch).not.toBe(selected?.epoch);
  });
});
