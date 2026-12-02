// The noise of the rough edges filter: classic Perlin noise in octaves,
// either summed as it is (fractal) or by absolute value (turbulence).
//
// cnoise() is a port of the 3D classic noise of webgl-noise
// (https://github.com/stegu/webgl-noise), cut at z = 0, where the four far
// corners of each cell have no weight:
//
//   GLSL textureless classic 3D noise "cnoise",
//   with an RSL-style periodic variant "pnoise".
//   Author:  Stefan Gustavson (stefan.gustavson@gmail.com)
//   Version: 2024-11-07
//   Many thanks to Ian McEwan of Ashima Arts for the
//   ideas for permutation and gradient selection.
//   Copyright (c) 2011 Stefan Gustavson. All rights reserved.
//   Distributed under the MIT license (the full text is in LICENSE.md).
//   https://github.com/stegu/webgl-noise

const PERIOD = 289;
const mod289 = (x) => x - Math.floor(x / PERIOD) * PERIOD;
const permute = (x) => mod289((x * 34 + 10) * x);
const fract = (x) => x - Math.floor(x);
const f32 = Math.fround;
const SEVENTH = f32(1 / 7);
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

// The gradient (x and y parts) of each point of the 289 x 289 lattice, z = 0
let gradientX = null;
let gradientY = null;

function buildGradients() {
  gradientX = new Float64Array(PERIOD * PERIOD);
  gradientY = new Float64Array(PERIOD * PERIOD);
  for (let x = 0; x < PERIOD; x++) {
    const px = permute(x);
    for (let y = 0; y < PERIOD; y++) {
      const hash = permute(permute(px + y));
      // In 32 bits, as the shader: where gz is 0, the rounding decides the
      // gradient (checked on a GPU for all 289 values)
      let gx = f32(hash * SEVENTH);
      let gy = f32(fract(f32(Math.floor(gx) * SEVENTH)) - 0.5);
      gx = fract(gx);
      const gz = f32(f32(0.5 - Math.abs(gx)) - Math.abs(gy));
      if (gz <= 0) {
        gx -= gx >= 0 ? 0.5 : -0.5;
        gy -= gy >= 0 ? 0.5 : -0.5;
      }
      const norm = 1.79284291400159 - 0.85373472095314 * (gx * gx + gy * gy + gz * gz);
      gradientX[x * PERIOD + y] = gx * norm;
      gradientY[x * PERIOD + y] = gy * norm;
    }
  }
}

export function cnoise(x, y) {
  if (!gradientX) buildGradients();
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const x0 = mod289(ix);
  const y0 = mod289(iy);
  const x1 = x0 + 1 === PERIOD ? 0 : x0 + 1;
  const y1 = y0 + 1 === PERIOD ? 0 : y0 + 1;
  const fx = x - ix;
  const fy = y - iy;
  const a = x0 * PERIOD;
  const b = x1 * PERIOD;
  const n00 = gradientX[a + y0] * fx + gradientY[a + y0] * fy;
  const n10 = gradientX[b + y0] * (fx - 1) + gradientY[b + y0] * fy;
  const n01 = gradientX[a + y1] * fx + gradientY[a + y1] * (fy - 1);
  const n11 = gradientX[b + y1] * (fx - 1) + gradientY[b + y1] * (fy - 1);
  const v = fade(fy);
  const left = n00 + (n01 - n00) * v;
  const right = n10 + (n11 - n10) * v;
  return 2.2 * (left + (right - left) * fade(fx));
}

// Octaves past this one add less than a thousandth of the strength
const MAX_OCTAVES = 12;

// x, y: already multiplied by the base frequency
export function octaveNoise(x, y, turbulence, octaves) {
  const count = Math.min(octaves, MAX_OCTAVES);
  let sum = 0;
  let amplitude = 1;
  let frequency = 1;
  for (let i = 0; i < count; i++) {
    const value = cnoise(x * frequency, y * frequency);
    sum += amplitude * (turbulence ? Math.abs(value) : value);
    frequency *= 2;
    amplitude /= 2;
  }
  return turbulence ? 2 * sum - 0.7 : sum;
}
