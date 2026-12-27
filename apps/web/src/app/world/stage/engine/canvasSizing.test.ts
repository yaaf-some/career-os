import { describe, expect, it, vi } from 'vitest';
import { createCanvasSizeApplier, createMeasureScaleController } from './canvasSizing';

function fixture() {
  const renderer = {
    setDrawingBufferSize: vi.fn(),
    domElement: { style: { width: '', height: '' } },
  };
  const projection = vi.fn();
  return { renderer, projection, apply: createCanvasSizeApplier(renderer, projection) };
}

describe('canvas backing size', () => {
  it('does not invalidate on repeated same-size observer or draw', () => {
    const { renderer, projection, apply } = fixture();
    apply(402, 681, 2);
    apply(402, 681, 2);
    apply(402, 681, 2);
    expect(renderer.setDrawingBufferSize).toHaveBeenCalledTimes(1);
    expect(renderer.setDrawingBufferSize).toHaveBeenCalledWith(402, 681, 2);
    expect(projection).toHaveBeenCalledTimes(1);
  });

  it('applies DPR changes once without changing logical CSS size or projection', () => {
    const { renderer, projection, apply } = fixture();
    apply(402, 681, 2);
    apply(402, 681, 1.5);
    apply(402, 681, 1.5);
    expect(renderer.setDrawingBufferSize.mock.calls).toEqual([
      [402, 681, 2],
      [402, 681, 1.5],
    ]);
    expect(renderer.domElement.style).toEqual({ width: '402px', height: '681px' });
    expect(projection).toHaveBeenCalledTimes(1);
  });

  it('applies simultaneous resize and DPR change atomically and updates projection', () => {
    const { renderer, projection, apply } = fixture();
    apply(402, 681, 2);
    apply(681, 402, 1.25);
    expect(renderer.setDrawingBufferSize.mock.calls).toEqual([
      [402, 681, 2],
      [681, 402, 1.25],
    ]);
    expect(renderer.domElement.style).toEqual({ width: '681px', height: '402px' });
    expect(projection.mock.calls).toEqual([
      [402, 681],
      [681, 402],
    ]);
  });
});

it('restores the exact initial requested scale after a full-resolution diagnostic', () => {
  const scale = createMeasureScaleController();
  expect(scale({ fullScale: true }, 1.5, 3)).toBe(3);
  expect(scale({ fullScale: true }, 3, 3)).toBe(3);
  expect(scale(null, 3, 3)).toBe(1.5);
  expect(scale(null, 2, 3)).toBe(2);
});

it('keeps the inherited scale in an ordinary diagnostic and captures a new value for the next run', () => {
  const scale = createMeasureScaleController();
  expect(scale({ fullScale: false }, 1.25, 3)).toBe(1.25);
  expect(scale({ fullScale: false }, 1.25, 3)).toBe(1.25);
  expect(scale(null, 1.25, 3)).toBe(1.25);
  expect(scale({ fullScale: true }, 2, 3)).toBe(3);
  expect(scale(null, 3, 3)).toBe(2);
});
