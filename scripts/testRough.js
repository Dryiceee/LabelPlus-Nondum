// Rough edges (毛边): the noise, the Displace map, the stored settings and the
// window's view
const assert = require("assert");
const createLoader = require("./helpers/loadAppModule");

const load = createLoader();
const noise = load("app_src/rough/noise.js");
const displacement = load("app_src/rough/displacement.js");
const payload = load("app_src/rough/payload.js");
const view = load("app_src/rough/view.js");
const batches = load("app_src/rough/batches.js");

const near = (actual, expected, tolerance, message) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, (message || "") + " expected " + expected + " got " + actual);

/* ------------------------------- noise ------------------------------ */

// The web page's shader, line by line (3D classic noise). The gradients are
// worked out in 32 bits, as on a GPU: their ties depend on it.
function shaderNoise(P) {
  const mod289 = (x) => x - Math.floor(x / 289) * 289;
  const permute = (x) => mod289((x * 34 + 10) * x);
  const fract = (x) => x - Math.floor(x);
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const mix = (a, b, t) => a + (b - a) * t;
  const Pi0 = P.map(Math.floor);
  const Pf0 = P.map(fract);
  const corner = (dx, dy, dz) => {
    const i = [mod289(Pi0[0] + dx), mod289(Pi0[1] + dy), mod289(Pi0[2] + dz)];
    const hash = permute(permute(permute(i[0]) + i[1]) + i[2]);
    const f32 = Math.fround;
    const seventh = f32(1 / 7);
    let gx = f32(hash * seventh);
    let gy = f32(f32(fract(f32(Math.floor(gx) * seventh))) - 0.5);
    gx = f32(fract(gx));
    const gz = f32(f32(0.5 - Math.abs(gx)) - Math.abs(gy));
    const sz = gz <= 0 ? 1 : 0;
    gx -= sz * ((gx >= 0 ? 1 : 0) - 0.5);
    gy -= sz * ((gy >= 0 ? 1 : 0) - 0.5);
    const norm = 1.79284291400159 - 0.85373472095314 * (gx * gx + gy * gy + gz * gz);
    return norm * (gx * (Pf0[0] - dx) + gy * (Pf0[1] - dy) + gz * (Pf0[2] - dz));
  };
  const f = Pf0.map(fade);
  const z = (dx, dy) => mix(corner(dx, dy, 0), corner(dx, dy, 1), f[2]);
  return 2.2 * mix(mix(z(0, 0), z(0, 1), f[1]), mix(z(1, 0), z(1, 1), f[1]), f[0]);
}

for (let i = 0; i < 4000; i++) {
  const x = Math.sin(i * 12.9898) * 700;
  const y = Math.cos(i * 78.233) * 700;
  near(noise.cnoise(x, y), shaderNoise([x, y, 0]), 1e-5, "cnoise at " + x + ", " + y);
}
near(noise.cnoise(3, -5), 0, 1e-12, "zero on the lattice");
{
  // Fractal sums the octaves as they are, turbulence their absolute values
  const at = [1.37, -2.81];
  const octave = (k) => shaderNoise([at[0] * 2 ** k, at[1] * 2 ** k, 0]) / 2 ** k;
  near(noise.octaveNoise(at[0], at[1], false, 3), octave(0) + octave(1) + octave(2), 1e-4, "fractal");
  near(noise.octaveNoise(at[0], at[1], true, 3), 2 * (Math.abs(octave(0)) + Math.abs(octave(1)) + Math.abs(octave(2))) - 0.7, 1e-4, "turbulence");
  near(noise.octaveNoise(at[0], at[1], true, 50), noise.octaveNoise(at[0], at[1], true, 12), 1e-12, "the octaves past 12 are left out");
}

/* ----------------------------- settings ----------------------------- */

assert.deepStrictEqual(displacement.DEFAULT_PARAMS, { kind: "fractal", period: 6, scale: 0.1, octaves: 6 });
assert.deepStrictEqual(displacement.normalizeParams({}), displacement.DEFAULT_PARAMS);
assert.deepStrictEqual(displacement.normalizeParams({ kind: "turbulence", period: 0, scale: -1, octaves: 99 }), { kind: "turbulence", period: 1, scale: 0, octaves: 50 });
assert.deepStrictEqual(displacement.normalizeParams({ kind: "x", period: "12.4", scale: "0.126", octaves: "" }), { kind: "fractal", period: 12, scale: 0.13, octaves: 6 });

/* ------------------------- web page coordinates --------------------- */

