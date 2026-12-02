// Rough edges: from the window's settings to the map and the settings of
// Photoshop's native Displace filter. Free of Photoshop (scripts/testRough.js).
//
// The noise is the one of https://yuri-project.net/tools/rough-edges: for an
// image of W x H pixels it samples each output pixel from
//   x + noise(p) * W * scale / 100,  y + noise(p + size) * H * scale / 100
// with p measured from the image's centre and the y axis up. Here W, H and
// the centre are the batch's reference box in document pixels, so every
// layer of a batch gets the same grain and the same displacement.
//
// Photoshop 27 (measured): a tiled map repeats from the top left corner of
// the canvas together with the layer's own pixels; a map value v moves the
// sampling point by (v - 128) * strength% pixels, interpolated between
// pixels; maps are 8 bits; the dialog's strengths are whole numbers. So the
// strength is a whole percentage, and the map holds the rest.

import { octaveNoise } from "./noise";

export const DEFAULT_PARAMS = { kind: "fractal", period: 6, scale: 0.1, octaves: 6 };
// `slider`: the top of the web page's slider
export const LIMITS = {
  period: { min: 1, max: 200, slider: 200, step: 1 },
  scale: { min: 0, max: 100, slider: 5, step: 0.01 },
  octaves: { min: 1, max: 50, slider: 50, step: 1 },
};
export const NEUTRAL = 128;

const limit = (value, { min, max, step }, fallback) => {
  const number = Number(value);
  if (value === null || value === "" || !isFinite(number)) return fallback;
  const stepped = Math.round(number / step) * step;
  return Math.min(max, Math.max(min, Math.round(stepped * 1e6) / 1e6));
};

export function normalizeParams(raw) {
  const source = raw || {};
  return {
    kind: source.kind === "turbulence" ? "turbulence" : "fractal",
    period: limit(source.period, LIMITS.period, DEFAULT_PARAMS.period),
    scale: limit(source.scale, LIMITS.scale, DEFAULT_PARAMS.scale),
    octaves: limit(source.octaves, LIMITS.octaves, DEFAULT_PARAMS.octaves),
  };
}

export const sameParams = (a, b) => JSON.stringify(normalizeParams(a)) === JSON.stringify(normalizeParams(b));

// The batch's shared reference: the box (document pixels) the percentages
// and the noise are measured from
export function referenceFrom(box) {
  const left = Math.floor(box.left);
  const top = Math.floor(box.top);
  const width = Math.max(1, Math.ceil(box.right) - left);
  const height = Math.max(1, Math.ceil(box.bottom) - top);
  return { cx: left + width / 2, cy: top + height / 2, width, height };
}

export function normalizeReference(raw) {
  if (!raw || typeof raw !== "object") return null;
  const out = {};
  for (const key of ["cx", "cy", "width", "height"]) {
    out[key] = Number(raw[key]);
    if (!isFinite(out[key])) return null;
  }
  return out.width > 0 && out.height > 0 ? out : null;
}

// Document pixels moved by a noise value of 1
export const amplitudes = (reference, params) => ({
  x: (reference.width * params.scale) / 100,
  y: (reference.height * params.scale) / 100,
});

// Noise beyond this is clipped by the 8-bit map (turbulence reaches about 2)
const NOISE_BOUND = 2.6;
const MAX_PERCENT = 999;

// The whole percentage for an axis: large enough for the map to reach the
// displacement, else small enough to keep about 16 map steps per unit of
// noise, and at most 10% when that leaves the choice (room to adjust it in
// Photoshop both ways)
export function axisPercent(amplitude) {
  const needed = Math.ceil((amplitude * NOISE_BOUND) / 1.27);
  const fine = Math.floor((amplitude * 100) / 16);
  return Math.min(MAX_PERCENT, Math.max(1, needed, Math.min(10, fine)));
}

export function filterPlan(reference, params) {
  const amp = amplitudes(reference, params);
  return { ampX: amp.x, ampY: amp.y, scaleX: axisPercent(amp.x), scaleY: axisPercent(amp.y) };
}

