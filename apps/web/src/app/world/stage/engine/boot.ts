import { Timer, WebGPURenderer } from 'three/webgpu';
import type { Backend } from './bridge';
import { ThermalDrsController } from './drs';

/**
 * WebGPU adapter probe, `WebGPURenderer` bootstrap (`antialias: false`, `alpha: false`),
 * `THREE.Timer`, Thermal DRS controller, and `document.hidden` loop pause (`ADR-049`).
 */

type MaybeGpuNavigator = Navigator & {
  gpu?: {
    requestAdapter?: () => Promise<{ info?: { isFallbackAdapter?: boolean } } | null>;
  };
};

/**
 * Probes for a real hardware WebGPU adapter so headless/software environments fall back cleanly
 * via `forceWebGL: true`.
 */
export async function probeWebGpuAdapter(): Promise<boolean> {
  if (typeof navigator === 'undefined') return false;
  const gpu = (navigator as MaybeGpuNavigator).gpu;
  if (!gpu?.requestAdapter) return false;
  try {
    const adapter = await gpu.requestAdapter();
    if (!adapter) return false;
    if (adapter.info?.isFallbackAdapter === true) return false;
    return true;
  } catch {
    return false;
  }
}

export type BootOptions = {
  forceWebGL: boolean;
  onLost: () => void;
};

export type BootedRenderer = {
  renderer: WebGPURenderer;
  backend: Backend;
  timer: Timer;
  drs: ThermalDrsController;
  startLoop: (tick: (nowMs: number) => void) => void;
  stopLoop: () => void;
  onVisibility: (listener: (hidden: boolean) => void) => () => void;
  dispose: () => void;
};

export async function bootRenderer(opts: BootOptions): Promise<BootedRenderer> {
  const hasHardwareWebGpu = opts.forceWebGL ? false : await probeWebGpuAdapter();
  const forceWebGL = opts.forceWebGL || !hasHardwareWebGpu;

  const renderer = new WebGPURenderer({
    antialias: false,
    alpha: false,
    forceWebGL,
  });

  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const drs = new ThermalDrsController(dpr);
  renderer.setPixelRatio(drs.currentDpr);

  renderer.onDeviceLost = () => {
    renderer.setAnimationLoop(null);
    opts.onLost();
  };

  await renderer.init();
  const backend: Backend = 'isWebGPUBackend' in renderer.backend ? 'webgpu' : 'webgl2';

  const timer = new Timer();
  if (typeof document !== 'undefined') {
    timer.connect(document);
  }

  let activeTick: ((nowMs: number) => void) | null = null;
  let running = false;
  const visibilityListeners = new Set<(hidden: boolean) => void>();

  const startLoop = (tick: (nowMs: number) => void) => {
    activeTick = tick;
    running = true;
    if (typeof document !== 'undefined' && document.hidden) {
      renderer.setAnimationLoop(null);
      return;
    }
    renderer.setAnimationLoop(tick);
  };

  const stopLoop = () => {
    running = false;
    activeTick = null;
    renderer.setAnimationLoop(null);
  };

  const handleVisibility = () => {
    if (typeof document === 'undefined') return;
    const hidden = document.hidden;
    if (hidden) {
      renderer.setAnimationLoop(null);
    } else if (running && activeTick) {
      timer.reset();
      renderer.setAnimationLoop(activeTick);
    }
    for (const fn of visibilityListeners) fn(hidden);
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility);
  }

  return {
    renderer,
    backend,
    timer,
    drs,
    startLoop,
    stopLoop,
    onVisibility: (listener) => {
      visibilityListeners.add(listener);
      return () => visibilityListeners.delete(listener);
    },
    dispose: () => {
      stopLoop();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
      visibilityListeners.clear();
      timer.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