// The shader's displacement of output pixel (x, y from the top left) of a
// W x H image, in pixels, y down
function webDisplacement(x, y, W, H, params) {
  const point = (shift) => {
    const fx = x + 0.5 + (shift ? W : 0);
    const fy = H - 1 - y + 0.5 + (shift ? H : 0);
    return [(fx - W / 2) / params.period, (fy - H / 2) / params.period];
  };
  const value = ([px, py]) => {
    let sum = 0;
    for (let k = 0; k < params.octaves; k++) {
      const v = shaderNoise([px * 2 ** k, py * 2 ** k, 0]);
      sum += (params.kind === "turbulence" ? Math.abs(v) : v) / 2 ** k;
    }
    return params.kind === "turbulence" ? 2 * sum - 0.7 : sum;
  };
  return { x: (value(point(false)) * W * params.scale) / 100, y: (value(point(true)) * H * params.scale) / 100 };
}

// What the Displace filter does with the map at a document pixel
function mapDisplacement(map, plan, origin, x, y) {
  const mod = (v, n) => ((v % n) + n) % n;
  const at = mod(y - origin.y, map.height) * map.width + mod(x - origin.x, map.width);
  return { x: ((map.horizontal[at] - 128) * plan.scaleX) / 100, y: ((map.vertical[at] - 128) * plan.scaleY) / 100 };
}

for (const params of [
  { kind: "turbulence", period: 6, scale: 0.1, octaves: 6 },
  { kind: "fractal", period: 6, scale: 0.1, octaves: 6 },
  { kind: "turbulence", period: 23, scale: 2.5, octaves: 4 },
  { kind: "fractal", period: 40, scale: 4, octaves: 2 },
]) {
  // A non-square image placed at (137, 59): as the page would do it at (0, 0)
  const box = { left: 137, top: 59, right: 137 + 310, bottom: 59 + 170 };
  const reference = displacement.referenceFrom(box);
  assert.deepStrictEqual(reference, { cx: 292, cy: 144, width: 310, height: 170 });
  const plan = displacement.filterPlan(reference, params);
  const region = displacement.mapRegion(box, plan);
  for (const origin of [{ x: 0, y: 0 }, { x: -33, y: -12 }]) {
    const map = displacement.buildMap(region, origin, reference, params, plan);
    for (let y = 0; y < 170; y += 13) {
      for (let x = 0; x < 310; x += 17) {
        const web = webDisplacement(x, y, 310, 170, params);
        const ours = mapDisplacement(map, plan, origin, box.left + x, box.top + y);
        near(ours.x, web.x, plan.scaleX / 200 + 1e-3, "dx");
        near(ours.y, web.y, plan.scaleY / 200 + 1e-3, "dy");
      }
    }
  }
  // Amplitudes: the percentage of each side, in document pixels
  near(plan.ampX, 3.1 * params.scale, 1e-9);
  near(plan.ampY, 1.7 * params.scale, 1e-9);
  assert.ok(Number.isInteger(plan.scaleX) && plan.scaleX >= 1 && plan.scaleX <= 999, "whole percentage");
}

/* -------------------------- strength and map ------------------------ */

// The default strength on a short word must not round to nothing
{
  const reference = displacement.referenceFrom({ left: 0, top: 0, right: 60, bottom: 30 });
  const plan = displacement.filterPlan(reference, displacement.DEFAULT_PARAMS);
  const map = displacement.buildMap(displacement.mapRegion({ left: 0, top: 0, right: 60, bottom: 30 }, plan), { x: 0, y: 0 }, reference, displacement.DEFAULT_PARAMS, plan);
  assert.strictEqual(plan.scaleX, 1);
  assert.ok(new Set(map.horizontal).size >= 5, "several steps for a 60 px word");
  assert.ok(new Set(map.vertical).size >= 3, "several steps for its height");
}
// Nothing is clipped at strong settings either
for (const amplitude of [0, 0.01, 0.3, 1, 4, 25, 120]) {
  const percent = displacement.axisPercent(amplitude);
  assert.ok((amplitude * 2 * 100) / percent <= 127, "noise 2 fits the map at " + amplitude);
}
// No strength: a neutral map
{
  const reference = displacement.referenceFrom({ left: 10, top: 10, right: 90, bottom: 60 });
  const params = { kind: "turbulence", period: 6, scale: 0, octaves: 6 };
  const plan = displacement.filterPlan(reference, params);
  const map = displacement.buildMap(displacement.mapRegion({ left: 10, top: 10, right: 90, bottom: 60 }, plan), { x: 0, y: 0 }, reference, params, plan);
  assert.ok(map.horizontal.every((v) => v === 128) && map.vertical.every((v) => v === 128));
}
// Two layers of a batch: the same noise at the same place, whatever their boxes
{
  const params = { kind: "turbulence", period: 9, scale: 1, octaves: 5 };
  const reference = displacement.referenceFrom({ left: 100, top: 100, right: 500, bottom: 160 });
  const plan = displacement.filterPlan(reference, params);
  const origin = { x: 0, y: 0 };
  const long = displacement.buildMap(displacement.mapRegion({ left: 100, top: 100, right: 500, bottom: 160 }, plan), origin, reference, params, plan);
  const short = displacement.buildMap(displacement.mapRegion({ left: 220, top: 110, right: 260, bottom: 150 }, plan), origin, reference, params, plan);
  for (let y = 112; y < 148; y += 5) for (let x = 222; x < 258; x += 3) {
    assert.deepStrictEqual(mapDisplacement(short, plan, origin, x, y), mapDisplacement(long, plan, origin, x, y));
  }
}

