/*
 * palette.js — the color-palette problem for MAP-Elites.
 *
 * Genome      : 5 colors, each { h: 0..360, s: 0..1, l: 0..1 } (HSL)
 * Descriptors : [warmth, contrast], both in [0, 1]  -> the two grid axes
 * Fitness     : harmony score in [0, 1]             -> what each cell competes on
 */
(function (root) {
  'use strict';

  const PALETTE_SIZE = 5;

  // Hue gaps that color theory calls harmonious:
  // 0 (monochrome), 30 (analogous), 120 (triadic), 150 (split-complementary), 180 (complementary).
  const HARMONIC_ANGLES = [0, 30, 120, 150, 180];
  const MAX_ANGLE_ERROR = 45; // furthest any gap can be from the nearest harmonic angle

  const WEIGHTS = { hue: 0.45, distinct: 0.35, saturation: 0.20 };

  const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);
  const wrapHue = (h) => ((h % 360) + 360) % 360;

  /** Box-Muller gaussian using the supplied rng. */
  function gaussian(rng) {
    let u = 0;
    while (u === 0) u = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
  }

  // ---------------------------------------------------------------- genome

  function randomColor(rng) {
    return { h: rng() * 360, s: rng(), l: rng() };
  }

  function randomPalette(rng) {
    return Array.from({ length: PALETTE_SIZE }, () => randomColor(rng));
  }

  /**
   * Mutation: each color has a 30% chance of a small gaussian nudge
   * (hue sd 20 degrees, saturation/lightness sd 0.08); at least one color always changes.
   * With 10% probability one color is replaced outright (a bigger jump).
   */
  function mutatePalette(palette, rng) {
    const child = palette.map((c) => ({ ...c }));
    let changed = false;
    for (const c of child) {
      if (rng() < 0.3) { nudge(c, rng); changed = true; }
    }
    if (!changed) nudge(child[Math.floor(rng() * PALETTE_SIZE)], rng);
    if (rng() < 0.1) child[Math.floor(rng() * PALETTE_SIZE)] = randomColor(rng);
    return child;
  }

  function nudge(c, rng) {
    c.h = wrapHue(c.h + gaussian(rng) * 20);
    c.s = clamp(c.s + gaussian(rng) * 0.08, 0, 1);
    c.l = clamp(c.l + gaussian(rng) * 0.08, 0, 1);
  }

  // ---------------------------------------------------------------- color math

  function hslToRgb({ h, s, l }) {
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
    return [f(0), f(8), f(4)]; // 0..1 each
  }

  function toHex(c) {
    return '#' + hslToRgb(c).map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
  }

  // sRGB -> CIELAB, so "how different do two colors look" is roughly perceptual.
  function rgbToLab([r, g, b]) {
    const lin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    const R = lin(r), G = lin(g), B = lin(b);
    const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
    const Y = (0.2126 * R + 0.7152 * G + 0.0722 * B) / 1.0;
    const Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
    const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
  }

  function deltaE(a, b) {
    const A = rgbToLab(hslToRgb(a)), B = rgbToLab(hslToRgb(b));
    return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]);
  }

  // ---------------------------------------------------------------- descriptors

  /**
   * Warmth: saturation-weighted average of cos(hue - 30 degrees).
   * Orange (30) = +1, blue-cyan (210) = -1, grays count as neutral.
   * Mapped from [-1, 1] to [0, 1].
   */
  function warmth(palette) {
    const w = palette.reduce((sum, c) => sum + c.s * Math.cos(((c.h - 30) * Math.PI) / 180), 0) / palette.length;
    return (w + 1) / 2;
  }

  /** Contrast: lightness range, max(l) - min(l). Already in [0, 1]. */
  function contrast(palette) {
    const ls = palette.map((c) => c.l);
    return Math.max(...ls) - Math.min(...ls);
  }

  // ---------------------------------------------------------------- fitness

  /**
   * Hue harmony: for every pair of colors, how close their hue gap is to a
   * harmonic angle. Pairs are weighted by how saturated they are, because
   * the hue of a near-gray color is invisible.
   */
  function hueHarmony(palette) {
    let total = 0, weightSum = 0;
    for (let i = 0; i < palette.length; i++) {
      for (let j = i + 1; j < palette.length; j++) {
        let gap = Math.abs(palette[i].h - palette[j].h) % 360;
        if (gap > 180) gap = 360 - gap;
        const err = Math.min(...HARMONIC_ANGLES.map((a) => Math.abs(gap - a)));
        const w = Math.min(palette[i].s, palette[j].s) + 1e-6;
        total += w * (1 - err / MAX_ANGLE_ERROR);
        weightSum += w;
      }
    }
    return total / weightSum;
  }

  /**
   * Distinctness: the closest pair of colors should still be clearly different.
   * deltaE of about 20 is a clearly visible difference, so it scores 1.
   */
  function distinctness(palette) {
    let minDE = Infinity;
    for (let i = 0; i < palette.length; i++)
      for (let j = i + 1; j < palette.length; j++) minDE = Math.min(minDE, deltaE(palette[i], palette[j]));
    return clamp(minDE / 20, 0, 1);
  }

  /** Saturation comfort: a mean saturation near 0.55 scores best; all-neon or all-gray loses points. */
  function saturationComfort(palette) {
    const mean = palette.reduce((s, c) => s + c.s, 0) / palette.length;
    return clamp(1 - Math.abs(mean - 0.55) / 0.55, 0, 1);
  }

  function evaluatePalette(palette) {
    const hue = hueHarmony(palette);
    const distinct = distinctness(palette);
    const saturation = saturationComfort(palette);
    const fitness = WEIGHTS.hue * hue + WEIGHTS.distinct * distinct + WEIGHTS.saturation * saturation;
    return {
      fitness,
      descriptors: [warmth(palette), contrast(palette)],
      details: { hue, distinct, saturation },
    };
  }

  const api = {
    PALETTE_SIZE, WEIGHTS, HARMONIC_ANGLES,
    randomPalette, mutatePalette, evaluatePalette,
    warmth, contrast, hueHarmony, distinctness, saturationComfort,
    hslToRgb, toHex, deltaE,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Palette = api;
})(typeof self !== 'undefined' ? self : this);
