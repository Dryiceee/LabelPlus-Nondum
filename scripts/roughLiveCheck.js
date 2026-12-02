// Live check of the rough edges (毛边) window, through the development build's
// channel (uxp-src/host/devChannel.js). Needs Photoshop with the
// "LabelPlus-Nondum DEV" plugin loaded (npm run build:uxp:dev, then UXP
// Developer Tools) and its panel open once. Not part of npm test.
//
//   node scripts/roughLiveCheck.js
//
// Works on documents it creates itself (closed at the end, without saving),
// and on a PSD it saves in the channel folder.
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const DIR = process.platform === "win32" ? "C:/private/tmp/typer-uxp-dev" : "/private/tmp/typer-uxp-dev";
const DIR_URL = process.platform === "win32" ? "file:/C:/private/tmp/typer-uxp-dev" : "file:/private/tmp/typer-uxp-dev";
let counter = 0;

// A step works on the active document: `anywhere` steps aside, it must be
// this check's own (other documents may be open, with work in them)
function run(body, timeoutMs = 120000, anywhere = false) {
  const id = "rough" + Date.now() + "_" + ++counter;
  const result = path.join(DIR, "result-" + id + ".txt");
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, "cmd.js"), id + " host\n" + PRELUDE + (anywhere ? "" : OWN) + body);
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const poll = () => {
      const text = fs.existsSync(result) ? fs.readFileSync(result, "utf8") : "";
      if (text) {
        fs.unlinkSync(result);
        if (text.startsWith("ERR ")) reject(new Error(text.slice(4)));
        else resolve(JSON.parse(text));
        return;
      }
      if (Date.now() - started > timeoutMs) return reject(new Error("no answer from Photoshop: is the DEV plugin loaded?"));
      setTimeout(poll, 100);
    };
    poll();
  });
}

// Shared helpers, evaluated before each step inside the plugin host
const PRELUDE = `
const ps = require("photoshop");
const { batchPlay } = ps.action;
const T = globalThis.__typer;
const R = globalThis.__roughHost || T.rough;
const rough = R._internals;
const sfx = T.sfx._internals;
const modal = (fn) => ps.core.executeAsModal(fn, { commandName: "Rough check" });
const play = (d) => { const r = batchPlay([Object.assign({ _options: { dialogOptions: "silent" } }, d)], { synchronousExecution: true })[0]; if (r && r._obj === "error") throw new Error(d._obj + ": " + r.message); return r; };
const doc = () => ps.app.activeDocument;
const historyCount = () => doc().historyStates.length;
const layerList = () => { const out = []; const walk = (ls, parent) => ls.forEach((l) => { out.push({ id: l.id, name: l.name, kind: l.kind, visible: l.visible, parent }); if (l.layers) walk(l.layers, l.name); }); walk(doc().layers, ""); return out; };
const byName = (name) => { const l = layerList().find((x) => x.name === name); if (!l) throw new Error("no layer " + name); return l.id; };
const box = (id) => { const b = play({ _obj: "get", _target: [{ _property: "boundsNoEffects" }, { _ref: "layer", _id: id }] }).boundsNoEffects; return [b.left._value, b.top._value, b.right._value, b.bottom._value]; };
const pick = (ids) => { play({ _obj: "select", _target: [{ _ref: "layer", _id: ids[0] }], makeVisible: false }); ids.slice(1).forEach((id) => play({ _obj: "select", _target: [{ _ref: "layer", _id: id }], selectionModifier: { _enum: "selectionModifierType", _value: "addToSelection" }, makeVisible: false })); };
const selectIds = (ids) => modal(async () => pick(ids));
const selectedIds = () => (play({ _obj: "get", _target: [{ _property: "targetLayersIDs" }, { _ref: "document", _enum: "ordinal", _value: "targetEnum" }] }).targetLayersIDs || []).map((r) => r._id).sort((a, b) => a - b);
const snapshot = () => JSON.stringify({ history: historyCount(), state: doc().activeHistoryState.name, layers: layerList(), selected: selectedIds(), docs: ps.app.documents.length });
const font = () => { for (const name of ["SourceHanSansSC-Heavy", "NotoSansSC-Black", "MicrosoftYaHei-Bold", "SimHei", "MicrosoftYaHei", "PingFangSC-Semibold"]) { const f = ps.app.fonts.find((x) => x.postScriptName === name); if (f) return f.postScriptName; } throw new Error("no Chinese font installed"); };
const newDoc = (name) => ps.app.createDocument({ width: 1400, height: 1000, resolution: 72, fill: "white", mode: "RGBColorMode", name });
const text = async (name, contents, x, y, size) => { const l = await doc().createTextLayer({ contents, fontSize: size, position: { x, y }, fontName: font() }); l.name = name; return l; };
const layerFX = (id) => play({ _obj: "get", _target: [{ _property: "smartObject" }, { _ref: "layer", _id: id }] }).smartObject.filterFX || [];
const fxSummary = (id) => layerFX(id).map((f) => ({ kind: f.filter._obj, enabled: f.enabled, h: f.filter.horizontalScale, v: f.filter.verticalScale, radius: f.filter.radius && f.filter.radius._value, file: f.filter.displaceFile ? JSON.stringify(f.filter.displaceFile).replace(/^.*[\\\\\\/]/, "").replace(/".*$/, "") : null, embedded: f.filter.$EmbF, bytes: f.filter.$DspD ? f.filter.$DspD.byteLength : 0 }));
const pixels = (id, r) => modal(async () => { const p = await ps.imaging.getPixels({ documentID: id, componentSize: 8, colorSpace: "RGB", applyAlpha: true, sourceBounds: { left: r[0], top: r[1], right: r[2], bottom: r[3] } }); const d = await p.imageData.getData({ chunky: true }); p.imageData.dispose(); return d; });
const differ = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (cond, ms, what) => { const t = Date.now(); while (!(await cond())) { if (Date.now() - t > ms) throw new Error("timed out waiting for " + what); await sleep(100); } };
const editContents = async (id, fn) => modal(async () => {
  const parent = doc().id;
  pick([id]);
  play({ _obj: "placedLayerEditContents" });
  const inner = doc();
  if (inner.id === parent) throw new Error("the contents did not open");
  const result = await fn(inner);
  await inner.save();
  await inner.close();
  return result;
});
// The real window (development builds answer "dev" messages, see uxp-src/rough/entry.jsx)
const openWindow = async () => {
  globalThis.__roughEditor = null;
  globalThis.__roughAnswer = null;
  globalThis.__roughRun = R.methods.roughOpen().then((raw) => (globalThis.__roughAnswer = JSON.parse(raw)));
  await waitFor(() => globalThis.__roughAnswer || (globalThis.__roughEditor && globalThis.__roughEditor.log.indexOf("ready") >= 0), 60000, "the window");
  if (globalThis.__roughAnswer) throw new Error("no window: " + JSON.stringify(globalThis.__roughAnswer));
};
const devCall = async (op, ...args) => {
  const e = globalThis.__roughEditor;
  for (let attempt = 0; attempt < 50; attempt++) {
    const n = e.log.length;
    e.post({ type: "dev", op, args });
    const t = Date.now();
    let hit = null;
    while (!hit && Date.now() - t < 5000) { hit = e.log.slice(n).find((x) => x && typeof x === "object" && x.op === op); if (!hit) await sleep(40); }
    if (hit && !(hit.result && hit.result.error)) return hit.result;
    await sleep(200);
  }
  throw new Error("the window did not answer " + op);
};
// The window closes on these: no answer to wait for
const fire = (op) => globalThis.__roughEditor.post({ type: "dev", op, args: [] });
const upToDate = () => waitFor(async () => (await devCall("state")).upToDate, 60000, "the preview");
const AREA = [150, 180, 1250, 950];
`;

