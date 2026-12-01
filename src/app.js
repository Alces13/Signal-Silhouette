{
const $ = id => document.getElementById(id);
const SPEC = { canvas: 480, pix: 2, pattern: 'bayer', despeckle: 4, blur: 0, grain: 0, color: 0, fx: 1 };
const DEF = { ...SPEC, gamma: 1, black: 100, white: 156, shape: 'dark', count: 7, sky: 0, c0: '', c1: '', c2: '#ffffff', bake: 0, bgd: 0, orig: 2, hung: 1, xs: 1, g_hue: 0, g_inv: 0, g_bit: 0, g_scan: 0, g_tear: 0, g_ghost: 0, g_block: 0, g_hsync: 0, g_vroll: 0, g_bars: 0, g_static: 0, g_drop: 0, g_chaos: 0.5, g_seed: 1, sb: 0, sb_sev: 0.5, sb_flk: 0, sb_seed: 1, fmt: 'png', fps: 12, desk: 1, emb: 1 };
const SKIES = [
  { n: 'Original', tip: 'Silhouette and background in the source image colours', orig: 2 },
  { n: 'Original ink', tip: 'Silhouette in source colours, background from the current card', orig: 1 },
  { n: 'Signal', c0: '#000000', c1: '#ff0000', c2: '#ffffff' },
  { n: 'Transparent', c0: '', c1: '', c2: '#ffffff' },
  { n: 'Random', tip: 'New colours on every click', rand: 1 },
  { n: 'RGB', tip: 'Click again for the next order', cyc: [['#ff0000', '#00ff00', '#0000ff'], ['#00ff00', '#0000ff', '#ff0000'], ['#0000ff', '#ff0000', '#00ff00'], ['#ff0000', '#0000ff', '#00ff00'], ['#0000ff', '#00ff00', '#ff0000'], ['#00ff00', '#ff0000', '#0000ff']] },
  { n: 'CMYK', tip: 'Click again for the next order', cyc: [['#00ffff', '#ff00ff', '#000000'], ['#ff00ff', '#ffff00', '#000000'], ['#ffff00', '#00ffff', '#000000'], ['#00ffff', '#ffff00', '#ff00ff'], ['#ff00ff', '#00ffff', '#ffff00'], ['#ffff00', '#ff00ff', '#00ffff']] }
];
const FULL = 0, ORIG = 1;
let P = { ...DEF };
// every open / refresh starts from the defaults (Original card, no effects); nothing is remembered
const store = () => {};
const tex = () => Math.max(8, Math.round(P.canvas / P.pix));

const out = $('out'), stage = $('stage'), vid = $('vid');
const wk = document.createElement('canvas'), wctx = wk.getContext('2d', { willReadFrequently: true });
const texCv = document.createElement('canvas'), tctx = texCv.getContext('2d');
const gifCv = document.createElement('canvas'), gctx = gifCv.getContext('2d');
const S = { kind: 'image', name: 'sample', el: null, w: 1, h: 1, gif: null, fi: 0, playing: false, timer: 0 };
let last = null, recording = false, busy = false, DL = null;
const stab = SP.makeStabilizer();

/*SAMPLE*/

/* ---------- source ---------- */
function stopAll() { S.playing = false; clearTimeout(S.timer); try { vid.pause(); } catch (e) {} }
function setSource(kind, el, w, h, name, gif) {
  stopAll();
  Object.assign(S, { kind, el, w, h, name, gif, fi: 0 });
  stab.reset(); GL.reset(); GL.reset(bgGL);
  if (gif) { gifCv.width = w; gifCv.height = h; }
  $('scrub').max = kind === 'gif' ? gif.frames.length - 1 : 1000;
  if (kind === 'image' && (P.fmt === 'webm' || P.fmt === 'mp4')) P.fmt = 'png';
  syncUI(); render();
  if (kind !== 'image') play(true);
}
// The scaled source frame is cached: dragging Size/Tone/Color sliders on a still image (or a paused GIF frame)
// no longer redraws and reads back the whole picture. Effects that bend pixels work on a copy.
const srcCache = { key: '', id: null, el: null };
function drawSource() {
  const cap = Math.max(tex() * 3, 64), sc = Math.min(1, cap / S.h);   // 3x3 source px per texel is enough for the BOX average
  const W = Math.max(1, Math.round(S.w * sc)), H = Math.max(1, Math.round(S.h * sc));
  const key = S.kind === 'video' ? '' : [S.kind, S.name, S.kind === 'gif' ? S.fi : 0, W, H, S.el && S.el.width].join('|');
  let id;
  if (key && key === srcCache.key && srcCache.el === (S.gif || S.el)) id = srcCache.id;
  else {
    if (wk.width !== W || wk.height !== H) { wk.width = W; wk.height = H; }
    wctx.clearRect(0, 0, W, H);
    wctx.imageSmoothingEnabled = true; wctx.imageSmoothingQuality = 'high';
    let src = S.el;
    if (S.kind === 'gif') { gctx.putImageData(new ImageData(S.gif.frames[S.fi].data, S.w, S.h), 0, 0); src = gifCv; }
    if (src) wctx.drawImage(src, 0, 0, W, H);
    id = wctx.getImageData(0, 0, W, H);
    srcCache.key = key; srcCache.id = key ? id : null; srcCache.el = S.gif || S.el;
  }
  const bend = P.sb || GL.active(P);
  if (bend && id === srcCache.id) id = new ImageData(new Uint8ClampedArray(id.data), W, H);   // never bend the cached original
  if (P.sb) SB.apply(id, P, seed());
  if (GL.active(P)) GL.apply(id, P, seed());
  return id;
}
const seed = () => S.kind === 'gif' ? S.fi + 1 : S.kind === 'video' ? Math.round(vid.currentTime * 30) + 1 : 1;
const params = () => ({ ...P, tex: tex() });
const useHung = () => S.kind !== 'image' && !!P.hung && !!P.color;
const compute = pal => SP.process(drawSource(), params(), seed(), pal, !pal && useHung() ? stab : null);

/* ---------- painting ---------- */
const rgb = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const hasSky = () => !!P.c0;
const to255 = c => c.map(v => Math.max(0, Math.min(255, Math.round(v * 255))));
function texData(r, baked, effect) {
  const id = new ImageData(r.w, r.h), d = id.data, N = r.w * r.h;
  if (!r.color) {
    const ink = rgb(P.c2), oc = r.rgb, bc = r.bgrgb;
    if (bc) {   // Original card: every texel gets a colour, shape or background
      for (let k = 0; k < N; k++) {
        const o = k * 4, k3 = k * 3, t = effect ? (r.m[k] ? 1 : 0) : Math.min(1, r.tone[k]);
        d[o] = bc[k3] + (oc[k3] - bc[k3]) * t; d[o + 1] = bc[k3 + 1] + (oc[k3 + 1] - bc[k3 + 1]) * t; d[o + 2] = bc[k3 + 2] + (oc[k3 + 2] - bc[k3 + 2]) * t; d[o + 3] = 255;
      }
      return id;
    }
    for (let k = 0; k < N; k++) {
      const a = effect ? (r.m[k] ? 255 : 0) : Math.round(r.tone[k] * 255);
      if (a) { const o = k * 4; if (oc) { d[o] = oc[k * 3]; d[o + 1] = oc[k * 3 + 1]; d[o + 2] = oc[k * 3 + 2]; } else { d[o] = ink[0]; d[o + 1] = ink[1]; d[o + 2] = ink[2]; } d[o + 3] = a; }
    }
  } else {
    const pal = r.pal.map(to255);
    for (let k = 0; k < N; k++) {
      const o = k * 4;
      if (effect) { if (!r.mask[k]) continue; const c = pal[r.idx[k]]; d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255; }
      else { const c = to255([r.tone[k * 3], r.tone[k * 3 + 1], r.tone[k * 3 + 2]]); d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = Math.round(r.alpha[k] * 255); }
    }
  }
  return id;
}
function paint(cv, r, sc, baked, effect = true) {
  const W = r.w * sc, H = r.h * sc;
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const c = cv.getContext('2d');
  c.clearRect(0, 0, W, H);
  if (baked && !r.color && !r.bgrgb && hasSky()) {
    if (P.bgd) {
      const bm = SP.bgMask(r.w, r.h, P.pattern), a = rgb(P.c0), b = rgb(P.c1), id = new ImageData(r.w, r.h);
      for (let k = 0; k < bm.length; k++) { const q = bm[k] ? b : a, o = k * 4; id.data[o] = q[0]; id.data[o + 1] = q[1]; id.data[o + 2] = q[2]; id.data[o + 3] = 255; }
      if (texCv.width !== r.w || texCv.height !== r.h) { texCv.width = r.w; texCv.height = r.h; } tctx.putImageData(id, 0, 0); c.imageSmoothingEnabled = false; c.drawImage(texCv, 0, 0, W, H);
    } else { const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, P.c0); g.addColorStop(1, P.c1); c.fillStyle = g; c.fillRect(0, 0, W, H); }
  }
  else if (recording) { c.fillStyle = '#000'; c.fillRect(0, 0, W, H); }
  if (texCv.width !== r.w || texCv.height !== r.h) { texCv.width = r.w; texCv.height = r.h; }
  tctx.putImageData(texData(r, baked, effect), 0, 0);
  c.imageSmoothingEnabled = false;
  c.drawImage(texCv, 0, 0, W, H);
}
function render() {
  if (!S.el && !S.gif) return;
  last = compute();
  paint(out, last, P.pix, true, !!P.fx || recording);
  fitCanvas();
  bgSchedule();
  stage.classList.toggle('chk', !!P.color || (!hasSky() && P.orig !== 2));
  const pct = (100 * last.on / (last.w * last.h)).toFixed(1);
  $('stTex').textContent = `${last.w} × ${last.h} texel`;
  $('stOut').textContent = `${last.w * P.pix} × ${last.h * P.pix} px`;
  $('stCov').textContent = `${P.color ? 'opaque' : 'coverage'} ${pct}%`;
  $('stDesp').textContent = P.color ? '' : `despeckled ${last.removed}`; $('stDesp').hidden = !!P.color;
  $('stSrc').textContent = `${S.name} ${S.w} × ${S.h}`;
  updTime();
}
// Fit: shrink the preview to the stage (never enlarge), keeping its shape. 1:1: real pixels, scroll if needed.
function fitCanvas() {
  if (stage.classList.contains('actual')) { out.style.width = out.style.height = ''; return; }
  const W = stage.clientWidth - 24, H = stage.clientHeight - 24;
  const k = Math.min(1, W / out.width, H / out.height);
  out.style.width = Math.max(1, Math.floor(out.width * k)) + 'px';
  out.style.height = Math.max(1, Math.floor(out.height * k)) + 'px';
}
const stageObs = new ResizeObserver(() => fitCanvas());
stageObs.observe(stage);
/* ---------- desktop: the teal background runs through the same pipeline at low resolution ---------- */
const bgCv = document.getElementById('bg'), bgCtx = bgCv.getContext('2d');
const bgWork = document.createElement('canvas'), bgWctx = bgWork.getContext('2d', { willReadFrequently: true });
const bgGL = GL.newState();
let bgLast = 0, bgTimer = 0;
function bgSchedule() {
  const now = performance.now(), wait = 120 - (now - bgLast);   // at most ~8 desktop redraws a second
  clearTimeout(bgTimer);
  if (wait <= 0) renderBg(); else bgTimer = setTimeout(renderBg, wait);
}
let bgKey = '';
function renderBg() {
  bgLast = performance.now();
  if (catMode) return;   // the cat wallpaper owns the desktop while the easter egg is open
  // skip the redraw when nothing that shows on the desktop has changed (e.g. Canvas size, card, export settings)
  const moving = P.desk && (P.sb || GL.active(P));
  const key = JSON.stringify([P.desk, P.emb, P.pix, P.pattern, P.black, P.white, P.gamma, P.color, P.count, P.sb, P.sb_sev, P.sb_flk, P.sb_seed,
    GL.KEYS.map(k => P[k]), P.g_chaos, P.g_seed, innerWidth, innerHeight, window.devicePixelRatio, moving ? seed() : 0]);
  if (key === bgKey) return;
  bgKey = key;
  // Bend off + Emboss off: plain teal page colour. Bend off + Emboss on: flat teal cells with the bevel.
  if (!P.desk && !P.emb) { bgCv.hidden = true; return; }
  bgCv.hidden = false;
  // crisp, square cells: cell = 2 x Pixel size CSS px, snapped to whole device pixels
  const dpr = window.devicePixelRatio || 1, cell = Math.max(1, Math.round(P.pix * 2 * dpr)) / dpr;
  const w = Math.ceil(innerWidth / cell), h = Math.ceil(innerHeight / cell);
  if (bgWork.width !== w || bgWork.height !== h) { bgWork.width = w; bgWork.height = h; }
  const g = bgWctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#0b9494'); g.addColorStop(1, '#006a6a');
  bgWctx.fillStyle = g; bgWctx.fillRect(0, 0, w, h);
  if (!P.desk) { bgWctx.fillStyle = '#008080'; bgWctx.fillRect(0, 0, w, h); }
  const id = bgWctx.getImageData(0, 0, w, h), f = seed();
  if (P.desk && P.sb) SB.apply(id, P, f);
  if (P.desk && GL.active(P)) GL.apply(id, P, f, bgGL);
  // Tone is applied relative to its defaults, so at default settings the desktop stays plain teal
  const bk = Math.max(0, Math.min(254, P.black - DEF.black)), wt = Math.max(bk + 1, Math.min(255, 255 + P.white - DEF.white));
  let r;
  if (P.desk) r = SP.process(id, { ...P, tex: h, color: 1, count: P.color ? P.count : 4, blur: 0, black: bk, white: wt }, f);
  else r = { w, h, pal: [[0, 128 / 255, 128 / 255]], idx: new Uint8Array(w * h) };
  const pal = r.pal.map(to255), out8 = new ImageData(r.w, r.h), d = out8.data;
  for (let k = 0; k < r.idx.length; k++) { const c = pal[r.idx[k]], o = k * 4; d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255; }
  const cd = Math.max(1, Math.round(P.pix * 2 * dpr));          // one cell in device pixels
  if (P.emb && cd >= 3) {
    // Emboss: draw at device resolution and give every cell a 1-device-px bevel, like a Win98 button
    bgSmall.width = r.w; bgSmall.height = r.h; bgSmall.getContext('2d').putImageData(out8, 0, 0);
    const W = r.w * cd, H = r.h * cd;
    if (bgCv.width !== W || bgCv.height !== H) { bgCv.width = W; bgCv.height = H; }
    bgCtx.imageSmoothingEnabled = false;
    bgCtx.drawImage(bgSmall, 0, 0, W, H);
    bgCtx.fillStyle = bevelPattern(cd); bgCtx.fillRect(0, 0, W, H);
  } else {
    if (bgCv.width !== r.w || bgCv.height !== r.h) { bgCv.width = r.w; bgCv.height = r.h; }
    bgCtx.putImageData(out8, 0, 0);
  }
  bgCv.style.width = r.w * cell + 'px'; bgCv.style.height = r.h * cell + 'px';
}
const bgSmall = document.createElement('canvas');
/* ---------- easter-egg wallpaper: the cat GIF tiled, every tile bent its own way ----------
   The tiles are bent in a Web Worker (off the main thread) so the windows stay smooth; the page only
   grabs the GIF's current frame and paints what comes back. Falls back to the main thread if workers fail. */
