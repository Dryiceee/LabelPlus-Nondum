// Applying a style or pasting must never lose text: Photoshop deletes the
// characters a box has no room for when the box becomes point text, and hides
// them in a box that stays one.
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "../uxp-src/host/photoshop.js");
const value = (v) => (v && typeof v === "object" && "_value" in v ? v._value : v);

// One horizontal text layer in a 72 dpi document. A character takes
// size + tracking / 1000 em, a line takes one size.
function photoshopWith(layer) {
  const sim = { layer, selection: null, conversions: 0 };
  const layout = () => {
    const { text, size, tracking, box } = sim.layer;
    const step = size * (1 + tracking / 1000);
    const perLine = box ? Math.max(1, Math.floor(box.right / step + 1e-6)) : Infinity;
    const lines = [];
    text.split("\r").forEach((paragraph) => {
      for (let i = 0; i === 0 || i < paragraph.length; i += perLine) lines.push(paragraph.slice(i, i + perLine));
    });
    const shown = box ? lines.slice(0, Math.floor(box.bottom / size + 1e-6)) : lines;
    return { lines, shown, width: Math.max(0, ...shown.map((line) => line.length * step)), height: shown.length * size };
  };
  sim.layout = layout;
  const textKey = () => {
    const { text, size, tracking, box } = sim.layer;
    const points = (v) => ({ _unit: "pointsUnit", _value: v });
    return {
      textKey: text,
      orientation: { _enum: "orientation", _value: "horizontal" },
      antiAlias: { _enum: "antiAliasType", _value: "antiAliasSmooth" },
      textShape: [Object.assign(
        { _obj: "textShape", char: { _enum: "char", _value: box ? "box" : "paint" } },
        box ? { bounds: { _obj: "rectangle", top: 0, left: 0, right: box.right, bottom: box.bottom } } : {}
      )],
      textStyleRange: [{ _obj: "textStyleRange", from: 0, to: text.length, textStyle: { _obj: "textStyle", size: points(size), tracking } }],
      paragraphStyleRange: [{ _obj: "paragraphStyleRange", from: 0, to: text.length, paragraphStyle: { _obj: "paragraphStyle" } }],
    };
  };
  const write = (to) => {
    if (to.textKey !== undefined) sim.layer.text = to.textKey;
    const style = to.textStyleRange && to.textStyleRange[0].textStyle;
    if (style && style.size !== undefined) sim.layer.size = value(style.size);
    if (style && style.tracking !== undefined) sim.layer.tracking = style.tracking;
    const shape = to.textShape && to.textShape[0];
    if (shape && shape.bounds) sim.layer.box = { right: value(shape.bounds.right), bottom: value(shape.bounds.bottom) };
  };
  const rectangle = (b) => ({ _obj: "rectangle", top: b.top, left: b.left, bottom: b.bottom, right: b.right });
  const run = (d) => {
    const target = (d._target && d._target[0]) || {};
    if (d._obj === "get") {
      const { width, height } = layout();
      const answers = {
        textKey: textKey(),
        layerID: 1,
        targetLayersIDs: [{ _ref: "layer", _id: 1 }],
        resolution: 72,
        width: 2000,
        height: 2000,
        selection: sim.selection && rectangle(sim.selection),
      };
      const box = rectangle({ top: sim.layer.y, left: sim.layer.x, bottom: sim.layer.y + height, right: sim.layer.x + width });
      return Object.assign(answers, { bounds: box, boundsNoEffects: box, boundsNoMask: box });
    }
    if (d._obj === "make" && target._ref === "textLayer") {
      sim.layer = { text: "", size: 10, tracking: 0, box: null, x: 0, y: 0 };
      write(d.using);
    } else if (d._obj === "set" && target._property === "textType") {
      sim.conversions++;
      const { lines, shown, width, height } = layout();
      if (d.to._value === "box") sim.layer.box = { right: width, bottom: height };
      else {
        if (sim.layer.box) sim.layer.text = (shown.length < lines.length ? shown.concat("") : lines).join("\r");
        sim.layer.box = null;
      }
    } else if (d._obj === "set" && d.to && (d.to.textKey !== undefined || d.to.textStyleRange || d.to.textShape)) {
      write(d.to);
    } else if (d._obj === "move" && d.to && d.to.horizontal) {
      sim.layer.x += value(d.to.horizontal);
      sim.layer.y += value(d.to.vertical);
    }
    return {};
  };
  const stubs = {
    photoshop: {
      action: { batchPlay: (descriptors) => descriptors.map(run) },
      app: { documents: { length: 1 }, activeDocument: { id: 7, layers: [], historyStates: [] } },
      core: {},
      constants: { LayerKind: {} },
    },
    uxp: { storage: { localFileSystem: {} } },
  };
  const module = { exports: {} };
  const localRequire = (name) => stubs[name] || require(path.resolve(path.dirname(FILE), name));
  const source = fs.readFileSync(FILE, "utf8") + "\nmodule.exports._create = _createAndSetLayerText;";
  new Function("require", "module", "exports", source)(localRequire, module, module.exports);
  sim.host = module.exports;
  return sim;
}

