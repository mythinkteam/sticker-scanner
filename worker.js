// Runs the sticker detector off the main thread so the camera preview stays smooth.
importScripts('classifier.js', 'data.js');
const CV = self.StickerCV;
const T = CV.decodeTemplates(Uint8Array.from(atob(self.SHAPE_TEMPLATES_B64), c => c.charCodeAt(0)));
self.onmessage = e => {
  const { id, w, h, buf, wantMask } = e.data;
  const t0 = performance.now();
  const r = CV.analyze({ width: w, height: h, data: new Uint8ClampedArray(buf) }, T);
  const out = { id, ms: performance.now() - t0, found: r.found, reason: r.reason };
  if (r.found) {
    Object.assign(out, { label: r.label, color: r.color, shape: r.shape, confidence: r.confidence, hull: r.hull,
      ranked: r.ranked.slice(0, 3), holes: r.features.holes, colourShare: r.ring.colourShare });
    if (wantMask) { const m = new Uint8Array(w * h); for (let i = 0; i < m.length; i++) m[i] = r.shapeLab[i] === r.shapeId ? 1 : 0; out.mask = m; }
  }
  self.postMessage(out, out.mask ? [out.mask.buffer] : []);
};