let catMode = false, catTimer = 0, catF = 0, catBusy = false, catWorker = null;
const CAT_T = 120;                                      // each tile is processed at 120 px, shown at 240 px
const catWork = document.createElement('canvas'); catWork.width = catWork.height = CAT_T;
const catWctx = catWork.getContext('2d', { willReadFrequently: true });
function catWorkerSrc() {
  const lib = /*WORKERLIB*/'';   // sensor.js + glitch.js, inlined by the build
  return lib + '\n(' + function () {
    const tiles = [];
    function cfg(i) {
      let a = (i + 1) * 2654435761 >>> 0;
      const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      const G = { sb_seed: 1 + Math.floor(rnd() * 99999), sb_sev: 0.2 + rnd() * 0.5, sb_flk: rnd() < 0.3 ? 0.35 : 0, g_chaos: 0.45 + rnd() * 0.55, g_seed: 1 + Math.floor(rnd() * 99) };
      for (const k of GL.KEYS) G[k] = 0;
      const pool = ['g_hue', 'g_inv', 'g_bit', 'g_scan', 'g_tear', 'g_block', 'g_hsync', 'g_bars', 'g_static', 'g_ghost', 'g_vroll'];
      for (let n = 1 + Math.floor(rnd() * 2); n > 0; n--) G[pool[Math.floor(rnd() * pool.length)]] = 0.2 + rnd() * 0.4;
      G.g_static = Math.min(G.g_static, 0.2);
      return { G, sb: rnd() < 0.75, st: GL.newState() };
    }
    self.onmessage = e => {
      const { base, T, cols, rows, f } = e.data, src = new Uint8ClampedArray(base);
      while (tiles.length < cols * rows) tiles.push(cfg(tiles.length));
      const W = cols * T, out = new Uint8ClampedArray(W * rows * T * 4);
      for (let ty = 0; ty < rows; ty++) for (let tx = 0; tx < cols; tx++) {
        const t = tiles[ty * cols + tx], img = { width: T, height: T, data: new Uint8ClampedArray(src) };
        if (t.sb) SB.apply(img, t.G, f);
        if (GL.active(t.G)) GL.apply(img, t.G, f, t.st);
        for (let y = 0; y < T; y++) out.set(img.data.subarray(y * T * 4, (y + 1) * T * 4), ((ty * T + y) * W + tx * T) * 4);
      }
      self.postMessage({ out: out.buffer, W, H: rows * T }, [out.buffer]);
    };
  }.toString() + ')();';
}
function catStartWorker() {
  if (catWorker) return;
  try {
    catWorker = new Worker(URL.createObjectURL(new Blob([catWorkerSrc()], { type: 'text/javascript' })));
    catWorker.onmessage = e => {
      catBusy = false;
      if (!catMode) return;
      const { out, W, H } = e.data;
      if (bgCv.width !== W || bgCv.height !== H) { bgCv.width = W; bgCv.height = H; }
      bgCtx.putImageData(new ImageData(new Uint8ClampedArray(out), W, H), 0, 0);
    };
    catWorker.onerror = () => { catWorker = null; catBusy = false; };
  } catch (err) { catWorker = null; }
}
function catTick() {
  if (!catMode) return;
  const img = $('catImg');
  if (img.readyState >= 2 && img.videoWidth && !catBusy) {
    const dpr = window.devicePixelRatio || 1, cell = Math.max(1, Math.round(2 * dpr)) / dpr;   // 2 css px per texel, snapped
    const cols = Math.ceil(innerWidth / (CAT_T * cell)), rows = Math.ceil(innerHeight / (CAT_T * cell));
    bgCv.style.width = cols * CAT_T * cell + 'px'; bgCv.style.height = rows * CAT_T * cell + 'px'; bgCv.hidden = false;
    catWctx.drawImage(img, 0, 0, CAT_T, CAT_T);          // the cat video's current frame
    const base = catWctx.getImageData(0, 0, CAT_T, CAT_T).data.buffer;
    catF++;
    if (catWorker) { catBusy = true; catWorker.postMessage({ base, T: CAT_T, cols, rows, f: catF }, [base]); }
    else {   // no worker available: plain tiled cat
      if (bgCv.width !== cols * CAT_T || bgCv.height !== rows * CAT_T) { bgCv.width = cols * CAT_T; bgCv.height = rows * CAT_T; }
      for (let ty = 0; ty < rows; ty++) for (let tx = 0; tx < cols; tx++) bgCtx.drawImage(catWork, tx * CAT_T, ty * CAT_T);
    }
  }
  catTimer = setTimeout(catTick, 80);
}
let bevelCache = null;
function bevelPattern(cd) {
  if (bevelCache && bevelCache.cd === cd) return bevelCache.pat;
  const t = document.createElement('canvas'); t.width = t.height = cd;
  const c = t.getContext('2d');
  c.fillStyle = 'rgba(255,255,255,.42)'; c.fillRect(0, 0, cd, 1); c.fillRect(0, 0, 1, cd);           // light top-left
  c.fillStyle = 'rgba(0,0,0,.42)'; c.fillRect(0, cd - 1, cd, 1); c.fillRect(cd - 1, 0, 1, cd);        // dark bottom-right
  if (cd >= 6) { c.fillStyle = 'rgba(0,0,0,.18)'; c.fillRect(1, cd - 2, cd - 2, 1); c.fillRect(cd - 2, 1, 1, cd - 2); }   // inner shade on bigger cells
  bevelCache = { cd, pat: bgCtx.createPattern(t, 'repeat') };
  return bevelCache.pat;
}
addEventListener('resize', () => bgSchedule());
let rq = 0;
const schedule = () => { if (!rq) rq = requestAnimationFrame(() => { rq = 0; render(); }); };