// Several layers on one map: each part as on its own, neutral in between
{
  const params = { kind: "fractal", period: 11, scale: 1.2, octaves: 4 };
  const boxes = [{ left: 20, top: 30, right: 90, bottom: 70 }, { left: 300, top: 220, right: 380, bottom: 260 }];
  const reference = displacement.referenceFrom(boxes[0]);
  const plan = displacement.filterPlan(reference, params);
  const parts = boxes.map((box) => displacement.mapRegion(box, plan));
  const region = displacement.unionRegion(parts);
  for (const origin of [{ x: 0, y: 0 }, { x: -7, y: -5 }]) {
    const all = displacement.buildMap(region, origin, reference, params, plan, parts);
    parts.forEach((part, k) => {
      const one = displacement.buildMap(part, origin, reference, params, plan);
      for (let y = boxes[k].top; y < boxes[k].bottom; y += 3) for (let x = boxes[k].left; x < boxes[k].right; x += 3) {
        assert.deepStrictEqual(mapDisplacement(all, plan, origin, x, y), mapDisplacement(one, plan, origin, x, y));
      }
    });
    assert.deepStrictEqual(mapDisplacement(all, plan, origin, 200, 150), { x: 0, y: 0 });
  }
}

/* ------------------------------ batches ----------------------------- */
{
  const at = (left, top, size = 50) => ({ left, top, right: left + size, bottom: top + size });
  const layer = (id, box, more) => Object.assign({ id, box, target: false, container: 0 }, more);
  const target = (id, box, more) => layer(id, box, Object.assign({ target: true }, more));
  const plan = (leaves, margin = 10) => batches.planBatches(leaves, margin);
  assert.deepStrictEqual(plan([target(1, at(0, 0)), target(2, at(100, 0)), target(3, at(0, 0))]), [[1, 2, 3]], "next to each other: one batch, even overlapping");
  assert.deepStrictEqual(plan([target(1, at(0, 0)), layer(9, at(500, 500)), target(2, at(100, 0))]), [[1, 2]], "a layer elsewhere in between does not matter");
  assert.deepStrictEqual(plan([target(1, at(0, 0)), layer(9, at(90, 0)), target(2, at(100, 0))]), [[1], [2]], "one that overlaps does");
  assert.deepStrictEqual(plan([target(1, at(0, 0)), layer(9, at(155, 0)), target(2, at(100, 0))]), [[1], [2]], "or that the displacement may reach");
  assert.deepStrictEqual(plan([target(1, at(0, 0)), layer(9, at(165, 0)), target(2, at(100, 0))]), [[1, 2]], "but no further");
  assert.deepStrictEqual(plan([layer(9, at(0, 0, 900)), target(1, at(0, 0)), target(2, at(100, 0)), layer(8, at(0, 0, 900))]), [[1, 2]], "layers above and below all of them");
  assert.deepStrictEqual(plan([target(1, at(0, 0)), target(2, at(100, 0), { own: true }), target(3, at(300, 0))]), [[1, 3], [2]], "one on its own");
  assert.deepStrictEqual(plan([target(1, at(0, 0)), target(2, at(100, 0), { own: true }), target(3, at(120, 0))]), [[1], [2], [3]], "and nothing passes under it");
  assert.deepStrictEqual(plan([target(1, at(0, 0)), target(2, at(300, 0), { container: 7 }), target(3, at(600, 0), { container: 7 }), target(4, at(900, 0))]), [[1, 4], [2, 3]], "groups with a look of their own");
  assert.deepStrictEqual(plan([target(1, at(0, 0)), layer(9, null), target(2, at(0, 0))]), [[1, 2]], "an empty layer is nothing");
}

