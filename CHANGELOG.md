# Changelog

## 1.2.9

- Applying a style no longer deletes the end of a text. Point text went through a text box sized from the font size alone; with tracking, a horizontal scale or a layer scaled by free transform the box was too small, and Photoshop deletes what does not fit when it turns a box back into point text (测试测试测试 became 测试测). Point text is now written directly, and converting between point and paragraph text first makes room for every line. Text already cut stays cut: undo it with History, or type it again.
- Paragraph text: when a style makes the text larger, the box grows with it instead of hiding the last lines.
- Pasting into a small selection keeps the whole text, which may then extend past the selection.
- The notice shown when Photoshop blocks the panel because no Adobe account is signed in is rewritten: what to do first, then the running Photoshop version and which versions require signing in (27.7 to 28.0; 27.6 and earlier do not).

## 1.2.8

- Installer: where Creative Cloud is installed, its plugin installer now installs LabelPlus-Nondum, and the result is checked. Until now only Photoshop's plugin list had the new version, and Creative Cloud rewrites that list from its own record when it installs another plugin (TypeR, for example): LabelPlus-Nondum then went back to an older version or disappeared. When Creative Cloud does not take the installation, the plugin is installed as before and the installer says so.
- Update from the panel: it really goes through Creative Cloud now. Creative Cloud's installer ignored the command the update gave it and still answered with success, so every update on Windows was installed by hand and Creative Cloud kept its old version on record. A copy it installs under Program Files is accepted as well. As before, the new version loads at Photoshop's next start. The update to this version still runs the old code: install this one with the installer (one command, or install_win.cmd) to put Creative Cloud's record right.
- Installer: it no longer stops with "Unsupported registered TypeR path" when Creative Cloud registered an earlier copy under Program Files.
- Panel start (GitHub issue 2, "could not display its interface"): a slow WebView now gets 30 s and is no longer hidden or restarted, so a late start still opens the panel (Photoshop 27.7 can take long). When it does not come, the notice reads Photoshop's UXP log and names the cause: Photoshop refusing WebViews to third-party plugins (no signed-in Adobe account, enterprise or offline licences, modified installations, or the first seconds after Photoshop starts), or a missing WebView2 runtime, with an Install WebView2 button. The notice says LabelPlus-Nondum instead of TypeR, in Chinese for a Chinese Photoshop, and asks for a report on GitHub. Ported from TypeR 3.0.2–3.0.5, without TypeR's second interface for a refused WebView.

## 1.2.7