/* ---------- playback ---------- */
const fmt = t => { t = Math.max(0, t || 0); return Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0'); };
function updTime() {
  if (S.kind === 'gif') { $('time').textContent = `${S.fi + 1} / ${S.gif.frames.length}`; $('scrub').value = S.fi; }
  else if (S.kind === 'video') { $('time').textContent = `${fmt(vid.currentTime)} / ${fmt(vid.duration)}`; if (vid.duration) $('scrub').value = Math.round(1000 * vid.currentTime / vid.duration); }
  else $('time').textContent = '—';
  $('playBtn').textContent = S.playing ? '❚❚' : '▶';
}
function gifTick() { if (!S.playing || S.kind !== 'gif') return; S.timer = setTimeout(() => { S.fi = (S.fi + 1) % S.gif.frames.length; render(); gifTick(); }, S.gif.frames[S.fi].delay); }
// render only when the video actually has a new frame (not every screen refresh)
function vidLoop() {
  if (!S.playing || S.kind !== 'video') return;
  render();
  if (vid.requestVideoFrameCallback) vid.requestVideoFrameCallback(vidLoop); else requestAnimationFrame(vidLoop);
}
function play(on) {
  S.playing = on; clearTimeout(S.timer);
  if (S.kind === 'gif' && on) gifTick();
  if (S.kind === 'video') { if (on) vid.play().then(vidLoop).catch(() => { S.playing = false; updTime(); }); else vid.pause(); }
  updTime();
}
$('playBtn').onclick = () => { if (S.kind !== 'image') play(!S.playing); };
$('stopBtn').onclick = () => { if (S.kind === 'image') return; play(false); if (S.kind === 'gif') { S.fi = 0; render(); } else vid.currentTime = 0; };
$('scrub').oninput = e => {
  const v = +e.target.value;
  if (S.kind === 'gif') { play(false); S.fi = v; render(); }
  else if (S.kind === 'video' && vid.duration) { play(false); vid.currentTime = v / 1000 * vid.duration; }
};
vid.addEventListener('seeked', () => { if (!busy) render(); });

/* ---------- loading ---------- */
async function load(file) {
  if (!file || busy) return;
  status('Loading…');
  try {
    if (file.type === 'image/gif' || /\.gif$/i.test(file.name)) {
      const g = SS.decodeGIF(new Uint8Array(await file.arrayBuffer()));
      if (g.frames.length > 1) { setSource('gif', null, g.width, g.height, file.name, g); status(`GIF: ${g.frames.length} frames`); return; }
    }
    if (file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(file.name)) {
      vid.src = URL.createObjectURL(file);
      await new Promise((res, rej) => { vid.onloadeddata = res; vid.onerror = () => rej(new Error('this browser cannot play that video format')); });
      setSource('video', vid, vid.videoWidth, vid.videoHeight, file.name, null); status(`Video: ${fmt(vid.duration)}`); return;
    }
    const bm = await createImageBitmap(file);
    setSource('image', bm, bm.width, bm.height, file.name, null); status('');
  } catch (e) { status('Cannot open file: ' + (e.message || e)); }
}
$('openBtn').onclick = () => $('file').click();
$('file').onchange = e => { load(e.target.files[0]); e.target.value = ''; };
$('sampleBtn').onclick = () => { const c = makeSample(); setSource('image', c, c.width, c.height, 'sample', null); status(''); };
// no drag-and-drop loading; only stop the browser from opening a dropped file in place of the tool
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => e.preventDefault());
addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])][0]; if (f) load(f); });

/* ---------- controls: FM-1 style, 4 fixed slots per page, tabs pick the mode ---------- */
const cycAt = {};
const hex = (h, s, l) => { s /= 100; l /= 100; const f = n => { const k = (n + h / 30) % 12, c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); return Math.round(c * 255).toString(16).padStart(2, '0'); }; return '#' + f(0) + f(8) + f(4); };
function randomCard() {
  const R = (a, b) => a + Math.random() * (b - a), h = R(0, 360), lightBg = Math.random() < .5;
  return { c0: hex(h, R(45, 95), lightBg ? R(62, 85) : R(10, 30)), c1: hex((h + R(20, 120)) % 360, R(45, 95), lightBg ? R(45, 70) : R(22, 42)), c2: hex((h + R(150, 210)) % 360, R(30, 90), lightBg ? R(6, 18) : R(78, 94)) };
}
function cardColors(i) {
  const s = SKIES[i];
  if (s.rand) return randomCard();
  if (s.cyc) { const k = cycAt[i] = ((cycAt[i] ?? -1) + 1) % s.cyc.length; const [c0, c1, c2] = s.cyc[k]; return { c0, c1, c2 }; }
  return { c0: s.c0, c1: s.c1, c2: s.c2 };
}
const CHECKER = 'repeating-conic-gradient(#d6d6d6 0 25%,#fff 0 50%) 0 0/8px 8px';
function cardFace(s, i) {
  if (s.orig === 2) return ['linear-gradient(#7fb2e5,#e9d8a6 62%,#6d9a52)', 'linear-gradient(#c0392b,#8e5a2b)'];
  if (s.orig) return [CHECKER, 'linear-gradient(#e8453c,#f2b134 35%,#3ba35d 65%,#2f6fd6)'];
  let c = s;
  if (i === P.sky && (s.rand || s.cyc)) c = P;
  else if (s.cyc) { const [c0, c1, c2] = s.cyc[cycAt[i] || 0]; c = { c0, c1, c2 }; }
  if (s.rand && i !== P.sky) return ['conic-gradient(#ff4a3d,#ffd23d,#3dff8a,#3dc8ff,#a03dff,#ff4a3d)', '#fff'];
  return [c.c0 ? `linear-gradient(${c.c0},${c.c1})` : CHECKER, c.c2];
}
const isImg = () => S.kind === 'image';
const RG = (k, label, min, max, step, dec, off) => ({ t: 'range', k, label, min, max, step, dec, off });
const EN = (k, label, opts, off, optOff) => ({ t: 'enum', k, label, opts, off, optOff });
const CK = (k, label, off) => ({ t: 'check', k, label, off });
const AC = (label, btn, fn, val, off) => ({ t: 'act', label, btn, fn, val, off });
const MODES = [
  { id: 'size', name: 'Size', pages: [{ name: 'Canvas', rows: [Object.assign(RG('canvas', 'Canvas size', 48, 1200, 1, 0), { marks: [360, 480, 720] }), RG('pix', 'Pixel size', 1, 8, 1, 0), EN('pattern', 'Pattern', [['fs', 'F-S'], ['bayer', 'Bayer'], ['random', 'Random']]), RG('despeckle', 'Despeckle', 0, 32, 1, 0, () => P.color)] }] },
  { id: 'tone', name: 'Tone', pages: [
    { name: 'Levels', rows: [RG('black', 'Black point', 0, 254, 1, 0), RG('white', 'White point', 1, 255, 1, 0), RG('gamma', 'Gamma', 0.2, 3, 0.05, 2), EN('shape', 'Shape from', [['dark', 'Dark'], ['light', 'Light'], ['alpha', 'Alpha']], () => P.color)] },
    { name: 'Texture', rows: [RG('blur', 'Blur', 0, 10, 0.1, 1), RG('grain', 'Grain', 0, 0.5, 0.01, 2), CK('fx', 'Show effect'), null] }] },
  { id: 'color', name: 'Color', pages: [
    { name: 'Mode', rows: [EN('bgd', 'Background', [[0, 'Gradient'], [1, 'Dither']], () => P.color || P.orig === 2 || !P.c0), Object.assign(CK('color', 'Palette mode'), { top: true, desc: () => P.color
      ? 'On: redraws the picture in colours taken from it. Color card is not used.'
      : 'Off: a two-tone silhouette, coloured by the Color card.' }), RG('count', 'Color count', 2, 16, 1, 0, () => !P.color), CK('hung', 'Stabilize (Hungarian)', () => isImg() || !P.color)] }] },
  { id: 'sensor', name: 'Sensor', pages: [{ name: 'Sensor Bend', rows: [CK('sb', 'Enable'), RG('sb_sev', 'Severity', 0, 1, 0.01, 2), RG('sb_flk', 'Flicker', 0, 1, 0.01, 2), AC('Wiring', 'Rebend', () => { P.sb_seed = 1 + Math.floor(Math.random() * 99999); P.sb = 1; }, () => '#' + P.sb_seed)] }] },
  { id: 'bend', name: 'Bend', pages: [
    { name: 'Colour faults', rows: [RG('g_hue', 'Hue shift', 0, 1, 0.01, 2), RG('g_inv', 'Invert bands', 0, 1, 0.01, 2), RG('g_bit', 'Bit crush', 0, 1, 0.01, 2), RG('g_chaos', 'Chaos', 0, 1, 0.01, 2)] },
    { name: 'Geometry', rows: [RG('g_scan', 'Scanline shift', 0, 1, 0.01, 2), RG('g_tear', 'Tear', 0, 1, 0.01, 2), RG('g_ghost', 'Ghost', 0, 1, 0.01, 2), RG('g_block', 'Block shift', 0, 1, 0.01, 2)] },
    { name: 'Sync', rows: [RG('g_hsync', 'H-Sync', 0, 1, 0.01, 2), RG('g_vroll', 'V-Roll', 0, 1, 0.01, 2), RG('g_bars', 'Rolling bars', 0, 1, 0.01, 2), RG('g_static', 'Static', 0, 1, 0.01, 2)] },
    { name: 'Signal', rows: [RG('g_drop', 'Dropout', 0, 1, 0.01, 2), RG('g_seed', 'Seed', 1, 99, 1, 0), AC('All effects', 'All off', () => { for (const k of GL.KEYS) P[k] = 0; GL.reset(); }), null] }] },
  { id: 'out', name: 'Output', pages: [{ name: 'Export', rows: [
    EN('bake', 'Export color', [[0, 'Alpha'], [1, 'Card']], () => P.color || P.orig === 2),
    EN('xs', 'Export scale', [[1, '1 texel'], [0, 'Pixel size']]),
    EN('fmt', 'Format', [['png', 'PNG'], ['svg', 'SVG'], ['gif', 'GIF'], ['mp4', 'MP4'], ['webm', 'WebM']], null, v => isImg() && (v === 'mp4' || v === 'webm')),
    EN('fps', 'Video fps', [[8, '8'], [12, '12'], [15, '15'], [24, '24'], [30, '30']], () => S.kind !== 'video' || !(P.fmt === 'gif' || P.fmt === 'mp4'))] }] }
];
const UI = { mode: 0, page: 0, rows: [] };
const curPage = () => MODES[UI.mode].pages[UI.page];

