import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import MeasurePanel from '@/app/world/MeasurePanel';
import type { BoatScene } from '@/app/world/stage/boatScene';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function scene() {
  return {
    setAutoTarget: vi.fn(),
    setMeasure: vi.fn(),
    measureSupports: vi.fn(() => true),
    measureFrameCount: vi.fn(() => 1),
    measureContext: vi.fn(() => 'WebGL 2'),
  };
}

it('shows an incomplete receipt even if the first switch throws synchronously, and permits retry', () => {
  const initial = scene();
  initial.setMeasure.mockImplementationOnce(() => {
    throw new Error('compile failed');
  });
  render(<MeasurePanel getScene={() => initial as unknown as BoatScene} live still={false} />);
  fireEvent.click(screen.getByRole('button', { name: 'Start' }));
  expect(screen.getByRole('status').textContent).toContain('compile failed');
  expect(screen.getByText(/INCOMPLETE \(invalid benchmark\)/)).toBeTruthy();
  expect(initial.setMeasure).toHaveBeenLastCalledWith(null);
  fireEvent.click(screen.getByRole('button', { name: 'Run again' }));
  expect(screen.getByRole('region', { name: 'Speed test running' })).toBeTruthy();
});

it('does not restore switches on a different renderer after the active scene is replaced', () => {
  let next: FrameRequestCallback | undefined;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((fn) => {
    next = fn;
    return 1;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {
    next = undefined;
  });
  const first = scene(),
    second = scene();
  let current = first;
  render(<MeasurePanel getScene={() => current as unknown as BoatScene} live still={false} />);
  fireEvent.click(screen.getByRole('button', { name: 'Start' }));
  current = second;
  act(() => next?.(20));
  expect(screen.getByRole('status').textContent).toContain('Renderer replaced');
  expect(screen.getByText(/INCOMPLETE \(invalid benchmark\)/)).toBeTruthy();
  expect(second.setMeasure).not.toHaveBeenCalled();
  expect(first.setMeasure).toHaveBeenCalledTimes(1);
});

it('records scene loss and a failed restoration instead of marking the benchmark done', () => {
  const first = scene();
  const { rerender } = render(
    <MeasurePanel getScene={() => first as unknown as BoatScene} live still={false} />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Start' }));
  first.setMeasure.mockImplementationOnce(() => {
    throw new Error('restore failed');
  });
  rerender(<MeasurePanel getScene={() => first as unknown as BoatScene} live={false} still={false} />);
  expect(screen.getByText(/INCOMPLETE \(invalid benchmark\)/).textContent).toContain(
    'The 3D scene stopped; Could not restore scene: restore failed',
  );
  expect(first.setMeasure).toHaveBeenLastCalledWith(null);
});

it('names a reported renderer loss and never presents a success receipt', () => {
  const first = scene();
  const { rerender } = render(
    <MeasurePanel getScene={() => first as unknown as BoatScene} live still={false} rendererLosses={0} />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Start' }));
  rerender(<MeasurePanel getScene={() => null} live={false} still={false} rendererLosses={1} />);
  expect(screen.getByText(/INCOMPLETE \(invalid benchmark\)/).textContent).toContain(
    'GPU device/context lost',
  );
  expect(screen.getByRole('status').textContent).toContain('GPU device/context lost');
  expect(first.setMeasure).toHaveBeenCalledTimes(1);
});