const OWN = `if (!ps.app.activeDocument || !/^rough[ -]check/i.test(ps.app.activeDocument.name)) throw new Error("the active document is not this check's own");
`;
const log = (...args) => console.log("  ", ...args);
const same = (value, what) => assert.ok(value, what);

async function main() {
  console.log("Photoshop:", await run(`return { ps: require("uxp").host.version, reloaded: !!T.rough };`, 8000, true));
  const active = await run(`return ps.app.documents.length ? doc().id : null;`, 8000, true);
  await run(`await modal(async () => { for (const d of [...ps.app.documents]) if (/^rough[ -]check/i.test(d.name)) await d.closeWithoutSaving(); }); return 1;`, 120000, true);

  /* 1. Three layers: a short word, a sentence, a white outline in a group */
  const setup = await run(`
    await modal(async () => {
      await newDoc("Rough check");
      await text("short", "短词", 200, 300, 80);
      await text("long", "这是一句比较长的台词", 200, 500, 80);
      const stroke = await text("stroke", "白描边", 300, 760, 120);
      const under = await doc().createPixelLayer({ name: "paper" });
      pick([under.id]);
      play({ _obj: "fill", using: { _enum: "fillContents", _value: "gray" }, opacity: { _unit: "percentUnit", _value: 100 }, mode: { _enum: "blendMode", _value: "normal" } });
      play({ _obj: "move", _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }], to: { _ref: "layer", _index: 1 }, adjustment: false });
      const group = await doc().createLayerGroup({ name: "group" });
      await stroke.move(group, ps.constants.ElementPlacement.PLACEINSIDE);
      pick([stroke.id]);
      play({ _obj: "set", _target: [{ _ref: "property", _property: "layerEffects" }, { _ref: "layer", _enum: "ordinal", _value: "targetEnum" }], to: { _obj: "layerEffects", scale: { _unit: "percentUnit", _value: 100 }, frameFX: { _obj: "frameFX", enabled: true, style: { _enum: "frameStyle", _value: "outsetFrame" }, paintType: { _enum: "frameFill", _value: "solidColor" }, mode: { _enum: "blendMode", _value: "normal" }, opacity: { _unit: "percentUnit", _value: 100 }, size: { _unit: "pixelsUnit", _value: 8 }, color: { _obj: "RGBColor", red: 255, grain: 255, blue: 255 } } } });
    });
    return layerList();
  `, 120000, true);
  const names = (list) => list.map((l) => l.parent + "/" + l.name);

  /* 2. Session and cancel: nothing changes, unfit layers are left out */
  const cancel = await run(`
    await selectIds([byName("long"), byName("short"), byName("stroke"), byName("paper")]);
    const before = snapshot();
    await openWindow();
    await upToDate();
    const state = await devCall("state");
    await devCall("set", { period: 14, scale: 1.1 });
    await upToDate();
    await devCall("source", "original");
    await upToDate();
    const original = await devCall("state");
    fire("cancel");
    const answer = await globalThis.__roughRun;
    return { answer, same: before === snapshot(), count: state.count, notices: state.notices, first: state.pictures, after: original.pictures };
  `);
  assert.deepStrictEqual(cancel.answer, { ok: true, code: "cancel" });
  assert.strictEqual(cancel.count, 3, "three layers, the pixel layer left out");
  assert.ok(cancel.notices.some((n) => n.key === "roughLayerSkipped" && n.layer === "paper"));
  assert.deepStrictEqual(cancel.after.map((p) => p.source).sort(), ["effect", "original"]);
  same(cancel.same, "cancel: layers, selection, history and documents as they were");
  log("window: skipped layer, original / effect, cancel ok");

  /* 3. Failures on the way: rolled back */
  const rolled = await run(`
    await selectIds([byName("long"), byName("short"), byName("stroke")]);
    const before = snapshot();
    const out = {};
    for (const at of ["afterWrap", "afterFilter", "betweenLayers"]) {
      const s = await modal(async () => rough.startSession());
      globalThis.__roughFailAt = at;
      let error = null;
      try { await rough.applySession(s, s.params, {}); } catch (e) { error = String(e.message || e); }
      globalThis.__roughFailAt = null;
      await rough.dispose(s);
      out[at] = { error, same: before === snapshot() };
    }
    return out;
  `);
  Object.keys(rolled).forEach((at) => { assert.ok(/test failure/.test(rolled[at].error), at); same(rolled[at].same, "rolled back: " + at); });
  log("rollback ok");

  /* 4. The window: fast changes, then Apply at once; the last values count,
     and the result is the last preview */
  const applied = await run(`
    await selectIds([byName("long"), byName("short"), byName("stroke")]);
    const before = historyCount();
    const main = doc().id;
    const docs = ps.app.documents.length;
    const plain = await pixels(main, AREA);
    await openWindow();
    await upToDate();
    await devCall("actual");
    await upToDate();
    for (const period of [4, 30, 11, 25, 9]) await devCall("set", { period, scale: period / 10, octaves: 5 });
    await devCall("set", { kind: "fractal", period: 12, scale: 0.8, octaves: 4 });
    fire("apply");
    await waitFor(() => globalThis.__roughAnswer, 60000, "Apply");
    const answer = globalThis.__roughAnswer;
    const ids = answer.layerIds;
    const result = await pixels(main, AREA);
    const history = historyCount() - before;
    return { answer, history, docs: ps.app.documents.length - docs, layers: layerList(), selected: selectedIds(), filters: ids.map(fxSummary), stored: ids.map((id) => rough.readStored(id)), changed: differ(plain, result) };
  `, 180000);
  assert.strictEqual(applied.answer.code, "applied");
  assert.strictEqual(applied.history, 1, "one history state");
  assert.strictEqual(applied.docs, 0, "the preview document is gone");
  assert.deepStrictEqual(names(applied.layers), names(setup), "same stack, groups and names");
  const ids = applied.answer.layerIds;
  assert.strictEqual(new Set(ids).size, 3, "three smart objects");
  assert.deepStrictEqual(applied.selected, ids.slice().sort((a, b) => a - b), "the results are selected");
  applied.filters.forEach((list) => {
    assert.strictEqual(list.length, 1);
    assert.strictEqual(list[0].kind, "displace");
    assert.ok(list[0].embedded === true && list[0].bytes > 10, "the map is embedded");
  });
  applied.stored.forEach((stored, i) => {
    assert.deepStrictEqual(stored.params, { kind: "fractal", period: 12, scale: 0.8, octaves: 4 }, "the last values shown");
    assert.deepStrictEqual(stored.reference, applied.stored[0].reference);
    assert.deepStrictEqual(stored.plan, applied.stored[0].plan, "same strength for all");
    assert.strictEqual(stored.map, applied.filters[i][0].file);
  });
  assert.ok(applied.changed > 1000);
  log("window apply ok", JSON.stringify(applied.filters[0][0]));

  /* 5. One undo for all; the preview equals the result pixel for pixel */
  const exact = await run(`
    const main = doc();
    const result = await pixels(main.id, AREA);
    await modal(async () => play({ _obj: "select", _target: [{ _ref: "historyState", _enum: "ordinal", _value: "previous" }] }));
    const undone = layerList().map((l) => l.kind);
    await selectIds([byName("long"), byName("short"), byName("stroke")]);
    const s = await modal(async () => rough.startSession());
    await rough.view(s, { source: "effect", rect: { left: 0, top: 0, right: 10, bottom: 10 }, params: { kind: "fractal", period: 12, scale: 0.8, octaves: 4 }, choices: {} });
    const preview = await pixels(s.temp.id, AREA);
    await rough.applySession(s, { kind: "fractal", period: 12, scale: 0.8, octaves: 4 }, {});
    const again = await pixels(main.id, AREA);
    await rough.dispose(s);
    return { undone, previewVsResult: differ(preview, again), againVsFirst: differ(result, again) };
  `, 180000);
  assert.deepStrictEqual(exact.undone.filter((k) => k === "text").length, 3, "one undo brings all three text layers back");
  assert.strictEqual(exact.previewVsResult, 0, "the preview is the result");
  assert.strictEqual(exact.againVsFirst, 0, "the same settings give the same picture");
  log("one undo, preview = result ok");

  /* 6. Opened again: settings read back, only our filter updated, others kept */
  const again = await run(`
    const id = byName("long");
    await modal(async () => {
      pick([id]);
      play({ _obj: "gaussianBlur", radius: { _unit: "pixelsUnit", _value: 0.4 } });
      // A Displace filter of the user's own, with another map
      const entry = await require("uxp").storage.localFileSystem.getEntryWithUrl("${DIR_URL}/rough-own.psd");
      play({ _obj: "displace", horizontalScale: 3, verticalScale: 2, displacementMap: { _enum: "displacementMap", _value: "tile" }, undefinedArea: { _enum: "undefinedArea", _value: "repeatEdgePixels" }, displaceFile: { _path: require("uxp").storage.localFileSystem.createSessionToken(entry), _kind: "local" } });
      play({ _obj: "hide", _target: [{ _ref: "filterFX", _index: 2 }, { _ref: "layer", _enum: "ordinal", _value: "targetEnum" }] });
    });
    const before = fxSummary(id);
    const count = historyCount();
    await openWindow();
    await upToDate();
    const state = await devCall("state");
    await devCall("set", { scale: 0.4 });
    fire("apply");
    await waitFor(() => globalThis.__roughAnswer, 60000, "Apply");
    return { before, state, after: fxSummary(id), same: globalThis.__roughAnswer.layerIds[0] === id, history: historyCount() - count, stored: rough.readStored(id), others: [byName("short"), byName("stroke")].map((x) => rough.readStored(x).params.scale) };
  `, 120000);
  assert.deepStrictEqual(again.state.params, { kind: "fractal", period: 12, scale: 0.8, octaves: 4 }, "settings read back");
  assert.deepStrictEqual(again.after.map((f) => f.kind), ["displace", "gaussianBlur", "displace"], "same filters, same order");
  assert.deepStrictEqual(again.after.slice(1), again.before.slice(1), "the other filters are untouched");
  assert.strictEqual(again.after[1].enabled, false);
  assert.strictEqual(again.stored.params.scale, 0.4);
  assert.strictEqual(again.after[0].file, again.stored.map);
  assert.deepStrictEqual(again.others, [0.8, 0.8], "the other layers keep theirs");
  assert.ok(again.same && again.history === 1);
  assert.deepStrictEqual(again.stored.reference, applied.stored[0].reference, "measured on the stored reference");
  log("updated in place, other filters kept");

  /* 7. Strength changed natively; mixed settings */
  const native = await run(`
    const id = byName("long");
    const stored = rough.readStored(id);
    await modal(async () => {
      pick([id]);
      const filter = layerFX(id)[0].filter;
      let binary = "";
      new Uint8Array(filter.$DspD).forEach((v) => { binary += String.fromCharCode(v); });
      play({ _obj: "set", _target: [{ _ref: "filterFX", _index: 1 }, { _ref: "layer", _enum: "ordinal", _value: "targetEnum" }], filterFX: { _obj: "filterFX", filter: {
        _obj: "displace", horizontalScale: stored.plan.scaleX * 3, verticalScale: stored.plan.scaleY * 3, displacementMap: filter.displacementMap, undefinedArea: filter.undefinedArea,
        displaceFile: { _path: filter.displaceFile._path, _kind: "local" }, $EmbF: true, $DspD: { _rawData: "base64", _data: btoa(binary) } } } });
    });
    await selectIds([id, byName("short")]);
    const s = await modal(async () => rough.startSession());
    await rough.dispose(s);
    return { active: s.activeId === id, scale: s.targets.find((t) => t.id === id).params.scale, notices: s.notices, fx: fxSummary(id)[0] };
  `);
  assert.ok(Math.abs(native.scale - 1.2) < 1e-9, "three times the strength in Photoshop: " + native.scale);
  assert.ok(native.notices.some((n) => n.key === "roughMixed"), "mixed settings are announced");
  log("native strength read back, mixed settings announced");

  /* 8. Text inside edited: renders again, stays in place, not clipped */
  const edited = await run(`
    const id = byName("short");
    const before = { box: box(id), fx: fxSummary(id), others: await pixels(doc().id, [150, 400, 1250, 950]) };
    const kind = await editContents(id, async (inner) => {
      const layer = inner.activeLayers[0];
      layer.textItem.contents = "短词变长";
      return { kind: layer.kind, name: layer.name };
    });
    return { kind, before: before.box, after: box(id), fx: JSON.stringify(before.fx) === JSON.stringify(fxSummary(id)), others: differ(before.others, await pixels(doc().id, [150, 400, 1250, 950])) };
  `);
  assert.strictEqual(edited.kind.kind, "text", "a live text layer inside");
  assert.ok(Math.abs(edited.after[0] - edited.before[0]) <= 4, "the text starts where it did: " + JSON.stringify(edited));
  assert.ok(edited.after[2] - edited.after[0] > (edited.before[2] - edited.before[0]) * 1.8, "the longer text is all there");
  assert.ok(edited.fx && edited.others === 0, "filter kept, other layers unchanged");
  log("text edited inside ok");

  /* 9. SFX shapes, this version's and with the data in the document's XMP */
  const shapes = await run(`
    await modal(async () => {
      await text("sfx-a", "轰隆", 800, 300, 90);
      await text("sfx-b", "咔嚓", 800, 900, 90);
    });
    const made = [];
    for (const name of ["sfx-a", "sfx-b"]) {
      await selectIds([byName(name)]);
      const s = await sfx.startSession();
      made.push((await sfx.applySession(s, s.model)).layerId);
    }
    // As older files: no layer metadata, one document property per layer ID
    const text2 = sfx.readPayloadText(made[1]).text;
    await modal(async () => {
      const key = "layer" + made[1];
      play({ _obj: "set", _target: [{ _ref: "property", _property: "metadata" }, { _ref: "layer", _id: made[1] }], to: { _obj: "metadata", layerXMP: "" } });
      const esc = text2.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
      const own = '<rdf:Description rdf:about="" xmlns:lpsfx="http://ns.dryiceee.com/labelplus-nondum/sfx/1.0/"><lpsfx:' + key + '>' + esc + '</lpsfx:' + key + '></rdf:Description>';
      const xmp = sfx.readDocumentXmp().replace("</rdf:RDF>", own + "</rdf:RDF>");
      play({ _obj: "set", _target: [{ _ref: "property", _property: "XMPMetadataAsUTF8" }, { _ref: "document", _enum: "ordinal", _value: "targetEnum" }], to: { _obj: "document", XMPMetadataAsUTF8: xmp } });
    });
    const where = made.map((id) => (sfx.readPayloadText(id) || {}).where);
    await selectIds(made);
    const before = { history: historyCount(), boxes: made.map(box) };
    await openWindow();
    await upToDate();
    const state = await devCall("state");
    await devCall("set", { kind: "turbulence", period: 8, scale: 1, octaves: 6 });
    fire("apply");
    await waitFor(() => globalThis.__roughAnswer, 60000, "Apply");
    const map = globalThis.__roughAnswer.map;
    const inner = [];
    for (const entry of map) {
      inner.push(await editContents(entry.layerId, async (contents) => {
        const id = contents.activeLayers[0].id;
        const stored = sfx.readPayloadText(id);
        return { where: stored && stored.where, text: stored && JSON.parse(stored.text).model.text, same: stored ? stored.text === text2 : false };
      }));
    }
    return { where, made, map, count: state.count, history: historyCount() - before.history, inner, leftover: sfx.readDocumentXmp().indexOf("layer" + made[1]) >= 0 };
  `, 240000);
  assert.deepStrictEqual(shapes.where, ["layer", "document"], "one new, one older SFX layer");
  assert.strictEqual(shapes.count, 2);
  shapes.inner.forEach((entry) => assert.ok(entry.where === "layer" && entry.text, "SFX data inside: " + JSON.stringify(entry)));
  assert.deepStrictEqual(shapes.inner.map((e) => e.text).sort(), ["咔嚓", "轰隆"].sort());
  assert.strictEqual(shapes.leftover, false, "the older entry went along");
  log("SFX data inside the smart objects", JSON.stringify(shapes.inner.map((e) => e.where)));

  /* 10. SFX edited inside its smart object, saved back */
  const bent = await run(`
    const id = ${JSON.stringify(shapes.map.map((m) => m.layerId))}[0];
    const before = { box: box(id), fx: JSON.stringify(fxSummary(id)), picture: await pixels(doc().id, AREA) };
    const parent = doc().id;
    await modal(async () => { pick([id]); play({ _obj: "placedLayerEditContents" }); });
    const contents = doc();
    const s = await sfx.startSession();
    const model = Object.assign({}, s.model, { tracking: (Number(s.model.tracking) || 0) + 0.3, rotation: 20 });
    await sfx.applySession(s, model);
    await modal(async () => { await contents.save(); await contents.close(); });
    return { mode: s.mode, parent: doc().id === parent, kept: before.fx === JSON.stringify(fxSummary(id)), before: before.box, after: box(id), changed: differ(before.picture, await pixels(doc().id, AREA)), stored: !!rough.readStored(id) };
  `, 180000);
  assert.strictEqual(bent.mode, "update", "the SFX editor reads the shape inside");
  assert.ok(bent.parent && bent.kept && bent.stored, "outer filter and settings kept");
  assert.ok(bent.changed > 500, "and the page shows the new SFX");
  const mid = (b) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  assert.ok(Math.abs(mid(bent.after)[0] - mid(bent.before)[0]) < 30 && Math.abs(mid(bent.after)[1] - mid(bent.before)[1]) < 30, "in its place " + JSON.stringify([bent.before, bent.after]));
  log("SFX edited inside ok", JSON.stringify([bent.before, bent.after]));

  /* 11. Saved, the maps moved away, opened again: renders without them */
  const file = path.join(DIR, "rough-check.psd");
  const saved = await run(`
    const entry = await (await require("uxp").storage.localFileSystem.getEntryWithUrl("${DIR_URL}")).createEntry("rough-check.psd", { overwrite: true });
    await modal(async () => { await doc().saveAs.psd(entry); });
    const picture = await pixels(doc().id, AREA);
    globalThis.__roughPicture = picture;
    const folder = rough.mapFolder();
    await modal(async () => { await doc().closeWithoutSaving(); });
    return { folder };
  `);
  assert.ok(fs.existsSync(file));
  const moved = saved.folder + "-moved";
  fs.rmSync(moved, { recursive: true, force: true });
  fs.renameSync(saved.folder, moved);
  let reopened;
  try {
    reopened = await run(`
      const entry = await require("uxp").storage.localFileSystem.getEntryWithUrl("${DIR_URL}/rough-check.psd");
      await modal(async () => { await ps.app.open(entry); });
      const id = byName("stroke");
      const opened = differ(globalThis.__roughPicture, await pixels(doc().id, AREA));
      const eye = (on) => modal(async () => { pick([id]); play({ _obj: on ? "show" : "hide", _target: [{ _ref: "filterFX", _index: 1 }, { _ref: "layer", _enum: "ordinal", _value: "targetEnum" }] }); });
      await eye(false);
      const off = differ(globalThis.__roughPicture, await pixels(doc().id, AREA));
      await eye(true);
      const on = differ(globalThis.__roughPicture, await pixels(doc().id, AREA));
      // Real rendering: the text inside changes
      await editContents(id, async (inner) => { inner.activeLayers[0].textItem.contents = "新描边"; });
      const changed = differ(globalThis.__roughPicture, await pixels(doc().id, AREA));
      const fx = fxSummary(id);
      // The settings are still there
      await selectIds([id]);
      const s = await modal(async () => rough.startSession());
      await rough.dispose(s);
      return { opened, off, on, changed, fx, params: s.params, reference: s.reference, mode: s.targets[0].match.mode };
    `, 180000, true);
  } finally {
    fs.rmSync(saved.folder, { recursive: true, force: true });
    fs.renameSync(moved, saved.folder);
  }
  assert.strictEqual(reopened.opened, 0, "opens as it was");
  assert.ok(reopened.off > 500, "filter off");
  assert.strictEqual(reopened.on, 0, "filter on again: rendered from the embedded map, identical");
  assert.ok(reopened.changed > 500, "text edited and rendered");
  assert.strictEqual(reopened.fx[0].kind, "displace");
  assert.deepStrictEqual(reopened.params, { kind: "fractal", period: 12, scale: 0.8, octaves: 4 });
  assert.deepStrictEqual(reopened.reference, applied.stored[0].reference);
  assert.strictEqual(reopened.mode, "update");
  log("saved, maps away, reopened: renders from the embedded map");

  /* 12. Photoshop's own shape layers, and fill layers that are none */
  const plain = await run(`
    await modal(async () => {
      const t = await text("plain-shape", "哦哦", 150, 120, 90);
      pick([t.id]);
      await t.textItem.convertToShape();
      doc().activeLayers[0].name = "plain-shape";
      play({ _obj: "make", _target: [{ _ref: "contentLayer" }], using: { _obj: "contentLayer", type: { _obj: "solidColorLayer", color: { _obj: "RGBColor", red: 255, grain: 255, blue: 255 } } } });
      const fill = doc().activeLayers[0];
      fill.name = "plain-fill";
      fill.opacity = 0;
    });
    const shape = byName("plain-shape");
    const kinds = layerList().filter((l) => /^plain-/.test(l.name)).map((l) => l.name + ":" + l.kind);
    await selectIds([shape, byName("plain-fill")]);
    const before = { history: historyCount(), box: box(shape), data: !!sfx.readPayloadText(shape), picture: await pixels(doc().id, [100, 0, 500, 180]) };
    const s = await modal(async () => rough.startSession());
    const [done] = await rough.applySession(s, { kind: "turbulence", period: 8, scale: 1.5, octaves: 6 }, {});
    await rough.dispose(s);
    const inner = await editContents(done.layerId, async (contents) => ({ kind: contents.activeLayers[0].kind, mask: !!play({ _obj: "get", _target: [{ _property: "hasVectorMask" }, { _ref: "layer", _id: contents.activeLayers[0].id }] }).hasVectorMask, data: !!sfx.readPayloadText(contents.activeLayers[0].id) }));
    return { kinds, data: before.data, targets: s.targets.map((t) => t.name + ":" + t.kind), skipped: s.skipped.map((t) => t.name + ":" + t.skip), history: historyCount() - before.history, fx: fxSummary(done.layerId), inner, name: layerList().find((l) => l.id === done.layerId).name, before: before.box, after: box(done.layerId), changed: differ(before.picture, await pixels(doc().id, [100, 0, 500, 180])) };
  `, 180000);
  assert.strictEqual(plain.data, false, "no SFX data on it");
  assert.deepStrictEqual(plain.targets, ["plain-shape:shape"]);
  assert.deepStrictEqual(plain.skipped, ["plain-fill:notSupported"], "a fill layer without a vector mask is no shape");
  assert.strictEqual(plain.name, "plain-shape");
  assert.ok(plain.fx.length === 1 && plain.fx[0].kind === "displace" && plain.fx[0].embedded);
  assert.deepStrictEqual(plain.inner, { kind: "solidColor", mask: true, data: false }, "still a live shape inside");
  plain.after.forEach((v, i) => assert.ok(Math.abs(v - plain.before[i]) <= 12, "in its place " + JSON.stringify([plain.before, plain.after])));
  assert.ok(plain.changed > 300);
  log("Photoshop's own shape layer ok", JSON.stringify(plain.kinds));

  /* 13. A marquee selection does not mask the filter */
  const marquee = await run(`
    await modal(async () => {
      await text("marquee", "选区", 900, 650, 80);
      play({ _obj: "set", _target: [{ _ref: "channel", _property: "selection" }], to: { _obj: "rectangle", top: { _unit: "pixelsUnit", _value: 0 }, left: { _unit: "pixelsUnit", _value: 0 }, bottom: { _unit: "pixelsUnit", _value: 50 }, right: { _unit: "pixelsUnit", _value: 50 } } });
    });
    await selectIds([byName("marquee")]);
    const s = await modal(async () => rough.startSession());
    const [done] = await rough.applySession(s, { kind: "turbulence", period: 8, scale: 2, octaves: 6 }, {});
    await rough.dispose(s);
    const sel = play({ _obj: "get", _target: [{ _property: "selection" }, { _ref: "document", _enum: "ordinal", _value: "targetEnum" }] }).selection;

    const before = await pixels(doc().id, AREA);
    await modal(async () => { pick([done.layerId]); play({ _obj: "hide", _target: [{ _ref: "filterFX", _index: 1 }, { _ref: "layer", _enum: "ordinal", _value: "targetEnum" }] }); });
    return { selection: !!sel, changed: differ(before, await pixels(doc().id, AREA))};
  `);
  assert.ok(marquee.selection, "the selection is back");
  assert.ok(marquee.changed > 300, "the filter reaches the text outside the marquee");
  log("marquee", JSON.stringify(marquee));

  /* 14. The preview draws layers together where that changes nothing: groups,
     clipping, blend modes, layers in between, filters already there */
  const mixed = await run(`
    await modal(async () => {
      await newDoc("Rough check mixed");
      const shade = async (name, x, y, w, h) => {
        const l = await doc().createPixelLayer({ name });
        pick([l.id]);
        play({ _obj: "set", _target: [{ _ref: "channel", _property: "selection" }], to: { _obj: "rectangle", top: { _unit: "pixelsUnit", _value: y }, left: { _unit: "pixelsUnit", _value: x }, bottom: { _unit: "pixelsUnit", _value: y + h }, right: { _unit: "pixelsUnit", _value: x + w } } });
        play({ _obj: "fill", using: { _enum: "fillContents", _value: "gray" }, opacity: { _unit: "percentUnit", _value: 100 }, mode: { _enum: "blendMode", _value: "normal" } });
        play({ _obj: "set", _target: [{ _ref: "channel", _property: "selection" }], to: { _enum: "ordinal", _value: "none" } });
        return l;
      };
      const under = await text("under", "底下一句", 100, 150, 80);
      await shade("cover", 250, 60, 120, 120);
      await text("plain-a", "普通一", 100, 350, 80);
      await text("plain-b", "普通二", 100, 550, 80);
      const multiply = await text("multiply", "叠底", 600, 150, 80);
      multiply.blendMode = ps.constants.BlendMode.MULTIPLY;
      multiply.opacity = 60;
      await text("base", "剪贴", 600, 350, 80);
      const clip = await shade("clip", 600, 270, 80, 60);
      clip.isClippingMask = true;
      const g1 = await doc().createLayerGroup({ name: "pass" });
      await (await text("in-pass", "穿透组", 600, 550, 80)).move(g1, ps.constants.ElementPlacement.PLACEINSIDE);
      const g2 = await doc().createLayerGroup({ name: "faded" });
      await (await text("in-faded", "半透明组", 100, 750, 80)).move(g2, ps.constants.ElementPlacement.PLACEINSIDE);
      g2.opacity = 50;
      await text("rough-a", "已有一", 600, 750, 80);
      await text("rough-b", "已有二", 100, 920, 80);
    });
    const P = { kind: "turbulence", period: 8, scale: 1, octaves: 6 };
    // Two layers that have their filter already, one with a blur after it
    await selectIds([byName("rough-a"), byName("rough-b")]);
    let s = await modal(async () => rough.startSession());
    await rough.applySession(s, P, {});
    await rough.dispose(s);
    await modal(async () => { pick([byName("rough-b")]); play({ _obj: "gaussianBlur", radius: { _unit: "pixelsUnit", _value: 1.5 } }); });
    const names = ["under", "plain-a", "plain-b", "multiply", "base", "in-pass", "in-faded", "rough-a", "rough-b"];
    const ids = {};
    names.forEach((n) => { ids[byName(n)] = n; });
    await selectIds(Object.keys(ids).map(Number));
    const whole = [0, 0, 1400, 1000];
    const main = doc().id;
    const before = await pixels(main, whole);
    s = await modal(async () => rough.startSession());
    const P2 = { kind: "fractal", period: 10, scale: 2, octaves: 5 };
    await rough.view(s, { source: "effect", rect: { left: 0, top: 0, right: 10, bottom: 10 }, params: P, choices: {} });
    await rough.view(s, { source: "effect", rect: { left: 0, top: 0, right: 10, bottom: 10 }, params: P2, choices: {} });
    const sizes = s.temp.entries.map((e) => e.boxes.length);
    const apart = !!s.apart;
    const preview = await pixels(s.temp.id, whole);
    await rough.applySession(s, P2, {});
    const result = await pixels(main, whole);
    await rough.dispose(s);
    const stat = { count: 0, max: 0, strong: 0 };
    for (let i = 0; i < result.length; i++) { const e = Math.abs(preview[i] - result[i]); if (e) { stat.count++; stat.max = Math.max(stat.max, e); if (e > 16) stat.strong++; } }
    return { targets: s.targets.length, sizes, apart, stat, changed: differ(before, result) };
  `, 240000);
  log("preview in batches", JSON.stringify(mixed));
  assert.strictEqual(mixed.targets, 9);
  assert.strictEqual(mixed.apart, false);
  assert.strictEqual(mixed.sizes.reduce((a, b) => a + b, 0), 9, "every layer is in the preview once");
  assert.ok(mixed.sizes.some((n) => n >= 3) && mixed.sizes.length < 9, "those that can be are drawn together");
  assert.ok(mixed.changed > 1000);
  assert.strictEqual(mixed.stat.strong, 0, "the preview is the result");

  await run(`await modal(async () => { for (const d of [...ps.app.documents]) if (/^rough[ -]check/i.test(d.name)) await d.closeWithoutSaving(); const back = [...ps.app.documents].find((d) => d.id === ${JSON.stringify(active)}); if (back) ps.app.activeDocument = back; }); return 1;`, 120000, true);
  console.log("Rough edges live check passed");
}

// The map of the user's own filter in step 6: 2 x 2 px, moved right
const own = Buffer.alloc(40 + 12, 128);
own.fill(0, 0, 40);
own.write("8BPS", 0);
own.writeUInt16BE(1, 4);
own.writeUInt16BE(3, 12);
own.writeUInt32BE(2, 14);
own.writeUInt32BE(2, 18);
own.writeUInt16BE(8, 22);
own.writeUInt16BE(3, 24);
fs.mkdirSync(DIR, { recursive: true });
fs.writeFileSync(path.join(DIR, "rough-own.psd"), own);

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
