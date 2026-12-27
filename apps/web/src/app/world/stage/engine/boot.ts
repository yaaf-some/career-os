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
  if (typeof navigator === 'undefined' || typeof document === 'undefined') return false;
  const gpu = (navigator as MaybeGpuNavigator).gpu;
  if (!gpu?.requestAdapter) return false;
  try {
    // A real adapter does not guarantee this browser can supply a canvas. Three's WebGPU
    // backend configures the context without a null check, so reject that path before bootstrap.
    if (!document.createElement('canvas').getContext('webgpu')) return false;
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
  webGpuProbe: 'forced WebGL' | 'hardware WebGPU probe passed' | 'WebGPU probe unavailable or rejected';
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

  // When selecting WebGL, ask for the actual surface first and give it to Three. A context
  // denied by the browser is a normal still-picture fallback, not a renderer exception.
  // These attributes mirror r188 WebGLBackend.init: canvas alpha is always true for
  // performance; the renderer itself still controls opaque output with alpha:false.
  const canvas = forceWebGL ? document.createElement('canvas') : undefined;
  const context = canvas?.getContext('webgl2', {
    antialias: false,
    alpha: true,
    depth: true,
    stencil: true,
  });
  if (forceWebGL && !context) throw new Error('No WebGL 2 canvas context available');

  const renderer = new WebGPURenderer({
    ...(canvas && context ? { canvas, context } : {}),
    antialias: false,
    alpha: false,
    stencil: true,
    forceWebGL,
  });

  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;

  renderer.onDeviceLost = () => {
    renderer.setAnimationLoop(null);
    opts.onLost();
  };

  await renderer.init();
  const backend: Backend = 'isWebGPUBackend' in renderer.backend ? 'webgpu' : 'webgl2';

  // Use the actual active WebGL context. Without a renderer hint retain hardware defaults.
  const gl = backend === 'webgl2' ? renderer.domElement.getContext('webgl2') : null;
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  const software = !!(
    info &&
    gl &&
    /swiftshader|llvmpipe|softpipe/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))
  );
  const drs = new ThermalDrsController(dpr, software);
  renderer.setPixelRatio(drs.currentDpr);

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
    webGpuProbe: opts.forceWebGL
      ? 'forced WebGL'
      : hasHardwareWebGpu
        ? 'hardware WebGPU probe passed'
        : 'WebGPU probe unavailable or rejected',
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
