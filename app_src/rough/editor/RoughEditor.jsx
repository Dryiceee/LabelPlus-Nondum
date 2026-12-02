// Rough edges window (uxp/rough, a WebView in a modal Photoshop dialog): one
// set of settings for all the selected layers, and their result on the page.
//
// The pictures come from Photoshop (uxp-src/host/rough.js), drawn at the size
// they are shown at: at 100% one document pixel is one screen pixel. One
// request is out at a time; while it is, only the latest state is kept for
// the next one.
import React from "react";
import { unzlibSync } from "fflate";
import { DEFAULT_PARAMS, normalizeParams } from "../displacement";
import { fitView, viewRect, pictureSize, panView, wheelView } from "../view";

// English fallbacks; the host sends the interface language's strings
const FALLBACK = {
  roughApply: "Apply to {count} layers",
  roughApplyOne: "Apply to 1 layer",
  roughCancel: "Cancel",
  roughKind: "Noise",
  roughTurbulence: "Turbulence",
  roughFractal: "Fractal",
  roughPeriod: "Base period (px)",
  roughScale: "Strength (%)",
  roughOctaves: "Octaves",
  roughReset: "Defaults",
  roughOriginal: "Original",
  roughEffect: "Effect",
  roughFit: "Fit",
  roughRendering: "Rendering…",
  roughApplying: "Applying…",
  roughReady: "Preview up to date",
  roughReference: "Strength and grain are measured once, on {width} × {height} px, for all the layers.",
  roughHelpView: "Wheel: up and down. Ctrl+wheel: left and right. Alt+wheel: zoom. Space+drag: move the page.",
  roughMixed: "The selected layers have different rough edges. Apply gives all of them the settings shown here.",
  roughUneven: "The two strengths of {layer} were changed apart in Photoshop. Apply makes them even again.",
  roughChoose: "Filter to update",
  roughChooseHint: "{layer} has Displace filters that cannot be told apart. Choose the one to update, or add a new one.",
  roughChooseNew: "Add a new Displace filter",
  roughChooseEmpty: "Choose…",
  roughChooseItem: "{position}. {name}",
  roughLayerSkipped: "{layer} is left out: {reason}",
  roughSkipNotSupported: "not a text layer, a shape layer or a smart object",
  roughSkipHidden: "the layer is hidden",
  roughSkipLocked: "the layer is locked",
  roughSkipEmpty: "the layer has no pixels",
  roughPreviewFailed: "Photoshop could not draw the preview.",
  roughApplyFailed: "Photoshop could not apply the rough edges. The document was left as it was.",
  roughErrorSourceGone: "A layer changed while the window was open.",
  roughErrorDocumentChanged: "The document was closed while the window was open.",
};

const fill = (text, values) => String(text).replace(/\{(\w+)\}/g, (match, key) => (values && key in values ? values[key] : match));
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

