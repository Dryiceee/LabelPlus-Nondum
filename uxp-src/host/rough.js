// Rough edges (毛边) in the UXP host.
//
//   roughOpen - the panel's "rough edges" button. The selected text layers,
//               shape layers and smart objects open together in a modal
//               window (uxp/rough, a WebView) with one set of settings and a
//               preview on the page. Apply gives each its own smart object
//               with a native Displace smart filter, in one undo step.
//
// The preview is the real thing: in a duplicate of the document (closed
// without saving when the window closes) the layers become smart objects
// with the same filter, and its composite pixels are shown. Layers that look
// the same together share one smart object there (app_src/rough/batches.js):
// one filter to draw instead of one for each. The document itself only
// changes on Apply, layer by layer, and any error there rolls it back.
//
// The map of each filter is embedded in its smart object ("EmbF" and "DspD",
// see app_src/rough/displacement.js), so a saved PSD renders again without
// the map's file. Photoshop reads the file while it is there and falls back
// on the embedded map: every Apply writes a file of its own, and keeps it,
// because Photoshop's Displace dialog asks for the map after each change.

const ps = require("photoshop");
const uxp = require("uxp");
const { zlibSync } = require("fflate");
const photoshop = require("./photoshop");
const sfx = require("./sfx");
const files = require("./files");
const { bytesToBase64 } = require("./services");
const { parsePayload: parseSfxPayload } = require("../../app_src/sfx/payload");
const { DEFAULT_PARAMS, LIMITS, normalizeParams, referenceFrom, filterPlan, mapRegion, unionRegion, tileOrigin, buildMap, embeddedData, mapPsd } = require("../../app_src/rough/displacement");
const { planBatches } = require("../../app_src/rough/batches");
const { buildPayload, parsePayload, readXmpData, writeXmpData, mapName, mapNameIn, matchFilter, currentParams, initialSettings } = require("../../app_src/rough/payload");

const host = photoshop._internals;
const { play, get, modal } = host;
const layers = sfx._internals;
const lfs = uxp.storage.localFileSystem;

const EDITOR_URL = "plugin:/rough/index.html";
const COMMAND = "LabelPlus-Nondum Rough Edges";
const PREVIEW_NAME = "LabelPlus-Nondum rough preview";
const MAP_FOLDER = "rough-maps";
const MAP_DAYS = 30;
const SELECTION_CHANNEL = "LabelPlus-Nondum selection";
const TARGET_DOCUMENT = { _ref: "document", _enum: "ordinal", _value: "targetEnum" };
const SELECTION = { _ref: "channel", _property: "selection" };
const TARGET_LAYER = { _ref: "layer", _enum: "ordinal", _value: "targetEnum" };
const layerRef = (id) => ({ _ref: "layer", _id: id });
const unitValue = (value) => (value !== null && typeof value === "object" && "_value" in value ? value._value : value);
const answer = (value) => JSON.stringify(value);
const errorText = (error) => String((error && error.message) || error || "");

let getStrings = () => ({});
let onDocumentChanged = () => {};
let canShowWindow = () => typeof document !== "undefined" && !!document.body;

function setup(options) {
  if (options && options.getStrings) getStrings = options.getStrings;
  if (options && options.onDocumentChanged) onDocumentChanged = options.onDocumentChanged;
  if (options && options.canShowWindow) canShowWindow = options.canShowWindow;
}

function roughStrings() {
  const all = getStrings() || {};
  const result = {};
  Object.keys(all).forEach((key) => { if (/^rough/.test(key)) result[key] = all[key]; });
  return result;
}

class RoughError extends Error {
  constructor(code, detail) {
    super(detail ? code + ": " + detail : code);
    this.code = code;
    this.detail = detail || "";
  }
}

// Development builds: make a step fail on purpose, to check the rollback
function testFailure(step) {
  if (typeof TYPER_DEV !== "undefined" && TYPER_DEV && globalThis.__roughFailAt === step) throw new Error("test failure at " + step);
}

/* ------------------------------ layers ------------------------------ */

const documentById = (id) => {
  const all = ps.app.documents;
  for (let i = 0; i < all.length; i++) if (all[i] && all[i].id === id) return all[i];
  return null;
};