/* ---------- trackbar ticks ----------
   Like a Win98 trackbar with TBS_AUTOTICKS: a tick at every stop when the stops are few,
   otherwise ticks at a "nice" interval (1, 2, 2.5 or 5 x 10^n) kept at least ~19px apart.
   Ends always get a tick. Fine sliders snap to a tick when the thumb comes within a few px
   of it while dragging; hold Shift to drag freely. */
const THUMB = 11, MIN_GAP = 19, SNAP_PX = 5;
UI.drag = null; UI.shift = false;
addEventListener('pointerup', () => { UI.drag = null; });
addEventListener('pointercancel', () => { UI.drag = null; });
addEventListener('keydown', ev => { if (ev.key === 'Shift') UI.shift = true; });
addEventListener('keyup', ev => { if (ev.key === 'Shift') UI.shift = false; });
addEventListener('pointerdown', ev => { UI.shift = ev.shiftKey; }, true);
addEventListener('pointermove', ev => { UI.shift = ev.shiftKey; }, true);
function tickValues(row, width) {
  if (row.marks) return { list: row.marks, every: false, custom: true };   // hand-picked marks only, no end ticks
  const span = row.max - row.min, stops = Math.round(span / row.step) + 1, usable = Math.max(1, width - THUMB);
  const maxTicks = Math.max(2, Math.floor(usable / MIN_GAP) + 1);
  if (stops <= maxTicks) return { list: Array.from({ length: stops }, (_, i) => +(row.min + i * row.step).toFixed(6)), every: true };
  const raw = span / (maxTicks - 1), mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const q = x => Math.abs(Math.round(x / row.step) * row.step - x) < 1e-9;   // interval must land on real stops
  let nice = (q(2.5 * mag) ? [1, 2.5, 5, 10] : [1, 2, 5, 10]).map(m => m * mag).find(n => n >= raw - 1e-9);
  nice = Math.max(row.step, Math.round(nice / row.step) * row.step);
  const list = [row.min], minPx = MIN_GAP * 0.6;
  for (let v = Math.ceil((row.min + 1e-9) / nice) * nice; v < row.max - 1e-9; v += nice) {
    const vv = +v.toFixed(6);
    if ((vv - row.min) / span * usable >= minPx && (row.max - vv) / span * usable >= minPx) list.push(vv);
  }
  list.push(row.max);
  return { list, every: false };
}
function layoutTicks() {
  // Align every tick to the screen's real pixels. With display scaling (125%, 150%…) a whole CSS pixel
  // is not a whole device pixel, so ticks are placed and sized in device pixels: each is exactly 1 device px wide.
  const dpr = window.devicePixelRatio || 1, px = 1 / dpr;
  for (const ref of UI.rows) {
    if (!ref.row || ref.row.t !== 'range') continue;
    const row = ref.row, w = ref.trk.clientWidth; if (!w) continue;
    const { list, every, custom } = tickValues(row, w);
    ref.ticks = list; ref.snaps = !every;
    ref.tk.innerHTML = '';
    const left0 = ref.tk.getBoundingClientRect().left;
    for (let i = 0; i < list.length; i++) {
      const b = document.createElement('b');
      const x = THUMB / 2 - 0.5 + (list[i] - row.min) / (row.max - row.min) * (w - THUMB);
      b.style.left = (Math.round((left0 + x) * dpr) / dpr - left0) + 'px';
      b.style.width = px + 'px';
      if (!custom && (i === 0 || i === list.length - 1)) b.className = 'end';
      ref.tk.append(b);
    }
  }
}
function snapTo(ref, v) {
  if (!ref.snaps || !ref.ticks) return v;
  const row = ref.row, pxPerUnit = (ref.trk.clientWidth - THUMB) / (row.max - row.min);
  let best = v, bd = SNAP_PX + 1;
  for (const t of ref.ticks) { const d = Math.abs(v - t) * pxPerUnit; if (d < bd) { bd = d; best = t; } }
  return bd <= SNAP_PX ? best : v;
}
const tickObs = new ResizeObserver(() => layoutTicks());
tickObs.observe(document.getElementById('rows'));
addEventListener('resize', () => layoutTicks());   // browser zoom / moving to a screen with another scaling

