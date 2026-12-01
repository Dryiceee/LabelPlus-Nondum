// The point 处理整章 and the panel's Align move a text to: TypeR 3.0.5's
// bubble centre (ScanR/TypeR 43b581c6: geometry.js bodyCentre, bubblePlan.js
// centredBody, connected.js), on the outline traced from the raw page.
// Which chamber a text goes to stays Nondum's. Synthetic pages, and a
// simulated Photoshop for the two host entries.
const assert = require("assert");
const createLoader = require("./helpers/loadAppModule");

const load = createLoader();
const { createPage, findBubble } = load("app_src/labelplus/bubbleFinder.js");
const shape = load("app_src/labelplus/bubbleShape.js");
const geometry = load("app_src/oneClick/geometry.js");
const { centredPoint } = load("app_src/oneClick/bubblePlan.js");
const { planAlignment } = load("app_src/oneClick/alignPlan.js");

const WIDTH = 1000;
const HEIGHT = 1000;
const canvas = (background) => {
  const luma = new Uint8Array(WIDTH * HEIGHT).fill(background);
  const paint = (test, value) => {
    for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) if (test(x, y)) luma[y * WIDTH + x] = value;
  };
  return { luma, paint };
};
const inEllipse = (cx, cy, rx, ry) => (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
const inRect = (l, t, r, b) => (x, y) => x >= l && x < r && y >= t && y < b;
const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ": " + actual + " vs " + expected);
const boxMiddle = (b) => ({ x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 });

// An egg: an oval with a fat bump at its upper left, and a thin tail
const eggArt = () => {
  const art = canvas(128);
  art.paint(inEllipse(400, 450, 150, 200), 255);
  art.paint(inEllipse(330, 330, 110, 90), 255);
  art.paint(inRect(540, 600, 700, 614), 255);
  return art;
};
// Two ovals side by side, the neck at x = 485
const doubleArt = () => {
  const art = canvas(128);
  art.paint(inEllipse(330, 500, 170, 130), 255);
  art.paint(inEllipse(640, 500, 170, 130), 255);
  return art;
};
// Three circles in a row, the necks at x = 375 and x = 625
const tripleArt = () => {
  const art = canvas(128);
  [250, 500, 750].forEach((x) => art.paint(inEllipse(x, 500, 140, 140), 255));
  return art;
};
const pageOf = (art) => createPage(art.luma, WIDTH, HEIGHT);
// Upward, so that side 1 of clipToSide is the right of x and -1 its left
const VERTICAL = (x) => [[x, HEIGHT], [x, 0]];
// A chamber cut at vertical necks ([x, side]), and TypeR's 50/50 point for it
const chamberCentre = (polygon, cuts) => {
  let part = polygon;
  cuts.forEach(([x, side]) => {
    const [a, b] = VERTICAL(x);
    part = geometry.clipToSide(part, a, b, side);
  });
  return geometry.bodyCentre(part, true);
};

// The port: a chamber is halfway between its body's centroid and the centre of
// its body's box; degenerate outlines give nothing
{
  const lShape = [[0, 0], [300, 0], [300, 100], [100, 100], [100, 300], [0, 300]];
  const single = geometry.bodyCentre(lShape, false);
  const chamber = geometry.bodyCentre(lShape, true);
  assert.ok(single && chamber);
  // The L's body box is (about) the L's box: its middle is 150,150
  near(chamber.x, (single.x + 150) / 2, 2, "50/50 x");
  near(chamber.y, (single.y + 150) / 2, 2, "50/50 y");
  assert.ok(single.x < 120 && single.y < 120, "the centroid sits in the corner of the L");
  assert.strictEqual(geometry.bodyCentre([[0, 0], [10, 0]], false), null);
  assert.strictEqual(geometry.bodyCentre([[0, 0], [10, 0], [20, 0]], false), null);
  // A centre outside the clean polygon is refused: the caller keeps its own
  assert.strictEqual(centredPoint(lShape, [[200, 200], [300, 200], [300, 300], [200, 300]], false), null);
  // The L's own centroid lies outside the L: refused as well
  assert.ok(!geometry.contains(lShape, single));
  assert.strictEqual(centredPoint(lShape, lShape, false), null);
  const square = [[0, 0], [200, 0], [200, 100], [0, 100]];
  assert.deepStrictEqual(centredPoint(square, square, false), geometry.bodyCentre(square, false));
  near(centredPoint(square, square, false).x, 100, 1, "square x");
}