function activate(documentID) {
  const doc = documentById(documentID);
  if (!doc) throw new RoughError("documentChanged");
  if (!ps.app.activeDocument || ps.app.activeDocument.id !== documentID) ps.app.activeDocument = doc;
  return doc;
}

const select = (id) => play({ _obj: "select", _target: [layerRef(id)], makeVisible: false });

// The layer's box with its effects: what the smart object will hold
function outerBounds(id) {
  try {
    const b = get([{ _property: "bounds" }, layerRef(id)]).bounds;
    return { left: unitValue(b.left), top: unitValue(b.top), right: unitValue(b.right), bottom: unitValue(b.bottom) };
  } catch (error) {
    return null;
  }
}

function property(id, name) {
  try {
    return get([{ _property: name }, layerRef(id)])[name];
  } catch (error) {
    return undefined;
  }
}

const isEmptyBox = (box) => !box || !(box.right > box.left) || !(box.bottom > box.top);

// 100%, normal: the filter's result as it is
const isPlainBlend = (blend) => !blend || (Math.round(Number(unitValue(blend.opacity))) === 100 && unitValue(blend.mode) === "normal");

function readFilters(id) {
  const smartObject = property(id, "smartObject");
  return ((smartObject && smartObject.filterFX) || []).map((entry, i) => {
    const filter = (entry && entry.filter) || {};
    return {
      index: i + 1,
      name: String((entry && entry.name) || ""),
      kind: filter._obj || "",
      map: filter._obj === "displace" ? mapNameIn(JSON.stringify(filter.displaceFile || "")) : null,
      scaleX: Number(unitValue(filter.horizontalScale)),
      scaleY: Number(unitValue(filter.verticalScale)),
      plain: !!entry && entry.enabled !== false && isPlainBlend(entry.blendOptions),
    };
  });
}

const readStored = (id) => parsePayload(readXmpData(layers.readLayerXmp(id)) || "");

function writeStored(id, payload) {
  const text = JSON.stringify(payload);
  const xmp = writeXmpData(layers.readLayerXmp(id), text);
  play({ _obj: "set", _target: [{ _ref: "property", _property: "metadata" }, layerRef(id)], to: { _obj: "metadata", layerXMP: xmp } });
  if (readXmpData(layers.readLayerXmp(id)) !== text) throw new RoughError("metadata");
}

// A fill layer cut out by a vector mask, drawn or converted in Photoshop, or
// made by the SFX editor
const FILL_KINDS = ["solidColor", "gradientFill", "pattern"];
const isShape = (layer) => FILL_KINDS.indexOf(String(layer.kind)) >= 0 && !!property(layer.id, "hasVectorMask");

// What a selected layer is for this window, or why it is left out
function describeLayer(doc, id) {
  const layer = layers.findLayer(doc, id);
  const target = { id, name: layer ? layer.name : String(id) };
  const skip = (code) => Object.assign(target, { skip: code });
  if (!layer) return skip("notSupported");
  const smart = layer.kind === ps.constants.LayerKind.SMARTOBJECT || layer.kind === "smartObject";
  const text = layer.kind === ps.constants.LayerKind.TEXT || layer.kind === "text";
  if (smart) target.kind = "smart";
  else if (text) target.kind = "text";
  else {
    // An SFX layer that lost its vector mask still has its data
    const stored = layers.readPayloadText(id);
    if (!isShape(layer) && !(stored && parseSfxPayload(stored.text))) return skip("notSupported");
    target.kind = "shape";
  }
  // A hidden layer would come back as a visible, empty smart object
  if (property(id, "visible") === false) return skip("hidden");
  const locks = property(id, "layerLocking");
  if (locks && locks.protectAll) return skip("locked");
  target.box = outerBounds(id);
  if (isEmptyBox(target.box)) return skip("empty");
  if (smart) {
    const filters = readFilters(id);
    target.filters = filters;
    target.stored = readStored(id);
    target.match = matchFilter(filters, target.stored);
    if (target.stored) {
      const managed = target.match.mode === "update" ? filters[target.match.index - 1] : null;
      const now = currentParams(target.stored, managed);
      target.params = now.params;
      target.uneven = now.uneven;
    }
  } else target.match = { mode: "new" };
  return target;
}