function buildTabs() {
  $('tabs').innerHTML = '';
  MODES.forEach((m, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'tab'; b.setAttribute('role', 'tab'); b.textContent = m.name; b.id = 'tab-' + m.id;
    b.onclick = () => go(i, 0);
    $('tabs').append(b);
  });
}
function go(mode, page) {
  UI.mode = (mode + MODES.length) % MODES.length;
  UI.page = Math.max(0, Math.min(MODES[UI.mode].pages.length - 1, page));
  buildRows(); syncUI();
}
function enumIndex(row) { return Math.max(0, row.opts.findIndex(o => o[0] == P[row.k])); }
function buildRows() {
  const box = $('rows'); box.innerHTML = ''; UI.rows = [];
  const rank = row => !row ? 9 : row.top ? -1 : { range: 0, enum: 1, check: 2, act: 3 }[row.t];
  [...curPage().rows].sort((x, y) => rank(x) - rank(y)).forEach((row, i) => {
    const el = document.createElement('div'); el.className = 'row';
    const ref = { row, el };
    if (!row) { el.classList.add('empty'); el.innerHTML = '<span></span>'; box.append(el); UI.rows.push(ref); return; }
    const id = 'ctl-' + i;
    if (row.t === 'range') {
      const lab = document.createElement('label'); lab.htmlFor = id; lab.textContent = row.label;
      const trk = document.createElement('div'); trk.className = 'trk';
      const inp = document.createElement('input'); inp.type = 'range'; inp.id = id;
      inp.min = row.min; inp.max = row.max; inp.step = row.step;
      const tk = document.createElement('div'); tk.className = 'tk';
      trk.append(inp, tk);
      inp.addEventListener('pointerdown', () => { UI.drag = inp; });
      const val = document.createElement('input'); val.type = 'text'; val.className = 'val sunk field'; val.inputMode = 'decimal';
      val.setAttribute('aria-label', row.label + ' value');
      inp.oninput = () => {
        let v = +inp.value;
        if (UI.drag === inp && !UI.shift) { const t = snapTo(ref, v); if (t !== v) { v = t; inp.value = v; } }
        setP(row.k, v);
      };
      // typed value: Enter or leaving the field commits, Esc reverts, arrow keys step
      const commit = () => {
        const n = parseFloat(val.value);
        if (!isFinite(n)) { val.value = (+P[row.k]).toFixed(row.dec); return; }
        const q = Math.round((Math.min(row.max, Math.max(row.min, n)) - row.min) / row.step) * row.step + row.min;
        setP(row.k, +q.toFixed(row.dec));
        val.value = (+P[row.k]).toFixed(row.dec);   // show the clamped / rounded value even while focused
      };
      val.onchange = commit;
      val.onkeydown = ev => {
        if (ev.key === 'Enter') { commit(); val.select(); }
        else if (ev.key === 'Escape') { val.value = (+P[row.k]).toFixed(row.dec); val.select(); }
        else if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') { ev.preventDefault(); val.value = (+P[row.k] + (ev.key === 'ArrowUp' ? 1 : -1) * row.step * (ev.shiftKey ? 10 : 1)).toFixed(row.dec); commit(); }
      };
      val.onfocus = () => val.select();
      el.append(lab, trk, val); Object.assign(ref, { inp, val, trk, tk });
    } else if (row.t === 'enum') {
      const lab = document.createElement('span'); lab.textContent = row.label; lab.id = id + '-l';
      const grp = document.createElement('div'); grp.className = 'radios'; grp.setAttribute('role', 'radiogroup'); grp.setAttribute('aria-labelledby', id + '-l');
      const radios = row.opts.map(([v, text], j) => {
        const rl = document.createElement('label'); rl.className = 'rb';
        const rb = document.createElement('input'); rb.type = 'radio'; rb.name = id; rb.id = id + '-' + j;
        rb.onchange = () => { if (rb.checked) setP(row.k, v); };
        rl.append(rb, document.createTextNode(text)); grp.append(rl);
        return rb;
      });
      el.append(lab, grp); Object.assign(ref, { radios });
    } else if (row.t === 'check') {
      const lab = document.createElement('label'); lab.className = 'cb'; lab.style.gridColumn = '1 / 4';
      const inp = document.createElement('input'); inp.type = 'checkbox'; inp.id = id;
      inp.onchange = () => { if (row.k === 'color' || row.k === 'hung') stab.reset(); setP(row.k, inp.checked ? 1 : 0); };
      lab.append(inp, document.createTextNode(row.label));
      el.append(lab); Object.assign(ref, { inp });
      if (row.desc) { const d = document.createElement('p'); d.className = 'desc'; d.id = id + '-d'; inp.setAttribute('aria-describedby', d.id); el.append(d); ref.desc = d; }
    } else {
      const lab = document.createElement('span'); lab.textContent = row.label;
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn'; btn.textContent = row.btn; btn.style.justifySelf = 'start';
      btn.onclick = () => { row.fn(); syncUI(); schedule(); };
      const val = document.createElement('div'); val.className = 'val'; el.append(lab, btn, val); Object.assign(ref, { inp: btn, val });
    }
    box.append(el); UI.rows.push(ref);
  });
  layoutTicks();
  buildExtra();
}
function buildExtra() {
  const x = $('extra'); x.innerHTML = '';
  const id = MODES[UI.mode].id;
  if (id === 'color') {
    x.innerHTML = `<fieldset><legend>Color card</legend><div class="cards" id="cards"></div><div id="cname" style="font-size:12px"></div>
      <div class="swatches">
        <label class="sw"><span class="btn"><span id="sw0"></span><input type="color" id="c0" aria-label="Top color"></span>Top</label>
        <label class="sw"><span class="btn"><span id="sw1"></span><input type="color" id="c1" aria-label="Bottom color"></span>Bottom</label>
        <label class="sw"><span class="btn"><span id="sw2"></span><input type="color" id="c2" aria-label="Silhouette color"></span>Silhouette</label>
      </div></fieldset>`;
    $('cards').onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return; const i = +b.dataset.i;
      if (i === FULL) Object.assign(P, { sky: i, orig: 2 }); else if (i === ORIG) Object.assign(P, { sky: i, orig: 1 }); else Object.assign(P, { sky: i, orig: 0 }, cardColors(i));
      syncUI(); schedule();
    };
    for (const k of ['c0', 'c1', 'c2']) $(k).oninput = ev => { P[k] = ev.target.value; P.sky = -1; syncUI(); schedule(); };
  } else if (id === 'sensor') {
    x.innerHTML = '<fieldset><legend>Wiring</legend><div class="sunk field wiring" id="sbDesc"></div></fieldset>';
  }
}
function syncUI() {
  P.tex = tex();
  const m = MODES[UI.mode];
  $('ctlTitle').textContent = `Controls — ${m.name}`;
  $('legend').textContent = curPage().name;
  $('pageInfo').textContent = `Page ${UI.page + 1} of ${m.pages.length}`;
  $('tabs').querySelectorAll('.tab').forEach((b, i) => { b.setAttribute('aria-selected', String(i === UI.mode)); b.tabIndex = i === UI.mode ? 0 : -1; });
  $('backBtn').disabled = UI.page === 0; $('nextBtn').disabled = UI.page >= m.pages.length - 1;
  for (const ref of UI.rows) {
    const row = ref.row; if (!row) continue;
    const off = !!(row.off && row.off());
    ref.el.classList.toggle('off', off);
    if (ref.inp) ref.inp.disabled = off;
    if (row.t === 'range') {
      ref.val.disabled = off;
      if (document.activeElement !== ref.inp) ref.inp.value = P[row.k];
      if (document.activeElement !== ref.val) ref.val.value = (+P[row.k]).toFixed(row.dec);
    }
    else if (row.t === 'enum') {
      const j = enumIndex(row);
      ref.radios.forEach((rb, i) => { rb.checked = i === j; rb.disabled = off || !!(row.optOff && row.optOff(row.opts[i][0])); });
    }
    else if (row.t === 'check') { ref.inp.checked = !!P[row.k]; if (ref.desc) ref.desc.textContent = row.desc(); }
    else ref.val.textContent = row.val ? row.val() : '';
  }
  if ($('cards')) {
    $('cards').innerHTML = SKIES.map((s, i) => { const [bg, ink] = cardFace(s, i); return `<button type="button" class="btn card" data-i="${i}" title="${s.tip || s.n}" aria-label="${s.n}" aria-pressed="${i === P.sky}"><b style="background:${bg}"><i style="background:${ink}"></i></b></button>`; }).join('');
    $('cname').textContent = P.orig === 2 ? SKIES[FULL].n + ' — ' + SKIES[FULL].tip : P.orig ? (P.sky === ORIG ? SKIES[ORIG].n + ' — ' + SKIES[ORIG].tip : 'Original ink, custom background') : P.sky >= 0 ? SKIES[P.sky].n + (SKIES[P.sky].tip ? ' — ' + SKIES[P.sky].tip : '') : 'Custom';
      const cardOff = !!P.color;
    $('cards').parentElement.classList.toggle('ccoff', cardOff);
    if (cardOff) $('cname').textContent = 'Not used while Palette mode is on.';
    $('cards').querySelectorAll('button').forEach(b => { b.disabled = cardOff; });
    $('c0').value = P.c0 || '#000000'; $('c1').value = P.c1 || '#000000'; $('c2').value = P.c2;
    $('c0').disabled = $('c1').disabled = cardOff || !P.c0 || P.orig === 2;
    $('c2').disabled = cardOff || !!P.orig;
    $('sw0').style.background = P.c0 || CHECKER; $('sw1').style.background = P.c1 || CHECKER; $('sw2').style.background = P.orig ? CHECKER : P.c2;
  }
  if ($('sbDesc')) $('sbDesc').textContent = (P.sb ? '' : '(disabled) ') + SB.describe(SB.wiring(P.sb_seed, P.sb_sev));
  $('fxBtn').setAttribute('aria-pressed', String(!!P.fx));
  $('zoomBtn').setAttribute('aria-pressed', String(stage.classList.contains('actual')));
  for (const id of ['playBtn', 'stopBtn', 'scrub']) $(id).disabled = isImg();
  syncMenu();
}
const setP = (k, v) => {
  if (k === 'count') stab.reset();
  P[k] = v;
  if (k === 'white' && P.white <= P.black) P.black = P.white - 1;
  if (k === 'black' && P.black >= P.white) P.white = P.black + 1;
  syncUI(); schedule();
};
$('backBtn').onclick = () => go(UI.mode, UI.page - 1);
$('nextBtn').onclick = () => go(UI.mode, UI.page + 1);
const resetSpec = () => { Object.assign(P, SPEC); syncUI(); schedule(); };
const toggleZoom = () => { stage.classList.toggle('actual'); fitCanvas(); syncUI(); };
$('specBtn').onclick = resetSpec;
$('fxBtn').onclick = () => setP('fx', P.fx ? 0 : 1);
$('zoomBtn').onclick = toggleZoom;

/* ---------- menu bar ---------- */
const MENUS = [
  ['File', [['Open…', 'Ctrl+O', () => $('file').click()], ['Sample', '', () => $('sampleBtn').click()], '-', ['Export…', 'Ctrl+S', () => doExport()]]],
  ['Edit', [['Reset to spec', '', resetSpec], ['All bend effects off', '', () => { for (const k of GL.KEYS) P[k] = 0; GL.reset(); syncUI(); schedule(); }]]],
  ['View', [['Show effect', '', () => setP('fx', P.fx ? 0 : 1), () => !!P.fx], ['Actual pixels', '', toggleZoom, () => stage.classList.contains('actual')]]],
  ['Desktop', [['Bend', '', () => setP('desk', P.desk ? 0 : 1), () => !!P.desk], ['Emboss', '', () => setP('emb', P.emb ? 0 : 1), () => !!P.emb], '-', ['Reset layout', '', () => resetLayout()]]],
  ['Effects', [['Palette mode', '', () => { stab.reset(); setP('color', P.color ? 0 : 1); }, () => !!P.color], ['Sensor Bend', '', () => setP('sb', P.sb ? 0 : 1), () => !!P.sb], ['Rebend', '', () => { P.sb_seed = 1 + Math.floor(Math.random() * 99999); P.sb = 1; syncUI(); schedule(); }]]],
  ['Help', [['Keyboard shortcuts…', 'F1', () => openDlg('keys')], ['About Signal Silhouette…', '', () => openDlg('about')]]]
];
let openMenu = -1;
function buildMenu() {
  const bar = $('menubar'); bar.innerHTML = '';
  MENUS.forEach(([name, items], i) => {
    const wrap = document.createElement('div'); wrap.style.position = 'relative';
    const b = document.createElement('button'); b.type = 'button'; b.className = 'menu'; b.setAttribute('aria-haspopup', 'true'); b.setAttribute('aria-expanded', 'false');
    const u = document.createElement('u'); u.textContent = name[0]; b.append(u, name.slice(1));
    b.onclick = ev => { ev.stopPropagation(); setMenu(openMenu === i ? -1 : i); };
    b.onmouseenter = () => { if (openMenu >= 0 && openMenu !== i) setMenu(i); };
    const dd = document.createElement('div'); dd.className = 'dd'; dd.hidden = true; dd.setAttribute('role', 'menu');
    for (const it of items) {
      if (it === '-') { dd.append(document.createElement('hr')); continue; }
      const [label, key, fn, checked] = it;
      const mi = document.createElement('button'); mi.type = 'button'; mi.setAttribute('role', checked ? 'menuitemcheckbox' : 'menuitem');
      const l = document.createElement('span'); l.textContent = label; const k = document.createElement('span'); k.textContent = key;
      mi.append(l, k); mi._checked = checked;
      mi.onclick = ev => { ev.stopPropagation(); setMenu(-1); fn(); };
      dd.append(mi);
    }
    wrap.append(b, dd); bar.append(wrap);
  });
}
function setMenu(i) {
  openMenu = i;
  [...$('menubar').children].forEach((w, j) => { w.firstChild.setAttribute('aria-expanded', String(j === i)); w.lastChild.hidden = j !== i; });
  syncMenu();
}
function syncMenu() {
  $('menubar').querySelectorAll('[role=menuitemcheckbox]').forEach(mi => mi.setAttribute('aria-checked', String(!!mi._checked())));
}
addEventListener('click', () => { if (openMenu >= 0) setMenu(-1); });

