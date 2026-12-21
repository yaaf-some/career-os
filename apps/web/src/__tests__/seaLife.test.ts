import { describe, expect, it } from 'vitest';
import { rainAmount } from '@/app/world/stage/shaders/seaLife';

describe('sea life', () => {
  it('rains only in heavy swell', () => {
    expect(rainAmount(0)).toBe(0);
    expect(rainAmount(0.55)).toBe(0);
    expect(rainAmount(1)).toBe(1);
    expect(rainAmount(0.72)).toBeGreaterThan(0.3);
  });
});
