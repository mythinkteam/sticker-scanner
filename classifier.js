/* StickerCV — sticker colour + shape classifier. Pure JS, no dependencies.
 * Works on RGBA buffers ({data, width, height}) in the browser or in Node.
 *
 *  1. Label pixels as RED / YELLOW-GREEN / BLUE (saturated) or "other".
 *  2. Candidate sticker = large single-colour blob near the centre.
 *  3. Inside that blob's convex hull, everything that is not sticker-coloured
 *     is the white+black drawing (the shape).
 *  4. Final colour = blob colour white-balanced against the shape's white paper.
 *  5. Shape features (radial signature, holes, solidity, rectangularity, elongation)
 *     are rotation- and mirror-invariant; nearest-neighbour match against templates.
 */
(function (root) {
  'use strict';

  const COLORS = ['RED', 'YELLOW', 'GREEN', 'BLUE'];
  const SHAPES = ['ARROW', 'BOLT', 'BONE', 'CIRCLE', 'CLOUD', 'DONUT', 'INFINITY', 'PLUS', 'SQUARE', 'STAR'];
  const NBINS = 64;
  const DEFAULTS = { minSat: 0.36, minSatRed: 0.65, minVal: 0.2, minStickerFrac: 0.035, minShapeFrac: 0.06, yellowGreenHue: 74 };
  const SEG_NAMES = [null, 'RED', 'YG', 'BLUE'];   // segmentation classes

  function hueOf(r, g, b) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (!d) return 0;
    const h = max === r ? ((g - b) / d) * 60 : max === g ? ((b - r) / d) * 60 + 120 : ((r - g) / d) * 60 + 240;
    return h < 0 ? h + 360 : h;
  }

  function labelColors(img, opt) {
    const { data, width: W, height: H } = img;
    const out = new Uint8Array(W * H);
    const minV = opt.minVal * 255;
    for (let i = 0, p = 0; i < out.length; i++, p += 4) {
      const r = data[p], g = data[p + 1], b = data[p + 2];
      const max = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const min = r < g ? (r < b ? r : b) : (g < b ? g : b);
      const d = max - min;
      if (max < minV || d < opt.minSat * max) continue;
      const h = hueOf(r, g, b);
      if (h >= 340 || h < 16) { if (d >= opt.minSatRed * max) out[i] = 1; }
      else if (h >= 46 && h < 160) out[i] = 2;
      else if (h >= 160 && h < 285) out[i] = 3;
    }
    return out;
  }

  function components(W, H, test, eight) {
    const lab = new Int32Array(W * H), stack = new Int32Array(W * H), comps = [];
    let id = 0;
    for (let s = 0; s < W * H; s++) {
      if (lab[s] || !test(s)) continue;
      id++;
      let sp = 0, area = 0, minx = W, miny = H, maxx = 0, maxy = 0, sx = 0, sy = 0;
      stack[sp++] = s; lab[s] = id;
      while (sp) {
        const i = stack[--sp], x = i % W, y = (i - x) / W;
        area++; sx += x; sy += y;
        if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy; if (yy < 0 || yy >= H) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if ((!dx && !dy) || (!eight && dx && dy)) continue;
            const xx = x + dx; if (xx < 0 || xx >= W) continue;
            const j = yy * W + xx;
            if (!lab[j] && test(j)) { lab[j] = id; stack[sp++] = j; }
          }
        }
      }
      comps.push({ id, area, minx, miny, maxx, maxy, cx: sx / area, cy: sy / area });
    }
    return { lab, comps };
  }

  // per-colour components, 4-connected (a red blob touching a blue blob stays separate)
  function blobsByColour(col, W, H) {
    const lab = new Int32Array(W * H), stack = new Int32Array(W * H), comps = [];
    let id = 0;
    for (let s = 0; s < W * H; s++) {
      const c0 = col[s]; if (!c0 || lab[s]) continue;
      id++;
      let sp = 0, area = 0, minx = W, miny = H, maxx = 0, maxy = 0, sx = 0, sy = 0;
      stack[sp++] = s; lab[s] = id;
      while (sp) {
        const i = stack[--sp], x = i % W, y = (i - x) / W;
        area++; sx += x; sy += y;
        if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
        if (x > 0 && !lab[i - 1] && col[i - 1] === c0) { lab[i - 1] = id; stack[sp++] = i - 1; }
        if (x < W - 1 && !lab[i + 1] && col[i + 1] === c0) { lab[i + 1] = id; stack[sp++] = i + 1; }
        if (y > 0 && !lab[i - W] && col[i - W] === c0) { lab[i - W] = id; stack[sp++] = i - W; }
        if (y < H - 1 && !lab[i + W] && col[i + W] === c0) { lab[i + W] = id; stack[sp++] = i + W; }
      }
      comps.push({ id, area, minx, miny, maxx, maxy, cx: sx / area, cy: sy / area, seg: c0 });
    }
    return { lab, comps };
  }

  // ---------- geometry ----------
  function hull(points) {
    const P = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (P.length < 3) return P;
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const p of P) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
    up.pop(); lo.pop();
    return lo.concat(up);
  }
  function polyArea(poly) {
    let a = 0;
    for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; }
    return Math.abs(a) / 2;
  }
  function minRectArea(poly) {
    let best = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (!L) continue;
      const ux = (q[0] - p[0]) / L, uy = (q[1] - p[1]) / L;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const v of poly) {
        const a = v[0] * ux + v[1] * uy, b = -v[0] * uy + v[1] * ux;
        if (a < a0) a0 = a; if (a > a1) a1 = a; if (b < b0) b0 = b; if (b > b1) b1 = b;
      }
      const A = (a1 - a0) * (b1 - b0); if (A < best) best = A;
    }
    return best;
  }
  function rowExtremes(lab, W, c) {
    const pts = [];
    for (let y = c.miny; y <= c.maxy; y++) {
      let l = -1, r = -1;
      for (let x = c.minx; x <= c.maxx; x++) if (lab[y * W + x] === c.id) { if (l < 0) l = x; r = x; }
      if (l >= 0) pts.push([l, y], [r + 1, y], [l, y + 1], [r + 1, y + 1]);
    }
    return pts;
  }
  function fillConvex(poly, W, H) {
    const m = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      const yc = y + 0.5; let xl = Infinity, xr = -Infinity;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        if ((a[1] <= yc && b[1] > yc) || (b[1] <= yc && a[1] > yc)) {
          const x = a[0] + (yc - a[1]) / (b[1] - a[1]) * (b[0] - a[0]);
          if (x < xl) xl = x; if (x > xr) xr = x;
        }
      }
      if (xl > xr) continue;
      const x0 = Math.max(0, Math.ceil(xl - 0.5)), x1 = Math.min(W - 1, Math.floor(xr - 0.5));
      for (let x = x0; x <= x1; x++) m[y * W + x] = 1;
    }
    return m;
  }

  // ---------- shape features ----------
  function shapeFeatures(W, c, lab, fill) {
    const inS = (x, y) => lab[y * W + x] === c.id;
    const inF = fill ? (x, y) => lab[y * W + x] === c.id || fill[y * W + x] === 1 : inS;
    const A = c.area;
    let mxx = 0, myy = 0, mxy = 0;
    const bins = new Float32Array(NBINS);
    for (let y = c.miny; y <= c.maxy; y++) for (let x = c.minx; x <= c.maxx; x++) {
      if (!inS(x, y)) continue;
      const dx = x - c.cx, dy = y - c.cy;
      mxx += dx * dx; myy += dy * dy; mxy += dx * dy;
      const r = Math.sqrt(dx * dx + dy * dy) + 0.5;
      let a = Math.atan2(dy, dx); if (a < 0) a += 2 * Math.PI;
      const k = Math.min(NBINS - 1, (a / (2 * Math.PI) * NBINS) | 0);
      if (r > bins[k]) bins[k] = r;
    }
    mxx /= A; myy /= A; mxy /= A;
    const tr = mxx + myy, det = mxx * myy - mxy * mxy;
    const disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
    const elong = Math.sqrt((tr / 2 + disc) / Math.max(1e-6, tr / 2 - disc));
    for (let k = 0; k < NBINS; k++) if (!bins[k]) {
      let a = 1; while (!bins[(k - a + NBINS) % NBINS] && a < NBINS) a++;
      let b = 1; while (!bins[(k + b) % NBINS] && b < NBINS) b++;
      bins[k] = (bins[(k - a + NBINS) % NBINS] * b + bins[(k + b) % NBINS] * a) / (a + b);
    }
    const norm = Math.sqrt(A);
    const sig = new Array(NBINS);
    for (let k = 0; k < NBINS; k++) sig[k] = (bins[(k + NBINS - 1) % NBINS] + 2 * bins[k] + bins[(k + 1) % NBINS]) / (4 * norm);
    const hp = hull(rowExtremes(lab, W, c));
    const solidity = Math.min(1, A / Math.max(1, polyArea(hp)));
    const rect = Math.min(1, A / Math.max(1, minRectArea(hp)));
    const bw = c.maxx - c.minx + 1, bh = c.maxy - c.miny + 1;
    // count holes on a 1-px dilated shape, so thin cracks (e.g. the infinity crossing line) don't open a hole
    const inD = (x, y) => {
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > 2) continue;
        const xx = x + dx, yy = y + dy;
        if (xx >= c.minx && xx <= c.maxx && yy >= c.miny && yy <= c.maxy && inF(xx, yy)) return true;
      }
      return false;
    };
    const sub = components(bw, bh, i => { const x = i % bw, y = (i - x) / bw; return !inD(x + c.minx, y + c.miny); }, false);
    let holes = 0;
    for (const h of sub.comps) {
      if (h.minx === 0 || h.miny === 0 || h.maxx === bw - 1 || h.maxy === bh - 1) continue;
      if (h.area >= 0.0025 * A) holes++;
    }
    return { sig, elong, solidity, rect, holes: Math.min(holes, 3) };
  }

  // radial-signature distance, minimised over rotation (circular shift) and mirror (reversal)
  function sigDist(a, b, cutoff) {
    let best = cutoff === undefined ? Infinity : cutoff * cutoff * NBINS;
    for (let rev = 0; rev < 2; rev++) for (let s = 0; s < NBINS; s++) {
      let d = 0;
      for (let k = 0; k < NBINS; k++) {
        const j = rev ? (2 * NBINS - k + s) % NBINS : (k + s) % NBINS;
        const e = a[k] - b[j]; d += e * e;
        if (d >= best) break;
      }
      if (d < best) best = d;
    }
    return Math.sqrt(best / NBINS);
  }

  const W_SIG = 0.045, W_SOL = 0.035, W_RECT = 0.04, W_EL = 0.12;
  function featureDist(f, t, cutoff) {
    const ds = (f.solidity - t.solidity) / W_SOL, dq = (f.rect - t.rect) / W_RECT;
    const de = Math.log(f.elong / t.elong) / W_EL;
    const dh = f.holes === t.holes ? 0 : 3 * Math.abs(f.holes - t.holes);
    const base = ds * ds + dq * dq + de * de;
    let sigCut;
    if (cutoff !== undefined && isFinite(cutoff)) {
      const rem = (cutoff - dh) ** 2 - base;
      if (cutoff - dh <= 0 || rem <= 0) return Infinity;
      sigCut = Math.sqrt(rem) * W_SIG;
    }
    const dr = sigDist(f.sig, t.sig, sigCut) / W_SIG;
    return Math.sqrt(dr * dr + base) + dh;
  }

  // final colour: white-balance the blob colour against the shape's white paper
  function decideColor(img, lab, b, shapeLab, shape, opt) {
    if (b.seg === 1) return 'RED';
    const d = img.data, W = img.width;
    let r = 0, g = 0, bb = 0, n = 0;
    for (let y = b.miny; y <= b.maxy; y++) for (let x = b.minx; x <= b.maxx; x++) {
      const i = y * W + x; if (lab[i] !== b.id) continue;
      r += d[4 * i]; g += d[4 * i + 1]; bb += d[4 * i + 2]; n++;
    }
    r /= n; g /= n; bb /= n;
    const vals = [];
    for (let y = shape.miny; y <= shape.maxy; y++) for (let x = shape.minx; x <= shape.maxx; x++) {
      const i = y * W + x; if (shapeLab[i] === shape.id) vals.push(d[4 * i] + d[4 * i + 1] + d[4 * i + 2]);
    }
    vals.sort((p, q) => p - q);
    const thr = vals[(vals.length * 0.6) | 0] || 0;
    let wr = 0, wg = 0, wb = 0, wn = 0;
    for (let y = shape.miny; y <= shape.maxy; y++) for (let x = shape.minx; x <= shape.maxx; x++) {
      const i = y * W + x; if (shapeLab[i] !== shape.id) continue;
      if (d[4 * i] + d[4 * i + 1] + d[4 * i + 2] < thr) continue;
      wr += d[4 * i]; wg += d[4 * i + 1]; wb += d[4 * i + 2]; wn++;
    }
    let cr = r, cg = g, cb = bb;
    if (wn) {
      wr /= wn; wg /= wn; wb /= wn;
      const wm = (wr + wg + wb) / 3, wmax = Math.max(wr, wg, wb);
      const wsat = (wmax - Math.min(wr, wg, wb)) / Math.max(1, wmax);
      if (wm > 50 && wsat < 0.45) { cr = r * wm / Math.max(1, wr); cg = g * wm / Math.max(1, wg); cb = bb * wm / Math.max(1, wb); }
    }
    // reference hues of the printed stickers: yellow 59, green 88, blue 193
    const h = hueOf(cr, cg, cb);
    if (h >= 140 && h < 280) return 'BLUE';
    if (b.seg === 3 && h >= 120) return 'BLUE';
    return h < opt.yellowGreenHue ? 'YELLOW' : 'GREEN';
  }

  // find the drawing inside a candidate sticker blob
  function examineBlob(img, col, lab, b, opt) {
    const W = img.width, H = img.height;
    const hp = hull(rowExtremes(lab, W, b));
    const inside = fillConvex(hp, W, H);
    const sc = components(W, H, i => inside[i] && col[i] !== b.seg, true);
    const hullArea = polyArea(hp);
    let pick = null, clipped = false;
    for (const c of sc.comps) {
      if (c.area < opt.minShapeFrac * hullArea) continue;
      let edge = 0, frame = 0;
      for (let y = c.miny; y <= c.maxy; y++) for (let x = c.minx; x <= c.maxx; x++) {
        const i = y * W + x; if (sc.lab[i] !== c.id) continue;
        if (x === 0 || y === 0 || x === W - 1 || y === H - 1) { frame++; continue; }
        if (!inside[i - 1] || !inside[i + 1] || !inside[i - W] || !inside[i + W]) edge++;
      }
      if (frame > 2) { clipped = true; continue; }      // drawing is cut off by the camera frame
      if (edge / Math.sqrt(c.area) > 1.0) continue;     // hugs the sticker edge: finger or background
      if (!pick || c.area > pick.area) pick = c;
    }
    if (!pick) return { found: false, clipped };
    // a sticker is a solid rectangle: colour border + drawing should fill its outline, and the outline is boxy.
    // (rejects hands / skin, which can look saturated red in warm or boosted light)
    const filled = (b.area + pick.area) / Math.max(1, hullArea);
    const boxy = hullArea / Math.max(1, minRectArea(hp));
    if (filled < 0.72 || boxy < 0.8) return { found: false, clipped };
    return { found: true, hull: hp, pick, shapeLab: sc.lab };
  }

  function rank(f, templates) {
    const per = {};
    let cutoff = Infinity;
    for (const t of templates) {
      const cur = per[t.shape] === undefined ? Infinity : per[t.shape];
      const d = featureDist(f, t, Math.min(cur, cutoff * 2.5 + 1));
      if (d < cur) { per[t.shape] = d; if (d < cutoff) cutoff = d; }
    }
    return SHAPES.map(s => ({ shape: s, d: per[s] === undefined ? Infinity : per[s] })).sort((a, b) => a.d - b.d);
  }

  // ---------- shape-first detection ----------
  // The drawing is white paper with a thick black outline. Cameras shift colours a lot (white can read
  // light blue, yellow can read orange), but "bright region ringed by a dark outline" survives that.
  // So: find the bright blob with a dark ring, then read the sticker colour from the band just outside it.

  function hueBin(h) {               // raw-hue bins, deliberately wide (real cameras skew colours)
    if (h >= 300 || h < 22) return 0;  // red
    if (h < 72) return 1;              // yellow (often reads orange-ish under warm light)
    if (h < 168) return 2;             // green
    return 3;                          // blue
  }

  function ringStats(img, lab, c, lm, wm, valley) {
    const { data: d, width: W, height: H } = img;
    const s = Math.sqrt(c.area);
    const r1 = Math.max(2, Math.round(0.09 * s)), R2 = r1 + Math.max(5, Math.round(0.22 * s));
    // median brightness of the paper
    const pv = [];
    for (let y = c.miny; y <= c.maxy; y += 2) for (let x = c.minx; x <= c.maxx; x += 2) { const i = y * W + x; if (lab[i] === c.id) pv.push(lm[i]); }
    pv.sort((p, q) => p - q);
    const paper = pv[(pv.length / 2) | 0] || 1;
    // BFS distance outward from the blob, up to R2
    const x0 = Math.max(0, c.minx - R2), x1 = Math.min(W - 1, c.maxx + R2), y0 = Math.max(0, c.miny - R2), y1 = Math.min(H - 1, c.maxy + R2);
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const dist = new Uint8Array(bw * bh).fill(255), q = new Int32Array(bw * bh);
    let qh = 0, qt = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (lab[y * W + x] === c.id) { const j = (y - y0) * bw + (x - x0); dist[j] = 0; q[qt++] = j; }
    let dark = 0, inner = 0, ring = 0;
    const votes = [0, 0, 0, 0];
    while (qh < qt) {
      const j = q[qh++], dj = dist[j]; if (dj >= R2) continue;
      const jx = j % bw, jy = (j - jx) / bw;
      const nb = [jx > 0 ? j - 1 : -1, jx < bw - 1 ? j + 1 : -1, jy > 0 ? j - bw : -1, jy < bh - 1 ? j + bw : -1];
      for (const k of nb) {
        if (k < 0 || dist[k] !== 255) continue;
        dist[k] = dj + 1; q[qt++] = k;
        const kx = k % bw, ky = (k - kx) / bw, i = (ky + y0) * W + (kx + x0);
        if (dj + 1 <= r1 + 1) { inner++; if (lm[i] < 0.72 * paper || (valley && valley[i])) dark++; }
        else {
          ring++;
          const mx = lm[i], mn = wm[i];
          const sat = (mx - mn) / Math.max(1, mx);
          if (mx >= 22 && sat >= 0.5) {
            const p = 4 * i, h = hueOf(d[p], d[p + 1], d[p + 2]), bin = hueBin(h);
            // skin can look red-ish; real red ink is much more saturated
            if (bin !== 0 || sat >= 0.66) votes[bin] += sat * sat * sat;   // strong colours count far more than pale glare
          }
        }
      }
    }
    const vsum = votes[0] + votes[1] + votes[2] + votes[3];
    let ci = 0; for (let k = 1; k < 4; k++) if (votes[k] > votes[ci]) ci = k;
    return { darkness: inner ? dark / inner : 0, colourFrac: ring ? Math.min(1, 3 * vsum / ring) : 0, colour: COLORS[ci], colourShare: vsum ? votes[ci] / vsum : 0, paper };
  }

  // grayscale morphological closing (max then min filter, square window k): fills thin dark lines
  function closing(src, W, H, k) {
    const r = k >> 1, tmp = new Uint8Array(W * H), a = new Uint8Array(W * H), out = new Uint8Array(W * H);
    const pass = (inp, outp, horiz, isMax) => {
      for (let o = 0; o < (horiz ? H : W); o++) for (let t = 0; t < (horiz ? W : H); t++) {
        let v = isMax ? 0 : 255;
        for (let u = Math.max(0, t - r), e = Math.min((horiz ? W : H) - 1, t + r); u <= e; u++) {
          const x = horiz ? inp[o * W + u] : inp[u * W + o];
          if (isMax ? x > v : x < v) v = x;
        }
        outp[horiz ? o * W + t : t * W + o] = v;
      }
    };
    pass(src, tmp, true, true); pass(tmp, a, false, true);     // dilate
    pass(a, tmp, true, false); pass(tmp, out, false, false);   // erode
    return out;
  }

  // Split a binary mask through narrow bridges: erode by e (chamfer distance), label cores,
  // then grow each core back by e inside the mask. Returns [{lab, c}] with c.id = 1.
  function splitThroughBridges(mask, W, H, e) {
    const N = W * H, dist = new Uint16Array(N);
    for (let i = 0; i < N; i++) dist[i] = mask[i] ? 999 : 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x; if (!dist[i]) continue;
      let v = dist[i];
      if (x === 0 || y === 0) v = 1; else { v = Math.min(v, dist[i - 1] + 1, dist[i - W] + 1); }
      dist[i] = v;
    }
    for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
      const i = y * W + x; if (!dist[i]) continue;
      let v = dist[i];
      if (x === W - 1 || y === H - 1) v = 1; else { v = Math.min(v, dist[i + 1] + 1, dist[i + W] + 1); }
      dist[i] = v;
    }
    const cores = components(W, H, i => dist[i] > e, false);
    const out = [];
    for (const core of cores.comps) {
      if (core.area < 0.003 * N) continue;
      const lab = new Int32Array(N), q = new Int32Array(N), dd = new Uint8Array(N);
      let qh = 0, qt = 0;
      for (let y = core.miny; y <= core.maxy; y++) for (let x = core.minx; x <= core.maxx; x++) { const i = y * W + x; if (cores.lab[i] === core.id) { lab[i] = 1; q[qt++] = i; } }
      while (qh < qt) {
        const i = q[qh++]; if (dd[i] >= e + 1) continue;
        const x = i % W, y = (i - x) / W;
        const nb = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1];
        for (const j of nb) if (j >= 0 && !lab[j] && mask[j]) { lab[j] = 1; dd[j] = dd[i] + 1; q[qt++] = j; }
      }
      let area = 0, minx = W, miny = H, maxx = 0, maxy = 0, sx = 0, sy = 0;
      for (let i = 0; i < N; i++) if (lab[i]) { const x = i % W, y = (i - x) / W; area++; sx += x; sy += y; if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y; }
      out.push({ lab, c: { id: 1, area, minx, miny, maxx, maxy, cx: sx / area, cy: sy / area } });
    }
    return out;
  }

  function analyze(img, templates, options) {
    const opt = Object.assign({}, DEFAULTS, options || {});
    const { data: d, width: W, height: H } = img, N = W * H;
    const lm = new Uint8Array(N), wm = new Uint8Array(N);
    for (let i = 0, p = 0; i < N; i++, p += 4) {
      const r = d[p], g = d[p + 1], b = d[p + 2];
      lm[i] = r > g ? (r > b ? r : b) : (g > b ? g : b);
      wm[i] = r < g ? (r < b ? r : b) : (g < b ? g : b);
    }
    // thin dark lines (the black outline, even when glare has washed it out to grey)
    const k = Math.max(7, Math.round(Math.min(W, H) * 0.06)) | 1;
    const cl = closing(wm, W, H, k), valley = new Uint8Array(N);
    for (let i = 0; i < N; i++) { const g = cl[i] - wm[i]; if (g > 14 && g > 0.16 * cl[i]) valley[i] = 1; }
    const cv = [];
    for (let y = (H * 0.15) | 0; y < H * 0.85; y += 2) for (let x = (W * 0.15) | 0; x < W * 0.85; x += 2) cv.push(wm[y * W + x]);
    cv.sort((p, q) => p - q);
    const hi = cv[(cv.length * 0.97) | 0];
    if (hi < 18) return { found: false, reason: 'Too dark: turn brightness up, hold it closer to the screen' };

    let best = null, clipped = false, sawShape = false;
    // try a normal threshold first, then lower ones for dim / backlit stickers
    const masks = [];
    const tryCands = cands => {
      const found = [];
      for (const { c, lab } of cands) {
        if (c.area < 0.008 * N || c.area > 0.6 * N) continue;
        const touches = c.minx === 0 || c.miny === 0 || c.maxx === W - 1 || c.maxy === H - 1;
        const rs = ringStats(img, lab, c, lm, wm, valley);
        if (rs.darkness < 0.45) continue;                       // no black outline -> not a sticker drawing
        sawShape = true;
        if (touches) { clipped = true; continue; }
        if (rs.colourFrac < 0.05) continue;                     // no sticker colour around it
        const dcx = (c.cx - W / 2) / W, dcy = (c.cy - H / 2) / H;
        const score = rs.darkness * Math.sqrt(c.area) * Math.exp(-(dcx * dcx + dcy * dcy) * 4) * Math.min(1, rs.colourFrac * 2.5);
        found.push({ score, c, lab, rs });
      }
      // keep the strongest few, then let the shape templates pick the one that looks most like a sticker drawing
      if (found.length) {
        found.sort((a, b) => b.score - a.score);
        const top = found.slice(0, 3);
        if (templates && templates.length && top.length > 1) {
          for (const x of top) { x.f = shapeFeatures(W, x.c, x.lab); x.ranked = rank(x.f, templates); }
          top.sort((a, b) => (a.ranked[0].d - 0.5 * Math.log(a.score)) - (b.ranked[0].d - 0.5 * Math.log(b.score)));
        }
        best = top[0];
      }
    };
    // pass 1: whole bright regions, normal threshold first, then lower ones for dim / backlit stickers
    for (const frac of [0.84, 0.74, 0.62, 0.45, 0.3, 0.2]) {
      const thr = Math.max(14, hi * frac);
      const mask = new Uint8Array(N);
      for (let i = 0; i < N; i++) mask[i] = wm[i] >= thr && !valley[i] ? 1 : 0;
      masks.push(mask);
      const cc = components(W, H, i => mask[i] === 1, false);
      tryCands(cc.comps.map(c => ({ c, lab: cc.lab })));
      if (best) break;
    }
    // pass 2: where glare or blur leaves a gap in the outline the drawing leaks into the background;
    // pinch off narrow bridges and try the pieces
    for (const e of [3, 6]) for (const mask of masks.slice(0, 4)) { if (best) break; tryCands(splitThroughBridges(mask, W, H, e)); }
    if (!best) return { found: false, reason: clipped ? 'Move the sticker a little further away' : sawShape ? 'Hold the sticker flat, facing the camera' : 'Hold a sticker inside the frame' };

    const c = best.c, f = best.f || shapeFeatures(W, c, best.lab);
    const r = { found: true, color: best.rs.colour, features: f, hull: hull(rowExtremes(best.lab, W, c)),
      shapeBox: [c.minx, c.miny, c.maxx, c.maxy], shapeLab: best.lab, shapeId: c.id, ring: best.rs };
    if (!templates || !templates.length) return r;
    const ranked = best.ranked || rank(f, templates);
    r.ranked = ranked; r.shape = ranked[0].shape; r.distance = ranked[0].d;
    const margin = isFinite(ranked[1].d) ? (ranked[1].d - ranked[0].d) / ranked[1].d : 1;
    r.confidence = Math.max(0, Math.min(1, margin * 1.8)) * Math.exp(-ranked[0].d / 10) * Math.min(1, 0.4 + best.rs.colourShare * 0.7);
    r.label = r.color + '_' + r.shape;
    return r;
  }

  // kept for compatibility with the app
  function analyzeAdaptive(img, templates, options) { return analyze(img, templates, options); }

  // Build templates from reference images [{img, shape}]
  function buildTemplates(refs, options) {
    const out = [];
    for (const r of refs) {
      const a = analyze(r.img, null, options);
      if (!a.found) continue;
      const f = a.features;
      out.push({ shape: r.shape, sig: f.sig.map(v => +v.toFixed(3)), elong: +f.elong.toFixed(3), solidity: +f.solidity.toFixed(3), rect: +f.rect.toFixed(3), holes: f.holes });
    }
    return out;
  }

  // Compact template format: 68 bytes each — [shape*4+holes, (elong-1)*40, solidity*255, rect*255, sig[64]*120]
  function decodeTemplates(bytes) {
    const out = [], per = 4 + NBINS;
    for (let o = 0; o + per <= bytes.length; o += per) {
      const sig = new Array(NBINS);
      for (let k = 0; k < NBINS; k++) sig[k] = bytes[o + 4 + k] / 120;
      out.push({ shape: SHAPES[bytes[o] >> 2], holes: bytes[o] & 3, elong: 1 + bytes[o + 1] / 40, solidity: bytes[o + 2] / 255, rect: bytes[o + 3] / 255, sig });
    }
    return out;
  }

  const api = { COLORS, SHAPES, analyze, analyzeAdaptive, buildTemplates, decodeTemplates, featureDist, sigDist, labelColors };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.StickerCV = api;
})(typeof self !== 'undefined' ? self : this);
