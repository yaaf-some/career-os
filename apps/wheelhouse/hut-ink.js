/* Google Fonts: Gloria Hallelujah's irregular capitals suit slate, Caveat stays
 legible even for small numbers, Nanum Pen Script makes light margin marks,
 and Special Elite supplies worn typewriter strikes. */
const media = {
  chalk: ['Gloria Hallelujah', '#f1ead6'],
  ink: ['Caveat', '#26243a'],
  pencil: ['Nanum Pen Script', '#4a4a52'],
  typed: ['Special Elite', '#3a3550'],
};
export async function loadHandFonts() {
  if (!document.fonts) return;
  await Promise.allSettled([
    ...Object.entries(media).map(([key, [family]]) =>
      document.fonts.load(`${key === 'ink' ? 500 : 400} 22px "${family}"`),
    ),
    document.fonts.load('700 32px Caveat'),
  ]);
}
export function mulberry32(seed) {
  let a = 2166136261;
  for (const c of String(seed)) a = Math.imul(a ^ c.charCodeAt(0), 16777619);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Coordinates are CSS pixels, y is the alphabetic baseline, rotation in degrees.
export function renderInk({
  lines,
  medium = 'ink',
  width,
  height,
  dpr = 2,
  seed = 0,
  color,
  align = 'left',
  background,
  solid = false,
}) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  background?.(ctx);
  const rand = mulberry32(seed);
  const wobble = () => rand() * 2 - 1;
  let baseline = 0;
  for (const line of lines) {
    const { size, text, medium: m = medium, rotate = 0 } = line;
    const [family, tint] = media[m];
    const hand = m === 'ink',
      chalk = m === 'chalk',
      pencil = m === 'pencil';
    ctx.save();
    ctx.fillStyle = ctx.strokeStyle = line.color || color || tint;
    ctx.font =
      (line.weight || (hand ? 500 : 400)) +
      ' ' +
      size +
      'px "' +
      (line.font || family) +
      '", ' +
      (m === 'typed' ? 'monospace' : '"Bradley Hand", cursive');
    const glyphs = Array.from(text, (c) => [c, ctx.measureText(c).width]);
    const length = glyphs.reduce((n, g) => n + g[1], 0);
    const anchor = { center: 0.5, right: 1, end: 1 }[line.align || align] || 0;
    baseline = line.y ?? baseline + size;
    const x = line.x ?? width * anchor;
    ctx.translate(x, baseline);
    ctx.rotate((rotate * Math.PI) / 180);
    const ascent = line.xHeight && ctx.measureText('x').actualBoundingBoxAscent;
    ctx.scale(
      Math.min(1, (line.maxWidth ?? (anchor ? width : width - x)) / (length || 1)),
      ascent ? line.xHeight / ascent : 1,
    );
    ctx.translate(-length * anchor, 0);
    let offset = 0;
    for (const [c, advance] of glyphs) {
      ctx.save();
      ctx.translate(offset, size * (pencil ? 0.009 * Math.sin(offset / size) : 0.012 * wobble()));
      ctx.rotate(wobble() * (hand ? 0.035 : 0.014));
      const scale = 1 + wobble() * (hand ? 0.03 : 0.012);
      ctx.scale(scale, scale);
      const strike = (alpha, dx = 0, dy = 0) => {
        ctx.globalAlpha = solid ? 1 : alpha;
        ctx.fillText(c, dx, dy);
      };
      if (chalk) {
        ctx.shadowColor = ctx.fillStyle;
        ctx.shadowBlur = size * 0.13 * dpr;
        strike(0.23, 1, 1);
        ctx.shadowBlur = 0;
        for (let i = 0; i < 3; i++) strike(0.55 + 0.35 * rand(), wobble() * 0.5, wobble() * 0.6);
      } else if (hand) {
        if (line.burn) {
          ctx.shadowColor = '#ffba69';
          ctx.shadowBlur = 2.4 * dpr;
          ctx.shadowOffsetY = 0.85 * dpr;
          strike(0.95, 0, 0);
          ctx.shadowColor = 'transparent';
        }
        ctx.lineWidth = size * 0.055;
        ctx.globalAlpha = 0.21;
        ctx.strokeText(c, 0, 0);
        strike(0.86 + rand() * 0.12);
        if (!solid && !offset && rand() < 0.4) strike(0.62, 0.25);
      } else if (pencil) strike(0.85);
      else {
        if (!solid) strike(0.22, 0.7, 0.4);
        strike(0.72 + 0.27 * rand());
      }
      ctx.restore();
      offset += advance;
    }
    if (chalk || pencil) {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.globalAlpha = chalk ? 0.78 : 0.48;
      for (let i = 0; i < length * size * 0.23; i++) {
        const r = rand() * (chalk ? 1.45 : 1);
        ctx.fillRect(rand() * length, (rand() * 1.3 - 1) * size, r, r);
      }
      ctx.globalCompositeOperation = 'source-over';
      if (chalk)
        for (let i = 0; i < length / 9; i++) {
          ctx.globalAlpha = rand() * 0.5;
          ctx.fillRect(rand() * length, wobble() * size * 0.18, 1, 1);
        }
    }
    ctx.restore();
  }
  return canvas;
}