/* ----------------------------- session ------------------------------ */

function startSession() {
  const doc = ps.app.activeDocument;
  if (!doc) throw new RoughError("noDocument");
  const info = { doc, id: doc.id, width: Number(doc.width), height: Number(doc.height) };
  const ids = layers.selectedLayerIds(info);
  if (!ids.length) throw new RoughError("selectOne");
  const described = ids.map((id) => describeLayer(doc, id));
  const targets = described.filter((target) => !target.skip);
  const skipped = described.filter((target) => target.skip);
  if (!targets.length) throw new RoughError(skipped.every((entry) => entry.skip === skipped[0].skip) ? skipped[0].skip : "notSupported");
  const settings = initialSettings(targets, host._getActiveLayerId(), {
    params: DEFAULT_PARAMS,
    referenceOf: (target) => referenceFrom(target.box),
  });
  const notices = skipped.map((entry) => ({ key: "roughLayerSkipped", layer: entry.name, reason: entry.skip }));
  if (settings.mixed) notices.push({ key: "roughMixed" });
  targets.filter((target) => target.uneven).forEach((target) => notices.push({ key: "roughUneven", layer: target.name }));
  return {
    docId: doc.id, width: info.width, height: info.height, selected: ids,
    targets, skipped, notices, activeId: settings.activeId, params: settings.params, reference: settings.reference,
    temp: null, disposed: false,
  };
}

// Where a target's filter goes: the index of one to update, or null to add
function filterIndex(target, choices) {
  if (target.match.mode === "update") return target.match.index;
  if (target.match.mode !== "ask") return null;
  const chosen = choices && choices[target.id];
  return target.match.choices.indexOf(chosen) >= 0 ? chosen : null;
}

const unanswered = (session, choices) => session.targets.filter((target) =>
  target.match.mode === "ask" && target.match.choices.indexOf(choices && choices[target.id]) < 0 && (choices && choices[target.id]) !== "new");

/* ------------------------------- maps ------------------------------- */

let mapCounter = 0;

// `boxes`: the layers' boxes; `pixelBox`: the box of the smart object
function makeMap(session, boxes, pixelBox, params) {
  const plan = filterPlan(session.reference, params);
  const parts = boxes.map((box) => mapRegion(box, plan));
  const map = buildMap(unionRegion(parts), tileOrigin(pixelBox), session.reference, params, plan, parts);
  return { plan, map, name: mapName(Date.now(), ((++mapCounter * 7919) % 1679616) / 1679616) };
}

async function temporaryMapFile(made) {
  const folder = await lfs.getTemporaryFolder();
  const file = await folder.createFile(made.name, { overwrite: true });
  await file.write(mapPsd(made.map).buffer, { format: uxp.storage.formats.binary });
  return file;
}

const mapFolder = () => files.joinPath(files.getStorageRoot(), MAP_FOLDER);

async function keptMapFile(made) {
  const path = files.joinPath(mapFolder(), made.name);
  await files.writeBinary(path, mapPsd(made.map));
  return lfs.getEntryWithUrl(files.toUrl(path));
}

// Map files are only there for Photoshop's dialog (the PSD has the map):
// those older than a month go
async function pruneMaps() {
  try {
    const folder = await lfs.getEntryWithUrl(files.toUrl(mapFolder()));
    for (const entry of await folder.getEntries()) {
      const match = /^lpn-rough-([0-9a-z]+)-/i.exec(entry.name);
      if (match && Date.now() - parseInt(match[1], 36) > MAP_DAYS * 86400000) await entry.delete();
    }
  } catch (error) {}
}

/* ------------------------------ filter ------------------------------ */

// `embed`: with the map inside (the preview's file stays while it is needed)
function displaceDescriptor(made, file, embed) {
  return Object.assign({
    _obj: "displace",
    horizontalScale: made.plan.scaleX,
    verticalScale: made.plan.scaleY,
    displacementMap: { _enum: "displacementMap", _value: "tile" },
    undefinedArea: { _enum: "undefinedArea", _value: "repeatEdgePixels" },
    displaceFile: { _path: lfs.createSessionToken(file), _kind: "local" },
  }, embed ? {
    $EmbF: true,
    $DspD: { _rawData: "base64", _data: bytesToBase64(embeddedData(made.map)) },
  } : null);
}

