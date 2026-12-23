import { describe, expect, it } from 'vitest';
import { dropMrtNodes } from '../app/world/stage/shaders/renderPipeline';

describe('direct render path (no bloom pass)', () => {
  it('strips glow-only MRT outputs, which would otherwise replace the colour', () => {
    const glow = { mrtNode: {} as object | null, needsUpdate: false };
    const plain = { mrtNode: null, needsUpdate: false };
    const scene = {
      traverse: (visit: (o: unknown) => void) => [{ material: [glow, plain] }, {}].forEach(visit),
    };

    dropMrtNodes(scene as unknown as Parameters<typeof dropMrtNodes>[0]);

    expect(glow).toEqual({ mrtNode: null, needsUpdate: true });
    expect(plain.needsUpdate).toBe(false);
  });
});
