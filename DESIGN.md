---
name: grimoire viewer
description: A night chart of the knowledge base; calm slate ground, one depth ramp for impact, flow drawn only where the eye is.
colors:
  slate-ground: "#15181d"
  slate-raised: "#1a1e24"
  slate-lifted: "#20252c"
  slate-selected: "#282e36"
  wire-well: "#101317"
  hairline: "#252a32"
  hairline-firm: "#313842"
  hairline-strong: "#414955"
  ink: "#e4e6e8"
  ink-soft: "#c5cad0"
  muted: "#9ba4ae"
  faint: "#7d8691"
  depth-read-only: "#55606e"
  depth-state-changing: "#7f9cbf"
  depth-noisy: "#cbd9e8"
  depth-destructive: "#d0749f"
  rose: "#d0749f"
  sea-glass: "#86c2b4"
  coral: "#e08a7f"
  amber: "#d6a35c"
  variable-blue: "#9fbbd8"
typography:
  chart-name:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "19px"
    fontWeight: 600
    lineHeight: 1.2
  headline:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: 1.3
  title:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "16.5px"
    fontWeight: 600
    lineHeight: 1.32
  body:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "13.5px"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
  reading:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.6
  id:
    fontFamily: "ui-monospace, 'SF Mono', SFMono-Regular, 'JetBrains Mono', 'Cascadia Mono', Menlo, Consolas, monospace"
    fontSize: "12.5px"
    fontWeight: 500
    lineHeight: 1.5
  numeral:
    fontFamily: "ui-monospace, 'SF Mono', SFMono-Regular, 'JetBrains Mono', 'Cascadia Mono', Menlo, Consolas, monospace"
    fontSize: "19px"
    fontWeight: 600
    lineHeight: 1
  label:
    fontFamily: "ui-monospace, 'SF Mono', SFMono-Regular, 'JetBrains Mono', 'Cascadia Mono', Menlo, Consolas, monospace"
    fontSize: "10.5px"
    fontWeight: 400
    letterSpacing: "0.06em"
  wordmark:
    fontFamily: "ui-monospace, 'SF Mono', SFMono-Regular, 'JetBrains Mono', 'Cascadia Mono', Menlo, Consolas, monospace"
    fontSize: "15px"
    fontWeight: 600
    letterSpacing: "0.01em"
rounded:
  sm: "8px"
  md: "12px"
  lg: "16px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.slate-ground}"
    rounded: "{rounded.pill}"
    height: "38px"
  button-primary-hover:
    backgroundColor: "#ffffff"
  button-pill:
    backgroundColor: "{colors.slate-raised}"
    textColor: "{colors.ink-soft}"
    rounded: "{rounded.pill}"
    height: "30px"
    padding: "0 14px"
  button-pill-hover:
    backgroundColor: "{colors.slate-lifted}"
  segmented-on:
    backgroundColor: "{colors.slate-selected}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    height: "26px"
    padding: "0 13px"
  input-filter:
    backgroundColor: "{colors.slate-raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    height: "34px"
    padding: "0 8px 0 14px"
  input-filter-focus:
    backgroundColor: "{colors.slate-lifted}"
  pillar-cell:
    backgroundColor: "{colors.slate-raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "10px 12px 11px"
  pillar-cell-selected:
    backgroundColor: "{colors.slate-lifted}"
  table-row:
    textColor: "{colors.ink}"
    rounded: "10px"
    height: "32px"
    padding: "0 12px"
  table-row-selected:
    backgroundColor: "{colors.slate-lifted}"
  preview-pane:
    backgroundColor: "{colors.slate-raised}"
    rounded: "{rounded.lg}"
    padding: "20px 22px 22px"
  tier-chip-textbook:
    textColor: "{colors.amber}"
    rounded: "10px"
    padding: "1px 8px"
  handoff-row:
    textColor: "{colors.rose}"
    rounded: "{rounded.sm}"
    padding: "8px 10px"
  wire-block:
    backgroundColor: "{colors.wire-well}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "8px 0"
---

# Design System: grimoire viewer

## Overview

**Creative North Star: "Night Chart, quieted"**

