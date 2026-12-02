// The rough edges window's view of the page. A view is the document point in
// the middle of the window, {x, y}, and `zoom`, screen pixels per document
// pixel. At 100% one screen pixel is one pixel of the page; past it, the
// page's own pixels are shown larger, never a smaller picture enlarged.

const PADDING = 0.08;

// All of `box` in the window, never above 100%
export function fitView(box, page, size) {
  const width = Math.max(1, box.right - box.left) * (1 + PADDING * 2);
  const height = Math.max(1, box.bottom - box.top) * (1 + PADDING * 2);
  return panView({ x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2, zoom: Math.min(1, size.width / width, size.height / height) }, page);
}

// The middle stays on the page
export function panView(view, page) {
  return {
    x: Math.max(0, Math.min(page.width, view.x)),
    y: Math.max(0, Math.min(page.height, view.y)),
    zoom: view.zoom,
  };
}

// The wheel, as in the SFX editor: up and down; with Ctrl (Cmd) left and
// right; with Alt zoom around the pointer. `wheel`: deltas in screen pixels
// and the pointer from the window's middle, in screen pixels.
export const ZOOM = { min: 0.02, max: 32 };

export function wheelView(view, wheel, page) {
  if (wheel.alt) {
    // Some systems send Alt+wheel sideways
    const delta = Math.max(-300, Math.min(300, wheel.deltaY || wheel.deltaX));
    const zoom = Math.max(ZOOM.min, Math.min(ZOOM.max, view.zoom * Math.exp(-delta / 400)));
    const k = 1 / view.zoom - 1 / zoom;
    return panView({ x: view.x + wheel.x * k, y: view.y + wheel.y * k, zoom }, page);
  }
  const dx = wheel.sideways ? wheel.deltaY || wheel.deltaX : wheel.deltaX;
  const dy = wheel.sideways ? 0 : wheel.deltaY;
  return panView({ x: view.x + dx / view.zoom, y: view.y + dy / view.zoom, zoom: view.zoom }, page);
}

// The part of the page in sight, in whole pixels; null when there is none
export function viewRect(view, size, page) {
  const halfWidth = size.width / view.zoom / 2;
  const halfHeight = size.height / view.zoom / 2;
  const rect = {
    left: Math.max(0, Math.floor(view.x - halfWidth)),
    top: Math.max(0, Math.floor(view.y - halfHeight)),
    right: Math.min(page.width, Math.ceil(view.x + halfWidth)),
    bottom: Math.min(page.height, Math.ceil(view.y + halfHeight)),
  };
  return rect.right > rect.left && rect.bottom > rect.top ? rect : null;
}

// How large Photoshop draws it: at 100% pixel for pixel
export function pictureSize(rect, zoom) {
  const k = Math.min(1, zoom);
  return { width: Math.max(1, Math.round((rect.right - rect.left) * k)), height: Math.max(1, Math.round((rect.bottom - rect.top) * k)) };
}
