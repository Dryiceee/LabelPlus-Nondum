// What a rough-edged layer carries in its XMP metadata, and how the settings
// found there are matched with the layer's smart filters.

import { xmpStore } from "../xmpStore";
import { normalizeParams, normalizeReference, sameParams } from "./displacement";

export const PAYLOAD_VERSION = 1;
export const XMP_NS = "http://ns.dryiceee.com/labelplus-nondum/rough/1.0/";
export const XMP_PREFIX = "lprough";
const PROPERTY = "data";

// The maps' file names: unique, and the mark of the filters this plugin made
const MAP_NAME = /lpn-rough-[0-9a-z]+-[0-9a-z]+\.psd/i;
export const mapName = (time, random) => "lpn-rough-" + Math.trunc(time).toString(36) + "-" + Math.trunc(random * 1679616).toString(36) + ".psd";
export const mapNameIn = (text) => {
  const match = MAP_NAME.exec(String(text || ""));
  return match ? match[0] : null;
};

export function buildPayload({ params, reference, plan, map }) {
  return { v: PAYLOAD_VERSION, params: normalizeParams(params), reference, plan, map };
}

export function parsePayload(text) {
  let raw = text;
  if (typeof text === "string") {
    try {
      raw = JSON.parse(text);
    } catch (error) {
      return null;
    }
  }
  if (!raw || typeof raw !== "object" || typeof raw.v !== "number" || raw.v > PAYLOAD_VERSION) return null;
  const reference = normalizeReference(raw.reference);
  if (!reference || !raw.params || !raw.plan || typeof raw.map !== "string") return null;
  return { v: raw.v, params: normalizeParams(raw.params), reference, plan: raw.plan, map: raw.map };
}

const store = xmpStore(XMP_NS, XMP_PREFIX);
export const readXmpData = (xmp) => store.read(xmp, PROPERTY);
export const writeXmpData = (xmp, value) => store.write(xmp, value, PROPERTY);

// `filters`: the layer's smart filters in order, {index (from 1), kind, map
// (our map's name, or null), scaleX, scaleY}. Which one the plugin manages:
//   {mode: "new"}                       none yet, or deleted since
//   {mode: "update", index}             exactly one
//   {mode: "ask", choices: [index...]}  several copies, or only Displace
//                                       filters that do not have our map
export function matchFilter(filters, stored) {
  const displace = (filters || []).filter((filter) => filter.kind === "displace");
  const ours = stored ? displace.filter((filter) => filter.map === stored.map) : displace.filter((filter) => filter.map);
  if (ours.length === 1) return { mode: "update", index: ours[0].index };
  if (ours.length > 1) return { mode: "ask", choices: ours.map((filter) => filter.index) };
  if (stored && displace.length) return { mode: "ask", choices: displace.map((filter) => filter.index) };
  return { mode: "new" };
}

// The strength may have been changed in Photoshop's own dialog: the settings
// as the layer shows them now. Axes changed apart keep the stored strength.
export function currentParams(stored, filter) {
  const params = normalizeParams(stored.params);
  if (!filter || !(stored.plan.scaleX > 0) || !(stored.plan.scaleY > 0)) return { params, uneven: false };
  const x = filter.scaleX / stored.plan.scaleX;
  const y = filter.scaleY / stored.plan.scaleY;
  if (!isFinite(x) || !isFinite(y) || (x === 1 && y === 1)) return { params, uneven: false };
  if (x !== y || x < 0) return { params, uneven: true };
  return { params: normalizeParams(Object.assign({}, params, { scale: params.scale * x })), uneven: false };
}

// What the window opens with: the active layer's own settings, else the
// defaults on its box. `mixed`: some layer has other settings now.
export function initialSettings(targets, activeId, defaults) {
  const active = targets.find((target) => target.id === activeId) || targets[0];
  const params = active.stored ? active.params : defaults.params;
  const reference = active.stored ? active.stored.reference : defaults.referenceOf(active);
  const same = (target) => sameParams(target.params, params) && JSON.stringify(target.stored.reference) === JSON.stringify(reference);
  return {
    activeId: active.id,
    params: normalizeParams(params),
    reference,
    mixed: targets.some((target) => target.stored && !same(target)),
  };
}