/* ---------- movable, resizable windows ----------
   Drag a title bar to move, drag an edge or corner to resize. The first move freezes all three windows
   where the normal layout put them (absolute boxes on the desktop); Desktop > Reset layout returns them. */
const desk = $('app'), WINS = ['ctlWin', 'playerWin', 'mainWin'].map(id => $(id));
const MIN = { ctlWin: [300, 200], playerWin: [240, 76], mainWin: [360, 260] };
let floating = false;
function activate(w) {
  if (floating) { WINS.filter(x => x !== w).forEach(x => { x.style.zIndex = Math.max(1, (+x.style.zIndex || 1)); }); w.style.zIndex = 4;
    WINS.filter(x => x !== w).sort((a, b) => a.style.zIndex - b.style.zIndex).forEach((x, i) => { x.style.zIndex = 1 + i; }); }
}
function freeze() {
  if (floating) return;
  const dr = desk.getBoundingClientRect(), rects = WINS.map(w => w.getBoundingClientRect());
  desk.classList.add('floating'); floating = true;
  WINS.forEach((w, i) => { const r = rects[i]; Object.assign(w.style, { left: r.left - dr.left + 'px', top: r.top - dr.top + 'px', width: r.width + 'px', height: r.height + 'px', zIndex: i + 1 }); });
}
function resetLayout() {
  desk.classList.remove('floating'); floating = false;
  WINS.forEach(w => { w.style.left = w.style.top = w.style.width = w.style.height = w.style.zIndex = ''; });
  activate($('mainWin')); fitCanvas(); layoutTicks();
}
const narrow = () => innerWidth <= 900;
const allWins = () => [...WINS, ...document.querySelectorAll('.dlg.open > .w')];
const greyOthers = w => allWins().forEach(x => x.classList.toggle('inactive', x !== w));
const ungrey = () => document.querySelectorAll('.w.inactive').forEach(x => x.classList.remove('inactive'));
function drag(ev, w, dir) {
  if (narrow() || ev.button !== 0) return;
  freeze(); activate(w); ev.preventDefault();
  greyOthers(w);   // only while dragging: every other window's title bar goes grey
  const sx = ev.clientX, sy = ev.clientY, L = w.offsetLeft, T = w.offsetTop, Wd = w.offsetWidth, Ht = w.offsetHeight;
  const [mw, mh] = MIN[w.id], DW = desk.clientWidth, DH = desk.clientHeight;
  const move = e => {
    const dx = e.clientX - sx, dy = e.clientY - sy;
    let l = L, t = T, wd = Wd, ht = Ht;
    if (!dir) { l = L + dx; t = T + dy; }
    else {
      if (dir.includes('e')) wd = Math.max(mw, Wd + dx);
      if (dir.includes('s')) ht = Math.max(mh, Ht + dy);
      if (dir.includes('w')) { wd = Math.max(mw, Wd - dx); l = L + Wd - wd; }
      if (dir.includes('n')) { ht = Math.max(mh, Ht - dy); t = T + Ht - ht; }
    }
    t = Math.max(0, Math.min(DH - 24, t)); l = Math.max(60 - wd, Math.min(DW - 60, l));   // keep the title bar reachable
    Object.assign(w.style, { left: l + 'px', top: t + 'px', width: wd + 'px', height: ht + 'px' });
  };
  const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); document.body.style.cursor = ''; ungrey(); layoutTicks(); };
  document.body.style.cursor = dir ? getComputedStyle(ev.target).cursor : '';
  addEventListener('pointermove', move); addEventListener('pointerup', up);
}
WINS.forEach(w => {
  const tb = w.querySelector('.tb');
  tb.addEventListener('pointerdown', ev => { if (!ev.target.closest('button')) drag(ev, w, null); });
  for (const d of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) {
    const h = document.createElement('div'); h.className = 'rz'; h.dataset.d = d; h.setAttribute('aria-hidden', 'true');
    h.addEventListener('pointerdown', ev => drag(ev, w, d)); w.append(h);
  }
  w.addEventListener('pointerdown', () => activate(w), true);
});
addEventListener('resize', () => {   // keep floating windows on screen when the browser shrinks
  if (!floating) return;
  if (narrow()) { resetLayout(); return; }
  // shrink windows bigger than the desktop, then pull them fully back on screen
  const DW = desk.clientWidth, DH = desk.clientHeight;
  for (const w of WINS) {
    const [mw, mh] = MIN[w.id];
    if (w.offsetWidth > DW) w.style.width = Math.max(mw, DW) + 'px';
    if (w.offsetHeight > DH) w.style.height = Math.max(mh, DH) + 'px';
    w.style.left = Math.max(0, Math.min(DW - w.offsetWidth, w.offsetLeft)) + 'px';
    w.style.top = Math.max(0, Math.min(DH - w.offsetHeight, w.offsetTop)) + 'px';
  }
  fitCanvas(); layoutTicks();
});
activate($('mainWin'));