// The selected smart object's filter `index`, or a new one (null). Returns
// the index.
function writeFilter(id, index, descriptor) {
  select(id);
  if (index === null) {
    const before = readFilters(id).length;
    play(descriptor);
    if (readFilters(id).length !== before + 1) throw new RoughError("filter");
    return before + 1;
  }
  play({
    _obj: "set",
    _target: [{ _ref: "filterFX", _index: index }, TARGET_LAYER],
    filterFX: { _obj: "filterFX", filter: descriptor },
  });
  return index;
}

// A marquee selection would turn into a mask of the smart filter, and
// converting a layer drops it: it waits in a channel
async function withoutSelection(fn) {
  let had = false;
  try {
    had = !!get([{ _property: "selection" }, TARGET_DOCUMENT]).selection;
  } catch (error) {}
  if (!had) return fn();
  const kept = { _ref: "channel", _name: SELECTION_CHANNEL };
  play({ _obj: "duplicate", _target: [SELECTION], name: SELECTION_CHANNEL });
  play({ _obj: "set", _target: [SELECTION], to: { _enum: "ordinal", _value: "none" } });
  const result = await fn();
  play({ _obj: "set", _target: [SELECTION], to: kept });
  play({ _obj: "delete", _target: [kept] });
  return result;
}

// One layer to one smart object (in the document: alone, so Photoshop does
// not merge them), or in the preview several together
function wrap(ids) {
  layers.selectLayers([].concat(ids));
  play({ _obj: "newPlacedLayer" });
  const result = host._getActiveLayerId();
  if (!result || !property(result, "smartObject")) throw new RoughError("smartObject");
  return result;
}

// Room around the contents, so that a text can double: Photoshop clips
// a smart object's contents to its canvas. Evenly on all sides, because
// Photoshop keeps the middle of the contents in place.
const contentsRoom = (width, height) => Math.max(128, Math.min(2000, Math.max(width, height)));

// Inside the new smart object: the SFX editor's data is still on the shape
// (older files keep it in the parent document's XMP), and there is room
async function prepareContents(documentID, id, sfxText, fixedRoom) {
  select(id);
  play({ _obj: "placedLayerEditContents" });
  const contents = ps.app.activeDocument;
  if (!contents || contents.id === documentID) throw new RoughError("contents");
  let saved = false;
  try {
    if (sfxText) {
      const inner = host._getActiveLayerId();
      const found = layers.readPayloadText(inner);
      if (!found || found.text !== sfxText) layers.writePayloadText(inner, sfxText);
    }
    const width = Number(contents.width);
    const height = Number(contents.height);
    const room = fixedRoom || contentsRoom(width, height);
    play({
      _obj: "canvasSize",
      width: { _unit: "pixelsUnit", _value: width + room * 2 },
      height: { _unit: "pixelsUnit", _value: height + room * 2 },
      horizontal: { _enum: "horizontalLocation", _value: "center" },
      vertical: { _enum: "verticalLocation", _value: "center" },
    });
    await contents.save();
    saved = true;
  } finally {
    const open = documentById(contents.id);
    if (open) await (saved ? open.close() : open.closeWithoutSaving());
    activate(documentID);
  }
}

/* ------------------------------ preview ----------------------------- */

async function openTemp(session, choices) {
  activate(session.docId);
  play({ _obj: "duplicate", _target: [TARGET_DOCUMENT], name: PREVIEW_NAME });
  const doc = ps.app.activeDocument;
  if (!doc || doc.id === session.docId) throw new RoughError("preview");
  session.temp = { id: doc.id, choices: JSON.stringify(choices || {}), applied: null, entries: [] };
  // Layer IDs stay the same in a duplicate
  session.targets.forEach((target) => {
    if (!layers.findLayer(documentById(doc.id), target.id)) throw new RoughError("preview");
  });
  const batches = session.apart ? session.targets.map((target) => [target]) : previewBatches(session, documentById(doc.id), choices);
  await withoutSelection(async () => {
    for (const batch of batches) session.temp.entries.push(batch.length > 1 ? await openBatch(doc.id, batch, choices) : await openAlone(doc.id, batch[0], choices));
  });
}

