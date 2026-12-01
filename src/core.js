/* ---------- Signal Silhouette core (pure functions) ---------- */
const SS = (() => {
  const B4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

  /* img: {width,height,data RGBA}. P: {mode:'dark'|'light'|'alpha', thr 0-255, soft 0-128,
     tex (texel height), str, cut, blob} -> {w,h,m:Uint8Array(0/1), removed, on} */
  function silhouette(img, P) {
    const W = img.width, H = img.height, d = img.data;
    const th = Math.max(1, Math.min(H, Math.round(P.tex)));
    const tw = Math.max(1, Math.min(W, Math.round(W * th / H)));
    const sum = new Float32Array(tw * th), cnt = new Uint32Array(tw * th);
    const cx = new Int32Array(W), cy = new Int32Array(H);
    for (let x = 0; x < W; x++) cx[x] = Math.min(tw - 1, Math.floor(x * tw / W));
    for (let y = 0; y < H; y++) cy[y] = Math.min(th - 1, Math.floor(y * th / H));
    const t = P.thr, soft = P.soft, mode = P.mode;
    for (let y = 0; y < H; y++) {
      const row = cy[y] * tw;
      let i = y * W * 4;
      for (let x = 0; x < W; x++, i += 4) {
        const a = d[i + 3] / 255;
        let c;
        if (mode === 'alpha') c = a;
        else {
          const L = d[i] * 0.2126 + d[i + 1] * 0.7152 + d[i + 2] * 0.0722;
          const e = mode === 'dark' ? t - L : L - t;
          c = soft > 0 ? Math.max(0, Math.min(1, e / soft + 0.5)) : (e > 0 ? 1 : 0);
          c *= a;
        }
        const k = row + cx[x];
        sum[k] += c; cnt[k]++;
      }
    }
    const m = new Uint8Array(tw * th);
    const S = P.str, T = P.cut;
    for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
      const k = y * tw + x;
      const v = cnt[k] ? sum[k] / cnt[k] : 0;
      const b = (B4[(y & 3) * 4 + (x & 3)] + 0.5) / 16;
      m[k] = v + (b - 0.5) * S >= T ? 1 : 0;
    }
    const removed = removeBlobs(m, tw, th, P.blob);
    let on = 0; for (let k = 0; k < m.length; k++) on += m[k];
    return { w: tw, h: th, m, removed, on };
  }

  /* remove 8-connected blobs smaller than min pixels; returns number removed.
     Only small blobs matter, so each search stops as soon as it has min pixels or touches a blob already
     known to be big; big blobs are never walked in full. */
  let rbBuf = null;
  function removeBlobs(m, w, h, min) {
    if (min <= 1) return 0;
    const N = w * h;
    if (!rbBuf || rbBuf.n < N) rbBuf = { n: N, st: new Uint8Array(N), stack: new Int32Array(N), comp: new Int32Array(N) };
    const st = rbBuf.st, stack = rbBuf.stack, comp = rbBuf.comp;   // st: 0 new, 1 in this search, 2 part of a big blob
    st.fill(0, 0, N);
    let removed = 0;
    for (let s = 0; s < N; s++) {
      if (!m[s] || st[s]) continue;
      let sp = 0, n = 0, big = false;
      stack[sp++] = s; comp[n++] = s; st[s] = 1;
      search: while (sp) {
        const p = stack[--sp], px = p % w, py = (p - px) / w;
        const x0 = px > 0 ? -1 : 0, x1 = px < w - 1 ? 1 : 0, y0 = py > 0 ? -1 : 0, y1 = py < h - 1 ? 1 : 0;
        for (let dy = y0; dy <= y1; dy++) for (let dx = x0; dx <= x1; dx++) {
          const q = p + dy * w + dx;
          if (!m[q]) continue;
          const v = st[q];
          if (v === 2) { big = true; break search; }
          if (v === 0) { st[q] = 1; stack[sp++] = q; comp[n++] = q; if (n >= min) { big = true; break search; } }
        }
      }
      if (big) for (let j = 0; j < n; j++) st[comp[j]] = 2;
      else { for (let j = 0; j < n; j++) m[comp[j]] = 0; removed++; }
    }
    return removed;
  }

  /* ---------- GIF decode -> [{data:Uint8ClampedArray RGBA w*h, delay ms}] ---------- */
  function lzwDecode(minSize, data, npix) {
    const out = new Uint8Array(npix);
    const clear = 1 << minSize, eoi = clear + 1;
    const prefix = new Int16Array(4096), suffix = new Uint8Array(4096), stack = new Uint8Array(4097);
    for (let i = 0; i < clear; i++) suffix[i] = i;
    let size = minSize + 1, mask = (1 << size) - 1, next = eoi + 1, old = -1, first = 0;
    let buf = 0, bits = 0, p = 0, op = 0;
    while (op < npix) {
      while (bits < size) { if (p >= data.length) return out; buf |= data[p++] << bits; bits += 8; }
      let code = buf & mask; buf >>>= size; bits -= size;
      if (code === clear) { size = minSize + 1; mask = (1 << size) - 1; next = eoi + 1; old = -1; continue; }
      if (code === eoi) break;
      if (old === -1) { if (code >= clear) code = 0; out[op++] = suffix[code]; old = code; first = code; continue; }
      const inCode = code; let sp = 0;
      if (code >= next) { stack[sp++] = first; code = old; }
      while (code >= clear) { stack[sp++] = suffix[code]; code = prefix[code]; }
      first = suffix[code]; stack[sp++] = first;
      while (sp > 0 && op < npix) out[op++] = stack[--sp];
      if (next < 4096) {
        prefix[next] = old; suffix[next] = first; next++;
        if ((next & mask) === 0 && next < 4096) { size++; mask = (1 << size) - 1; }
      }
      old = inCode;
    }
    return out;
  }

  function decodeGIF(bytes) {
    const b = bytes; let p = 0;
    const sig = String.fromCharCode(b[0], b[1], b[2]);
    if (sig !== 'GIF') throw new Error('not a GIF file');
    const W = b[6] | b[7] << 8, H = b[8] | b[9] << 8, flags = b[10];
    p = 13;
    let gct = null;
    if (flags & 0x80) { const n = 2 << (flags & 7); gct = b.subarray(p, p + n * 3); p += n * 3; }
    const canvas = new Uint8ClampedArray(W * H * 4);
    const frames = [];
    let gce = { disp: 0, delay: 100, tr: -1 };
    const readBlocks = () => {
      let len = 0, q = p;
      while (b[q]) { len += b[q]; q += b[q] + 1; }
      const out = new Uint8Array(len); let o = 0;
      while (b[p]) { const n = b[p++]; out.set(b.subarray(p, p + n), o); o += n; p += n; }
      p++; return out;
    };
    while (p < b.length) {
      const t = b[p++];
      if (t === 0x3B) break;
      if (t === 0x21) {
        const label = b[p++];
        if (label === 0xF9) {
          const f = b[p + 1];
          gce = { disp: (f >> 2) & 7, delay: (b[p + 2] | b[p + 3] << 8) * 10, tr: (f & 1) ? b[p + 4] : -1 };
        }
        readBlocks();
        continue;
      }
      if (t !== 0x2C) break;
      const fx = b[p] | b[p + 1] << 8, fy = b[p + 2] | b[p + 3] << 8;
      const fw = b[p + 4] | b[p + 5] << 8, fh = b[p + 6] | b[p + 7] << 8, ff = b[p + 8];
      p += 9;
      let ct = gct;
      if (ff & 0x80) { const n = 2 << (ff & 7); ct = b.subarray(p, p + n * 3); p += n * 3; }
      const minSize = b[p++];
      const idx = lzwDecode(minSize, readBlocks(), fw * fh);
      const before = gce.disp === 3 ? canvas.slice() : null;
      const rows = [];
      if (ff & 0x40) { for (const [s, st] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let y = s; y < fh; y += st) rows.push(y); }
      else for (let y = 0; y < fh; y++) rows.push(y);
      for (let r = 0; r < fh; r++) {
        const y = fy + rows[r]; if (y >= H) continue;
        for (let x = 0; x < fw; x++) {
          const X = fx + x; if (X >= W) continue;
          const ci = idx[r * fw + x];
          if (ci === gce.tr || !ct || ci * 3 >= ct.length) continue;
          const o = (y * W + X) * 4;
          canvas[o] = ct[ci * 3]; canvas[o + 1] = ct[ci * 3 + 1]; canvas[o + 2] = ct[ci * 3 + 2]; canvas[o + 3] = 255;
        }
      }
      frames.push({ data: canvas.slice(), delay: gce.delay >= 20 ? gce.delay : 100 });
      if (gce.disp === 2) {
        for (let y = fy; y < Math.min(H, fy + fh); y++) canvas.fill(0, (y * W + fx) * 4, (y * W + Math.min(W, fx + fw)) * 4);
      } else if (gce.disp === 3 && before) canvas.set(before);
      gce = { disp: 0, delay: 100, tr: -1 };
    }
    if (!frames.length) throw new Error('GIF has no frames');
    return { width: W, height: H, frames };
  }

  /* ---------- GIF encode ---------- */
  function lzwEncode(minSize, idx) {
    const clear = 1 << minSize, eoi = clear + 1;
    let size = minSize + 1, next = eoi + 1;
    const dict = new Map();
    const out = []; let buf = 0, bits = 0;
    const put = c => { buf |= c << bits; bits += size; while (bits >= 8) { out.push(buf & 255); buf >>>= 8; bits -= 8; } };
    put(clear);
    let cur = idx[0];
    for (let i = 1; i < idx.length; i++) {
      const k = idx[i], key = cur * 256 + k, v = dict.get(key);
      if (v !== undefined) { cur = v; continue; }
      put(cur);
      if (next < 4095) {
        dict.set(key, next++);
        if (next > (1 << size) && size < 12) size++;
      } else {
        put(clear); dict.clear(); size = minSize + 1; next = eoi + 1;
      }
      cur = k;
    }
    put(cur); put(eoi);
    if (bits > 0) out.push(buf & 255);
    return out;
  }

  /* frames: [{idx:Uint8Array w*h, delay ms}], palette: [[r,g,b]...], tr: transparent index or -1 */
  function encodeGIF(w, h, frames, palette, tr) {
    let bitsN = 1; while ((1 << bitsN) < palette.length) bitsN++;
    const n = 1 << bitsN, minSize = Math.max(2, bitsN);
    const out = [];
    const u16 = v => out.push(v & 255, (v >> 8) & 255);
    out.push(71, 73, 70, 56, 57, 97); u16(w); u16(h);
    out.push(0x80 | (bitsN - 1), 0, 0);
    for (let i = 0; i < n; i++) { const c = palette[i] || [0, 0, 0]; out.push(c[0], c[1], c[2]); }
    if (frames.length > 1) out.push(0x21, 0xFF, 11, 78, 69, 84, 83, 67, 65, 80, 69, 50, 46, 48, 3, 1, 0, 0, 0);
    const parts = [new Uint8Array(out)];
    for (const f of frames) {
      const hd = [0x21, 0xF9, 4, (tr >= 0 ? 1 : 0) | (tr >= 0 ? 2 << 2 : 1 << 2)];
      const dl = Math.max(2, Math.round(f.delay / 10));
      hd.push(dl & 255, dl >> 8, tr >= 0 ? tr : 0, 0);
      hd.push(0x2C, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, 0, minSize);
      const data = lzwEncode(minSize, f.idx);
      for (let i = 0; i < data.length; i += 255) {
        const c = data.slice(i, i + 255); hd.push(c.length); for (const x of c) hd.push(x);
      }
      hd.push(0);
      parts.push(new Uint8Array(hd));
    }
    parts.push(new Uint8Array([0x3B]));
    let len = 0; for (const q of parts) len += q.length;
    const res = new Uint8Array(len); let o = 0; for (const q of parts) { res.set(q, o); o += q.length; }
    return res;
  }

  return { silhouette, removeBlobs, decodeGIF, encodeGIF, lzwDecode, lzwEncode, B4 };
})();
if (typeof module !== 'undefined') module.exports = SS;