// The part of the document a layer's map covers: its box and what the
// displacement can reach
export function mapRegion(box, plan) {
  const margin = Math.ceil(NOISE_BOUND * Math.max(plan.ampX, plan.ampY)) + 8;
  const left = Math.floor(box.left) - margin;
  const top = Math.floor(box.top) - margin;
  return { left, top, width: Math.ceil(box.right) + margin - left, height: Math.ceil(box.bottom) + margin - top };
}

// The region around several
export function unionRegion(regions) {
  const left = Math.min(...regions.map((region) => region.left));
  const top = Math.min(...regions.map((region) => region.top));
  return {
    left, top,
    width: Math.max(...regions.map((region) => region.left + region.width)) - left,
    height: Math.max(...regions.map((region) => region.top + region.height)) - top,
  };
}

// Where Photoshop starts tiling the map
export const tileOrigin = (pixelBox) => ({ x: Math.min(0, Math.floor(pixelBox.left)), y: Math.min(0, Math.floor(pixelBox.top)) });

// Noise at a document pixel, {x, y}, before the strength
export function noiseAt(x, y, reference, params) {
  const frequency = 1 / params.period;
  const turbulence = params.kind === "turbulence";
  const px = x + 0.5 - reference.cx;
  const py = reference.cy - (y + 0.5);
  return {
    x: octaveNoise(px * frequency, py * frequency, turbulence, params.octaves),
    y: octaveNoise((px + reference.width) * frequency, (py + reference.height) * frequency, turbulence, params.octaves),
  };
}

const quantize = (value) => Math.max(0, Math.min(255, NEUTRAL + Math.round(value)));
const modulo = (value, size) => ((value % size) + size) % size;

// The map of one layer, as two planes (horizontal, vertical). The region is
// rolled around so that tiling it from `origin` puts it back in its place.
// `parts`: the regions inside it that need noise (all of it by default); the
// rest is left neutral.
export function buildMap(region, origin, reference, params, plan, parts = [region]) {
  const { width, height } = region;
  const horizontal = new Uint8Array(width * height).fill(NEUTRAL);
  const vertical = new Uint8Array(width * height).fill(NEUTRAL);
  if (plan.ampX > 0 || plan.ampY > 0) {
    const kx = (plan.ampX * 100) / plan.scaleX;
    const ky = (plan.ampY * 100) / plan.scaleY;
    for (const part of parts) {
      for (let y = part.top; y < part.top + part.height; y++) {
        const row = modulo(y - origin.y, height) * width;
        for (let x = part.left; x < part.left + part.width; x++) {
          const at = row + modulo(x - origin.x, width);
          const noise = noiseAt(x, y, reference, params);
          horizontal[at] = quantize(noise.x * kx);
          vertical[at] = quantize(noise.y * ky);
        }
      }
    }
  }
  return { width, height, horizontal, vertical };
}

// The map as the Displace filter embeds it in a smart object (its "DspD"
// data): height and width (int32), plane count (int16), all little endian,
// then the planes
export function embeddedData(map) {
  const size = map.width * map.height;
  const bytes = new Uint8Array(10 + size * 2);
  const view = new DataView(bytes.buffer);
  view.setInt32(0, map.height, true);
  view.setInt32(4, map.width, true);
  view.setInt16(8, 2, true);
  bytes.set(map.horizontal, 10);
  bytes.set(map.vertical, 10 + size);
  return bytes;
}

// The same map as a flat 8-bit RGB PSD: red moves x, green moves y
export function mapPsd(map) {
  const size = map.width * map.height;
  const header = 40;
  const bytes = new Uint8Array(header + size * 3).fill(NEUTRAL);
  const view = new DataView(bytes.buffer);
  bytes.fill(0, 0, header);
  bytes.set([0x38, 0x42, 0x50, 0x53], 0); // 8BPS
  view.setUint16(4, 1);
  view.setUint16(12, 3); // channels
  view.setUint32(14, map.height);
  view.setUint32(18, map.width);
  view.setUint16(22, 8); // bits
  view.setUint16(24, 3); // RGB
  // No colour table, resources or layers; raw image data
  bytes.set(map.horizontal, header);
  bytes.set(map.vertical, header + size);
  return bytes;
}