// 1. A single bubble, one text: the centroid of the tail-free body of the
// traced outline, no longer the middle of the opened box
{
  const page = pageOf(eggArt());
  const point = { x: 400, y: 450 };
  const bubble = findBubble(page, point, {});
  const local = shape.openedBox(page, bubble, point);
  const placed = shape.placeSingle(page, bubble, point, 72);
  const outline = shape.outlinePolygon(page, bubble);
  const expected = geometry.bodyCentre(outline, false);
  assert.ok(outline.length >= 8, "a real outline, not a box: " + outline.length + " points");
  near(placed.xMid, expected.x, 1e-9, "single x");
  near(placed.yMid, expected.y, 1e-9, "single y");
  assert.ok(geometry.contains(outline, { x: placed.xMid, y: placed.yMid }));
  const before = boxMiddle(local);
  assert.ok(Math.hypot(placed.xMid - before.x, placed.yMid - before.y) > 3, "the centroid differs from the box middle");
  assert.deepStrictEqual([placed.left, placed.top, placed.right, placed.bottom], [local.left, local.top, local.right, local.bottom], "only the point moves");
  // The tail does not pull it: the egg's body is left of x = 540
  assert.ok(placed.xMid < 420 && placed.yMid < 450, "toward the bump, away from the tail");
}

// 2. A double bubble, one text: the 50/50 point of the chamber holding it,
// never the neck of the whole outline
{
  const page = pageOf(doubleArt());
  const right = { x: 700, y: 500 };
  const bubble = findBubble(page, right, {});
  const outline = shape.outlinePolygon(page, bubble);
  const whole = geometry.bodyCentre(outline, false);
  near(whole.x, 485, 3, "the whole outline's centroid is on the neck");
  const placedRight = shape.placeSingle(page, bubble, right, 72);
  const expectedRight = chamberCentre(outline, [[485, 1]]);
  near(placedRight.xMid, expectedRight.x, 1.5, "right chamber x");
  near(placedRight.yMid, expectedRight.y, 1.5, "right chamber y");
  assert.ok(placedRight.xMid > 600, "the right chamber's text stays in the right chamber");
  const left = { x: 300, y: 480 };
  const placedLeft = shape.placeSingle(page, findBubble(page, left, {}), left, 72);
  near(placedLeft.xMid, chamberCentre(outline, [[485, -1]]).x, 1.5, "left chamber x");
  // A label right on the neck: which chamber is unknown, the landing stays
  const neck = { x: 485, y: 500 };
  const neckBubble = findBubble(page, neck, {});
  const neckPlaced = shape.placeSingle(page, neckBubble, neck, 72);
  const neckLocal = shape.openedBox(page, neckBubble, neck);
  assert.strictEqual(neckPlaced.xMid, undefined, "no TypeR point on the neck");
  assert.deepStrictEqual(boxMiddle(neckPlaced), boxMiddle(neckLocal));
}

// 3a. A double bubble, two texts: the assignment first, then each chamber's
// own point; the chamber boxes are those of the plain chamber engine
{
  const page = pageOf(doubleArt());
  const points = [{ x: 300, y: 480 }, { x: 700, y: 500 }];
  const bubble = findBubble(page, points[0], {});
  const boxes = shape.chamberBoxes(page, bubble, points, 72);
  assert.ok(boxes && boxes.length === 2);
  const outline = shape.outlinePolygon(page, bubble);
  near(boxes[0].xMid, chamberCentre(outline, [[485, -1]]).x, 1.5, "first text, left chamber");
  near(boxes[1].xMid, chamberCentre(outline, [[485, 1]]).x, 1.5, "second text, right chamber");
  const plain = planAlignment({
    documentId: 1, width: WIDTH, height: HEIGHT, resolution: 72,
    texts: points.map((p, i) => ({ id: i + 1, index: i, box: { left: p.x - 1, top: p.y - 1, right: p.x + 1, bottom: p.y + 1 } })),
    bubbles: [{ selectionBounds: { left: bubble.left, top: bubble.top, right: bubble.right, bottom: bubble.bottom }, rawPath: shape.outlinePath(page, bubble), textIds: [1, 2] }],
  }, "rtl");
  points.forEach((p, i) => {
    const rect = plain.find((entry) => entry.id === i + 1).rect;
    assert.deepStrictEqual([boxes[i].left, boxes[i].top, boxes[i].right, boxes[i].bottom], [rect.left, rect.top, rect.right, rect.bottom], "same chamber for text " + i);
  });
  // The same order through placeShared, which 处理整章 calls
  assert.deepStrictEqual(shape.placeShared(page, bubble, points, 72), boxes);
}

