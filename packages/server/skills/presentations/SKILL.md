---
name: presentations
description: Design, build, search, edit, present, and export executive-grade PowerPoint-style slide decks (.deck.json, .pptx, and 16:9 PDF) inside ThinkRail Presentations with themes, transitions, charts, tables, SVG, 2D canvas diagrams, iframes, and annotated captures.
---

# ThinkRail Presentations (PowerPoint Lite)

Use ThinkRail's integrated Presentations engine (`presentation_*` tools) whenever the user asks to create, edit, find, present, or export a slide deck or PowerPoint presentation. Decks open in ThinkRail's interactive PowerPoint-Lite tab (live zoom, drag/resize, inline text editing, full-screen presentation mode with transitions/animations) and export cleanly to real PowerPoint (`.pptx`) and 16:9 PDF.

## Tools

- `presentation_list({ scope?, search?, tag?, sortBy?, sortOrder?, page?, pageSize? })`: Search existing decks by topic/title/tags (e.g. when the user says *"update the presentation about X"*). Also returns `availableThemes`.
- `presentation_get({ id })`: Inspect a deck's theme, metadata, and every slide/element.
- `presentation_create({ title, subtitle?, description?, scope?, themeId?, defaultTransition?, tags?, slides?, open? })`: Create a complete multi-slide deck on a `1280×720` (16:9) canvas and open it in a tab.
- `presentation_update({ id, title?, subtitle?, description?, tags?, themeId?, defaultTransition?, slides? })`: Update deck metadata, theme, transitions, or replace slides.
- `presentation_add_slide({ id, slide, index? })`: Insert a new slide at `index` (or at the end).
- `presentation_update_slide({ id, slideId, patch })`: Edit a single slide's title, backgroundColor, transition, speaker notes, or elements.
- `presentation_delete_slide({ id, slideId })`: Remove a slide.
- `presentation_reorder_slides({ id, slideIds })`: Reorder slides.
- `presentation_delete({ id })`: Delete a presentation.
- `presentation_export_pptx({ id, outputRelativePath? })`: Export to real PowerPoint (`.pptx`) with native charts, native tables, styled text boxes, embedded images, and speaker notes.
- `presentation_export_pdf({ id, outputRelativePath? })`: Export to a 16:9 widescreen PDF.
- `presentation_open({ id })`: Open the deck in ThinkRail's PowerPoint-Lite editor/presenter tab.

## Visual Design Craft (Adapted from Executive Deck Standards)

Never generate plain bullet lists on white slides. Design every deck intentionally:

### 1. Narrative & Pacing
- **One message per slide.** Every slide title states the takeaway (no trailing period).
- **Pyramid flow:** Cover slide → Executive Summary / Agenda → Focused thematic slides (mixing visuals, data, comparisons, architecture) → Conclusion & Actionable Next Steps.
- **Keep slides scannable:** 30–60 words max per content slide for live talks; place rich narrative in `slide.notes` (speaker notes).

### 2. Curated Color Palettes & Dominance
Pick a theme matching the topic instead of generic defaults:
- `midnight-executive` — deep navy `#0F172A`, electric sky `#38BDF8`, amber `#F59E0B` (tech/leadership)
- `editorial-light` — crisp white `#FFFFFF`, navy `#1E2761`, crimson `#E11D48` (reports/audits)
- `teal-trust` — clean slate `#F8FAFC`, deep teal `#028090`, mint `#02C39A` (finance/healthcare/SaaS)
- `forest-moss` — organic green `#2C5F2D` + moss `#97BC62` (education/sustainability)
- `coral-energy` — vibrant coral `#F96167` + navy `#2F3C7E` (marketing/launches)
- `ocean-gradient` — dark ocean `#0B1F33` + cyan `#06B6D4` + emerald `#34D399` (engineering/infra)
- `warm-terracotta` — warm editorial `#FAF8F5` + terracotta `#B85042` (brand/operations)
- `charcoal-minimal` — dark zinc `#18181B` + emerald `#22C55E` (developer/product)

**Contrast & Sandwich Pattern:** Use a dark background for the cover and closing slides and light/clean surfaces for dense data slides, or commit fully to dark with high-contrast text (`#F8FAFC` on `#0F172A`). Never put low-contrast text on colored surfaces.

### 3. Canvas Geometry (`1280 × 720`) & Spacing
- Maintain at least **64 px margins** on all sides (`x >= 64`, `y >= 48`, `x + width <= 1216`, `y + height <= 672`).
- Maintain **24–36 px gaps** between content blocks. Never let elements overlap unintentionally or text clip past its box.
- Consistent header placement on content slides: Title at `x: 64, y: 44, width: 1152, height: 64, fontSize: 38, fontWeight: "bold"`; optional eyebrow/subtitle right below or above.
- **Avoid AI clichés:** Never draw decorative horizontal lines under titles or thin colored accent stripes along card edges. Separate cards with subtle `backgroundColor` surface tints, rounded corners (`borderRadius: 14`), and generous whitespace.

### 4. Element Types on Every Slide
Vary layouts across consecutive slides (2-column split, 3-card KPI row, chart + commentary, screenshot + callouts, comparison table, canvas architecture diagram):

- **`text`**: `{ id, type: "text", role: "title"|"subtitle"|"body"|"caption"|"callout"|"stat", text, x, y, width, height, fontSize, fontWeight, color?, backgroundColor?, align?, bullets?, padding?, borderRadius?, animation? }`
- **`chart`**: `{ id, type: "chart", chartType: "bar"|"line"|"area"|"pie"|"donut"|"kpi", title?, labels: [...], series: [{ name, values: [...], color? }], unit?, showLegend?, showValues?, x, y, width, height }`
- **`table`**: `{ id, type: "table", headers: [...], rows: [[...]], x, y, width, height, headerBg?, headerColor?, rowBg?, altRowBg?, textColor?, fontSize? }`
- **`image`**: `{ id, type: "image", src: "/api/studio-media/...", mediaId?, alt?, fit: "contain"|"cover", borderRadius: 12, x, y, width, height }` — pair with `media_capture_*` and `media_annotate_image` for real app/API screenshots!
- **`shape`**: `{ id, type: "shape", shape: "rect"|"roundRect"|"ellipse"|"line"|"arrow", fill?, stroke?, strokeWidth?, borderRadius?, x, y, width, height }`
- **`svg`**: `{ id, type: "svg", markup: "<svg ...>...</svg>", title?, x, y, width, height }` — custom icons, logos, flow diagrams.
- **`canvas`**: `{ id, type: "canvas", title?, backgroundColor?, commands: [...], x, y, width, height }` — 2D canvas commands (`grid`, `rect`, `circle`, `line`, `arrow`, `polygon`, `text`) rendered on real HTML5 `<canvas>` in ThinkRail and rasterized to crisp PNG for `.pptx`/PDF.
- **`iframe`**: `{ id, type: "iframe", url? or html?, title?, x, y, width, height }` — sandboxed live web embed for interactive demos.

### 5. Transitions & Subtle Animations
- Set `defaultTransition` (`"fade"` or `"slide"` work best for executive decks; `"zoom"`/`"flip"` sparingly for reveals).
- Use `animation` (`"fade"`, `"rise"`, `"scale"`, `"slide-left"`) lightly on key focal elements so presenting feels polished without distraction.
