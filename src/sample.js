/* ---------- sample: an antenna farm on a hilltop at dusk (original drawing) ---------- */
// Shared geometry: the Sample image and the etched line drawing in the About box both come from it.
const FARM = {
  W: 960, H: 640,
  ridge: x => 548 - 78 * Math.exp(-(((x - 470) / 360) ** 2)) + 6 * Math.sin(x / 37) + 3 * Math.sin(x / 11),
  towers: [
    // x, top, base width, kind: lattice tower or guyed mast
    [86, 40, 22, 'lat'], [150, 196, 12, 'lat'], [176, 150, 4, 'mast'], [207, 210, 12, 'lat'], [258, 96, 16, 'lat'],
    [303, 72, 3, 'mast'], [364, 22, 20, 'lat'], [406, 188, 10, 'lat'], [470, 8, 24, 'lat'], [538, 28, 18, 'lat'],
    [574, 168, 3, 'mast'], [640, 112, 14, 'lat'], [700, 104, 16, 'lat'], [748, 62, 4, 'mast'], [792, 252, 3, 'mast'],
    [842, 84, 7, 'lat'], [880, 242, 3, 'mast'], [914, 150, 4, 'mast']
  ].map(([x, top, w, kind]) => ({ x, top, w, kind }))
};
FARM.towers.forEach(t => { t.base = FARM.ridge(t.x) + 6; t.h = t.base - t.top; });

// Every line of the farm as [x1, y1, x2, y2, weight]; weight picks the stroke on canvas
function farmLines(detail) {
  const L = [];
  for (const t of FARM.towers) {
    const { x, top, base, w, h } = t;
    if (t.kind === 'lat') {
      const hw = y => Math.max(1, (w / 2) * (y - top) / h);
      L.push([x - 1, top, x - w / 2, base, 2, 'o'], [x + 1, top, x + w / 2, base, 2, 'o']);
      const step = Math.max(7, w * 0.8) * (detail ? 1 : 2);
      let side = -1;
      for (let y = top + 10; y + step <= base; y += step) {
        L.push([x + side * hw(y), y, x - side * hw(y + step), y + step, 1]);
        side = -side;
      }
      for (const f of [0.18, 0.45, 0.72]) {                       // platforms
        const y = top + h * f; L.push([x - hw(y) - 3, y, x + hw(y) + 3, y, 1.5]);
      }
      L.push([x, top, x, top - 14, 1, 'o']);                       // whip antenna
    } else {
      L.push([x, top, x, base, 2.5, 'o']);   // masts drawn a little heavier so they survive the downscale
      for (let y = top + 30; y < base - 10; y += detail ? 36 : 72) L.push([x - 3, y, x + 3, y, 1]);
    }
  }
  return L;
}

function makeSample() {
  const { W, H } = FARM, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = '#ff9a2e'; x.fillRect(0, 0, W, H);   // flat orange sky (bright enough to stay out of the silhouette)
  // lines
  x.lineCap = 'round'; x.strokeStyle = '#17131d';
  for (const [x1, y1, x2, y2, wt] of farmLines(true)) {
    x.lineWidth = wt === 2.5 ? 2.8 : wt === 2 ? 2.2 : wt === 1.5 ? 1.8 : wt === 1 ? 1.1 : 0.7;
    x.globalAlpha = wt === 0.5 ? 0.55 : 1;
    x.beginPath(); x.moveTo(x1, y1); x.lineTo(x2, y2); x.stroke();
  }
  x.globalAlpha = 1;
  // dishes and equipment huts at the tower feet
  x.fillStyle = '#17131d';
  FARM.towers.forEach((t, i) => {
    if (t.kind === 'lat' && i % 2 === 0) { x.beginPath(); x.arc(t.x + t.w / 2 + 6, t.base - 22, 5, 0, 7); x.fill(); }
    if (i % 3 === 0) x.fillRect(t.x - 14, t.base - 12, 18, 12);
  });
  // hill
  x.beginPath(); x.moveTo(0, H);
  for (let px = 0; px <= W; px += 8) x.lineTo(px, FARM.ridge(px));
  x.lineTo(W, H); x.closePath(); x.fill();
  return c;
}

// The same farm as etched vector lines (grey groove, white line 1px below-right) for the About box
function farmSVG(width) {
  const k = width / FARM.W, f = v => (Math.round(v * 10) / 10).toString();
  // One continuous outline: the ridge runs along the ground, climbs each tower's left leg, crosses its tip
  // and comes down the right leg, so there is no ground line under a tower
  const pt = (x, y) => f(x) + ' ' + f(y);
  let d = 'M' + pt(0, FARM.ridge(0)), cx = 0;
  const walk = to => { for (let px = Math.ceil((cx + 1) / 16) * 16; px < to; px += 16) d += 'L' + pt(px, FARM.ridge(px)); cx = to; };
  for (const t of [...FARM.towers].sort((a, b) => a.x - b.x)) {
    const half = t.kind === 'lat' ? t.w / 2 : 0, xl = t.x - half, xr = t.x + half;
    if (xl < cx) continue;
    walk(xl);
    d += 'L' + pt(xl, FARM.ridge(xl));
    if (t.kind === 'lat') d += 'L' + pt(t.x - 1, t.top) + 'L' + pt(t.x, t.top - 14) + 'L' + pt(t.x + 1, t.top) + 'L' + pt(xr, FARM.ridge(xr));
    else d += 'L' + pt(t.x, t.top) + 'L' + pt(t.x, FARM.ridge(t.x));
    cx = xr;
  }
  walk(FARM.W + 1); d += 'L' + pt(FARM.W, FARM.ridge(FARM.W));
  // inner detail: braces, platforms and mast crossbars
  for (const [x1, y1, x2, y2, wt, tag] of farmLines(false)) if (wt >= 1 && tag !== 'o') d += 'M' + pt(x1, y1) + 'L' + pt(x2, y2);
  const top = -20, vh = 600, h = Math.round(vh * k);
  const path = (stroke, extra) => `<path d="${d}" stroke="${stroke}" stroke-width="1" vector-effect="non-scaling-stroke"${extra}/>`;
  return `<svg class="scene" width="${width}" height="${h}" viewBox="0 ${top} ${FARM.W} ${vh}" role="img" aria-label="Antenna farm" fill="none" stroke-linejoin="miter" stroke-linecap="butt">`
    + path('#fff', ` transform="translate(${f(1 / k)} ${f(1 / k)})"`) + path('#808080', '') + '</svg>';
}