// 3b. A triple bubble cut at its last necks: each chamber's own point
{
  const page = pageOf(tripleArt());
  const points = [{ x: 250, y: 500 }, { x: 500, y: 480 }, { x: 760, y: 500 }];
  const bubble = findBubble(page, points[0], {});
  const boxes = shape.chamberBoxes(page, bubble, points, 72);
  assert.ok(boxes && boxes.length === 3, "three chambers");
  const outline = shape.outlinePolygon(page, bubble);
  const expected = [chamberCentre(outline, [[375, -1]]), chamberCentre(outline, [[375, 1], [625, -1]]), chamberCentre(outline, [[625, 1]])];
  boxes.forEach((b, i) => {
    near(b.xMid, expected[i].x, 3, "triple chamber " + i + " x");
    near(b.yMid, expected[i].y, 3, "triple chamber " + i + " y");
    assert.ok(b.xMid > b.left && b.xMid < b.right, "inside its own chamber");
  });
  // The middle text alone keeps the middle chamber
  const middle = shape.placeSingle(page, findBubble(page, points[1], {}), points[1], 72);
  near(middle.xMid, expected[1].x, 3, "middle chamber alone");
}

// 3c. splitBubble's fallback (outlines the chamber engine does not split):
// only boxes, so the landing stays the middle of each box
{
  const stubbed = createLoader({ "../oneClick/alignPlan": { planAlignment: () => [] } });
  const fallback = stubbed("app_src/labelplus/bubbleShape.js");
  const art = canvas(128);
  art.paint(inEllipse(300, 300, 110, 140), 255);
  art.paint(inEllipse(400, 620, 130, 190), 255);
  art.paint(inRect(330, 400, 370, 480), 255);
  const page = pageOf(art);
  const points = [{ x: 300, y: 228 }, { x: 400, y: 508 }];
  const bubble = findBubble(page, points[0], {});
  assert.strictEqual(fallback.chamberBoxes(page, bubble, points, 72), null);
  const parts = fallback.placeShared(page, bubble, points, 72);
  assert.ok(parts && parts.length === 2, "the erosion splits it");
  assert.deepStrictEqual(parts, fallback.splitBubble(page, bubble, points));
  parts.forEach((part) => assert.strictEqual(part.xMid, undefined, "no TypeR point without an outline"));
  near(boxMiddle(parts[0]).y, 300, 20, "upper part");
  near(boxMiddle(parts[1]).y, 620, 20, "lower part");
}

// A single text where TypeR sees one bubble but Nondum's opening sees two
// bodies (bubbles touching through a gap): the whole outline's centroid would
// fall between them, so the local body's landing stays
{
  const real = createLoader()("app_src/oneClick/bubblePlan.js");
  const stubs = {
    "../oneClick/bubblePlan": Object.assign({}, real, {
      buildBubblePlan: (input, options) => Object.assign(real.buildBubblePlan(input, options), { connected: false }),
    }),
  };
  const blind = createLoader(stubs)("app_src/labelplus/bubbleShape.js");
  const page = pageOf(doubleArt());
  const point = { x: 700, y: 500 };
  const bubble = findBubble(page, point, {});
  const local = blind.openedBox(page, bubble, point);
  assert.strictEqual(local.whole, false, "two bodies");
  const placed = blind.placeSingle(page, bubble, point, 72);
  assert.strictEqual(placed.xMid, undefined);
  assert.ok(boxMiddle(placed).x > 600, "still the right body");
}

// 4. A plain bubble with two labels: no chambers, sharedBubble (see
// testLpBubbleFinder.js), each text stays where it is
{
  const art = canvas(128);
  art.paint(inEllipse(400, 500, 150, 220), 255);
  const page = pageOf(art);
  const bubble = findBubble(page, { x: 400, y: 400 }, {});
  assert.strictEqual(shape.placeShared(page, bubble, [{ x: 400, y: 400 }, { x: 400, y: 600 }], 72), null);
  // One label there: the symmetric oval's centroid is its middle
  const placed = shape.placeSingle(page, bubble, { x: 400, y: 400 }, 72);
  near(placed.xMid, 400.5, 1, "oval x");
  near(placed.yMid, 500.5, 1, "oval y");
}