async function openAlone(documentID, target, choices) {
  if (target.kind === "smart") return { id: target.id, index: filterIndex(target, choices), boxes: [target.box], box: target.box };
  const id = wrap(target.id);
  // As Apply does: Photoshop draws a stroke a little differently when the
  // contents have room
  await prepareContents(documentID, id, null);
  const box = layers.layerBounds(id) || target.box;
  return { id, index: null, boxes: [box], box };
}

// The layers of a batch in one smart object. A filter that is going to be
// updated is switched off inside: the batch's own takes its place.
async function openBatch(documentID, batch, choices) {
  batch.forEach((target) => {
    const index = filterIndex(target, choices);
    if (index === null) return;
    select(target.id);
    play({ _obj: "hide", _target: [{ _ref: "filterFX", _index: index }, TARGET_LAYER] });
  });
  const id = wrap(batch.map((target) => target.id));
  await prepareContents(documentID, id, null, BATCH_ROOM);
  const boxes = batch.map((target) => target.box);
  return { id, index: null, boxes, box: layers.layerBounds(id) || boxes[0] };
}

const BATCH_ROOM = 64;
const PLAIN_MODES = ["passThrough", "normal"];
const OWN_PIXELS = ["pixel", "text", "smartObject", "solidColor", "gradientFill", "pattern"];
const modeOf = (id) => unitValue(property(id, "mode"));
const isClipped = (id) => property(id, "group") === true;
const hasMask = (id) => !!property(id, "hasUserMask") || !!property(id, "hasVectorMask");

// Moving a layer out of a plain group leaves it as it looks
const isPlainGroup = (id) => property(id, "visible") !== false && Number(unitValue(property(id, "opacity"))) === 255 && PLAIN_MODES.indexOf(modeOf(id)) >= 0 &&
  Number(unitValue(property(id, "fillOpacity"))) === 255 && !hasMask(id) && !isClipped(id) && !property(id, "layerEffects");

// Inside a smart object together with others it would look different
function needsOwn(target, choices) {
  if (modeOf(target.id) !== "normal" || isClipped(target.id)) return true;
  if (target.kind !== "smart") return false;
  // Masks and styles of a smart object come after its filters, and so does
  // any filter after the one that is updated
  if (hasMask(target.id) || property(target.id, "layerEffects")) return true;
  const index = filterIndex(target, choices);
  return index !== null && (index !== target.filters.length || !target.filters[index - 1].plain);
}

// The targets in batches that one smart object can stand for, top first
function previewBatches(session, doc, choices) {
  const byId = new Map(session.targets.map((target) => [target.id, target]));
  const page = { left: 0, top: 0, right: session.width, bottom: session.height };
  const leaves = [];
  const walk = (list, container, shown) => {
    list.forEach((layer, i) => {
      const visible = shown && property(layer.id, "visible") !== false;
      if (layer.layers) {
        walk(layer.layers, isPlainGroup(layer.id) ? container : layer.id, visible);
        return;
      }
      const target = byId.get(layer.id);
      if (!target && !visible) return;
      // A layer others are clipped to stays with them
      const base = i > 0 && !list[i - 1].layers && isClipped(list[i - 1].id);
      const box = target ? target.box : OWN_PIXELS.indexOf(String(layer.kind)) >= 0 ? outerBounds(layer.id) : page;
      leaves.push({ id: layer.id, target: !!target, container, box: isEmptyBox(box) ? null : box, own: !!target && (base || needsOwn(target, choices)) });
    });
  };
  walk(doc.layers, 0, true);
  // What the strength slider's end reaches
  const margin = Math.min(400, Math.ceil(0.13 * Math.max(session.reference.width, session.reference.height)));
  return planBatches(leaves, margin).map((ids) => ids.map((id) => byId.get(id)));
}

async function closeTemp(session) {
  const temp = session.temp;
  session.temp = null;
  if (!temp) return;
  const doc = documentById(temp.id);
  if (doc) await doc.closeWithoutSaving();
  for (const entry of temp.entries) if (entry.file) await entry.file.delete().catch(() => {});
}

