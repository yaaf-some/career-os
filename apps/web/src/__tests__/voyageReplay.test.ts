import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DOCK_APPROACH } from '../app/world/stage/dockPose';
import { rejectRoute, replayVoyage, replayWharfImpact, VOYAGE_SEED } from './fixtures/voyageReplay';
import expected from './fixtures/voyageReplay.expected.json';

const POSITION_TOLERANCE = 0.001;
const ANGLE_TOLERANCE = 0.001;
function compareBaseline(receipt: ReturnType<typeof replayVoyage>, baseline: typeof expected.voyage) {
  // Discrete arrival ticks and the authored command stream must match. Compare
  // measured coordinates with explicit absolute tolerances rather than a brittle
  // platform-specific hash of raw floating-point bytes.
  expect(receipt.tick).toBe(baseline.ticks);
  expect(receipt.traceHash).toBe(baseline.traceHash);
  expect(receipt.rawCheckpoints.map(({ label, tick }) => ({ label, tick }))).toEqual(
    baseline.checkpoints.map(({ label, tick }) => ({ label, tick })),
  );
  for (const [index, point] of receipt.rawCheckpoints.entries()) {
    const golden = baseline.checkpoints[index];
    for (const field of ['x', 'z', 'speed', 'vx', 'vz'] as const)
      expect(Math.abs(point.boat[field] - golden[field]), `${point.label} ${field}`).toBeLessThanOrEqual(
        POSITION_TOLERANCE,
      );
    for (const field of ['yaw', 'pitch', 'roll', 'bank'] as const) {
      const delta = point.boat[field] - golden[field];
      expect(
        Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))),
        `${point.label} ${field}`,
      ).toBeLessThanOrEqual(ANGLE_TOLERANCE);
    }
    expect(Math.abs(point.waterY - golden.waterY), `${point.label} waterY`).toBeLessThanOrEqual(
      POSITION_TOLERANCE,
    );
  }
}

describe('fixed-step deterministic voyage replay', () => {
  it('replays the actual ECS, wharf route, role float and ring with repeatable receipts', () => {
    const receipt = replayVoyage();
    expect(replayVoyage()).toEqual(receipt);
    compareBaseline(receipt, expected.voyage);
    expect(receipt.roleId).toBe('fixture-voyage-role');
    expect(receipt.trace.length).toBeGreaterThan(7);
    expect(receipt.tick).toBeLessThan(7200);
    expect(replayVoyage(VOYAGE_SEED + 1).receiptHash).not.toBe(receipt.receiptHash);
  });

  it('checks real hull clearance at every fixed step and detects disabled wharf collision', () => {
    const receipt = replayWharfImpact();
    expect(replayWharfImpact()).toEqual(receipt);
    compareBaseline(receipt, expected.impact);
    expect(() => replayWharfImpact(false)).toThrow('swept wharf collision');
  });

  it('rejects an impossible target and bounded incomplete voyage', () => {
    expect(() => rejectRoute({ x: 0, z: 0 })).toThrow('route rejected');
    expect(() => rejectRoute(DOCK_APPROACH, 1)).toThrow('unreached waypoint');
  });
});

it('emits a machine-readable receipt only when a test output path is explicitly supplied', () => {
  const voyage = replayVoyage();
  const impact = replayWharfImpact();
  const negative = (fn: () => unknown) => {
    try {
      fn();
    } catch (error) {
      if (error instanceof Error) return error.message;
      throw error;
    }
    throw new Error('negative control unexpectedly passed');
  };
  const data = {
    schema: 1,
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    voyage,
    impact,
    negativeControls: {
      disabledWharf: negative(() => replayWharfImpact(false)),
      insideTarget: negative(() => rejectRoute({ x: 0, z: 0 })),
      insufficientTicks: negative(() => rejectRoute(DOCK_APPROACH, 1)),
      alteredSeedHash: replayVoyage(VOYAGE_SEED + 1).receiptHash,
    },
  };
  expect(data.negativeControls.disabledWharf).toContain('swept wharf collision');
  expect(data.negativeControls.insideTarget).toContain('route rejected');
  expect(data.negativeControls.insufficientTicks).toContain('unreached waypoint');
  compareBaseline(voyage, expected.voyage);
  compareBaseline(impact, expected.impact);
  const path = process.env.VOYAGE_RECEIPT_PATH;
  if (path) {
    const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
    const packageVersion = (name: string): string =>
      JSON.parse(readFileSync(`node_modules/${name}/package.json`, 'utf8')).version;
    const receipt = {
      ...data,
      outcome: 'pass',
      tolerances: { position: POSITION_TOLERANCE, angle: ANGLE_TOLERANCE, arrivalTicks: 0 },
      source: {
        head: git('rev-parse', 'HEAD'),
        tree: git('rev-parse', 'HEAD^{tree}'),
        dirty: !!git('status', '--porcelain', '--untracked-files=all'),
        harnessDirty: !!git(
          'status',
          '--porcelain',
          '--untracked-files=all',
          '--',
          'src/__tests__/voyageReplay.test.ts',
          'src/__tests__/fixtures/voyageReplay.ts',
          'src/__tests__/fixtures/voyageReplay.expected.json',
        ),
      },
      toolchain: {
        vitest: packageVersion('vitest'),
        koota: packageVersion('koota'),
        typescript: packageVersion('typescript'),
      },
      command:
        'cd apps/web && VOYAGE_RECEIPT_PATH=<local-output.json> ./node_modules/.bin/vitest run src/__tests__/voyageReplay.test.ts',
    };
    writeFileSync(path, `${JSON.stringify(receipt, null, 2)}\n`);
  }
});
