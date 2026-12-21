import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PINES_URL } from '@/app/world/stage/shaders/pinesGlb';

describe('cove pine model', () => {
  it('points at a file that ships in public/models', () => {
    expect(existsSync(resolve(__dirname, '../../public', PINES_URL.slice(1)))).toBe(true);
  });
});