- Rough edges (毛边), from the new button next to SFX: select text layers, shape layers (SFX or Photoshop's own) or smart objects (several are fine) and set one roughness for all of them, with a preview on the page, the original for comparison, and a 100% view. Noise (fractal by default, or turbulence), base period, strength and octaves are those of yuri-project.net's rough edges tool. Apply gives each layer its own smart object with a native Displace smart filter, in one undo step. Strength and grain are the same on a short word and a long sentence. Text and SFX stay editable inside the smart object, and the filter is applied again. Open the window again on those layers to change the settings: only the filter the plugin added is updated, the layer's other smart filters stay as they are. The displacement map is embedded, so the PSD renders again on another machine.

## 1.2.6

- 处理整章 and Align in the main panel centre each text on the point TypeR 3.0.5 uses. In a single bubble that is the centroid of the bubble without its tail, so a bump or a thick tail stub weighs by its area instead of pulling the middle of the box. In a chamber of a double or triple bubble it is halfway between that centroid and the middle of the chamber's box, which sets the text nearer the neck, as typesetters do. Which bubble and which chamber a text goes to is unchanged. A single text in a double bubble goes to the middle of its own chamber, never to the neck between the two. Where the point is uncertain (a label right on the neck, a shape read as two bubbles touching, bubbles split only by the fallback), the text lands where it did before. 生成 PSD still places the text on the label point.
- SFX editor, free transform: drag anywhere outside the selected character's frame to turn it, with a curved arrow cursor for each quarter around the frame, as in Photoshop. Ctrl+drag inside the frame moves the character; Ctrl+click still takes it out of the selection.
- SFX editor: rotation, size and the panel's fields use the middle of each character's frame, free transform included, as Photoshop does, instead of where the character was before the transform. Several selected characters turn about the box around their frames.

## 1.2.5

- Style editor: a "Standard Vertical Roman Alignment" checkbox (Photoshop's 标准垂直罗马对齐方式), so Latin letters, digits and ?! stand upright in vertical text. New styles start with it on, whether made from scratch, from a layer, by FontScanR or from a tool preset. Existing styles keep what they had: open one and tick the box to change it.
- A style added from a layer is named after the font's Chinese name in a Chinese interface (微软雅黑 40, not Microsoft YaHei 40), as FontScanR names its styles.
- Settings > General > Centering: "Center after classic paste" (off, in the bubble, multi bubble). Until now only an unbound shortcut could change it, so once off it could not be turned back on from the panel.
- SFX editor, free transform for one character: select a single character to get a frame like Photoshop's, with a handle on each corner and side. Drag a corner or side to stretch it, Shift+corner to scale it from the middle, Ctrl+corner to distort it, Ctrl+side to skew it, and drag just outside a corner to turn it. The transform is saved with the layer and goes into the shape on Apply. With several characters selected, the knob and corner work as before.
- SFX editor, page view: the wheel scrolls up and down, Ctrl+wheel left and right, Alt+wheel zooms around the pointer.
- SFX editor: dragging the dashed line moves the whole SFX even where it crosses a character. Before, the character took the click. A click on the line without dragging still selects the character under it, and a selected character keeps its own drag.
- SFX editor: the layer shortcut hints are gone. PageUp / PageDown still switch layers.

## 1.2.4

- Ruby notes on a text layer scaled with free transform: Apply no longer shrinks the base by the layer's scale (17.6 pt became 4 pt at 436 %), and the notes get the size the editor showed instead of a fraction of it, so the result matches the preview. A base already shrunk by 1.2.3 comes back with History (undo the 行间注 step).

## 1.2.3

- Ruby notes (行间注), from the new button next to SFX: select a point text layer, drag over characters in the window and type a note for them. Vertical text gets its notes on the right, horizontal text above. Notes take the base's font, colour and layer style. Each note has an alignment (spread by default, centre, start; spread shares the room out 1-2-1, half a gap at each end, or 0-1-0, flush with both ends), an overflow mode for notes longer than their characters (shrink by default, squeeze, overhang, or spread the base), a size, a ratio and a gap. Where a note needs room, the base's line spacing grows so it does not run into the next column. The preview shows the base moved where Apply will put it, with its colour and stroke, and undoes with Ctrl+Z (redo: Ctrl+Shift+Z or Ctrl+Y). Apply puts the base and the notes in a group, in one history step. The notes are saved with the PSD: open the group again after editing or moving the base, and the notes re-align to it. Paragraph, warped and rotated text are not supported.
- LabelPlus import window: the style list under each group tab picks and shows that group's own style. Clicking the highlighted style keeps it, opening the window no longer gives the group the panel's current style, and 「默认样式」 clears the group's style instead of setting the library's first one.
- The bundled hyphen library is gone (only hidden TypeR features used it).

## 1.2.2

- SFX editor: several layers at once. Select text layers (or SFX layers made earlier) and click the lightning button: all of them open together. Each is drawn on the page; click one, or pick it from the layer list (PageUp / PageDown), to edit it. Each keeps its own settings and undo. Apply writes every layer in one history step, so one undo reverts them all; Cancel leaves them all as they were. Layers in the selection that are not text or SFX layers are left out, with a note in the editor.
- A text layer scaled with free transform now gives the size the Character panel shows (75.4 pt, not the 18 pt Photoshop stores before the transform), leading and baseline shift included: in a style made from the layer, in the style editor and in FontScanR.

## 1.2.0

- SFX editor (the lightning button at the bottom of the panel), modelled on TypeR Studio's SFX tool: lays out the selected Chinese text layer as a sound effect along a line, an arc or a hand-drawn path, with spacing, character rotation and first/last character sizes, and per-character move, rotate and resize.
- Select characters with a marquee, a click or Shift+click to edit just those. The diamond in the middle of a selection bends only that stretch; an end square dragged with a selection bends the path where the selection starts, and the characters before it stay put.
- Bends add Bézier anchors: click one to show its handles, drag them into an S curve, Alt+drag to move one side only. Reshaping the path leaves the characters outside the changed part where they are.
- Apply replaces the text layer by one native shape layer in its place, drawn from Photoshop's own outlines of the font (holes kept); the fill colour and anchors stay editable in Photoshop. One undo reverts an Apply; Cancel leaves the document as it was.
- The settings are saved with the PSD in the layer's metadata, so the layer opens again in the editor; a layer moved in Photoshop is followed.

## 1.1.1

- Folder locks: every folder, Unsorted included, locks and unlocks from its header or its right-click menu. A locked folder keeps its styles: none can be deleted, edited or moved in or out.
- Unsorted is a folder like the others, with every folder action. Styles without a folder land in it.
- Right-click a folder to delete it; Shift+click deletes its styles too.
- Several styles at once: Ctrl+click adds or removes one, Shift+click takes a run of one folder. The chosen styles move by drag, and copy, paste and delete together from the right-click menu.
- FontScanR names the proposed styles after the fonts' Chinese names in a Chinese interface, and keeps every layer style of the scanned layers (drop shadow, glows, overlays…), as a style made from a layer does.
- Layer styles set to use the global light are read with the document's angle, so a style made from a layer shows and applies the angle Photoshop shows. Styles saved before keep the old angle until read again.
- The LabelPlus window no longer has "Try on the open document".

## 1.1.0

1.0.0 has no update in the panel: update it once by hand, with `installer\update_win.cmd` from LabelPlus-Nondum.zip or by installing again. From 1.1.0 on, new versions are offered in the panel.

- Page bar under Align: pick a folder of PSDs (the last LabelPlus import's, or any) and turn through it with ◀ ▶ or a page list. The project goes by the name of the folder holding it; recent projects are listed when none is open.
- A page turn saves the page left behind and keeps it open, so its history stays. A reminder comes five pages before the limit (20 open pages by default, set in Settings); past it, the page looked at longest ago is saved and closed. Files opened by hand count too.
- Several projects at once: the bar follows the active document, the limit counts every project, and closing a project asks first.
- Previous and next page shortcuts, the last page of each project remembered, and the first page opened after a LabelPlus import (a setting).
- PSDs a LabelPlus import is about to overwrite are closed first without saving, after asking.
- Updates: LabelPlus-Nondum checks this repository's releases once a day and offers to install a newer version. Automatic installation stays off unless you turn it on in Settings.

## 1.0.0

First release of LabelPlus-Nondum, built on TypeR 3.0.1. Windows only.

- Import a LabelPlus translation into a whole chapter of PSDs: one layer group per LabelPlus group, vertical point text, the translator's line breaks kept, each page opened once.
- A style per group, chosen in the import window, which holds the full style editor.
- Centring in the bubble from the label point: tails are ignored, connected bubbles are split by label, and text that does not fit stays centred at its size.
- Whitening per group: the bubble and its lettering filled with the bubble's own colour on a layer of its own. Screentone, grey and nested areas are left alone and reported.
- Text replacements as options, with defaults and your own rules.
- Align in the main panel centres each selected text layer on its own bubble.
- Styles keep every layer style (drop shadow, glows, overlays…) beside the stroke, and a style can be made from a selected text layer.
- Settings reduced to General, Shortcuts, Appearance and Data; TypeR's script, smart paste, guides and help are hidden or removed.
- Simplified Chinese interface.

TypeR's own history is at https://github.com/ScanR/TypeR/blob/master/CHANGELOG.md.