function base64ToBytes(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// A picture from the host as a canvas
function decodePicture(picture) {
  const { width, height, components } = picture;
  const source = unzlibSync(base64ToBytes(picture.data));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  const image = context.createImageData(width, height);
  const out = image.data;
  for (let i = 0, from = 0, to = 0; i < width * height; i++, from += components, to += 4) {
    if (components >= 3) {
      out[to] = source[from];
      out[to + 1] = source[from + 1];
      out[to + 2] = source[from + 2];
      out[to + 3] = components > 3 ? source[from + 3] : 255;
    } else {
      out[to] = out[to + 1] = out[to + 2] = source[from];
      out[to + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

// Slider + number; a typed number may pass the end of the slider
function Field({ label, value, limits, disabled, onChange }) {
  const [draft, setDraft] = React.useState(null);
  const commit = () => {
    if (draft !== null && draft.trim() !== "" && isFinite(Number(draft))) onChange(Number(draft));
    setDraft(null);
  };
  return (
    <label className="rough-field">
      <span className="rough-field-label">{label}</span>
      <input type="range" min={limits.min} max={limits.slider} step={limits.step} value={Math.min(limits.slider, value)} disabled={disabled}
        onChange={(event) => { setDraft(null); onChange(Number(event.target.value)); }} />
      <input type="number" min={limits.min} max={limits.max} step={limits.step} value={draft === null ? value : draft} disabled={disabled}
        onChange={(event) => { setDraft(event.target.value); if (event.target.value.trim() !== "" && isFinite(Number(event.target.value))) onChange(Number(event.target.value)); }}
        onBlur={commit} onKeyDown={(event) => { if (event.key === "Enter") commit(); }} />
    </label>
  );
}

export default function RoughEditor({ init, bridge }) {
  const t = React.useCallback((key, values) => fill((init.strings && init.strings[key]) || FALLBACK[key] || key, values), [init]);
  const [params, setParams] = React.useState(() => normalizeParams(init.params));
  const [choices, setChoices] = React.useState({});
  const [source, setSource] = React.useState("effect");
  const [view, setView] = React.useState(null);
  const [applying, setApplying] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [shown, setShown] = React.useState(null);
  const [notices, setNotices] = React.useState(init.notices || []);
  const canvasRef = React.useRef(null);
  const wrapRef = React.useRef(null);
  const [size, setSize] = React.useState(null);
  // The last picture of each source, and the state of the queue
  const pictures = React.useRef({});
  const queue = React.useRef({ running: false, wanted: null });
  const drag = React.useRef(null);
  const spaceRef = React.useRef(false);
  const [panning, setPanning] = React.useState(false);
  const latest = React.useRef({});

  const union = React.useMemo(() => init.targets.reduce((box, { box: b }) => ({
    left: Math.min(box.left, b.left), top: Math.min(box.top, b.top), right: Math.max(box.right, b.right), bottom: Math.max(box.bottom, b.bottom),
  }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }), [init]);

  const undecided = init.targets.filter((target) => target.choices && choices[target.id] === undefined);

  // The canvas follows the window, in screen pixels
  React.useLayoutEffect(() => {
    const update = () => {
      const wrap = wrapRef.current;
      if (!wrap) return;
      const ratio = window.devicePixelRatio || 1;
      setSize({ width: Math.max(1, Math.round(wrap.clientWidth * ratio)), height: Math.max(1, Math.round(wrap.clientHeight * ratio)), ratio });
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  // `view`: {x, y} the document point in the middle, `zoom` screen pixels per
  // document pixel; null fits the selected layers
  const current = size && (view || fitView(union, init.document, size));
  latest.current = { params, choices, source, view: current, size, applying };

  const draw = React.useCallback(() => {
    const canvas = canvasRef.current;
    const { view: at, size: to, source: which } = latest.current;
    if (!canvas || !at || !to) return;
    if (canvas.width !== to.width) canvas.width = to.width;
    if (canvas.height !== to.height) canvas.height = to.height;
    const context = canvas.getContext("2d");
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, to.width, to.height);
    const x = (value) => Math.round(to.width / 2 + (value - at.x) * at.zoom);
    const y = (value) => Math.round(to.height / 2 + (value - at.y) * at.zoom);
    context.fillStyle = "#fff";
    context.fillRect(x(0), y(0), x(init.document.width) - x(0), y(init.document.height) - y(0));
    const picture = pictures.current[which] || pictures.current.effect || pictures.current.original;
    if (!picture) return;
    const { rect } = picture;
    const left = x(rect.left);
    const top = y(rect.top);
    context.imageSmoothingEnabled = at.zoom < 1;
    context.drawImage(picture.canvas, left, top, x(rect.right) - left, y(rect.bottom) - top);
  }, [init]);

  // Ask for the picture the window shows now; resolves when it has it
  const pump = React.useCallback(async () => {
    const state = queue.current;
    if (state.running) return;
    state.running = true;
    setBusy(true);
    try {
      while (state.wanted) {
        const wanted = state.wanted;
        state.wanted = null;
        try {
          const picture = await bridge.request("view", wanted.request);
          pictures.current[wanted.request.source] = { key: wanted.key, rect: picture.rect, canvas: decodePicture(picture), request: wanted.request };
          setShown(wanted.key);
          setNotices((list) => list.filter((notice) => notice.key !== "roughPreviewFailed"));
        } catch (error) {
          setNotices((list) => list.filter((notice) => notice.key !== "roughPreviewFailed").concat({ key: "roughPreviewFailed", detail: error.detail || String(error.message || error) }));
        }
        draw();
      }
    } finally {
      state.running = false;
      setBusy(false);
    }
  }, [bridge, draw]);

  const makeRequest = React.useCallback(() => {
    const now = latest.current;
    if (!now.view || !now.size) return null;
    const rect = viewRect(now.view, now.size, init.document);
    if (!rect) return null;
    const request = { source: now.source, rect, size: pictureSize(rect, now.view.zoom), params: now.source === "effect" ? now.params : null, choices: now.source === "effect" ? now.choices : null };
    return { request, key: JSON.stringify(request) };
  }, [init]);

  // Any change draws what there is, and asks for what is missing
  React.useEffect(() => {
    draw();
    if (applying) return undefined;
    const wanted = makeRequest();
    if (!wanted) return undefined;
    const have = pictures.current[wanted.request.source];
    if (have && have.key === wanted.key) return undefined;
    const ask = () => { queue.current.wanted = wanted; pump(); };
    // While the page is being dragged around, once it rests
    const timer = setTimeout(ask, drag.current ? 120 : 30);
    return () => clearTimeout(timer);
  }, [params, choices, source, current && current.x, current && current.y, current && current.zoom, size, applying, draw, makeRequest, pump]);

  const change = (patch) => { if (!applying) setParams((old) => normalizeParams(Object.assign({}, old, patch))); };

  const apply = React.useCallback(async () => {
    if (latest.current.applying || undecided.length) return;
    // The settings are frozen here; the last preview catches up first
    const frozen = latest.current.params;
    const frozenChoices = latest.current.choices;
    setApplying(true);
    setSource("effect");
    latest.current.source = "effect";
    try {
      const wanted = makeRequest();
      while (queue.current.running) await new Promise((resolve) => setTimeout(resolve, 30));
      if (wanted && (!pictures.current.effect || pictures.current.effect.key !== wanted.key)) {
        queue.current.wanted = wanted;
        await pump();
      }
      await bridge.request("apply", frozen, frozenChoices);
    } catch (error) {
      const code = error.code && FALLBACK["roughError" + capital(error.code)] ? "roughError" + capital(error.code) : null;
      setNotices((list) => list.filter((notice) => notice.key !== "roughApplyFailed").concat({ key: "roughApplyFailed", detail: code ? t(code) : error.detail || String(error.message || error) }));
      setApplying(false);
    }
  }, [bridge, makeRequest, pump, t, undecided.length]);

  const cancel = React.useCallback(() => { if (!latest.current.applying) bridge.cancel(); }, [bridge]);

  // Space held: a drag moves the page (as in the SFX editor)
  React.useEffect(() => {
    const release = () => {
      spaceRef.current = false;
      setPanning(false);
    };
    const onKey = (event) => {
      if (event.key === "Escape") { event.preventDefault(); cancel(); }
      else if (event.key === " " && !(event.target && event.target.tagName === "SELECT")) {
        event.preventDefault();
        spaceRef.current = true;
        setPanning(true);
      }
    };
    const onKeyUp = (event) => { if (event.key === " ") release(); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", release);
    };
  }, [cancel]);

  const moveTo = (next) => { if (current) setView(panView(next, init.document)); };
  const actualSize = () => moveTo({ x: current.x, y: current.y, zoom: 1 });

  const onPointerDown = (event) => {
    // Space + drag, or the middle button
    if (!current || !(event.button === 1 || (event.button === 0 && spaceRef.current))) return;
    event.preventDefault();
    drag.current = { x: event.clientX, y: event.clientY, view: current };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event) => {
    const from = drag.current;
    if (!from) return;
    const k = size.ratio / from.view.zoom;
    moveTo({ x: from.view.x - (event.clientX - from.x) * k, y: from.view.y - (event.clientY - from.y) * k, zoom: from.view.zoom });
  };
  const onPointerUp = () => { drag.current = null; };
  // React's wheel listener is passive: preventDefault needs a native one
  const wheelRef = React.useRef(null);
  wheelRef.current = (event) => {
    event.preventDefault();
    if (!current) return;
    const { ratio } = size;
    const box = canvasRef.current.getBoundingClientRect();
    // Line and page deltas (deltaMode 1 and 2) in px
    const unit = (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? box.height || 600 : 1) * ratio;
    setView(wheelView(current, {
      deltaX: event.deltaX * unit, deltaY: event.deltaY * unit, alt: event.altKey, sideways: event.ctrlKey || event.metaKey,
      x: (event.clientX - box.left) * ratio - size.width / 2, y: (event.clientY - box.top) * ratio - size.height / 2,
    }, init.document));
  };
  React.useEffect(() => {
    const canvas = canvasRef.current;
    const listener = (event) => wheelRef.current(event);
    canvas.addEventListener("wheel", listener, { passive: false });
    return () => canvas.removeEventListener("wheel", listener);
  }, []);

  const wantedNow = makeRequest();
  const upToDate = !!wantedNow && !busy && pictures.current[source] && pictures.current[source].key === wantedNow.key;
  const count = init.targets.length;

  // Development builds: driven by scripts/roughLiveCheck.js
  if (process.env.TYPER_DEV === "1") {
    window.__roughDev = {
      state: () => ({ params, choices, source, view: current, size, busy, applying, upToDate, shown, count, notices, undecided: undecided.map((target) => target.id), pictures: Object.keys(pictures.current).map((key) => ({ source: key, rect: pictures.current[key].rect, width: pictures.current[key].canvas.width, height: pictures.current[key].canvas.height, params: pictures.current[key].request.params })) }),
      set: (patch) => { change(patch); return true; },
      source: (value) => { setSource(value); return true; },
      choose: (id, value) => { setChoices((old) => Object.assign({}, old, { [id]: value })); return true; },
      actual: () => { actualSize(); return true; },
      fit: () => { setView(null); return true; },
      // A real event on the canvas, at a point of it in CSS pixels
      canvasEvent: (type, x, y, options) => {
        const box = canvasRef.current.getBoundingClientRect();
        const values = Object.assign({ bubbles: true, cancelable: true, clientX: box.left + x, clientY: box.top + y, pointerId: 1 }, options);
        canvasRef.current.dispatchEvent(type === "wheel" ? new WheelEvent(type, values) : new PointerEvent(type, values));
        return true;
      },
      key: (type, key) => { window.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true })); return true; },
      pixels: (which, left, top, width, height) => {
        const picture = pictures.current[which];
        const data = picture.canvas.getContext("2d").getImageData(left - picture.rect.left, top - picture.rect.top, width, height).data;
        let binary = "";
        for (let i = 0; i < data.length; i += 4) binary += String.fromCharCode(data[i + 1]);
        return btoa(binary);
      },
      apply: () => { apply(); return true; },
      cancel: () => { cancel(); return true; },
    };
  }

  return (
    <div className={"rough-editor" + (applying ? " is-applying" : "") + (panning ? " is-panning" : "")}>
      <div className="rough-stage">
        <div className="rough-canvas-wrap" ref={wrapRef}>
          <canvas className="rough-canvas" ref={canvasRef} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} />
          <div className="rough-notices">
            {notices.map((notice, i) => (
              <div key={i} className="rough-notice" onClick={() => setNotices((list) => list.filter((entry) => entry !== notice))}>
                <span>
                  {t(notice.key, { layer: notice.layer, reason: notice.reason ? t("roughSkip" + capital(notice.reason)) : "" })}
                  {notice.detail ? " " + notice.detail : ""}
                </span>
                <span className="rough-notice-close">×</span>
              </div>
            ))}
          </div>
          <div className="rough-viewbar">
            <button type="button" className={source === "original" ? "is-active" : ""} disabled={applying} aria-pressed={source === "original"} onClick={() => setSource("original")}>{t("roughOriginal")}</button>
            <button type="button" className={source === "effect" ? "is-active" : ""} disabled={applying} aria-pressed={source === "effect"} onClick={() => setSource("effect")}>{t("roughEffect")}</button>
            <span className="rough-sep" />
            <button type="button" className={!view ? "is-active" : ""} onClick={() => setView(null)}>{t("roughFit")}</button>
            <button type="button" className={view && view.zoom === 1 ? "is-active" : ""} onClick={actualSize}>100%</button>
            <span className="rough-zoom">{current ? Math.round(current.zoom * 100) + "%" : ""}</span>
          </div>
        </div>
      </div>
      <div className="rough-side">
        <div className="rough-scroll">
          <div className="rough-label">{t("roughKind")}</div>
          <div className="rough-segments">
            {["fractal", "turbulence"].map((kind) => (
              <button type="button" key={kind} className={params.kind === kind ? "is-active" : ""} disabled={applying} aria-pressed={params.kind === kind} onClick={() => change({ kind })}>{t("rough" + capital(kind))}</button>
            ))}
          </div>
          <Field label={t("roughPeriod")} value={params.period} limits={init.limits.period} disabled={applying} onChange={(period) => change({ period })} />
          <Field label={t("roughScale")} value={params.scale} limits={init.limits.scale} disabled={applying} onChange={(scale) => change({ scale })} />
          <Field label={t("roughOctaves")} value={params.octaves} limits={init.limits.octaves} disabled={applying} onChange={(octaves) => change({ octaves })} />
          <button type="button" disabled={applying} onClick={() => change(DEFAULT_PARAMS)}>{t("roughReset")}</button>
          <div className="rough-hint">{t("roughReference", { width: init.reference.width, height: init.reference.height })}</div>
          <div className="rough-hint">{t("roughHelpView")}</div>
          {init.targets.filter((target) => target.choices).map((target) => (
            <label key={target.id} className="rough-choice">
              <span className="rough-hint">{t("roughChooseHint", { layer: target.name })}</span>
              <select aria-label={t("roughChoose")} disabled={applying} value={choices[target.id] === undefined ? "" : String(choices[target.id])}
                onChange={(event) => {
                  const value = event.target.value;
                  setChoices((old) => {
                    const next = Object.assign({}, old);
                    if (value === "") delete next[target.id];
                    else next[target.id] = value === "new" ? "new" : Number(value);
                    return next;
                  });
                }}>
                <option value="">{t("roughChooseEmpty")}</option>
                {target.choices.map((choice) => <option key={choice.index} value={choice.index}>{t("roughChooseItem", choice)}</option>)}
                <option value="new">{t("roughChooseNew")}</option>
              </select>
            </label>
          ))}
        </div>
        <div className="rough-footer">
          <div className="rough-status">{applying ? t("roughApplying") : busy ? t("roughRendering") : upToDate ? t("roughReady") : ""}</div>
          <div className="rough-buttons">
            <button type="button" disabled={applying} onClick={cancel}>{t("roughCancel")}</button>
            <button type="button" className="is-primary" disabled={applying || undecided.length > 0} onClick={apply}>{count === 1 ? t("roughApplyOne") : t("roughApply", { count })}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
