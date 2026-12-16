import { expect, it, vi } from 'vitest';
import { captureFrameIntervals } from '@/app/world/frameCapture';

it('reports first and last active minutes without counting the hidden gap as a frame', () => {
  let callback: FrameRequestCallback | undefined;
  const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((next) => {
    callback = next;
    return 1;
  });
  const cancelFrame = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {
    callback = undefined;
  });
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const report = vi.fn();
  let backend = 'webgpu';
  const cancel = captureFrameIntervals(() => backend, report);

  function frame(at: number) {
    clock.mockReturnValue(at);
    expect(callback).toBeDefined();
    callback?.(at);
  }

  function setHidden(at: number, value: boolean) {
    clock.mockReturnValue(at);
    hidden.mockReturnValue(value);
    document.dispatchEvent(new Event('visibilitychange'));
  }

  try {
    frame(0);
    frame(16);
    frame(83);
    frame(540_000);
    setHidden(540_000, true);
    expect(callback).toBeUndefined();
    setHidden(660_000, false);
    backend = 'webgl2';
    frame(660_020);
    frame(660_053);
    setHidden(660_053, true);
    setHidden(720_053, false);
    expect(report).not.toHaveBeenCalled();
    frame(780_000);

    expect(report).toHaveBeenCalledExactlyOnceWith({
      first: { samples: 2, p50: 16, p95: 67, missed: 1 },
      last: { samples: 1, p50: 33, p95: 33, missed: 0 },
      backends: ['webgpu', 'webgl2'],
      resumes: 2,
      slowestResumeMs: 59_947,
    });
    expect(callback).toBeUndefined();
  } finally {
    cancel();
    request.mockRestore();
    cancelFrame.mockRestore();
    clock.mockRestore();
    hidden.mockRestore();
  }
});
