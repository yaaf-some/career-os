import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import manifest from '@career-os/assets/manifest.json';
import { expect, it } from 'vitest';
import { checkLandmarkClearance } from '@/app/world/stage/shaders/landmarkClearance';

it('keeps occupied buildings clear of the rendered rock faces at both levels of detail', async () => {
  function bytes(id: 'lastwatch' | 'sunken' | 'bellwatch') {
    const file = manifest.assets[id].export.file.split('/').pop() as string;
    return new Uint8Array(readFileSync(resolve(__dirname, '../../public/models', file)));
  }
  expect(
    await checkLandmarkClearance({
      lastwatch: bytes('lastwatch'),
      sunken: bytes('sunken'),
      bellwatch: bytes('bellwatch'),
    }),
  ).toEqual([]);
});