The viewer charts the knowledge base the way a night nautical chart charts water: a calm, low-chroma slate ground for a dim room beside a terminal, a single depth ramp that says how deep an action goes, and flow drawn as soft curves only where the eye already is. It is an operating surface for practitioners mid-engagement, so it is dense and quiet: one-line rows, hairline rules, pill controls, and color spent only on meaning.

Two families share the page and never trade jobs. Names (target, pillars, sections) are upright system sans at semibold, separated from rows by weight, space and a hairline, never by a decorative face. Anything an agent would type (ids, payloads, counts, variables) is mono. Prose is the system sans. The world explicitly refuses the green-on-black terminal and the boxed disassembler listing it replaced.

Motion is the signature: focus flows. Hovering or selecting a playbook eases in its pivot curves and draws its handoff chords; views cross-fade on an exponential ease-out; reduced motion swaps instantly.

**Key Characteristics:**
- Dark slate tonal ladder (four steps) instead of shadows for structure.
- One depth ramp encodes impact, shallow grey to pale, with destructive in rose.
- Rose is reserved for handoffs and destructive hazard.
- Semibold sans names, mono machine text, regular sans prose.
- Pills for controls, soft 8/12/16px corners for surfaces, hairlines for rules; no cards in cards.
- System font stacks only; the page makes no request but `/kb-bundle.json`.

## Colors

A near-monochrome slate night with a misty blue-grey ramp and four small signal hues, each with one meaning.

### Primary
- **Chart Ink** (`ink`): the primary action (the "Open playbook" pill is ink on slate), titles, ids, the focused step number. The interface's strongest voice is light, not hue.

### Secondary
- **Handoff Rose** (`rose`): cross-playbook handoffs (chords, branch rows, `on_*` labels, related-row wash at 11% alpha) and the destructive end of the depth ramp. Nothing else.

### Tertiary
- **Sea-glass** (`sea-glass`): lab proof. `lab_verified` stamps, proof column, success arcs, success indicators, verified ends.
- **Textbook Amber** (`amber`): the textbook tier. Tier chip, the textbook switch, hidden-count notes, note fields, low confidence.
- **Coral** (`coral`): failure. Dashed failure arcs, negative ends, undeclared variables, missing step targets.
- **Variable Blue** (`variable-blue`): dataflow. `{{var}}` tokens on the wire and IN/OUT variable pills; also the focus outline.

### Depth Ramp
- **Read-only shallows** (`depth-read-only`), **State-changing water** (`depth-state-changing`), **Noisy pale** (`depth-noisy`), **Destructive** (`depth-destructive`, the same rose). Used as step dots, impact strips, impact mix bars, and the impact tag beside each step.

### Neutral
- **Slate Ground** (`slate-ground`): page, top bar, sticky heads.
- **Slate Raised / Lifted / Selected** (`slate-raised`, `slate-lifted`, `slate-selected`): the tonal ladder; rest, hover/focus, and on-state respectively.
- **Wire Well** (`wire-well`): the one surface darker than ground, for request listings.
- **Hairlines** (`hairline`, `hairline-firm`, `hairline-strong`): dividers, control borders, hover borders.
- **Ink Soft / Muted / Faint** (`ink-soft`, `muted`, `faint`): secondary text, metadata, and the quietest labels.

### Named Rules
**The Rose Reserve Rule.** Rose means a handoff or destructive hazard. A primary action, a link, a selection or a brand accent is never rose; the main button is ink.

**The One Ramp Rule.** Impact is encoded by the depth ramp and only by it. Do not introduce a second scale (traffic lights, heat colors) for severity.

**The One Meaning Per Hue Rule.** Sea-glass is proof, amber is textbook, coral is failure, blue is data. A hue that means one thing is not borrowed for decoration.

## Typography

**Display Font:** none. Names use the system sans at 600; there is no serif or italic display voice.
**Body Font:** system sans (`system-ui`, -apple-system, Segoe UI, Roboto)
**Label/Mono Font:** system mono (`ui-monospace`, SF Mono, JetBrains Mono, Cascadia Mono, Menlo, Consolas)

**Character:** A semibold sans names places on the chart; a crisp mono carries every machine string; the same sans at regular weight does the explaining. Tabular numerals throughout.

