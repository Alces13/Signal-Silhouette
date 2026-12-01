/* ---------- Circuit Bend: simulated bent-camera faults, applied to the working RGBA frame ---------- */
const GL = (() => {
  const KEYS = ['g_hue', 'g_inv', 'g_bit', 'g_scan', 'g_tear', 'g_ghost', 'g_block', 'g_hsync', 'g_vroll', 'g_bars', 'g_static', 'g_drop'];
  const hh = (a, b, c) => { let h = (a * 374761393 + b * 668265263 + c * 1442695041) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; h = Math.imul(h ^ (h >>> 15), 2246822519); h ^= h >>> 13; return (h >>> 0) / 4294967296; };
  const active = G => KEYS.some(k => G[k] > 0);
  const newState = () => ({ prev: null, raw: null, w: 0, h: 0 });
  const STATE = newState();   // the preview's state; other canvases (the desktop) pass their own
  const reset = (st = STATE) => { st.prev = st.raw = null; };

  function shiftRow(src, dst, W, y, dx) {
    const row = y * W * 4, s = src.subarray(row, row + W * 4);
    dx = ((Math.round(dx) % W) + W) % W;
    if (!dx) { dst.set(s, row); return; }
    dst.set(s.subarray((W - dx) * 4), row);
    dst.set(s.subarray(0, (W - dx) * 4), row + dx * 4);
  }
  /* hue rotation around the grey axis of the RGB cube (shifts brightness of saturated colours too) */
  function hueMatrix(ang) {
    const c = Math.cos(ang), s = Math.sin(ang), k = (1 - c) / 3, q = Math.sqrt(1 / 3) * s;
    return [c + k, k - q, k + q, k + q, c + k, k - q, k - q, k + q, c + k];
  }
  const neon = h => { const f = n => { const k = (n + h * 6) % 6; return 255 * (1 - Math.max(0, Math.min(k, 4 - k, 1))); }; return [f(5), f(3), f(1)]; };
  /* img: ImageData (modified in place). G: params. f: frame number (int). */
  function apply(img, G, f, st) {
    const state = st || STATE;
    if (!active(G)) return img;
    const W = img.width, H = img.height, d = img.data, S = (G.g_seed | 0) * 7919, ch = G.g_chaos;
    const R = (k, j = 0) => hh(f + S, k, j);           // per-frame random
    if (state.w !== W || state.h !== H) { reset(state); state.w = W; state.h = H; }
    const raw = G.g_drop > 0 ? d.slice() : null;           // clean frame, for freeze
    if (!state.tmp || state.tmp.length !== d.length) state.tmp = new Uint8ClampedArray(d.length);
    const tmp = state.tmp;
    const fire = (k, s) => R(k, 99) < Math.min(1, ch * (0.35 + s));

    // V-Roll: whole picture rolls vertically, dark seam bar
    if (G.g_vroll > 0) {
      const off = Math.floor((f * G.g_vroll * 0.035 + R(1) * 0.004) * H) % H, bar = Math.max(1, Math.round(H * 0.035 * G.g_vroll));
      for (let y = 0; y < H; y++) {
        const sy = (y + off) % H, row = y * W * 4;
        tmp.set(d.subarray(sy * W * 4, (sy + 1) * W * 4), row);
        if (sy < bar) for (let i = row; i < row + W * 4; i += 4) { tmp[i] *= 0.08; tmp[i + 1] *= 0.08; tmp[i + 2] *= 0.08; tmp[i + 3] = 255; }
      }
      d.set(tmp);
    }
    // H-Sync: every row drifts along a wave, with occasional hard jolts
    if (G.g_hsync > 0) {
      const amp = G.g_hsync * W * 0.08, fr = 1 + R(2) * 3, ph = f * 0.35 + R(3) * 6.28, jolt = fire(4, G.g_hsync) ? (R(5) - 0.5) * W * 0.3 * G.g_hsync : 0, jy = R(6) * H;
      for (let y = 0; y < H; y++) shiftRow(d, tmp, W, y, Math.sin(y / H * fr * 6.283 + ph) * amp + (y > jy ? jolt : 0));
      d.set(tmp);
    }
    // Scanline Shift: bands of rows slide sideways
    if (G.g_scan > 0) {
      tmp.set(d);
      const n = 1 + Math.floor(G.g_scan * 14);
      for (let b = 0; b < n; b++) {
        if (!fire(10 + b, G.g_scan)) continue;
        const y0 = Math.floor(R(20, b) * H), bh = Math.max(1, Math.round(H * (0.005 + R(21, b) * 0.06))), dx = (R(22, b) - 0.5) * W * 0.5 * G.g_scan;
        for (let y = y0; y < Math.min(H, y0 + bh); y++) shiftRow(d, tmp, W, y, dx);
      }
      d.set(tmp);
    }
    // Tear: picture splits at a line; lower part offset, a run of rows repeats (stretch)
    if (G.g_tear > 0 && fire(30, G.g_tear)) {
      const ty = Math.floor(R(31) * H * 0.9), dx = (R(32) - 0.5) * W * 0.5 * G.g_tear, run = Math.floor(R(33) * H * 0.35 * G.g_tear);
      tmp.set(d);
      for (let y = ty; y < H; y++) shiftRow(d, tmp, W, y < ty + run ? ty : y, dx);
      for (let y = ty; y < Math.min(H, ty + run); y++) tmp.copyWithin(y * W * 4, ty * W * 4, (ty + 1) * W * 4);
      d.set(tmp);
    }
    // Block Shift: rectangles copied to wrong places
    if (G.g_block > 0) {
      const n = Math.floor(G.g_block * 28 * (0.4 + ch));
      if (!state.src || state.src.length !== d.length) state.src = new Uint8ClampedArray(d.length);
      const src = state.src; src.set(d);
      for (let b = 0; b < n; b++) {
        const bw = Math.max(2, Math.round(W * (0.02 + R(40, b) * 0.14))), bh = Math.max(2, Math.round(H * (0.01 + R(41, b) * 0.08)));
        const sx = Math.floor(R(42, b) * (W - bw)), sy = Math.floor(R(43, b) * (H - bh));
        const tx = Math.max(0, Math.min(W - bw, sx + Math.round((R(44, b) - 0.5) * W * 0.3))), ty = Math.max(0, Math.min(H - bh, sy + Math.round((R(45, b) - 0.5) * H * 0.1)));
        for (let y = 0; y < bh; y++) d.set(src.subarray(((sy + y) * W + sx) * 4, ((sy + y) * W + sx + bw) * 4), ((ty + y) * W + tx) * 4);
      }
    }
    // Ghost: previous frame (or self) offset and mixed in
    if (G.g_ghost > 0) {
      const prev = state.prev && state.prev.length === d.length ? state.prev : d.slice();
      const ox = Math.round(W * 0.025 * G.g_ghost) + 1, mi = Math.round(0.65 * G.g_ghost * 256), mk = 256 - mi, keep = d.slice();
      for (let y = 0; y < H; y++) {
        const row = y * W * 4;
        for (let x = 0; x < W; x++) {
          const o = row + x * 4, p = row + (x > ox ? x - ox : 0) * 4;
          d[o] = (d[o] * mk + prev[p] * mi) >> 8; d[o + 1] = (d[o + 1] * mk + prev[p + 1] * mi) >> 8; d[o + 2] = (d[o + 2] * mk + prev[p + 2] * mi) >> 8;
          const pa = (prev[p + 3] * mi) >> 8; if (pa > d[o + 3]) d[o + 3] = pa;
        }
      }
      state.prev = keep;
    }
    // colour faults in horizontal bands
    const bands = (key, s, fn) => {
      const n = 1 + Math.floor(s * 10);
      for (let b = 0; b < n; b++) {
        if (b > 0 && !fire(key + b, s)) continue;   // first band always shows, so any value > 0 is visible
        const y0 = Math.floor(R(key + 50, b) * H), bh = Math.max(1, Math.round(H * (0.01 + R(key + 51, b) * 0.12)));
        fn(y0, Math.min(H, y0 + bh), b);
      }
    };
    if (G.g_hue > 0) bands(100, G.g_hue, (a, z, b) => {
      // false colour: rotate hue, then tint toward a neon colour by brightness (changes luminance, so it also bends silhouettes)
      const m = hueMatrix((R(170, b) - 0.5) * 6.283 * (0.4 + G.g_hue)), t = neon(R(171, b)), mix = 0.25 + 0.6 * G.g_hue;
      for (let o = a * W * 4; o < z * W * 4; o += 4) {
        const r = d[o], g = d[o + 1], bl = d[o + 2], L = (r * 0.299 + g * 0.587 + bl * 0.114) / 255 * 1.5;
        const r2 = m[0] * r + m[1] * g + m[2] * bl, g2 = m[3] * r + m[4] * g + m[5] * bl, b2 = m[6] * r + m[7] * g + m[8] * bl;
        d[o] = r2 * (1 - mix) + t[0] * L * mix; d[o + 1] = g2 * (1 - mix) + t[1] * L * mix; d[o + 2] = b2 * (1 - mix) + t[2] * L * mix;
      }
    });
    if (G.g_inv > 0) bands(200, G.g_inv, (a, z) => { for (let o = a * W * 4; o < z * W * 4; o += 4) { d[o] = 255 - d[o]; d[o + 1] = 255 - d[o + 1]; d[o + 2] = 255 - d[o + 2]; } });
    if (G.g_bit > 0) bands(300, G.g_bit, (a, z, b) => {
      const hi = G.g_bit > 0.5 ? 0xF0 : 0xE0, xm = [0, 1, 2].map(c => Math.floor(R(370 + c, b) * 256) & hi), om = [0, 1, 2].map(c => R(380 + c, b) < 0.3 ? 0x80 : 0);
      for (let o = a * W * 4; o < z * W * 4; o += 4) for (let c = 0; c < 3; c++) d[o + c] = (d[o + c] ^ xm[c]) | om[c];
    });
    // Rolling Bars: bright/dark stripes drifting down the picture
    if (G.g_bars > 0) {
      const k = G.g_bars * 0.7, ph = f * 0.025 + R(60) * 0.002;
      for (let y = 0; y < H; y++) {
        const m = 1 + k * Math.sin((y / H * 2.2 - ph) * 6.283);
        for (let o = y * W * 4; o < (y + 1) * W * 4; o += 4) { d[o] *= m; d[o + 1] *= m; d[o + 2] *= m; }
      }
    }
    // Static: snow plus a few bright noise lines
    if (G.g_static > 0) {
      const amp = G.g_static * 110, p = G.g_static * 0.25;
      let rs = (Math.imul(f + S + 1, 2654435761) ^ 0x5bd1e995) | 1;
      const rnd = () => { rs ^= rs << 13; rs ^= rs >>> 17; rs ^= rs << 5; return (rs >>> 0) / 4294967296; };
      for (let i = 0, o = 0; i < W * H; i++, o += 4) {
        const r = rnd();
        if (r < p) { const v = rnd() * 255; d[o] = d[o + 1] = d[o + 2] = v; d[o + 3] = 255; }
        else { const n = (r - 0.5) * amp; d[o] += n; d[o + 1] += n; d[o + 2] += n; }
      }
      const lines = Math.floor(G.g_static * 6 * (0.3 + ch));
      for (let l = 0; l < lines; l++) { const y = Math.floor(R(70, l) * H); for (let o = y * W * 4; o < (y + 1) * W * 4; o += 4) { const v = 160 + R(71, l) * 95; d[o] = d[o + 1] = d[o + 2] = v; d[o + 3] = 255; } }
    }
    // Dropout: momentary loss of signal - black, white or frozen frame
    if (G.g_drop > 0 && R(80) < G.g_drop * ch * 0.6) {
      const mode = Math.floor(R(81) * 3), full = R(82) < 0.5, y0 = full ? 0 : Math.floor(R(83) * H), y1 = full ? H : Math.min(H, y0 + Math.round(H * (0.1 + R(84) * 0.4)));
      if (mode === 2 && state.raw && state.raw.length === d.length) d.set(state.raw.subarray(y0 * W * 4, y1 * W * 4), y0 * W * 4);
      else { const v = mode === 0 ? 0 : 255; for (let o = y0 * W * 4; o < y1 * W * 4; o += 4) { d[o] = d[o + 1] = d[o + 2] = v; d[o + 3] = 255; } }
    } else if (raw) state.raw = raw;
    return img;
  }
  return { apply, reset, newState, KEYS, active };
})();