async function renderEffect(session, rawParams, choices) {
  const params = normalizeParams(rawParams);
  const key = JSON.stringify([params, choices || {}]);
  if (session.temp && session.temp.choices !== JSON.stringify(choices || {})) await closeTemp(session);
  if (!session.temp) {
    try {
      await openTemp(session, choices);
    } catch (error) {
      if (session.apart) throw error;
      // Photoshop would not put them together: one by one
      console.error("Rough: preview in batches", error);
      session.apart = true;
      await closeTemp(session);
      await openTemp(session, choices);
    }
  }
  if (session.temp.applied === key) return params;
  activate(session.temp.id);
  session.temp.applied = null;
  for (const entry of session.temp.entries) {
    const made = makeMap(session, entry.boxes, entry.box, params);
    const file = await temporaryMapFile(made);
    const before = entry.file;
    entry.file = file;
    entry.index = writeFilter(entry.id, entry.index, displaceDescriptor(made, file, false));
    if (before) await before.delete().catch(() => {});
  }
  session.temp.applied = key;
  return params;
}

// Composite pixels of a document, as compressed raw RGB(A): no lossy
// compression, so 100% shows what Photoshop drew
async function capture(documentID, rect, size) {
  const options = {
    documentID, componentSize: 8, colorSpace: "RGB", applyAlpha: true,
    sourceBounds: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
  };
  if (size && (size.width !== rect.right - rect.left || size.height !== rect.bottom - rect.top)) options.targetSize = { width: size.width, height: size.height };
  const pixels = await ps.imaging.getPixels(options);
  try {
    const data = await pixels.imageData.getData({ chunky: true });
    return {
      width: pixels.imageData.width, height: pixels.imageData.height, components: pixels.imageData.components,
      data: bytesToBase64(zlibSync(data, { level: 1 })),
    };
  } finally {
    try {
      pixels.imageData.dispose();
    } catch (error) {}
  }
}

const clampRect = (session, raw) => {
  const left = Math.max(0, Math.min(session.width - 1, Math.floor(Number(raw.left) || 0)));
  const top = Math.max(0, Math.min(session.height - 1, Math.floor(Number(raw.top) || 0)));
  return {
    left, top,
    right: Math.max(left + 1, Math.min(session.width, Math.ceil(Number(raw.right) || 0))),
    bottom: Math.max(top + 1, Math.min(session.height, Math.ceil(Number(raw.bottom) || 0))),
  };
};

// One picture for the window: the page as it was, or with the filter at
// these settings
async function view(session, request) {
  const rect = clampRect(session, request.rect);
  const size = request.size && { width: Math.max(1, Math.round(request.size.width)), height: Math.max(1, Math.round(request.size.height)) };
  return modal(COMMAND, async () => {
    if (session.disposed) throw new RoughError("closed");
    let params = null;
    if (request.source === "effect") params = await renderEffect(session, request.params, request.choices);
    const picture = await capture(request.source === "effect" ? session.temp.id : session.docId, rect, size);
    return Object.assign(picture, { rect, source: request.source, params, choices: request.choices || {} });
  });
}

/* ------------------------------- apply ------------------------------ */

async function applyTarget(session, target, params, choices) {
  let id = target.id;
  if (target.kind !== "smart") {
    const sfxStored = target.kind === "shape" ? layers.readPayloadText(id) : null;
    const name = String(property(id, "name") || "");
    id = wrap(id);
    await prepareContents(session.docId, id, sfxStored && sfxStored.text);
    if (sfxStored && sfxStored.where === "document") layers.clearDocumentPayload(target.id);
    if (String(property(id, "name") || "") !== name) play({ _obj: "set", _target: [layerRef(id)], to: { _obj: "layer", name } });
  }
  testFailure("afterWrap");
  const box = target.kind === "smart" ? target.box : layers.layerBounds(id) || target.box;
  const made = makeMap(session, [box], box, params);
  const file = await keptMapFile(made);
  writeFilter(id, filterIndex(target, choices), displaceDescriptor(made, file, true));
  testFailure("afterFilter");
  writeStored(id, buildPayload({ params, reference: session.reference, plan: made.plan, map: made.name }));
  return id;
}

