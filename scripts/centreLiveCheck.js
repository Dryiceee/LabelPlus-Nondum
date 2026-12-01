// Live check of the TypeR 3.0.5 bubble centre (处理整章 and the panel's
// Align) through the development build's channel (uxp-src/host/devChannel.js).
// Needs Photoshop with the "LabelPlus-Nondum DEV" plugin loaded and reloaded
// after the last build (npm run build:uxp:dev, then Reload in UXP Developer
// Tools: the host code is fixed at plugin load). Not part of npm test.
//
//   node scripts/centreLiveCheck.js
//
// Draws an egg-shaped bubble with a tail and a double bubble in a new
// document, runs the plugin's own lpAlignSelected and lpProcessPage, reads
// where Photoshop put each text (the middle of its visible bounds) and
// compares it with the geometry computed here on the pixels Photoshop
// returns. Its documents are closed without saving.
const fs = require("fs");
const path = require("path");
const load = require("./helpers/loadAppModule")();
const { toLuma, createPage, findBubble } = load("app_src/labelplus/bubbleFinder.js");
const shape = load("app_src/labelplus/bubbleShape.js");

const DIR = process.platform === "win32" ? "C:/private/tmp/typer-uxp-dev" : "/private/tmp/typer-uxp-dev";
let counter = 0;
function run(body, timeoutMs = 90000) {
  const id = "lc" + Date.now() + "_" + ++counter;
  const result = path.join(DIR, "result-" + id + ".txt");
  const tmp = path.join(DIR, "cmd.tmp");
  fs.writeFileSync(tmp, id + " host\n" + PRELUDE + body);
  fs.renameSync(tmp, path.join(DIR, "cmd.js"));
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const poll = () => {
      if (fs.existsSync(result)) {
        const text = fs.readFileSync(result, "utf8");
        fs.unlinkSync(result);
        if (text.startsWith("ERR ")) reject(new Error(text.slice(4)));
        else resolve(JSON.parse(text));
        return;
      }
      if (Date.now() - started > timeoutMs) return reject(new Error("no answer"));
      setTimeout(poll, 100);
    };
    poll();
  });
}

const W = 1200;
const H = 700;
const PRELUDE = `
const ps = require("photoshop");
const { batchPlay } = ps.action;
const T = globalThis.__typer;
const H = T.photoshop._internals;
const modal = (fn) => ps.core.executeAsModal(fn, { commandName: "Centre check" });
const play = (d) => batchPlay([d], { synchronousExecution: true })[0];
const px = (v) => ({ _unit: "pixelsUnit", _value: v });
const SEL = { _ref: "channel", _property: "selection" };
const fillWith = (v) => play({ _obj: "fill", using: { _enum: "fillContents", _value: "color" }, color: { _obj: "RGBColor", red: v, grain: v, blue: v }, opacity: { _unit: "percentUnit", _value: 100 }, mode: { _enum: "blendMode", _value: "normal" } });
const shapeFill = (kind, l, t, r, b, v) => { play({ _obj: "set", _target: [SEL], to: { _obj: kind, top: px(t), left: px(l), bottom: px(b), right: px(r) }, antiAlias: false }); fillWith(v); };
const deselect = () => play({ _obj: "set", _target: [SEL], to: { _enum: "ordinal", _value: "none" } });
const boxOf = (id) => { H._selectLayerById(id); const b = H._currentLayerBox(); return b && { left: b.left, top: b.top, right: b.right, bottom: b.bottom, xMid: b.xMid, yMid: b.yMid }; };
const makePage = async () => {
  await ps.app.documents.add({ width: ${W}, height: ${H}, resolution: 72, mode: "RGBColorMode", fill: "white", name: "centre-check" });
  const doc = ps.app.activeDocument;
  fillWith(128);
  // The egg: an oval, a fat bump at its upper left, a thin tail
  shapeFill("ellipse", 150, 150, 450, 550, 255);
  shapeFill("ellipse", 120, 140, 340, 320, 255);
  shapeFill("rectangle", 440, 500, 600, 514, 255);
  // A double bubble: two ovals side by side, the neck near x = 885
  shapeFill("ellipse", 600, 240, 900, 460, 255);
  shapeFill("ellipse", 870, 240, 1170, 460, 255);
  deselect();
  return doc;
};
const addText = async (doc, x, y) => {
  const layer = await doc.createTextLayer({ contents: "ABCD", fontSize: 30, position: { x, y } });
  return layer.id;
};
const pixels = async (doc) => {
  const got = await ps.imaging.getPixels({ documentID: doc.id, sourceBounds: { left: 0, top: 0, right: ${W}, bottom: ${H} }, componentSize: 8, colorSpace: "RGB" });
  const bytes = new Uint8Array(await got.imageData.getData({ chunky: true }));
  const out = { components: got.imageData.components, width: got.imageData.width, height: got.imageData.height };
  let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  out.base64 = btoa(s);
  got.imageData.dispose();
  return out;
};
`;