### Hierarchy
- **Chart name** (sans 600, 19px, 1.2, -0.01em): the target line in the overview; steps down to 16px (listing head), 14px (playbook section heads), 13px (pillar group heads, graph target, overview cells at 500) and 12px (graph pillar labels at 500).
- **Headline** (sans 600, 20px, 1.3, balanced wrap): playbook title in the meta column.
- **Title** (sans 600, 16.5px, 1.32): preview pane title.
- **Body** (sans 400, 13.5px, 1.5): the default UI text; 12 to 12.5px for metadata.
- **Reading** (sans 400, 14px, 1.6, max 78ch): step intent prose.
- **Id** (mono 500, 12.5px): playbook ids in rows; step ids rise to mono 600 14px.
- **Numeral** (mono 600, 19px, 1): pillar counts.
- **Label** (mono 10.5px, 0.06em, uppercase): sortable table column headers only.
- **Wordmark** (mono 600, 15px, lowercase "grimoire"): the only brand mark; there is no logo.

### Named Rules
**The Three Voices Rule.** Semibold sans names, mono is anything an agent would type, regular sans explains. A pillar group head always sits after a hairline and extra space, with a count chip, so it never reads as a row. A machine string is never set in sans; a pillar name is never set in mono.

**The System Stack Rule.** Every face is a system stack. No web font, no font request: the viewer fetches nothing but `/kb-bundle.json`.

## Layout

A full-height app shell: 56px top bar, a flexible body, a 30px mono status line. Edges sit at 24px on desktop and 14px on mobile. The Surface Map stacks a fixed overview band (target line, then auto-fit pillar cells, min 128px) over a two-column body: a one-line table (`minmax(0,1fr)`) beside a 320 to 400px preview pane. Graph mode swaps the table for a radial chart beside a 300 to 380px side list. The playbook view is a 300 to 380px meta column against a scrolling listing with a left gutter for pivot curves.

Density is high and even: rows are 32px, list items 24 to 28px, controls 30 to 34px. Spacing steps on a 4px base (4, 8, 12, 16, 24), with 6/10/14px used inside compact controls.

Responsive: at 1100px the preview pane and the title and handoff columns drop, and graph mode stacks. At 820px the top bar wraps with the filter full-width, the overview cells become a horizontal scroll-snap strip (148px), rows become two-line rows (id and proof over title and strip), and the playbook view becomes one column with the meta above the listing.

## Elevation & Depth

Depth is tonal. Surfaces step up the slate ladder (ground, raised, lifted, selected) and are separated by hairlines. Shadows are rare and soft, used only when something is genuinely lifted off the chart.

### Shadow Vocabulary
- **Raised selection** (`box-shadow: 0 12px 40px -12px rgba(0,0,0,0.55), 0 2px 8px -2px rgba(0,0,0,0.35)`): the selected pillar cell.
- **Primary lift** (`box-shadow: 0 6px 20px -10px rgba(0,0,0,0.7)`, deepening on hover): the ink primary pill.
- **Modal** (`box-shadow: 0 30px 80px -20px rgba(0,0,0,0.7)`): the command palette, over a 60% slate scrim with a 6px blur.

### Named Rules
**The Tonal Ladder Rule.** Hover moves one step up the ladder; selection moves two and may add a hairline border. Depth is never faked with a hard or offset shadow.

## Shapes

Soft corners and pills. Surfaces use 8px (inline wells, signal chips, handoff rows), 12px (pillar cells, wire blocks, stamps) and 16px (preview pane, palette, step blocks). Every control is a full pill: buttons, segmented toggles, the filter, the switch, tags and tier chips. Step numbers, step dots and graph nodes are circles; step-path dots are 7 to 10px. Flow is drawn as smooth curves (gutter arcs, graph chords), never right-angled connectors. Failure is a dashed stroke.

## Components

### Buttons
- **Shape:** full pill.
- **Primary:** ink fill, slate text, 600 weight, 38px tall, soft lift shadow; hover goes white and rises 1px. One per view ("Open playbook").
- **Pill (secondary):** raised slate fill, firm hairline border, ink-soft text, 30px; hover lifts one ladder step and strengthens the border.
- **Ghost pills** (jump, switch, back, "All pillars"): transparent with a firm hairline, muted text; hover strengthens border and text to ink.
- **Text link:** ink-soft, underlined in a strong hairline at 3px offset.

### Segmented Toggle
- A pill track on ground with a firm hairline and 3px inset; the on segment is a selected-slate pill with ink text. Used for List / Graph.

