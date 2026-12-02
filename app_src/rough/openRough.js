// The panel's "rough edges" (毛边) button: asks the UXP host to open the window
// on the selected layers (uxp-src/host/rough.js) and reports why it could
// not, in the panel's language.
import { locale, nativeAlert } from "../utils";

const MESSAGES = {
  noDocument: ["roughErrorNoDocument", "Open a document first."],
  selectOne: ["roughErrorSelectOne", "Select text layers, shape layers or smart objects (several are fine)."],
  notSupported: ["roughErrorNotSupported", "Select text layers, shape layers or smart objects."],
  hidden: ["roughErrorHidden", "The selected layers are hidden."],
  locked: ["roughErrorLocked", "The selected layers are locked."],
  empty: ["roughErrorEmpty", "The selected layers have no pixels."],
  noPanel: ["roughErrorNoPanel", "Open the LabelPlus-Nondum panel first."],
};

export const isRoughAvailable = () => typeof window !== "undefined" && !!window.typerUXP;

export function roughErrorText(result) {
  const entry = MESSAGES[result && result.code];
  const base = entry ? locale[entry[0]] || entry[1] : (locale.roughErrorFailed || "The rough edges window could not open.");
  return result && result.message && !entry ? base + "\n" + result.message : base;
}

let opening = false;

export async function openRoughEditor() {
  if (!isRoughAvailable() || opening) return;
  opening = true;
  try {
    const raw = await window.typerUXP.request("roughOpen");
    let result = null;
    try {
      result = typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch (error) {
      result = { ok: false, code: "failed", message: String(raw) };
    }
    if (result && !result.ok && result.code !== "busy") nativeAlert(roughErrorText(result), locale.roughTitle || "Rough edges", true);
  } catch (error) {
    nativeAlert(roughErrorText({ code: "failed", message: String((error && error.message) || error) }), locale.roughTitle || "Rough edges", true);
  } finally {
    opening = false;
  }
}