// Nothing may have changed under the window
function checkTargets(session, doc) {
  session.targets.forEach((target) => {
    if (!layers.findLayer(doc, target.id)) throw new RoughError("sourceGone", target.name);
    if (target.kind === "smart" && JSON.stringify(readFilters(target.id)) !== JSON.stringify(target.filters)) throw new RoughError("sourceGone", target.name);
  });
}

// Every layer in one history state; any error leaves the document as it was
async function applySession(session, rawParams, choices) {
  const params = normalizeParams(rawParams);
  const open = unanswered(session, choices);
  if (open.length) throw new RoughError("choose", open[0].name);
  const ids = {};
  await modal(COMMAND, async (context) => {
    const doc = activate(session.docId);
    checkTargets(session, doc);
    await layers.inHistory(context, session.docId, getStrings().roughHistoryName || "Rough edges", () => withoutSelection(async () => {
      for (let i = 0; i < session.targets.length; i++) {
        const target = session.targets[i];
        ids[target.id] = await applyTarget(session, target, params, choices);
        if (i === 0 && session.targets.length > 1) testFailure("betweenLayers");
      }
      // The selection as it was, with the smart objects in their layers' place
      const result = session.targets.map((target) => ids[target.id]);
      const active = ids[session.activeId];
      layers.selectLayers([active].concat(result.filter((id) => id !== active)));
    }));
  });
  // What closing the window leaves selected
  session.selected = session.targets.map((target) => ids[target.id]);
  session.activeId = ids[session.activeId];
  onDocumentChanged();
  return session.targets.map((target) => ({ from: target.id, layerId: ids[target.id] }));
}

// The preview document closed, the document and its selection as they were
async function dispose(session) {
  session.disposed = true;
  await modal(COMMAND, async () => {
    await closeTemp(session);
    if (!documentById(session.docId)) return;
    const doc = activate(session.docId);
    const now = layers.selectedLayerIds({ doc });
    const same = JSON.stringify(now) === JSON.stringify(session.selected);
    if (!same) layers.selectLayers([session.activeId].concat(session.selected.filter((id) => id !== session.activeId)));
  });
}

/* ------------------------------ window ------------------------------ */

function editorInit(session) {
  return {
    targets: session.targets.map((target) => ({
      id: target.id, name: target.name, kind: target.kind, box: target.box,
      choices: target.match.mode === "ask" ? target.match.choices.map((index) => ({ index, name: target.filters[index - 1].name, position: index })) : null,
    })),
    params: session.params,
    reference: session.reference,
    limits: LIMITS,
    document: { width: session.width, height: session.height },
    notices: session.notices,
    strings: roughStrings(),
    theme: (() => {
      try {
        return document.theme.getCurrent();
      } catch (error) {
        return "darkest";
      }
    })(),
  };
}