### Inputs / Fields
- **Filter:** a 34px pill on raised slate with a firm hairline; focus-within moves it one step up and strengthens the border. Carries a `/` key hint.
- **Focus (global):** 2px variable-blue outline at 2px offset.

### Chips
- **Tier chip:** mono 600 10.5px pill; core is ink-soft on selected slate, textbook is amber on amber wash.
- **Tag:** mono 11.5px pill on lifted slate.
- **Dataflow pill:** mono 12px in variable blue; IN is hairline-bordered, OUT is filled with the blue wash.

### Pillar Cell (signature)
- 12px raised-slate tile: sans 500 name, mono numeral count, amber `+N textbook`, neutral verified ratio, and a 6px impact mix bar on the depth ramp. Selected is lifted, bordered and carries the raised shadow.

### Table Row
- 32px one-line row, 10px corners: mono id, muted title, a step strip (one ramp dot per step, ends as rings colored by outcome), rose handoff mark, mono proof. Hover is raised; selected is lifted with a firm border; rows related by handoff take the rose wash.

### Preview Pane / Step Block
- The preview is a 16px raised panel. Step blocks in the playbook are open sections on a hairline, never boxed; focus fills the block with raised slate and inverts the round step number to ink.

### Wire Listing
- The darkest well (`wire-well`), 12px corners, numbered lines, mono 12.5/1.6. Methods ink bold, headers in state-changing blue, `{{vars}}` in variable blue, expectations sea-glass, comments faint italic. A copy button appears on line hover.

### Pivot Gutter (signature)
- Curved arcs in the listing gutter join steps: sea-glass for on_success, dashed coral for on_failure, muted for on_completion; handoffs are rose. When a step is focused, other arcs drop to 22% opacity and the focused arcs thicken.

### Command Palette
- 640px modal on raised slate, 16px corners, 54px input row, active item on selected slate, rose handoff counts, key-hint footer.

## Do's and Don'ts

### Do:
- **Do** keep the primary action ink on slate (`ink` on `slate-ground`), one per view.
- **Do** encode impact only with the four-step depth ramp, as dots, strips or mix bars.
- **Do** set pillar and section names in the semibold sans and every id, payload, variable and count in mono.
- **Do** separate surfaces with the slate ladder and 1px hairlines before reaching for a shadow.
- **Do** draw flow as smooth curves, and draw it only for what is focused or selected.
- **Do** keep the wordmark lowercase mono "grimoire", with no logo.
- **Do** honor reduced motion: transitions and animations collapse to instant.

### Don't:
- **Don't** use rose for anything but handoffs and destructive hazard.
- **Don't** load web fonts or any asset other than `/kb-bundle.json`.
- **Don't** box step blocks or nest cards inside cards.
- **Don't** return to the green-on-black terminal or the boxed disassembler listing.
- **Don't** use hard or offset shadows.

## Quiet-pass amendments (2026-12-08)

- Depth ramp re-tuned so brightness follows risk: read_only `#55606e`, state_changing `#6f87a3`, noisy `#95a9be`, destructive rose `#d0749f`. Only destructive is a loud mark.
- Row step strips show working steps only; END rings live in the preview step path and the playbook view.
- Proof is neutral (`faint`) when lab_verified; colour is kept for the exceptions (amber textbook).
- The overview stats line is one neutral voice; cells drop the namespace line (it stays in the tooltip and group heads).
- The HANDOFFS column is hidden when no visible row has a handoff.

## Colour-role amendments (2026-12-08, second pass)

- Impact must read at a glance: read_only `#55606e`, state_changing `#6f87a3`, noisy amber `#e0a54f`, destructive pink `#e2679b`. Noisy and destructive are the only warm marks on a row.
- Handoffs have their own hue, violet `--hand #a596ee`, everywhere: legend, playbook branches, graph chords, row markers, palette. Rose/pink now means destructive only.
- on_failure is a clear red `--fail #ec7a68`, dashed; it never shares a colour with handoffs.
- Textbook is a status, not a warning: low-chroma sand `--tb #b5ab95`, with a dashed ring in the graph. Amber is reserved for caution (noisy, gotchas).
- Every truncated id carries its full id and title on hover (list rows, graph leaves).

