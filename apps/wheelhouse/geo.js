/* Shared geometry for the walk: where each painted plate sits on screen.
   Used by app.js (DOM hotspots) and scene.js (WebGL layers) so they always line up.
   Plate fractions are of the 16:9 painting: x from the left, y from the top. */
(() => {
  'use strict';
  const A = 1672 / 941;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /* L: layer file stem in L/.  fw: width of the cut-out subject as a fraction of the plate (sizes the plate).
     glow: lamps [x, y, size, warmth]; puff: steam/smoke sources [x, y, rate]; art: "new" (generated, unapproved) or "approved". */
  const stops = {
    landing: {
      L: 'landing',
      fw: 0.55,
      cx: 0.539,
      hy: 0.7,
      art: 'approved',
      plate: 'Bellwatch, inbound',
      glow: [
        [0.71, 0.16, 1.0],
        [0.53, 0.55, 0.7],
        [0.71, 0.55, 0.7],
        [0.867, 0.526, 0.8],
        [0.15, 0.5, 1.1],
      ],
      puff: [
        [0.31, 0.29, 1],
        [0.9, 0.34, 1],
      ],
    },
    hut: {
      L: 'hut',
      fw: 0.571,
      cx: 0.582,
      art: 'new',
      plate: 'Harbourmaster’s hut',
      glow: [
        [0.65, 0.6, 1.5],
        [0.454, 0.511, 0.9],
      ],
      puff: [],
    },
    shed: {
      L: 'shed',
      fw: 0.725,
      cx: 0.564,
      art: 'new',
      plate: 'Tally shed',
      glow: [
        [0.6, 0.51, 0.9],
        [0.75, 0.44, 1.5],
        [0.74, 0.56, 0.7],
      ],
      puff: [],
    },
    boiler: {
      L: 'boiler',
      fw: 0.573,
      cx: 0.581,
      art: 'new',
      plate: 'Boiler room',
      glow: [
        [0.505, 0.47, 1.0],
        [0.665, 0.47, 1.0],
        [0.45, 0.62, 1.3],
        [0.353, 0.52, 0.8],
        [0.82, 0.52, 0.8],
      ],
      puff: [[0.455, 0.135, 2]],
    },
    drawer: {
      L: 'drawer',
      fw: 0.567,
      cx: 0.584,
      art: 'new',
      plate: 'Chart drawer',
      glow: [
        [0.616, 0.383, 1.6],
        [0.61, 0.6, 1.0],
      ],
      puff: [],
    },
    loft: {
      L: 'loft',
      fw: 0.571,
      cx: 0.582,
      art: 'new',
      plate: 'Net loft',
      glow: [
        [0.47, 0.52, 1.1],
        [0.768, 0.52, 1.1],
        [0.41, 0.49, 0.9],
        [0.62, 0.31, 1.4],
      ],
      puff: [],
    },
    lamp: {
      L: 'lamp',
      fw: 0.57,
      cx: 0.582,
      art: 'new',
      plate: 'Lamp post',
      glow: [
        [0.51, 0.275, 1.9],
        [0.6, 0.69, 0.8],
      ],
      puff: [],
    },
    end: {
      L: 'end',
      fw: 0.55,
      cx: 0.548,
      hy: 0.7,
      art: 'approved',
      plate: 'Millhaven, the yard',
      glow: [
        [0.58, 0.28, 0.9],
        [0.42, 0.4, 0.8],
        [0.74, 0.3, 0.9],
      ],
      puff: [
        [0.69, 0.11, 2],
        [0.6, 0.16, 1],
        [0.335, 0.26, 1],
      ],
    },
  };

  /* geometry for a viewport: every stop shares the plate baseline; S is the spacing between stops. */
  function layout(vw, vh, ids) {
    /* wide screens: plates must cover the full width (so no bare bars at the sides or bottom), landing lower on the screen */
    const wide = vw / vh > 1.2;
    const bottom = Math.round(vh * (wide ? 0.97 : 0.84));
    const coverFor = (cx) => (wide ? (vw * 1.04) / (1 - 2 * Math.abs(cx - 0.5)) : 0); // just wide enough that the shifted plate still spans the screen
    const S = clamp(Math.min((vw * 1.3) / 0.575, vh * 0.95 * A) * 0.78, 480, 1700);
    const rects = ids.map((id) => {
      const s = stops[id];
      const Wp = clamp((vw * 1.22) / s.fw, 500, Math.max(vh * 0.95 * A, coverFor(s.cx)));
      const Hp = Wp / A;
      return { id, Wp, Hp, top: bottom - Hp, off: -(s.cx - 0.5) * Wp };
    });
    return { S, bottom, wide, rects, x: (i) => vw / 2 + i * S };
  }

  window.WLG = { stops, layout, A };
})();