/* -------------------------------- files ----------------------------- */
{
  const map = { width: 3, height: 2, horizontal: Uint8Array.of(1, 2, 3, 4, 5, 6), vertical: Uint8Array.of(11, 12, 13, 14, 15, 16) };
  const data = Buffer.from(displacement.embeddedData(map));
  assert.strictEqual(data.length, 10 + 12);
  assert.strictEqual(data.readInt32LE(0), 2, "height first");
  assert.strictEqual(data.readInt32LE(4), 3, "then width");
  assert.strictEqual(data.readInt16LE(8), 2, "two planes");
  assert.deepStrictEqual([...data.subarray(10)], [1, 2, 3, 4, 5, 6, 11, 12, 13, 14, 15, 16]);
  const psd = Buffer.from(displacement.mapPsd(map));
  assert.strictEqual(psd.toString("latin1", 0, 4), "8BPS");
  assert.deepStrictEqual([psd.readUInt16BE(4), psd.readUInt16BE(12), psd.readUInt32BE(14), psd.readUInt32BE(18), psd.readUInt16BE(22), psd.readUInt16BE(24)], [1, 3, 2, 3, 8, 3]);
  assert.deepStrictEqual([...psd.subarray(26, 40)], new Array(14).fill(0), "no colour table, resources or layers, raw data");
  assert.deepStrictEqual([...psd.subarray(40)], [1, 2, 3, 4, 5, 6, 11, 12, 13, 14, 15, 16, 128, 128, 128, 128, 128, 128], "red, green, neutral blue");
}

/* ------------------------------- payload ---------------------------- */
{
  const reference = displacement.referenceFrom({ left: 5, top: 6, right: 105, bottom: 56 });
  const params = { kind: "fractal", period: 12, scale: 0.4, octaves: 3 };
  const plan = displacement.filterPlan(reference, params);
  const map = payload.mapName(1764662400000, 0.5);
  assert.ok(/^lpn-rough-[0-9a-z]+-[0-9a-z]+\.psd$/.test(map), map);
  assert.strictEqual(payload.mapNameIn("{\"_path\":\"C:\\\\x\\\\" + map + "\",\"_kind\":\"local\"}"), map);
  assert.strictEqual(payload.mapNameIn("C:\\x\\mine.psd"), null);
  const built = payload.buildPayload({ params, reference, plan, map });
  // Next to the SFX editor's data: each keeps its own
  const sfxPayload = load("app_src/sfx/payload.js");
  const xmp = payload.writeXmpData(sfxPayload.writeXmpData("", "{\"sfx\":1}"), JSON.stringify(built));
  assert.deepStrictEqual(payload.parsePayload(payload.readXmpData(xmp)), built);
  assert.strictEqual(sfxPayload.readXmpData(xmp), "{\"sfx\":1}");
  assert.strictEqual(payload.readXmpData(payload.writeXmpData(xmp, null)), null);
  assert.strictEqual(payload.parsePayload(Object.assign({}, built, { v: 2 })), null, "a newer version");
  assert.strictEqual(payload.parsePayload("nonsense"), null);
  assert.strictEqual(payload.parsePayload(Object.assign({}, built, { reference: { cx: 1 } })), null);

  const stored = payload.parsePayload(built);
  const ours = { index: 2, kind: "displace", map, scaleX: plan.scaleX, scaleY: plan.scaleY };
  const manual = { index: 3, kind: "displace", map: null, scaleX: 10, scaleY: 10 };
  const blur = { index: 1, kind: "gaussianBlur", map: null };
  // Managed filter, next to others and after being moved
  assert.deepStrictEqual(payload.matchFilter([blur, ours, manual], stored), { mode: "update", index: 2 });
  assert.deepStrictEqual(payload.matchFilter([manual, Object.assign({}, ours, { index: 4 })], stored), { mode: "update", index: 4 });
  // Deleted since; never there; someone's own Displace filter is left alone
  assert.deepStrictEqual(payload.matchFilter([blur], stored), { mode: "new" });
  assert.deepStrictEqual(payload.matchFilter([blur], null), { mode: "new" });
  assert.deepStrictEqual(payload.matchFilter([manual], null), { mode: "new" });
  // A copy of it, or another map picked in Photoshop's dialog: the user says
  assert.deepStrictEqual(payload.matchFilter([ours, Object.assign({}, ours, { index: 4 })], stored), { mode: "ask", choices: [2, 4] });
  assert.deepStrictEqual(payload.matchFilter([blur, manual], stored), { mode: "ask", choices: [3] });
  // The metadata is gone, the filter still has our map
  assert.deepStrictEqual(payload.matchFilter([blur, ours], null), { mode: "update", index: 2 });

  // Strength changed in Photoshop's dialog
  assert.deepStrictEqual(payload.currentParams(stored, ours), { params, uneven: false });
  near(payload.currentParams(stored, Object.assign({}, ours, { scaleX: plan.scaleX * 3, scaleY: plan.scaleY * 3 })).params.scale, 1.2, 1e-9, "three times the strength");
  assert.deepStrictEqual(payload.currentParams(stored, Object.assign({}, ours, { scaleX: plan.scaleX * 3 })), { params, uneven: true });

  // What the window opens with
  const box = { left: 0, top: 0, right: 40, bottom: 20 };
  const defaults = { params: displacement.DEFAULT_PARAMS, referenceOf: (target) => displacement.referenceFrom(target.box) };
  const fresh = { id: 1, box };
  const known = { id: 2, box, stored, params };
  const other = { id: 3, box, stored, params: Object.assign({}, params, { period: 30 }) };
  let start = payload.initialSettings([fresh, known], 1, defaults);
  assert.deepStrictEqual([start.activeId, start.params, start.reference.width, start.mixed], [1, displacement.DEFAULT_PARAMS, 40, true], "the active layer is new: defaults on its box");
  start = payload.initialSettings([fresh, known], 2, defaults);
  assert.deepStrictEqual([start.activeId, start.params, start.reference, start.mixed], [2, params, reference, false], "the active layer's own settings and reference");
  start = payload.initialSettings([known, other], 3, defaults);
  assert.deepStrictEqual([start.params.period, start.mixed], [30, true]);
  start = payload.initialSettings([fresh, known], 99, defaults);
  assert.strictEqual(start.activeId, 1, "the active layer was left out: the first one");
}

