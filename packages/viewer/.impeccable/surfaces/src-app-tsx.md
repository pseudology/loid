---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: ["src/SurfaceMap.tsx","src/PlaybookView.tsx"]
---

# Surface brief: grimoire viewer (Surface Map + playbook view)

Mode: Operate. Practitioners mid-engagement in a dim room beside a terminal and proxy; the job is the fast path to the right playbook, then the exact step, payload and stop condition. Must stay legible at 100+ playbooks. Constraints: kb-bundle.json as-is, no requests but /kb-bundle.json (system fonts only), hash routes and shortcuts kept.

## Direction contract

THESIS: Night Chart, quieted. The knowledge base is charted like water at night: calm slate ground, one depth ramp for impact, and flow drawn as soft curves only where the eye is. Refuses the green-on-black terminal and the boxed disassembler listing.

OWN-WORLD: Low-chroma slate ground (#15181d family), misty grey-blue depth ramp for impact (read_only shallow → noisy pale), muted rose for handoffs and destructive hazard only, sea-glass for lab_verified, amber for textbook. Serif italic (ui-serif) names pillars like named waters; mono for ids, payloads, counts; system sans for prose. Soft 14px radii, pill controls, hairline rules, no cards-in-cards.

STORY: The visitor sees all nine pillars at once in a fixed overview, scopes to one, scans a one-line table with impact strips and proof, previews, opens. In a playbook they follow the main path top to bottom, with pivots drawn as smooth curves in the gutter and handoffs in rose.

FIRST VIEWPORT: Top bar (wordmark, Surface map, List/Graph segmented toggle, filter pill with /, textbook switch, ⌘K). Below: nine overview cells (serif name, namespace, core count, +tb, verified ratio, impact mix bar), the selected one raised. Then the pillar's sortable one-line table on the left and a preview pane on the right (title, proof, required signals, the step path drawn with its pivot curves) and Open playbook (the primary action, an ink pill; rose stays reserved for handoffs and hazard). Graph mode replaces the table area with a radial chart: target centre, pillar nodes, playbook ring, handoff chords through the middle; the focused pillar's names label the ring and its list sits beside.

FORM: Night nautical chart, candidate 6 of 7 on the ordered list (assigned), quieted after review: contour squiggles removed, course lines only on focus; palette softened from navy to slate at the user's request. seed:f74266141345938d

Signature interaction: focus flows. Hovering or selecting a playbook draws its handoff curves (rose) and step pivots ease in; switching pillars and List/Graph cross-fade with an exponential ease-out; reduced-motion swaps instantly.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