const expectFor = (page, point) => {
  const bubble = findBubble(page, point, { fontPixels: 30 });
  if (!bubble) return null;
  const local = shape.openedBox(page, bubble, point);
  const placed = shape.placeSingle(page, bubble, point, 72);
  const mid = (b) => ({ x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 });
  return {
    old: mid(local),
    typer: isFinite(placed.xMid) ? { x: placed.xMid, y: placed.yMid } : null,
    bubble,
  };
};
const r = (p) => p && { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// Photoshop moves a layer by whole pixels
const TOLERANCE = 1.5;
const failures = [];
const verdict = (name, actual, typer, old) => {
  if (!typer) return failures.push(name + ": no TypeR point in the geometry");
  if (dist(actual, typer) <= TOLERANCE) return;
  const stale = old && dist(actual, old) <= TOLERANCE ? " (the old landing: reload the DEV plugin in UXP Developer Tools)" : "";
  failures.push(name + ": " + dist(actual, typer).toFixed(2) + " px off the TypeR point" + stale);
};

(async () => {
  // 1) The panel's Align: one text in the egg, one in the right chamber
  const align = await run(`
    let doc, ids, before, after, outcome, page;
    await modal(async () => {
      doc = await makePage();
      ids = [await addText(doc, 290, 360), await addText(doc, 1040, 360)];
    });
    await modal(async () => {
      page = await pixels(doc);
      before = ids.map(boxOf);
      H._selectLayersById(ids);
    });
    outcome = JSON.parse(await T.methods.lpAlignSelected());
    await modal(async () => { after = ids.map(boxOf); });
    await modal(async () => { await doc.closeWithoutSaving(); });
    return { outcome, before, after, page: Object.assign({}, page, { base64: undefined }), base64: page.base64 };
  `);
  const bytes = Buffer.from(align.base64, "base64");
  const page = createPage(toLuma(new Uint8Array(bytes), align.page.components, align.page.width, align.page.height), align.page.width, align.page.height);
  console.log("Align outcome", JSON.stringify(align.outcome));
  ["egg", "right chamber"].forEach((name, i) => {
    const before = align.before[i];
    const after = align.after[i];
    const point = { x: before.xMid, y: before.yMid };
    const e = expectFor(page, point);
    const actual = { x: after.xMid, y: after.yMid };
    console.log(name, "text before", r(point), "PS after", r(actual), "| geometry: old landing", r(e.old), "TypeR", r(e.typer),
      "| off TypeR", e.typer ? dist(actual, e.typer).toFixed(2) : "-", "off old", dist(actual, e.old).toFixed(2));
    verdict("Align, " + name, actual, e.typer, e.old);
  });

  // 2) 处理整章 on the active document: two texts piled on the neck, the
  // LabelPlus labels in each chamber
  const proc = await run(`
    let doc, ids, after, outcome;
    await modal(async () => {
      doc = await makePage();
      ids = [await addText(doc, 870, 360), await addText(doc, 870, 360)];
    });
    outcome = JSON.parse(await T.methods.lpProcessPage({
      path: "",
      rules: { "": { center: true } },
      labels: [
        { layerId: ids[0], index: 1, x: 1040 / ${W}, y: 350 / ${H}, group: "" },
        { layerId: ids[1], index: 2, x: 730 / ${W}, y: 350 / ${H}, group: "" },
      ],
      applyStyle: false,
      center: true,
    }));
    await modal(async () => { after = ids.map(boxOf); });
    await modal(async () => { await doc.closeWithoutSaving(); });
    return { outcome, after };
  `);
  console.log("Process outcome", JSON.stringify({ ok: proc.outcome.ok, centred: proc.outcome.centred, issues: proc.outcome.issues, trace: proc.outcome.trace }));
  const labels = [{ x: 1040, y: 350 }, { x: 730, y: 350 }];
  const bubble = findBubble(page, labels[0], { fontPixels: 30 });
  const boxes = shape.placeShared(page, bubble, labels, 72);
  ["label 1 (right)", "label 2 (left)"].forEach((name, i) => {
    const actual = { x: proc.after[i].xMid, y: proc.after[i].yMid };
    const expected = boxes && { x: boxes[i].xMid, y: boxes[i].yMid };
    const oldMid = boxes && { x: (boxes[i].left + boxes[i].right) / 2, y: (boxes[i].top + boxes[i].bottom) / 2 };
    console.log(name, "PS after", r(actual), "| geometry: TypeR", r(expected), "chamber box middle", r(oldMid),
      "| off TypeR", expected ? dist(actual, expected).toFixed(2) : "-");
    verdict("处理整章, " + name, actual, expected, null);
  });
  if (failures.length) {
    console.error("FAILED\n  " + failures.join("\n  "));
    process.exit(1);
  }
  console.log("TypeR centre live check passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