/* -------------------------------- view ------------------------------ */
{
  const page = { width: 1000, height: 1400 };
  const size = { width: 800, height: 600 };
  const fit = view.fitView({ left: 100, top: 200, right: 900, bottom: 1200 }, page, size);
  assert.deepStrictEqual([fit.x, fit.y], [500, 700]);
  assert.ok(fit.zoom < 1 && 1000 * fit.zoom <= 600);
  assert.strictEqual(view.fitView({ left: 100, top: 200, right: 140, bottom: 220 }, page, size).zoom, 1, "never enlarged");
  const rect = view.viewRect({ x: 500, y: 700, zoom: 1 }, size, page);
  assert.deepStrictEqual(rect, { left: 100, top: 400, right: 900, bottom: 1000 });
  assert.deepStrictEqual(view.pictureSize(rect, 1), { width: 800, height: 600 }, "100%: pixel for pixel");
  assert.deepStrictEqual(view.pictureSize(rect, 0.5), { width: 400, height: 300 });
  assert.deepStrictEqual(view.viewRect({ x: 0, y: 0, zoom: 1 }, size, page), { left: 0, top: 0, right: 400, bottom: 300 });
  assert.strictEqual(view.viewRect({ x: -900, y: 0, zoom: 1 }, size, page), null);
  // The wheel, as in the SFX editor
  const at = { x: 500, y: 700, zoom: 0.5 };
  assert.deepStrictEqual(view.wheelView(at, { deltaX: 0, deltaY: 50, x: 0, y: 0 }, page), { x: 500, y: 800, zoom: 0.5 }, "wheel: down");
  assert.deepStrictEqual(view.wheelView(at, { deltaX: 0, deltaY: 50, sideways: true, x: 0, y: 0 }, page), { x: 600, y: 700, zoom: 0.5 }, "Ctrl+wheel: right");
  assert.deepStrictEqual(view.wheelView(at, { deltaX: -50, deltaY: 0, x: 0, y: 0 }, page), { x: 400, y: 700, zoom: 0.5 }, "a sideways wheel");
  const zoomed = view.wheelView(at, { deltaX: 0, deltaY: -100, alt: true, x: 120, y: -60 }, page);
  near(zoomed.zoom, 0.5 * Math.exp(0.25), 1e-9, "Alt+wheel: zoom in");
  near(zoomed.x + 120 / zoomed.zoom, at.x + 120 / at.zoom, 1e-9, "around the pointer");
  near(zoomed.y - 60 / zoomed.zoom, at.y - 60 / at.zoom, 1e-9, "around the pointer");
  assert.strictEqual(view.wheelView({ x: 1, y: 1, zoom: 32 }, { deltaX: 0, deltaY: -100, alt: true, x: 0, y: 0 }, page).zoom, 32);
  assert.deepStrictEqual(view.panView({ x: -5, y: 2000, zoom: 1 }, page), { x: 0, y: 1400, zoom: 1 });
}

console.log("Rough edges noise, displacement map, stored settings and view tests passed");