const styleOf = (host, textStyle, textType) => {
  const textProps = host._internals._getHostDefaultStyle();
  textProps.typeUnit = "pointsUnit";
  Object.assign(textProps.layerText.textStyleRange[0].textStyle, textStyle);
  return { textProps, textType };
};
const apply = (layer, textStyle, textType) => {
  const sim = photoshopWith(Object.assign({ size: 24, tracking: 0, box: null, x: 100, y: 100 }, layer));
  const before = sim.layout();
  const centre = [sim.layer.x + before.width / 2, sim.layer.y + before.height / 2];
  const result = sim.host._internals._setActiveLayerText({ text: "", style: styleOf(sim.host, textStyle, textType), direction: "" });
  assert.strictEqual(result, "");
  const after = sim.layout();
  assert.deepStrictEqual([sim.layer.x + after.width / 2, sim.layer.y + after.height / 2].map(Math.round), centre.map(Math.round), "the text keeps its centre");
  return sim;
};
const flat = (sim) => sim.layer.text.replace(/\r/g, "");
const TEXT = "测试测试测试";

// The reported bug: a style with tracking cut point text to its first characters
[{ size: 24, tracking: 200 }, { size: 24, tracking: 500 }, { size: 48, tracking: 100 }, { size: 12 }].forEach((style) => {
  const sim = apply({ text: TEXT }, style);
  assert.strictEqual(sim.layer.text, TEXT, "point text is complete with " + JSON.stringify(style));
  assert.strictEqual(sim.layer.box, null, "point text stays point text");
  assert.strictEqual(sim.conversions, 0, "and never goes through a box");
  assert.strictEqual(sim.layer.size, style.size);
});
assert.strictEqual(apply({ text: "测试\r测试测试" }, { size: 24, tracking: 300 }).layer.text, "测试\r测试测试", "line breaks are kept");

// Point text to paragraph text: every character shows, on the same lines
const toBox = apply({ text: TEXT }, { size: 24, tracking: 200 }, "paragraph");
assert.ok(toBox.layer.box);
assert.deepStrictEqual(toBox.layout().shown, [TEXT]);

// Paragraph text to point text, and paragraph text that stays one
const toPoint = apply({ text: TEXT, box: { right: 80, bottom: 50 } }, { size: 40 }, "point");
assert.strictEqual(flat(toPoint), TEXT, "nothing is deleted with the box");
assert.strictEqual(toPoint.layer.box, null);
const kept = apply({ text: TEXT, box: { right: 80, bottom: 50 } }, { size: 40 });
assert.strictEqual(kept.layer.box.right, 80, "the line length stays");
assert.strictEqual(kept.layout().shown.join(""), TEXT, "no line is hidden");

// Pasting into a box too small for the text: every line is there to be fitted
const pasted = photoshopWith({ text: "", size: 10, tracking: 0, box: null, x: 0, y: 0 });
pasted.host._create({ text: TEXT, style: styleOf(pasted.host, { size: 24 }), direction: "" }, 50, 30);
assert.strictEqual(pasted.layout().shown.join(""), TEXT);
assert.strictEqual(pasted.layer.box.right, 50, "the selection still sets the line length");

console.log("UXP text overflow tests passed");
