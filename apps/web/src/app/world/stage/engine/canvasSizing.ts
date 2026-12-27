type CanvasSizeTarget = {
  setDrawingBufferSize(width: number, height: number, pixelRatio: number): void;
  domElement: { style: { width: string; height: string } };
};

/**
 * A canvas size assignment clears its backing buffer even if the size is unchanged.
 * Apply the latest logical size and DPR together from the draw callback only.
 */
export function createCanvasSizeApplier(
  renderer: CanvasSizeTarget,
  updateProjection: (width: number, height: number) => void,
) {
  let last: { width: number; height: number; dpr: number } | undefined;
  return (width: number, height: number, dpr: number) => {
    const logicalChange = last?.width !== width || last?.height !== height;
    if (!logicalChange && last?.dpr === dpr) return;
    renderer.setDrawingBufferSize(width, height, dpr);
    if (logicalChange) {
      renderer.domElement.style.width = `${width}px`;
      renderer.domElement.style.height = `${height}px`;
      updateProjection(width, height);
    }
    last = { width, height, dpr };
  };
}

/** A diagnostic restores the exact requested scale it inherited, even if DRS had a queued size. */
export function createMeasureScaleController() {
  let originalDpr: number | undefined;
  return (run: { fullScale: boolean } | null, targetDpr: number, deviceDpr: number) => {
    if (run) {
      originalDpr ??= targetDpr;
      return run.fullScale ? deviceDpr : originalDpr;
    }
    const restored = originalDpr ?? targetDpr;
    originalDpr = undefined;
    return restored;
  };
}