/* ---------- dialog ---------- */
// dialogs move by their title bar too; each opening starts centred again
document.querySelectorAll('.dlg > .w').forEach(w => {
  w.querySelector('.tb').addEventListener('pointerdown', ev => {
    if (ev.button !== 0 || ev.target.closest('button')) return;
    ev.preventDefault();
    const r = w.getBoundingClientRect(), sx = ev.clientX, sy = ev.clientY;
    Object.assign(w.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', margin: '0' });
    greyOthers(w);
    const move = e => {
      const l = Math.max(60 - r.width, Math.min(innerWidth - 60, r.left + e.clientX - sx)), t = Math.max(0, Math.min(innerHeight - 24, r.top + e.clientY - sy));
      w.style.left = l + 'px'; w.style.top = t + 'px';
    };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); ungrey(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  });
});
const recentre = id => { const w = $(id).querySelector('.w'); w.style.position = w.style.left = w.style.top = w.style.margin = ''; };
// M. Alces logo redrawn as vector lines, arcs and sharp corners, etched like a Win98 groove (grey line, white line 1px below-right)
const LOGO_SVG = '<svg class=\"logo\" width=\"36\" height=\"36\" viewBox=\"0 0 110 132\" preserveAspectRatio=\"none\" role=\"img\" aria-label=\"M. Alces logo\" fill=\"none\" stroke-width=\"1\" stroke-linejoin=\"miter\" stroke-linecap=\"butt\"><path d=\"M54.5 2V130M2 59.5H107M41 8A13.5 23 0 0 0 68 8M21 17L44.5 59.5L54.5 78L64.5 59.5L88 17M18 79L36.5 72V97.5M91 79L72.5 72V97.5\" stroke=\"#fff\" vector-effect=\"non-scaling-stroke\" transform=\"translate(3.06 3.67)\"/><path d=\"M54.5 2V130M2 59.5H107M41 8A13.5 23 0 0 0 68 8M21 17L44.5 59.5L54.5 78L64.5 59.5L88 17M18 79L36.5 72V97.5M91 79L72.5 72V97.5\" stroke=\"#808080\" vector-effect=\"non-scaling-stroke\"/></svg>';
function openDlg(which) {
  const body = $('dlgBody');
  if (which === 'keys') {
    $('dlgTitle').textContent = 'Keyboard shortcuts';
    body.innerHTML = '<table><tr><td>Ctrl+O</td><td>Open an image, GIF or video</td></tr><tr><td>Ctrl+S</td><td>Export in the chosen format</td></tr><tr><td>1 – 6</td><td>Size, Tone, Color, Sensor, Bend, Output</td></tr><tr><td>← →</td><td>Previous / next page</td></tr><tr><td>Space</td><td>Play / pause (GIF and video)</td></tr><tr><td>Ctrl+V</td><td>Paste an image</td></tr></table>';
  } else {
    $('dlgTitle').textContent = 'About Signal Silhouette';
    body.innerHTML = '<div class="about"><p><b>Signal Silhouette</b><br>ver 1.0</p><p>media editing software for eponymous aesthetic</p><p>© 2026 M. Alces</p>' + LOGO_SVG + '</div>';
  }
  $('dlgArt').innerHTML = which === 'about' ? farmSVG(170) : '';
  if (!$('dlg').classList.contains('open')) recentre('dlg');
  $('dlg').classList.add('open'); $('dlgOk').focus();
  if (which === 'about') {
    // line the leftmost tower's tip up with the logo's centre line
    const logo = body.querySelector('.logo'), scene = $('dlgArt').querySelector('.scene');
    if (logo && scene) {
      scene.style.marginLeft = '0px';
      const lr = logo.getBoundingClientRect(), sr = scene.getBoundingClientRect();
      const logoMid = lr.left + 54.5 * lr.width / 110;
      const tip = sr.left + Math.min(...FARM.towers.map(t => t.x)) * sr.width / FARM.W;
      scene.style.marginLeft = (logoMid - tip) + 'px';
    }
  }
}
const closeDlg = () => $('dlg').classList.remove('open');
$('dlgOk').onclick = closeDlg; $('dlgX').onclick = closeDlg;
// Easter egg: click the Controls window's "?" 12 times in a row (each within ~0.6 s) for the cat.
// The shortcuts box opens at once on the first click; it lets clicks through to the "?" so the count can go on.
let qClicks = 0, qTimer = 0;
$('helpBtn').onclick = () => {
  qClicks++; clearTimeout(qTimer);
  qTimer = setTimeout(() => { qClicks = 0; }, 600);
  if (qClicks === 3) { catLoad(); catStartWorker(); }   // start loading the cat early
  if (qClicks >= 12) { qClicks = 0; closeDlg(); openCat(); return; }
  if (!$('dlg').classList.contains('open')) openDlg('keys');
};
function catLoad() {
  const v = $('catImg');
  // loaded as a blob so playback never depends on the server/app protocol supporting range requests
  if (!v.dataset.req) { v.dataset.req = 1; v.preload = 'auto'; fetch('cat.mp4').then(r => r.blob()).then(b => { v.src = URL.createObjectURL(b); v.load(); if (catMode) v.play().catch(() => {}); }).catch(() => { v.src = 'cat.mp4'; }); }
  return v;
}
function openCat() {
  const v = catLoad();
  if (v.readyState < 2) { document.body.style.cursor = 'wait'; v.addEventListener('loadeddata', () => { document.body.style.cursor = ''; }, { once: true }); }
  v.currentTime = 0; v.play().catch(() => {});
  if (!$('catDlg').classList.contains('open')) recentre('catDlg');
  $('catDlg').classList.add('open'); $('catOk').focus();
  document.body.classList.add('catdesk');   // the desktop turns into cat wallpaper, every tile bent differently
  catStartWorker(); catMode = true; catBusy = false; clearTimeout(catTimer); catTick();
}
const closeCat = () => { $('catImg').pause(); document.body.style.cursor = ''; $('catDlg').classList.remove('open'); document.body.classList.remove('catdesk'); catMode = false; clearTimeout(catTimer); bgKey = ''; bgSchedule(); };
$('catOk').onclick = closeCat; $('catX').onclick = closeCat;

addEventListener('keydown', ev => {
  const mod = ev.ctrlKey || ev.metaKey;
  if (mod && (ev.key === 'o' || ev.key === 'O')) { ev.preventDefault(); $('file').click(); return; }
  if (mod && (ev.key === 's' || ev.key === 'S')) { ev.preventDefault(); doExport(); return; }
  if (ev.key === 'Escape') { setMenu(-1); closeDlg(); closeCat(); return; }
  if (ev.key === 'F1') { ev.preventDefault(); openDlg('keys'); return; }
  const t = ev.target, tag = t.tagName, type = (t.type || '').toLowerCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && !['range', 'checkbox'].includes(type))) return;
  const onRange = tag === 'INPUT' && type === 'range';          // arrows move a focused slider
  const onPress = tag === 'BUTTON' || type === 'checkbox';      // space presses a focused control
  if (ev.code === 'Space' && !onPress && !isImg()) { ev.preventDefault(); play(!S.playing); return; }
  if (/^[1-6]$/.test(ev.key) && !mod) { go(+ev.key - 1, 0); const tb = $('tab-' + MODES[+ev.key - 1].id); if (onRange || onPress) tb.focus(); return; }
  if (onRange) return;
  if (ev.key === 'ArrowLeft') { go(UI.mode, UI.page - 1); return; }
  if (ev.key === 'ArrowRight') { go(UI.mode, UI.page + 1); return; }
});
buildTabs(); buildMenu(); buildRows();

/* ---------- export ---------- */
function status(t) { $('status').textContent = t; }
(async () => { try { DL = window.claude && window.claude.use ? await window.claude.use('downloads') : null; } catch (e) { DL = null; } })();
/* ---------- desktop app (Tauri exe): the main window's _ □ × drive the real window; native Save dialog ---------- */
const TAURI = window.__TAURI__ || null;
if (TAURI) {
  const win = TAURI.window.getCurrentWindow();
  $('wMin').onclick = () => win.minimize();
  // □ (and F11, or a double-click on the empty desktop) switches true full screen on and off: the taskbar is covered too
  const toggleFull = async () => { try { await win.setFullscreen(!(await win.isFullscreen())); } catch (e) { win.toggleMaximize(); } };
  $('wMax').onclick = toggleFull; $('wMax').setAttribute('aria-label', 'Full screen');
  addEventListener('keydown', ev => { if (ev.key === 'F11') { ev.preventDefault(); toggleFull(); } });
  $('wClose').onclick = () => win.close();
  // the app window has no system frame: drag the empty desktop to move it, double-click it to maximize
  const isDesk = t => t === document.body || t.id === 'bg' || t.id === 'app' || t.classList.contains('desk');
  addEventListener('mousedown', ev => { if (ev.button === 0 && isDesk(ev.target)) { if (openMenu >= 0) return; ev.preventDefault(); ev.detail === 2 ? toggleFull() : win.startDragging(); } });
}
const MIME_EXT = { 'image/png': ['PNG image', 'png'], 'image/svg+xml': ['SVG image', 'svg'], 'image/gif': ['GIF animation', 'gif'], 'video/mp4': ['MP4 video', 'mp4'], 'video/webm': ['WebM video', 'webm'] };
async function save(name, blob) {
  if (TAURI) {
    try {
      const ext = name.split('.').pop().toLowerCase(), f = Object.values(MIME_EXT).find(v => v[1] === ext);
      const path = await TAURI.dialog.save({ defaultPath: name, filters: f ? [{ name: f[0], extensions: [f[1]] }] : [] });
      if (!path) { status('Save cancelled'); return; }
      await TAURI.fs.writeFile(path, new Uint8Array(await blob.arrayBuffer()));
      status('Saved ' + path.split(/[\\/]/).pop());
    } catch (e) { status('Could not save (' + (e && e.message || e) + ')'); }
    return;
  }
  if (DL) {
    try { await DL.save({ filename: name, data: blob }); status('Saved ' + name); }
    catch (e) { status(e && e.code === 'declined' ? 'Save cancelled' : 'Could not save (' + (e && e.code || e) + ')'); }
  } else {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove();
    status('Download started: ' + name);
  }
}
const base = () => S.name.replace(/\.[^.]+$/, '') + '_signal';
const xsc = () => P.xs ? 1 : P.pix;
const lock = on => { busy = on; $('expBtn').disabled = on; };
const tick = () => new Promise(r => setTimeout(r, 0));
const seek = t => new Promise(res => { let done = false; const f = () => { if (done) return; done = true; vid.removeEventListener('seeked', f); res(); }; vid.addEventListener('seeked', f); vid.currentTime = t; setTimeout(f, 3000); });
const toHex = c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');

function exportPNG() { const cv = document.createElement('canvas'); paint(cv, last, xsc(), !!P.bake); cv.toBlob(b => save(base() + '.png', b), 'image/png'); }

