/* ---------- processing pipeline: preprocess -> BOX downscale -> dither ---------- */
const SP = (() => {
  const B4 = SS.B4;
  const pools = {};
  const pool = (name, Type, len) => { let a = pools[name]; if (!a || a.length < len) a = pools[name] = new Type(len); return a.length === len ? a : a.subarray(0, len); };
  const hash = (x, y, s) => { let h = (x * 374761393 + y * 668265263 + s * 1442695041) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296; };

  function boxBlur(a, W, H, ch, r) {
    const tmp = pool('blurTmp', Float32Array, a.length);
    for (let pass = 0; pass < 2; pass++) {
      // horizontal a -> tmp
      for (let y = 0; y < H; y++) for (let c = 0; c < ch; c++) {
        let s = 0; const row = y * W;
        for (let x = -r; x <= r; x++) s += a[(row + Math.min(W - 1, Math.max(0, x))) * ch + c];
        for (let x = 0; x < W; x++) {
          tmp[(row + x) * ch + c] = s / (2 * r + 1);
          s += a[(row + Math.min(W - 1, x + r + 1)) * ch + c] - a[(row + Math.max(0, x - r)) * ch + c];
        }
      }
      // vertical tmp -> a
      for (let x = 0; x < W; x++) for (let c = 0; c < ch; c++) {
        let s = 0;
        for (let y = -r; y <= r; y++) s += tmp[(Math.min(H - 1, Math.max(0, y)) * W + x) * ch + c];
        for (let y = 0; y < H; y++) {
          a[(y * W + x) * ch + c] = s / (2 * r + 1);
          s += tmp[(Math.min(H - 1, y + r + 1) * W + x) * ch + c] - tmp[(Math.max(0, y - r) * W + x) * ch + c];
        }
      }
    }
  }

  function kmeans(T, A, n, k, init) {
    const step = Math.max(1, Math.floor(n / 4000)), pts = [];
    for (let i = 0; i < n; i += step) if (A[i] >= 0.5) pts.push(i);
    if (!pts.length) return [[0, 0, 0]];
    let C = [];
    if (init && init.length === k) C = init.map(c => c.slice());
    else {
      pts.sort((a, b) => (T[a * 3] + T[a * 3 + 1] + T[a * 3 + 2]) - (T[b * 3] + T[b * 3 + 1] + T[b * 3 + 2]));
      for (let j = 0; j < k; j++) { const p = pts[Math.min(pts.length - 1, Math.floor((j + 0.5) / k * pts.length))]; C.push([T[p * 3], T[p * 3 + 1], T[p * 3 + 2]]); }
    }
    const F = new Float32Array(k * 3), S = new Float64Array(k * 4);
    for (let it = 0; it < (init ? 3 : 7); it++) {   // warm-started palettes converge in a few steps
      for (let j = 0; j < C.length; j++) { F[j * 3] = C[j][0]; F[j * 3 + 1] = C[j][1]; F[j * 3 + 2] = C[j][2]; }
      S.fill(0);
      for (const p of pts) { const r = T[p * 3], g = T[p * 3 + 1], b = T[p * 3 + 2], j = nearestF(F, C.length, r, g, b) * 4; S[j] += r; S[j + 1] += g; S[j + 2] += b; S[j + 3]++; }
      for (let j = 0; j < C.length; j++) if (S[j * 4 + 3]) C[j] = [S[j * 4] / S[j * 4 + 3], S[j * 4 + 1] / S[j * 4 + 3], S[j * 4 + 2] / S[j * 4 + 3]];
    }
    return C;
  }
  function nearestF(F, n, r, g, b) {
    let bi = 0, bd = 1e9;
    for (let j = 0, q = 0; j < n; j++, q += 3) { const dr = F[q] - r, dg = F[q + 1] - g, db = F[q + 2] - b, dd = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11; if (dd < bd) { bd = dd; bi = j; } }
    return bi;
  }
  function nearest(C, r, g, b) {
    let bi = 0, bd = 1e9;
    for (let j = 0; j < C.length; j++) { const c = C[j], d = (c[0] - r) ** 2 * 0.3 + (c[1] - g) ** 2 * 0.59 + (c[2] - b) ** 2 * 0.11; if (d < bd) { bd = d; bi = j; } }
    return bi;
  }

  /* P: tex, blur (texels), grain, gamma, black, white, shape 'dark'|'light'|'alpha', pattern 'fs'|'bayer'|'random',
        color (bool), count, despeckle. seed: int. fixedPal: optional palette (0-1 rgb) for color mode */
  function process(img, P, seed, fixedPal, stab) {
    const W = img.width, H = img.height, d = img.data, n = W * H;
    const th = Math.max(1, Math.min(H, Math.round(P.tex)));
    const tw = Math.max(1, Math.min(W, Math.round(W * th / H)));
    const color = !!P.color, ch = color ? 3 : 1;
    const bp = P.black / 255, wp = Math.max(bp + 1 / 255, P.white / 255);
    const lut = new Float32Array(256);
    for (let i = 0; i < 256; i++) { let v = (i / 255 - bp) / (wp - bp); v = v < 0 ? 0 : v > 1 ? 1 : v; lut[i] = Math.pow(v, 1 / P.gamma); }
    const N = tw * th, mode = color ? 2 : P.shape === 'alpha' ? 1 : P.shape === 'dark' ? 0 : 3;
    const T = new Float32Array(N * ch), A = new Float32Array(N), cnt = new Uint32Array(N);
    const orig = !color && P.orig, OC = orig ? new Float32Array(N * 3) : null, OW = orig ? new Float32Array(N) : null, OP = orig ? new Float32Array(N * 3) : null;
    const cx = pool('cx', Int32Array, W), cy = pool('cy', Int32Array, H);
    for (let x = 0; x < W; x++) cx[x] = Math.min(tw - 1, Math.floor(x * tw / W));
    for (let y = 0; y < H; y++) cy[y] = Math.min(th - 1, Math.floor(y * th / H));
    const I255 = 1 / 255;
    // texel pixel counts come from the axis maps, no per-pixel counting needed
    const nx = new Uint32Array(tw), ny = new Uint32Array(th);
    for (let x = 0; x < W; x++) nx[cx[x]]++;
    for (let y = 0; y < H; y++) ny[cy[y]]++;
    for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) cnt[ty * tw + tx] = nx[tx] * ny[ty];
    // shape LUT: luminance byte -> coverage (already inverted for 'dark')
    const slut = new Float32Array(256);
    for (let i = 0; i < 256; i++) slut[i] = (mode === 0 ? 1 - lut[i] : lut[i]) * I255;   // pre-scaled for alpha byte
    const rw = Math.round(P.blur * H / th);
    if (rw >= 1) {
      // blur needs the full-resolution field first
      const buf = pool('buf', Float32Array, n * ch), al = pool('al', Float32Array, n);
      for (let i = 0, o = 0; i < n; i++, o += 4) {
        const ab = d[o + 3]; al[i] = ab * I255;
        if (mode === 2) { buf[i * 3] = lut[d[o]]; buf[i * 3 + 1] = lut[d[o + 1]]; buf[i * 3 + 2] = lut[d[o + 2]]; }
        else if (mode === 1) buf[i] = ab * I255;
        else buf[i] = slut[(d[o] * 54 + d[o + 1] * 183 + d[o + 2] * 19) >> 8] * ab;
      }
      boxBlur(buf, W, H, ch, rw); if (color) boxBlur(al, W, H, 1, rw);
      for (let y = 0; y < H; y++) {
        const ky = cy[y] * tw;
        for (let x = 0, i = y * W; x < W; x++, i++) {
          const k = ky + cx[x]; A[k] += al[i];
          if (orig) { const o = i * 4, w = buf[i]; OW[k] += w; for (let c = 0; c < 3; c++) { OC[k * 3 + c] += d[o + c] * w; OP[k * 3 + c] += d[o + c]; } }
          if (ch === 1) T[k] += buf[i]; else { T[k * 3] += buf[i * 3]; T[k * 3 + 1] += buf[i * 3 + 1]; T[k * 3 + 2] += buf[i * 3 + 2]; }
        }
      }
    } else if (mode === 2) {
      for (let y = 0; y < H; y++) {
        const ky = cy[y] * tw;
        for (let x = 0, o = y * W * 4; x < W; x++, o += 4) {
          const k = ky + cx[x], k3 = k * 3;
          T[k3] += lut[d[o]]; T[k3 + 1] += lut[d[o + 1]]; T[k3 + 2] += lut[d[o + 2]]; A[k] += d[o + 3];
        }
      }
      for (let k = 0; k < N; k++) A[k] *= I255;
    } else if (mode === 1) {
      for (let y = 0; y < H; y++) { const ky = cy[y] * tw; for (let x = 0, o = y * W * 4 + 3; x < W; x++, o += 4) T[ky + cx[x]] += d[o]; }
      for (let k = 0; k < N; k++) T[k] *= I255;
    } else {
      // walk each texel's run of source pixels and sum in locals, writing each texel once per source row
      const xs = pool('xs', Int32Array, tw + 1);
      for (let x = W - 1; x >= 0; x--) xs[cx[x]] = x;
      xs[tw] = W;
      // a whole row of texels is summed in a small Float64 buffer and flushed once when the texel row ends
      const acc = pool('acc', Float64Array, tw * 8);
      acc.fill(0, 0, tw * 8);
      for (let y = 0; y < H; y++) {
        const row = y * W * 4;
        for (let tx = 0, a8 = 0; tx < tw; tx++, a8 += 8) {
          const e = row + xs[tx + 1] * 4;
          let o = row + xs[tx] * 4, t = 0;
          if (!orig) { for (; o < e; o += 4) t += slut[(d[o] * 54 + d[o + 1] * 183 + d[o + 2] * 19) >> 8] * d[o + 3]; acc[a8] += t; continue; }
          let r = 0, g = 0, b = 0, pr = 0, pg = 0, pb = 0;
          for (; o < e; o += 4) {
            const R = d[o], G = d[o + 1], B = d[o + 2], w = slut[(R * 54 + G * 183 + B * 19) >> 8] * d[o + 3];
            t += w; r += R * w; g += G * w; b += B * w; pr += R; pg += G; pb += B;
          }
          acc[a8] += t; acc[a8 + 1] += r; acc[a8 + 2] += g; acc[a8 + 3] += b; acc[a8 + 4] += pr; acc[a8 + 5] += pg; acc[a8 + 6] += pb;
        }
        if (y === H - 1 || cy[y + 1] !== cy[y]) {   // flush this texel row
          const ky = cy[y] * tw;
          for (let tx = 0, a8 = 0; tx < tw; tx++, a8 += 8) {
            const k = ky + tx, k3 = k * 3;
            T[k] = acc[a8];
            if (orig) { OW[k] = acc[a8]; OC[k3] = acc[a8 + 1]; OC[k3 + 1] = acc[a8 + 2]; OC[k3 + 2] = acc[a8 + 3]; OP[k3] = acc[a8 + 4]; OP[k3 + 1] = acc[a8 + 5]; OP[k3 + 2] = acc[a8 + 6]; }
          }
          acc.fill(0, 0, tw * 8);
        }
      }
    }
    for (let k = 0; k < N; k++) { const q = 1 / (cnt[k] || 1); A[k] *= q; if (ch === 1) T[k] *= q; else { T[k * 3] *= q; T[k * 3 + 1] *= q; T[k * 3 + 2] *= q; } }
    if (P.grain > 0) for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
      const g = (hash(x, y, seed) - 0.5) * 2 * P.grain, k = y * tw + x;
      for (let c = 0; c < ch; c++) T[k * ch + c] = Math.max(0, Math.min(1, T[k * ch + c] + g));
    }
    const S = 0.35, CUT = 0.5;
    if (!color) {
      const m = new Uint8Array(N);
      if (P.pattern === 'fs') {
        const e = T.slice();
        for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
          const k = y * tw + x, o = e[k], v = o >= CUT ? 1 : 0, er = o - v; m[k] = v;
          if (x + 1 < tw) e[k + 1] += er * 7 / 16;
          if (y + 1 < th) { if (x > 0) e[k + tw - 1] += er * 3 / 16; e[k + tw] += er * 5 / 16; if (x + 1 < tw) e[k + tw + 1] += er / 16; }
        }
      } else for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
        const k = y * tw + x;
        const off = P.pattern === 'random' ? hash(x, y, seed + 7919) - 0.5 : ((B4[(y & 3) * 4 + (x & 3)] + 0.5) / 16 - 0.5) * S;
        m[k] = T[k] + off >= CUT ? 1 : 0;
      }
      const removed = SS.removeBlobs(m, tw, th, P.despeckle);
      let on = 0; for (let k = 0; k < N; k++) on += m[k];
      let rgb = null;
      if (orig) {
        rgb = new Uint8ClampedArray(N * 3);
        for (let k = 0, k3 = 0; k < N; k++, k3 += 3) {
          const w = OW[k], q = w > 1e-6 ? 1 / w : 0, qp = 1 / (cnt[k] || 1);
          if (q) { rgb[k3] = OC[k3] * q; rgb[k3 + 1] = OC[k3 + 1] * q; rgb[k3 + 2] = OC[k3 + 2] * q; }
          else { rgb[k3] = OP[k3] * qp; rgb[k3 + 1] = OP[k3 + 1] * qp; rgb[k3 + 2] = OP[k3 + 2] * qp; }
        }
      }
      let bgrgb = null;   // P.orig === 2: background also from the image (colour of the non-shape part of each texel)
      if (orig && P.orig === 2) {
        bgrgb = new Uint8ClampedArray(N * 3);
        for (let k = 0, k3 = 0; k < N; k++, k3 += 3) {
          const bw = (cnt[k] || 1) - OW[k];
          if (bw > 1e-6) { const q = 1 / bw; bgrgb[k3] = (OP[k3] - OC[k3]) * q; bgrgb[k3 + 1] = (OP[k3 + 1] - OC[k3 + 1]) * q; bgrgb[k3 + 2] = (OP[k3 + 2] - OC[k3 + 2]) * q; }
          else { const q = 1 / (cnt[k] || 1); bgrgb[k3] = OP[k3] * q; bgrgb[k3 + 1] = OP[k3 + 1] * q; bgrgb[k3 + 2] = OP[k3 + 2] * q; }
        }
      }
      return { w: tw, h: th, color: false, m, tone: T, removed, on, rgb, bgrgb };
    }
    const kk = Math.max(2, P.count | 0);
    const pal = fixedPal || (stab ? stab(kmeans(T, A, N, kk, stab.prev())) : kmeans(T, A, N, kk));
    const idx = new Uint8Array(N), mask = new Uint8Array(N), PF = new Float32Array(pal.length * 3);
    pal.forEach((c, j) => { PF[j * 3] = c[0]; PF[j * 3 + 1] = c[1]; PF[j * 3 + 2] = c[2]; });
    const e = P.pattern === 'fs' ? T.slice() : T;
    const amp = 0.5 / Math.max(1, Math.cbrt(pal.length) - 1 + 1);
    for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
      const k = y * tw + x; mask[k] = A[k] >= 0.5 ? 1 : 0;
      let r = e[k * 3], g = e[k * 3 + 1], b = e[k * 3 + 2];
      if (P.pattern !== 'fs') {
        const off = P.pattern === 'random' ? (hash(x, y, seed + 7919) - 0.5) * 2 * amp : ((B4[(y & 3) * 4 + (x & 3)] + 0.5) / 16 - 0.5) * S;
        r += off; g += off; b += off;
      }
      const j = nearestF(PF, pal.length, r, g, b); idx[k] = j;
      if (P.pattern === 'fs') {
        const c = pal[j], er = [r - c[0], g - c[1], b - c[2]];
        for (let q = 0; q < 3; q++) {
          if (x + 1 < tw) e[(k + 1) * 3 + q] += er[q] * 7 / 16;
          if (y + 1 < th) { if (x > 0) e[(k + tw - 1) * 3 + q] += er[q] * 3 / 16; e[(k + tw) * 3 + q] += er[q] * 5 / 16; if (x + 1 < tw) e[(k + tw + 1) * 3 + q] += er[q] / 16; }
        }
      }
    }
    let on = 0; for (let k = 0; k < N; k++) on += mask[k];
    return { w: tw, h: th, color: true, idx, mask, pal, tone: T, alpha: A, removed: 0, on };
  }
  /* two-colour background: 0 = top colour, 1 = bottom colour, dithered along a vertical ramp */
  function bgMask(w, h, pattern) {
    const m = new Uint8Array(w * h), S = 0.35;
    if (pattern === 'fs') {
      const e = new Float32Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) e[y * w + x] = (y + 0.5) / h;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const k = y * w + x, o = e[k], v = o >= 0.5 ? 1 : 0, er = o - v; m[k] = v;
        if (x + 1 < w) e[k + 1] += er * 7 / 16;
        if (y + 1 < h) { if (x > 0) e[k + w - 1] += er * 3 / 16; e[k + w] += er * 5 / 16; if (x + 1 < w) e[k + w + 1] += er / 16; }
      }
      return m;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const t = (y + 0.5) / h;
      const off = pattern === 'random' ? hash(x, y, 4242) - 0.5 : ((B4[(y & 3) * 4 + (x & 3)] + 0.5) / 16 - 0.5) * S;
      m[y * w + x] = t + off >= 0.5 ? 1 : 0;
    }
    return m;
  }
  /* Hungarian algorithm (Kuhn–Munkres, O(n^3) with potentials). cost: n×n array. returns col assigned to each row */
  function hungarian(cost) {
    const n = cost.length, INF = 1e18;
    const u = new Float64Array(n + 1), v = new Float64Array(n + 1), p = new Int32Array(n + 1), way = new Int32Array(n + 1);
    for (let i = 1; i <= n; i++) {
      p[0] = i; let j0 = 0;
      const minv = new Float64Array(n + 1).fill(INF), used = new Uint8Array(n + 1);
      do {
        used[j0] = 1; const i0 = p[j0]; let delta = INF, j1 = 0;
        for (let j = 1; j <= n; j++) if (!used[j]) {
          const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
          if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
          if (minv[j] < delta) { delta = minv[j]; j1 = j; }
        }
        for (let j = 0; j <= n; j++) if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
        j0 = j1;
      } while (p[j0] !== 0);
      do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
    }
    const ans = new Int32Array(n);
    for (let j = 1; j <= n; j++) ans[p[j] - 1] = j - 1;
    return ans;
  }
  /* temporal palette stabiliser: match new palette to previous via Hungarian, then ease toward it */
  function makeStabilizer(ease = 0.35, cut = 0.22) {
    let prev = null;
    const f = pal => {
      if (!prev || prev.length !== pal.length) { prev = pal.map(c => c.slice()); return pal; }
      const d = (a, b) => Math.sqrt((a[0] - b[0]) ** 2 * 0.3 + (a[1] - b[1]) ** 2 * 0.59 + (a[2] - b[2]) ** 2 * 0.11);
      const match = hungarian(prev.map(a => pal.map(b => d(a, b))));
      let mean = 0; for (let i = 0; i < prev.length; i++) mean += d(prev[i], pal[match[i]]);
      mean /= prev.length;
      if (mean > cut) { prev = pal.map(c => c.slice()); return pal; }   // scene change: start over
      const out = prev.map((a, i) => { const b = pal[match[i]]; return [a[0] + (b[0] - a[0]) * ease, a[1] + (b[1] - a[1]) * ease, a[2] + (b[2] - a[2]) * ease]; });
      prev = out.map(c => c.slice());
      return out;
    };
    f.prev = () => prev;
    f.reset = () => { prev = null; };
    return f;
  }
  return { process, bgMask, hungarian, makeStabilizer };
})();
