import { describe, expect, it } from 'vitest';
import type { Job } from '@/api/api';
import { canReceive, emptyWorkbench, moveCatch, receiveCatch, undoMove } from '../app/world/workbenchState';

const job = (id: string, company: string) => ({ id, title: 'Platform Engineer', company }) as Job;
describe('fictional physical catch workbench', () => {
  it('only lands passed role IDs, no duplicate, receiving and total capacity enforced', () => {
    const a = job('a', 'Alpha'),
      b = job('b', 'Beta'),
      c = job('c', 'Gamma'),
      d = job('d', 'Delta');
    let s = emptyWorkbench();
    expect(s.items).toEqual([]);
    s = receiveCatch(s, a);
    expect(receiveCatch(s, a)).toBe(s);
    s = receiveCatch(receiveCatch(s, b), c);
    expect(canReceive(s)).toBe(false);
    expect(receiveCatch(s, d)).toBe(s);
    s = moveCatch(s, a.id, 'slot_review_0');
    expect(canReceive(s)).toBe(true);
    s = receiveCatch(s, d);
    expect(s.items.map((i) => i.job.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(canReceive(s)).toBe(false);
  });
  it('rejects Undo if a newer catch filled the source slot without mutating either ID', () => {
    const a = job('a', 'Alpha'),
      b = job('b', 'Beta');
    let s = receiveCatch(emptyWorkbench(), a);
    s = moveCatch(s, 'a', 'slot_review_0');
    s = receiveCatch(s, b);
    expect(undoMove(s)).toBe(s);
    expect(s.items.map((i) => [i.job.id, i.slot])).toEqual([
      ['a', 'slot_review_0'],
      ['b', 'slot_in_0'],
    ]);
  });
  it('valid move/undo retain exact role identity, reject occupied and stale destinations', () => {
    const a = job('a', 'Alpha'),
      b = job('b', 'Beta');
    let s = receiveCatch(receiveCatch(emptyWorkbench(), a), b);
    expect(moveCatch(s, 'missing', 'slot_later_0')).toBe(s);
    expect(moveCatch(s, 'a', 'slot_in_1')).toBe(s);
    s = moveCatch(s, 'a', 'slot_later_0');
    expect(s.items.find((i) => i.slot === 'slot_later_0')?.job).toBe(a);
    s = undoMove(s);
    expect(s.items.find((i) => i.slot === 'slot_in_0')?.job).toBe(a);
    expect(s.items.find((i) => i.slot === 'slot_in_1')?.job).toBe(b);
  });
});