// Photoshop refuses most commands (Duplicate, Convert to Smart Object...)
// while uxpShowModal is up, so the dialog is shown without it, inside one
// modal scope: Photoshop itself stays modal, and the commands work.
// Resolves with {action: "applied", done} or {action: "cancel"}
function showEditor(init, handlers, context) {
  return new Promise((resolve) => {
    const strings = init.strings || {};
    // A flex column, as in sfx.js: a WebView at height: 100% is 0 px tall
    const dialog = document.createElement("dialog");
    dialog.style.padding = "0";
    dialog.style.margin = "0";
    dialog.style.display = "flex";
    dialog.style.flexDirection = "column";
    dialog.style.height = "100%";
    const view = document.createElement("webview");
    view.style.flex = "1";
    view.style.width = "100%";
    view.style.border = "0";
    dialog.appendChild(view);
    document.body.appendChild(dialog);
    let outcome = null;
    let closed = false;
    let onClosed = () => {};
    const seen = new Set();
    const send = (message) => {
      if (closed) return;
      try {
        view.postMessage(JSON.stringify(message));
      } catch (error) {
        console.error("Rough: message to the window", error);
      }
    };
    const finish = (result) => {
      if (outcome) return;
      outcome = result;
      try {
        dialog.close(result.action);
      } catch (error) {}
      onClosed();
    };
    // Development builds: the live check drives the window (scripts/roughLiveCheck.js)
    const devLog = typeof TYPER_DEV !== "undefined" && TYPER_DEV ? (globalThis.__roughEditor = { dialog, view, log: [], finish, post: send }).log : null;
    // One request at a time, in order
    let chain = Promise.resolve();
    const onMessage = (event) => {
      let message = event.message !== undefined ? event.message : event.data;
      for (let depth = 0; typeof message === "string" && depth < 2; depth++) {
        try {
          message = JSON.parse(message);
        } catch (error) {
          return;
        }
      }
      if (!message || typeof message !== "object" || closed) return;
      if (devLog) devLog.push(message.type === "devResult" ? { op: message.op, result: message.result } : message.type + (message.method ? ":" + message.method : ""));
      if (message.type === "ready") send({ type: "init", init });
      else if (message.type === "cancel") finish({ action: "cancel" });
      else if (message.type === "log") console.log("Rough window:", message.text);
      else if (message.type === "request" && typeof message.id === "number" && !seen.has(message.id)) {
        seen.add(message.id);
        const handler = handlers[message.method];
        chain = chain
          .then(() => (closed ? Promise.reject(new Error("closed")) : handler ? handler(...(message.args || [])) : Promise.reject(new Error("unknown request " + message.method))))
          .then((result) => {
            if (message.method === "apply") finish({ action: "applied", done: result });
            else send({ type: "reply", id: message.id, result });
          }, (error) => {
            console.error("Rough:", message.method, error);
            send({ type: "reply", id: message.id, error: errorText(error), code: error instanceof RoughError ? error.code : "failed", detail: error instanceof RoughError ? error.detail : errorText(error) });
          });
      }
    };
    view.addEventListener("message", onMessage);
    const onWindowMessage = (event) => {
      if (event.source === view) onMessage(event);
    };
    window.addEventListener("message", onWindowMessage);
    view.src = EDITOR_URL;
    const ended = () => {
      if (closed) return;
      closed = true;
      view.removeEventListener("message", onMessage);
      window.removeEventListener("message", onWindowMessage);
      // A picture still being drawn ends before the preview is closed
      chain.then(() => {
        try {
          dialog.remove();
        } catch (error) {}
        resolve(outcome || { action: "cancel" });
      });
    };
    dialog.addEventListener("close", ended);
    dialog.addEventListener("cancel", ended);
    // Escape pressed in Photoshop
    if (context) context.onCancel = () => finish({ action: "cancel" });
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Escape") finish({ action: "cancel" });
    });
    onClosed = ended;
    dialog.show({ title: strings.roughTitle || "Rough edges", resize: "both", size: { width: 1180, height: 800 } });
  });
}

let busy = false;

async function roughOpen() {
  if (busy) return answer({ ok: false, code: "busy" });
  busy = true;
  let session = null;
  let applied = null;
  try {
    if (!canShowWindow()) throw new RoughError("noPanel");
    if (!host.hasDocument()) throw new RoughError("noDocument");
    await files.resolveFolders();
    pruneMaps();
    await modal(COMMAND, async (context) => {
      session = startSession();
      await showEditor(editorInit(session), {
        view: (request) => view(session, request || {}),
        apply: async (params, choices) => {
          applied = await applySession(session, params, choices);
          return applied;
        },
      }, context);
      session.closed = true;
    }, { interactive: true });
    if (!applied) return answer({ ok: true, code: "cancel" });
    return answer({ ok: true, code: "applied", layerIds: applied.map((entry) => entry.layerId), map: applied });
  } catch (error) {
    // Escape in Photoshop cancels its modal scope: the window is closed
    if (session && session.closed && !applied) return answer({ ok: true, code: "cancel" });
    console.error("Rough:", error);
    const own = error instanceof RoughError;
    return answer({ ok: false, code: own ? error.code : "failed", message: own ? error.detail : errorText(error) });
  } finally {
    // In a scope of its own: a cancelled one takes no more commands
    if (session) await dispose(session).catch((error) => console.error("Rough: closing the preview", error));
    busy = false;
  }
}

module.exports = {
  setup,
  methods: { roughOpen },
  // development builds and tests (scripts/roughLiveCheck.js)
  _internals: { startSession, view, applySession, dispose, readFilters, readStored, editorInit, mapFolder, outerBounds },
};