function exportSVG() {
  const r = last, sc = xsc(), W = r.w, H = r.h, paths = new Map();
  let fillOf;
  if (r.color) { const pal = r.pal.map(c => toHex(to255(c))); fillOf = k => r.mask[k] ? pal[r.idx[k]] : null; }
  else if (r.bgrgb) { const c = (a, k) => toHex([a[k * 3], a[k * 3 + 1], a[k * 3 + 2]]); fillOf = k => r.m[k] ? c(r.rgb, k) : c(r.bgrgb, k); }
  else if (r.rgb) fillOf = k => r.m[k] ? toHex([r.rgb[k * 3], r.rgb[k * 3 + 1], r.rgb[k * 3 + 2]]) : null;
  else fillOf = k => r.m[k] ? P.c2 : null;
  for (let y = 0; y < H; y++) {
    let x = 0;
    while (x < W) {
      const f = fillOf(y * W + x); let e = x + 1;
      while (e < W && fillOf(y * W + e) === f) e++;
      if (f) { if (!paths.has(f)) paths.set(f, []); paths.get(f).push(`M${x} ${y}h${e - x}v1h${x - e}z`); }
      x = e;
    }
  }
  let bg = '';
  if (!r.color && !r.bgrgb && P.bake && hasSky() && P.bgd) {
    const bm = SP.bgMask(W, H, P.pattern), bp = { [P.c0]: [], [P.c1]: [] };
    for (let y = 0; y < H; y++) { let x = 0; while (x < W) { const v = bm[y * W + x]; let e = x + 1; while (e < W && bm[y * W + e] === v) e++; (v ? bp[P.c1] : bp[P.c0]).push(`M${x} ${y}h${e - x}v1h${x - e}z`); x = e; } }
    bg = Object.entries(bp).map(([f, d]) => d.length ? `<path fill="${f}" d="${d.join('')}"/>` : '').join('');
  } else if (!r.color && !r.bgrgb && P.bake && hasSky()) bg = `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${P.c0}"/><stop offset="1" stop-color="${P.c1}"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#g)"/>`;
  const body = [...paths].map(([f, d]) => `<path fill="${f}" d="${d.join('')}"/>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W * sc}" height="${H * sc}" viewBox="0 0 ${W} ${H}" shape-rendering="crispEdges">${bg}${body}</svg>`;
  save(base() + '.svg', new Blob([svg], { type: 'image/svg+xml' }));
}

const CUBE = []; for (let r = 0; r < 6; r++) for (let g = 0; g < 6; g++) for (let b = 0; b < 6; b++) CUBE.push([r * 51, g * 51, b * 51]);
function gifPalette(r) {
  if (r.color) return { colors: [[0, 0, 0], ...r.pal.map(to255)], tr: 0, grad: 0, color: true };
  if (r.bgrgb) return { colors: CUBE.slice(), tr: -1, ink: 0, grad: 0, full: true, orig: true };
  const o = !!r.rgb;   // original colours: ink from a 6x6x6 cube, ordered-dithered
  let colors, tr = -1, grad = 0, bgm = false;
  if (!P.bake || !hasSky()) { colors = [[0, 0, 0]]; tr = 0; }
  else if (P.bgd) { colors = [rgb(P.c0), rgb(P.c1)]; bgm = true; }
  else { const a = rgb(P.c0), b = rgb(P.c1), n = o ? 32 : 64; colors = []; for (let i = 0; i < n; i++) colors.push(a.map((v, j) => Math.round(v + (b[j] - v) * i / (n - 1)))); grad = n; }
  const ink = colors.length;
  if (o) colors = colors.concat(CUBE); else colors.push(rgb(P.c2));
  return { colors, tr, ink, grad, bgm, orig: o };
}
function toIdx(r, sc, pal) {
  const W = r.w * sc, H = r.h * sc, idx = new Uint8Array(W * H), bm = pal.bgm ? SP.bgMask(r.w, r.h, P.pattern) : null;
  for (let y = 0; y < H; y++) {
    const ty = (y / sc) | 0, bgrow = pal.grad ? Math.min(pal.grad - 1, Math.round(y / Math.max(1, H - 1) * (pal.grad - 1))) : 0;
    for (let x = 0; x < W; x++) {
      const tx = (x / sc) | 0, k = ty * r.w + tx;
      let v;
      if (pal.color) v = r.mask[k] ? r.idx[k] + 1 : 0;
      else if (!r.m[k] && !pal.full) v = bm ? bm[k] : bgrow;
      else if (pal.orig) {
        const t = ((SS.B4[(ty & 3) * 4 + (tx & 3)] + 0.5) / 16 - 0.5) * 51, src = r.m[k] ? r.rgb : r.bgrgb;
        const q = c => Math.max(0, Math.min(5, Math.round((src[k * 3 + c] + t) / 51)));
        v = pal.ink + q(0) * 36 + q(1) * 6 + q(2);
      } else v = pal.ink;
      idx[y * W + x] = v;
    }
  }
  return idx;
}
async function exportGIF() {
  const wasPlaying = S.playing; play(false);
  const sc = xsc(), frames = [], fixed = P.color ? last.pal : undefined, pal = gifPalette(last);
  let w = 0, h = 0;
  const add = (r, delay) => { w = r.w * sc; h = r.h * sc; frames.push({ idx: toIdx(r, sc, pal), delay }); };
  if (S.kind === 'image') add(compute(fixed), 100);
  else if (S.kind === 'gif') {
    const keep = S.fi;
    for (let i = 0; i < S.gif.frames.length; i++) { S.fi = i; add(compute(fixed), S.gif.frames[i].delay); if (i % 8 === 0) { status(`Processing frame ${i + 1} / ${S.gif.frames.length}`); await tick(); } }
    S.fi = keep;
  } else {
    const fps = +P.fps, dur = Math.min(vid.duration || 0, 20), n = Math.max(1, Math.floor(dur * fps)), keep = vid.currentTime;
    for (let i = 0; i < n; i++) { await seek(i / fps); add(compute(fixed), 1000 / fps); status(`Capturing frame ${i + 1} / ${n}`); }
    await seek(keep);
  }
  status('Encoding GIF…'); await tick();
  await save(base() + '.gif', new Blob([SS.encodeGIF(w, h, frames, pal.colors, pal.tr)], { type: 'image/gif' }));
  if (wasPlaying) play(true);
}
async function recordTo(mimes, ext) {
  const label = ext.toUpperCase();
  if (!window.MediaRecorder || !out.captureStream) { status(`${label} recording is not supported here`); return; }
  const mime = mimes.find(m => MediaRecorder.isTypeSupported(m));
  if (!mime) { status(`${label} recording is not supported here`); return; }
  play(false); recording = true;
  try {
    const chunks = [], rec = new MediaRecorder(out.captureStream(30), { mimeType: mime, videoBitsPerSecond: 6e6 });
    rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    const stopped = new Promise(r => { rec.onstop = r; });
    if (S.kind === 'gif') {
      S.fi = 0; render(); rec.start(); status('Recording…'); play(true);
      await new Promise(r => setTimeout(r, S.gif.frames.reduce((a, f) => a + f.delay, 0)));
    } else {
      await seek(0); render(); vid.loop = false; rec.start(); status('Recording…');
      const end = Math.min(vid.duration, 60); play(true);
      await new Promise(r => { const f = () => { if (vid.ended || vid.currentTime >= end) r(); else requestAnimationFrame(f); }; f(); });
    }
    play(false); rec.stop(); await stopped;
    await save(base() + '.' + ext, new Blob(chunks, { type: mime.split(';')[0] }));
  } finally { vid.loop = true; recording = false; }
}
const exportWEBM = () => recordTo(['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'], 'webm');

/* MP4: WebCodecs H.264 frame-by-frame + mp4-muxer; falls back to MediaRecorder MP4 */
async function pickAvc(w, h, fps) {
  if (!window.VideoEncoder || !window.VideoFrame || !window.Mp4Muxer) return null;
  const bitrate = Math.max(2e6, Math.min(50e6, Math.round(w * h * fps * 0.6)));
  for (const codec of ['avc1.640034', 'avc1.4d0034', 'avc1.42003e', 'avc1.42001f']) {
    const cfg = { codec, width: w, height: h, bitrate, framerate: fps, latencyMode: 'quality', avc: { format: 'avc' } };
    try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) return cfg; } catch (e) {}
  }
  return null;
}
async function exportMP4() {
  play(false); stab.reset();
  const sc = xsc(), probe = compute(), W = probe.w * sc, H = probe.h * sc, EW = W + (W & 1), EH = H + (H & 1);
  const fps = S.kind === 'video' ? +P.fps : 30;
  const cfg = await pickAvc(EW, EH, fps);
  if (!cfg) { status('H.264 via WebCodecs unavailable, recording in real time…'); return recordTo(['video/mp4;codecs=avc1', 'video/mp4'], 'mp4'); }
  const target = new Mp4Muxer.ArrayBufferTarget();
  const muxer = new Mp4Muxer.Muxer({ target, video: { codec: 'avc', width: EW, height: EH }, fastStart: 'in-memory', firstTimestampBehavior: 'offset' });
  let fail = null;
  const enc = new VideoEncoder({ output: (ch, meta) => muxer.addVideoChunk(ch, meta), error: e => { fail = e; } });
  enc.configure(cfg);
  const cv = document.createElement('canvas'); cv.width = EW; cv.height = EH;
  const c = cv.getContext('2d'), fc = document.createElement('canvas');
  let t = 0, i = 0;
  const push = async (r, ms) => {
    if (fail) throw fail;
    paint(fc, r, sc, true);
    c.fillStyle = '#000'; c.fillRect(0, 0, EW, EH); c.imageSmoothingEnabled = false; c.drawImage(fc, 0, 0);
    if (EW > W) c.drawImage(fc, W - 1, 0, 1, H, W, 0, 1, H);
    if (EH > H) c.drawImage(cv, 0, H - 1, EW, 1, 0, H, EW, 1);
    const vf = new VideoFrame(cv, { timestamp: Math.round(t * 1000), duration: Math.round(ms * 1000) });
    enc.encode(vf, { keyFrame: i % Math.max(1, Math.round(fps * 2)) === 0 }); vf.close();
    t += ms; i++;
    while (enc.encodeQueueSize > 6) await new Promise(r => setTimeout(r, 4));
  };
  if (S.kind === 'gif') {
    const keep = S.fi;
    for (let k = 0; k < S.gif.frames.length; k++) { S.fi = k; await push(compute(), S.gif.frames[k].delay); if (k % 4 === 0) status(`Encoding frame ${k + 1} / ${S.gif.frames.length}`); }
    S.fi = keep;
  } else {
    const dur = Math.min(vid.duration || 0, 60), n = Math.max(1, Math.floor(dur * fps)), keep = vid.currentTime;
    for (let k = 0; k < n; k++) { await seek(k / fps); await push(compute(), 1000 / fps); status(`Encoding frame ${k + 1} / ${n}`); }
    await seek(keep);
  }
  await enc.flush(); enc.close();
  if (fail) throw fail;
  muxer.finalize();
  await save(base() + '.mp4', new Blob([target.buffer], { type: 'video/mp4' }));
}
async function doExport() {
  if (busy || !last) return;
  lock(true);
  try {
    if (P.fmt === 'png') exportPNG();
    else if (P.fmt === 'svg') exportSVG();
    else if (P.fmt === 'gif') await exportGIF();
    else if (P.fmt === 'webm' && S.kind !== 'image') await exportWEBM();
    else if (P.fmt === 'mp4' && S.kind !== 'image') await exportMP4();
  } catch (e) { status('Export failed: ' + (e.message || e)); }
  lock(false); render();
}
$('expBtn').onclick = doExport;

/* ---------- boot ---------- */
syncUI();
const sample = makeSample();
setSource('image', sample, sample.width, sample.height, 'sample', null);
}
