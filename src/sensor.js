/* ---------- Sensor Bend: random faults on a simulated camera sensor's 8-bit YUV422 data bus ---------- */
const SB = (() => {
  const hh = (a, b, c) => { let h = (a * 374761393 + b * 668265263 + c * 1442695041) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; h = Math.imul(h ^ (h >>> 15), 2246822519); h ^= h >>> 13; return (h >>> 0) / 4294967296; };
  const bitPick = r => Math.min(7, Math.floor(Math.pow(r, 0.55) * 8));   // favours the high, visible bits

  /* random wiring from seed + severity */
  function wiring(seed, sev) {
    const R = (k, j = 0) => hh(seed, k, j);
    const n = 1 + Math.round(sev * 5), faults = [];
    for (let i = 0; i < n; i++) {
      const t = R(1, i);
      if (t < 0.34) {
        let a = bitPick(R(2, i)), b = Math.floor(R(3, i) * 8); if (b === a) b = (a + 1 + Math.floor(R(4, i) * 6)) % 8;
        faults.push({ type: 'bridge', a, b, op: R(5, i) < 0.5 ? 'and' : 'or' });
      } else if (t < 0.56) faults.push({ type: 'stuck', bit: bitPick(R(6, i)), v: R(7, i) < 0.55 ? 1 : 0 });
      else if (t < 0.66) { const a = bitPick(R(8, i)); let b = Math.floor(R(9, i) * 8); if (b === a) b = (a + 3) % 8; faults.push({ type: 'swap', a, b }); }
      else if (t < 0.88) faults.push({ type: 'gain', ch: R(10, i) < 0.7 ? 'uv' : 'y', g: 1.6 + R(11, i) * 3.2 * (0.5 + sev), off: Math.round((R(12, i) - 0.5) * 160) });
      else faults.push({ type: 'slip', k: 1 + Math.floor(R(13, i) * 3) });
    }
    return faults;
  }
  function describe(faults) {
    return faults.map(f => f.type === 'bridge' ? `D${f.a}↔D${f.b} ${f.op.toUpperCase()}` : f.type === 'stuck' ? `D${f.bit} stuck ${f.v}` : f.type === 'swap' ? `D${f.a}⇄D${f.b} swapped` : f.type === 'gain' ? `${f.ch.toUpperCase()} gain ×${f.g.toFixed(1)} wrap` : `byte slip +${f.k}`).join(' · ');
  }
  function busFn(faults) {   // fault on the shared data lines -> applies to every byte on the bus
    const lut = new Uint8Array(256);
    for (let v = 0; v < 256; v++) {
      let b = v;
      for (const f of faults) {
        if (f.type === 'bridge') { const x = (b >> f.a) & 1, y = (b >> f.b) & 1, r = f.op === 'and' ? x & y : x | y; b = (b & ~((1 << f.a) | (1 << f.b))) | (r << f.a) | (r << f.b); }
        else if (f.type === 'stuck') b = f.v ? b | (1 << f.bit) : b & ~(1 << f.bit);
        else if (f.type === 'swap') { const x = (b >> f.a) & 1, y = (b >> f.b) & 1; b = (b & ~((1 << f.a) | (1 << f.b))) | (y << f.a) | (x << f.b); }
      }
      lut[v] = b & 255;
    }
    return lut;
  }

  /* img: ImageData, modified in place. G: {sb_seed, sb_sev, sb_flk}. f: frame number */
  function apply(img, G, f) {
    const W = img.width, H = img.height, d = img.data;
    let faults = wiring(G.sb_seed | 0, G.sb_sev);
    if (G.sb_flk > 0) faults = faults.filter((x, i) => hh(f, i, G.sb_seed | 0) >= G.sb_flk * 0.6);   // loose contacts drop in and out
    const lut = busFn(faults);
    const yg = faults.filter(x => x.type === 'gain' && x.ch === 'y'), cg = faults.filter(x => x.type === 'gain' && x.ch === 'uv');
    const slip = faults.filter(x => x.type === 'slip').reduce((a, x) => a + x.k, 0) % 4;
    const reg = (v, list) => { for (const g of list) v = (Math.round(v * g.g + g.off) % 256 + 256) % 256; return v; };   // register overflow wraps
    // whole byte path (register gain -> bus faults) folded into two 256-entry tables
    const YL = new Uint8Array(256), CL = new Uint8Array(256);
    for (let v = 0; v < 256; v++) { YL[v] = lut[reg(v, yg)]; CL[v] = lut[reg(v, cg)]; }
    const q = v => v < 0 ? 0 : v > 255 ? 255 : (v + 0.5) | 0;
    const noise = 18 + G.sb_sev * 40;
    const row = new Uint8Array(W * 2 + 8);
    let rs = (Math.imul(f + 1, 2654435761) ^ (G.sb_seed | 0)) | 1;   // fast per-frame noise stream
    const rnd = () => { rs ^= rs << 13; rs ^= rs >>> 17; rs ^= rs << 5; return (rs >>> 0) / 4294967296 - 0.5; };
    for (let y = 0; y < H; y++) {
      // encode a row as a YUYV byte stream: Y0 U Y1 V ...
      for (let x = 0; x < W; x += 2) {
        const o0 = (y * W + x) * 4, o1 = (y * W + Math.min(W - 1, x + 1)) * 4;
        const Y0 = 0.299 * d[o0] + 0.587 * d[o0 + 1] + 0.114 * d[o0 + 2], Y1 = 0.299 * d[o1] + 0.587 * d[o1 + 1] + 0.114 * d[o1 + 2];
        const r = (d[o0] + d[o1]) / 2, g = (d[o0 + 1] + d[o1 + 1]) / 2, b = (d[o0 + 2] + d[o1 + 2]) / 2;
        let U = -0.169 * r - 0.331 * g + 0.5 * b + 128, V = 0.5 * r - 0.419 * g - 0.081 * b + 128;
        // sensor dark noise, mostly chroma, strongest in shadows
        const dk = 1 - (Y0 + Y1) / 180;
        if (dk > 0) { U += rnd() * noise * dk; V += rnd() * noise * dk; }
        const i = x * 2;
        row[i] = YL[q(Y0)]; row[i + 1] = CL[q(U)]; row[i + 2] = YL[q(Y1)]; row[i + 3] = CL[q(V)];
      }
      // decode back (with optional byte slip: receiver reads from the wrong offset)
      for (let x = 0; x < W; x += 2) {
        const i = x * 2 + slip, at = j => row[Math.min(W * 2 - 1, i + j)];
        const Y0 = at(0), U = at(1) - 128, Y1 = at(2), V = at(3) - 128;
        for (let p = 0; p < 2 && x + p < W; p++) {
          const Yv = p ? Y1 : Y0, o = (y * W + x + p) * 4;
          d[o] = Yv + 1.402 * V; d[o + 1] = Yv - 0.344 * U - 0.714 * V; d[o + 2] = Yv + 1.772 * U;
        }
      }
    }
    return img;
  }
  return { apply, wiring, describe };
})();