// The two host entries (uxp-src/host/labelplus.js planPage): 处理整章 finds
// the bubbles from the LabelPlus labels, Align from the layers' middles; both
// hand _placeLayerInRect TypeR's point
const simulate = async (art, layers, run) => {
  const rgb = new Uint8Array(WIDTH * HEIGHT * 3);
  for (let at = 0; at < WIDTH * HEIGHT; at++) rgb.fill(art.luma[at], at * 3, at * 3 + 3);
  let selected = null;
  const moved = {};
  const internals = {
    play: () => {},
    get: () => ({ name: "text" }),
    modal: async (name, fn) => fn({}),
    suspendHistory: async (context, name, fn) => fn(),
    hasDocument: () => true,
    _liveSelectionBounds: () => null,
    _bubbleDocumentSize: () => ({ width: WIDTH, height: HEIGHT }),
    _bubbleDocumentResolution: () => 72,
    _targetLayerEntries: () => layers.map((layer) => ({ id: layer.id, text: true })),
    _selectLayerById: (id) => { selected = id; },
    _selectLayersById: () => {},
    _currentLayerBox: () => {
      const layer = layers.find((entry) => entry.id === selected);
      const at = moved[selected] || layer.at;
      return { left: at.x - 20, top: at.y - 60, right: at.x + 20, bottom: at.y + 60, xMid: at.x, yMid: at.y };
    },
    _currentDisplayedTextPixels: () => 24,
    _setLayerVisibilityByIds: () => {},
    _rectFrom: (left, top, right, bottom) => ({ left, top, right, bottom, width: right - left, height: bottom - top, xMid: (left + right) / 2, yMid: (top + bottom) / 2 }),
    _placeLayerInRect: (rect) => {
      moved[selected] = { x: rect.xMid, y: rect.yMid };
      return true;
    },
  };
  const doc = { id: 7, layers: [{ kind: "group", name: "框内", layers: layers.map((layer) => ({ id: layer.id, kind: "text", name: "text" })) }] };
  const ps = {
    app: { activeDocument: doc },
    imaging: {
      getPixels: async () => ({ imageData: { components: 3, width: WIDTH, height: HEIGHT, getData: async () => rgb, dispose: () => {} } }),
    },
  };
  const hostModule = createLoader({ photoshop: ps, uxp: {}, "./files": {}, "./photoshop": { _internals: internals } })("uxp-src/host/labelplus.js");
  const outcome = JSON.parse(await run(hostModule.methods));
  return { outcome, moved };
};

(async () => {
  // Align: the egg (one text) and the right chamber of the double (one text)
  {
    const egg = await simulate(eggArt(), [{ id: 1, at: { x: 400, y: 450 } }], (m) => m.lpAlignSelected());
    assert.ok(egg.outcome.ok && egg.outcome.centred === 1, JSON.stringify(egg.outcome));
    const page = pageOf(eggArt());
    const expected = geometry.bodyCentre(shape.outlinePolygon(page, findBubble(page, { x: 400, y: 450 }, { fontPixels: 24 })), false);
    near(egg.moved[1].x, expected.x, 1e-9, "Align x");
    near(egg.moved[1].y, expected.y, 1e-9, "Align y");

    const double = await simulate(doubleArt(), [{ id: 2, at: { x: 700, y: 500 } }], (m) => m.lpAlignSelected());
    assert.ok(double.moved[2].x > 600, "Align keeps the right chamber: " + double.moved[2].x);
  }
  // 处理整章: two labels in a double bubble, the layers piled on the neck;
  // the labels decide the chambers
  {
    const layers = [{ id: 11, at: { x: 485, y: 500 } }, { id: 12, at: { x: 485, y: 500 } }];
    const run = await simulate(doubleArt(), layers, (m) => m.lpProcessPage({
      path: "",
      rules: { 框内: { center: true } },
      labels: [{ layerId: 11, index: 1, x: 0.7, y: 0.5, group: "框内" }, { layerId: 12, index: 2, x: 0.3, y: 0.48, group: "框内" }],
      applyStyle: false,
      center: true,
    }));
    assert.ok(run.outcome.ok && run.outcome.centred === 2, JSON.stringify(run.outcome));
    const page = pageOf(doubleArt());
    const outline = shape.outlinePolygon(page, findBubble(page, { x: 700, y: 500 }, { fontPixels: 24 }));
    near(run.moved[11].x, chamberCentre(outline, [[485, 1]]).x, 1.5, "label 1, right chamber");
    near(run.moved[12].x, chamberCentre(outline, [[485, -1]]).x, 1.5, "label 2, left chamber");
  }
  console.log("TypeR 3.0.5 bubble centre tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
