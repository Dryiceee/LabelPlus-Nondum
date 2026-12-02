// Which layers the preview can draw as one smart object. All the targets get
// the same displacement at the same place, so drawn together they look as
// they do one by one, as long as moving them together changes nothing else:
// no other layer that overlaps them may lie in between.

const inflate = (box, margin) => ({ left: box.left - margin, top: box.top - margin, right: box.right + margin, bottom: box.bottom + margin });
const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

// `leaves`: the visible layers, top first, {id, box, target, own, container}
//   target     one of the window's layers
//   own        a target to be drawn alone (blend mode, clipping...)
//   container  the group whose look it shares; layers of two containers are
//              never put together
// `margin`: how far the displacement may reach. Returns the targets' IDs in
// batches, each top first. A batch takes the place of its topmost layer.
export function planBatches(leaves, margin) {
  const batches = [];
  for (const leaf of leaves) {
    const box = leaf.box ? inflate(leaf.box, margin) : null;
    let home = null;
    if (leaf.target) {
      if (!leaf.own && box) {
        home = batches.find((batch) => !batch.own && batch.container === leaf.container && !batch.between.some((other) => overlaps(other, box))) || null;
      }
      if (home) home.ids.push(leaf.id);
    }
    // Only the targets spread
    const taken = leaf.target ? box : leaf.box;
    if (taken) batches.forEach((batch) => { if (batch !== home) batch.between.push(taken); });
    if (leaf.target && !home) batches.push({ ids: [leaf.id], own: !!leaf.own, container: leaf.container, between: [] });
  }
  return batches.map((batch) => batch.ids);
}
