---
date: 2026-07-27T14:11:47+0000
researcher: Przemek
git_commit: f979daf327c6f8abda6726fa1993fe11f2d66b4c
branch: feat/ui-improvements
repository: corobimy
topic: "UI improvements — visually appealing UI (based on context/foundation/tech-stack.md)"
tags: [research, codebase, ui, tailwind, templates, htmx, attractions, accounts]
status: complete
last_updated: 2026-07-27
last_updated_by: Przemek
---

# Research: UI improvements — visually appealing UI

**Date**: 2026-07-27T14:11:47+0000
**Researcher**: Przemek
**Git Commit**: f979daf327c6f8abda6726fa1993fe11f2d66b4c
**Branch**: feat/ui-improvements
**Repository**: corobimy

## Research Question

Research UI improvements for corobimy (based on `context/foundation/tech-stack.md`) to make the app's UI visually appealing. Scope agreed with the user: header/nav & base layout, browse feed & attraction cards, filter/search controls, and auth pages (login/register/logout) — with focus on a visual design system and component polish, at "quick overview" depth.

## Summary

Corobimy is a Django + HTMX MVP styled entirely with **Tailwind via CDN** (`<script src="https://cdn.tailwindcss.com">`, no build step, no `tailwind.config`, no design tokens). This has been a deliberate, repeatedly-reaffirmed choice since the first browse-feed slice — every subsequent UI change built directly on it without questioning it, and no change has ever added a component library, custom CSS, or a config object.

The current UI is functionally complete but visually flat: everything is gray/white with a single blue accent, there is no shared card or button partial (card markup is duplicated verbatim between two templates; "primary button" is re-implemented four different ways with different radii/padding/transitions), there are no loading states anywhere, no `focus-visible` styling, and the filter dropdown renders as completely unstyled default Django HTML next to otherwise-Tailwind-styled content. The attraction card itself is text-only — no image, no location — because the `Attraction` model has no image/geo fields.

The good news: nearly every improvement worth making for "visually appealing" is achievable in templates (plus a couple of one-line Python touches) with **zero migrations**. The two things that *do* require a new model field + migration (card imagery, location/map display) are the single biggest visual levers but should be called out as a separate, larger decision rather than bundled into a template-only polish pass — consistent with how every past UI change here has stayed tightly scoped (see Historical Context).

One hard constraint discovered that any redesign must respect: two Playwright e2e specs are locked to the exact accessible name `"Save"` and the exact text `"Saved ✓"` on the save/visit-status control. Restyling that control is fine; renaming or changing its role/label is not, without updating those specs.

## Detailed Findings

### Global shell — `templates/base.html`

- Tailwind CDN script, no config (`templates/base.html:8`).
- Header: `bg-white border-b border-gray-200` wrapper, `max-w-5xl mx-auto px-4 py-3` container (`templates/base.html:12-13`) — this `max-w-5xl mx-auto px-4` width is a site-wide convention (also used in `attractions/templates/attractions/list.html:6`, and explicitly matched by `context/changes/login-logout-button/plan.md:19`).
- Brand link `text-lg font-semibold text-gray-900` (`templates/base.html:14`); nav uses `text-sm` + `hover:text-gray-900` with no `focus-visible` treatment anywhere in the file.
- Logout is a real `<button type="submit">` inside a `<form>` (`templates/base.html:18-21`) — correct semantics, no ARIA/focus gaps of note.
- No logo/icon, no footer, no active-nav-state indicator, no dark mode, no custom font.

### Auth pages — `templates/registration/login.html`, `templates/registration/logged_out.html`, `accounts/templates/accounts/register.html`

- All three share the same centered-card pattern (`bg-gray-50` page bg, `bg-white rounded-xl shadow-sm max-w-md p-8` card) but this pattern is **copy-pasted across three files**, not a shared partial — `login.html:6-7`, `register.html:6-7`, `logged_out.html:6-7`.
- `login.html` and `register.html` are near pixel-identical in class structure.
- Primary CTA color is `bg-blue-600 hover:bg-blue-700 text-white` with `rounded-lg` (`login.html:16`, `register.html:16`, `logged_out.html:10`) — this is the app's de-facto primary color, used consistently but never named/tokenized.
- Minor inconsistency: heading bottom-margin is `mb-6` on login/register vs `mb-4` on logged_out for the same visual role (`login.html:8` vs `logged_out.html:8`).
- Form fields render via Django's unstyled default `{{ form.as_p }}` (`login.html:13`, `register.html:13`) — no Tailwind classes reach the actual `<input>` elements, and there is no styled error/invalid state (no red/amber anywhere in the app — see Architecture Insights).
- No `focus:`/`focus-visible:` ring classes on any button or link across all three auth templates.

### Browse feed shell — `attractions/templates/attractions/list.html`

- `h1` is `text-3xl font-bold` (`list.html:7`) — a third distinct heading scale vs. `text-2xl` on auth pages and `text-lg font-semibold` on cards; no shared type scale exists.
- Filter form auto-submits via `hx-trigger="change"` (`list.html:9-19`); the real submit button is `sr-only` (`list.html:18`) as a no-JS fallback.
- `{{ filter.form.as_p }}` (`list.html:17`) renders the category `<select>` with **zero** Tailwind styling — the single most visually jarring element in the app, a raw browser-default dropdown sitting next to fully-styled Tailwind content.
- No `hx-indicator`/loading state on the filter swap.
- The `AttractionFilter` (`attractions/filters.py:7-10`) is a plain `ChoiceFilter` on `category` — styling it means either rendering `{{ filter.form.category }}` manually with classes, or passing `widget=Select(attrs={"class": "..."})` in the filter class. Either is a small, migration-free change.

### Card grid — `attractions/templates/attractions/partials/filter_results.html` & `partials/cards_append.html`

- **The card markup is duplicated verbatim** between the two files (`filter_results.html:3-10` vs. `cards_append.html:2-9`, same classes, same structure) — no shared `_card.html` partial exists, so any card styling change today must be made twice.
- Card = `border rounded-lg p-4 shadow-sm bg-white` (`filter_results.html:3`) with **no hover/transition affordance** (no `hover:shadow-*`, no transform) despite `transition-colors` being used elsewhere in the app.
- Category label is plain gray text (`text-xs uppercase tracking-wide text-gray-500`, `filter_results.html:5`) — not a colored chip/pill, no per-category color-coding, no icon.
- Description paragraph (`text-sm text-gray-700`, `filter_results.html:6`) has no `line-clamp`, so cards with varying description lengths produce uneven grid rows.
- `filter_results.html` has an `{% empty %}` state (`filter_results.html:11-12`, plain gray text, no icon, no "clear filters" CTA); `cards_append.html` has **no** empty-state handling at all (currently unreachable in practice, but an inconsistency).
- The "Load more" button appears in both files with slightly different classes (`rounded` vs. surrounding `rounded-lg` card, missing `transition-colors` in `cards_append.html:18` vs. present in `save_button.html`) and has no loading/disabled state during its own htmx request, so a slow response allows double-appending via double-click.
- `Attraction` model (`attractions/models.py:12-22`) has only `name`, `category`, `description`, `created_at` — **no image/photo field, no location/geo field**. This means the biggest single visual lever (card imagery) is a Tier 3 item requiring a new field + migration + media/storage config + placeholder fallback for existing seeded rows, not a template-only change.
- A "saved by N people" indicator is achievable with **no new field** — `UserSavedAttraction` already has `related_name="saves"` (`attractions/models.py:32`), so `attraction.saves.count()` via a view-level `.annotate()` in `attraction_list` (`attractions/views.py:12-20`) would supply it.

### Save / visit-status control — `attractions/templates/attractions/partials/save_button.html`

- Three render branches in one 42-line partial: unsaved (plain blue "Save" button, lines 33-40), saved with two-way toggle ("Want to go" / "Been there", lines 6-25), and a separate "Saved ✓" unsave action (lines 26-32). The active state resolution is `{% firstof visit_status attraction.saved_visit_status 'want-to-go' %}` (line 5), reflecting that this partial is reached from three different call sites (initial list render, unsave response, status-update response — `attractions/views.py:32,88-96`).
- **Accessibility bright spot**: `role="group" aria-label="Visit status"` on the toggle wrapper (line 6) and correctly-flipped `aria-pressed` on both toggle buttons (lines 13, 21) — the most ARIA-considered markup in the whole codebase; worth using as the template for other stateful controls.
- Both toggle states use the *same* blue when active (`bg-blue-600 text-white border-blue-600`, lines 14 & 23) — no color/icon differentiation between "want to go" (future intent) and "been there" (completed).
- "Saved ✓" (lines 26-32) is a bare green text link using a literal unicode checkmark — the **only use of green anywhere in the app**, not part of any systematic success-color pattern.
- No loading/pending indicator on any of the three `hx-post` actions (two toggles + unsave) — each swaps `#save-btn-{{ pk }}` with no visible in-flight feedback.
- `cursor-pointer` is applied explicitly to real `<button>` elements (lines 14, 23, 30) — redundant (buttons already show pointer cursor), suggesting copy-paste from elsewhere; harmless but worth cleaning up incidentally.
- **Hard constraint**: two Playwright e2e specs hard-depend on exact strings — `getByRole('button', { name: 'Save' })` and `getByText('Saved ✓')` (per `context/changes/visit-status/research.md:177` and `plan.md:50`). A redesign may restyle this control freely but must not rename or remove these exact accessible name / text values without updating `tests/e2e/seed.spec.ts` and `tests/e2e/save-across-auth-redirect.spec.ts`.

## Code References

- `templates/base.html:8` - Tailwind CDN script tag, no config object
- `templates/base.html:12-27` - header markup, `max-w-5xl mx-auto px-4` container convention
- `templates/registration/login.html:6-22` - auth card pattern (page bg, card, heading, form, CTA, link)
- `templates/registration/logged_out.html:6-10` - same auth card pattern, `mb-4` heading margin inconsistency vs. login/register's `mb-6`
- `accounts/templates/accounts/register.html:6-22` - near pixel-identical duplicate of login.html
- `attractions/templates/attractions/list.html:7` - `text-3xl font-bold` h1, third distinct heading scale in the app
- `attractions/templates/attractions/list.html:17-18` - unstyled `{{ filter.form.as_p }}` select, `sr-only` submit fallback
- `attractions/filters.py:7-10` - `AttractionFilter` category `ChoiceFilter`, where widget classes could be added
- `attractions/templates/attractions/partials/filter_results.html:1-14` - card grid, `{% empty %}` state
- `attractions/templates/attractions/partials/cards_append.html:1-10` - duplicated card markup, no `{% empty %}`
- `attractions/models.py:12-22` - `Attraction` model, no image/location fields
- `attractions/models.py:32` - `UserSavedAttraction.related_name="saves"`, usable for a save-count annotation
- `attractions/views.py:12-20` - `attraction_list` view, where a `.annotate(saves_count=...)` would go
- `attractions/views.py:32,88-96` - the three call sites feeding `save_button.html`'s state
- `attractions/templates/attractions/partials/save_button.html:5-32` - three-state save/visit-status control, ARIA bright spot, e2e-locked strings

## Architecture Insights

- **Tailwind CDN, no build step, is a load-bearing MVP decision**, not an oversight — reaffirmed at least twice in prior research (`attraction-browse-feed/research.md:262-269`, `visit-status/research.md:151`) and explicitly listed as a non-goal to change (`attraction-browse-feed/plan.md:45`: "Custom CSS or a Node build pipeline — Tailwind CDN only"). Any redesign should work within stock Tailwind utility classes, optionally adding a `tailwind.config` inline `<script>` block before the CDN script if a custom palette/font is wanted (still no build step required).
- **No shared card or button partial exists**, despite one already existing precedent for componentization: `save_button.html` is properly `{% include %}`-ed into both card templates (`cards_append.html:7`, `filter_results.html:8`). The same pattern (extract to a partial) is the obvious fix for the duplicated card markup and the four divergent "primary button" implementations.
- **Color system is accidental, not designed**: gray/white dominates everywhere; blue (`blue-600`/`blue-700`) is the consistent-but-untokenized primary action color (~10 occurrences); green appears exactly once (save-confirmation checkmark); no red/amber exists anywhere, meaning there is currently no styled error/warning state in the entire app (Django form errors would render in raw browser-default styling).
- **No `focus-visible` styling anywhere** in any of the 8 templates audited — every interactive element relies on browser-default focus outlines only.
- **Spacing/radius are ad-hoc rather than scaled**: three different border-radius tokens (`rounded-xl` auth cards, `rounded-lg` attraction cards + auth buttons, `rounded` load-more/save buttons) and five different button padding combinations, each seemingly chosen per-component rather than from a shared scale.
- **Accessibility discipline already exists as a hard rule** (from CLAUDE.md, cited in `visit-status/research.md:152`): interactive controls must be real semantic elements (`button`/`select`/`label`) reachable via `getByRole`/`getByLabel`, never a styled `<div>`. The save/visit-status control's `role="group"` + `aria-pressed` pattern is the best existing example to extend to other components (e.g., category pills, if added as buttons/links rather than plain text).

## Historical Context (from prior changes)

- `context/changes/attraction-browse-feed/research.md:262-269` and `plan.md:45,118-124` - Tailwind CDN chosen deliberately over Bootstrap 5 CDN; "no build step" and `<script src="https://cdn.tailwindcss.com">` in `base.html` established as the styling foundation (S-01).
- `context/changes/login-logout-button/plan.md:19,53` - `max-w-5xl mx-auto px-4` container-width convention and header bar styling (`bg-white border-b border-gray-200`, `flex items-center justify-between`) explicitly matched to existing pages.
- `context/changes/visit-status/research.md:151-152,177,184` and `plan.md:50,183,187` - confirms styling remains "unconstrained" Tailwind CDN as of the most recent UI change; establishes the `role="group"`/`aria-pressed` ARIA pattern; and hard-locks the `"Save"` / `"Saved ✓"` strings via two Playwright specs. Also flags the still-unfixed Load-More filter-param lesson (see below) as living in these same templates.
- `context/foundation/lessons.md` - single existing lesson: HTMX pagination must forward all active filter params by serializing `f.form.data` rather than hardcoding individual params (e.g. `&category=`) — still unfixed in `filter_results.html` and `cards_append.html` per `visit-status/research.md:184`. A redesign touching these templates should either propagate this correctly or fix it, not further entrench the hardcoded version.
- `context/foundation/prd.md` and `context/foundation/roadmap.md` - **no PRD requirement or roadmap slice for visual polish exists anywhere**; every past UI change (`login-logout-button`, `unsave-attraction`, `visit-status`) explicitly scoped itself tightly and deferred broader visual work. `ui-improvements` is a net-new roadmap concern with no existing FR/roadmap anchor — same situation `visit-status` itself was in before it was accepted as an out-of-roadmap addition.
- `context/archive/` - empty (nothing archived yet); all completed changes still live under `context/changes/`.

## Related Research

- `context/changes/attraction-browse-feed/research.md` - original Tailwind CDN vs. Bootstrap decision, card grid pattern
- `context/changes/visit-status/research.md` - most recent and most detailed prior research touching these same templates; ARIA pattern and e2e string-locking precedent

## Open Questions

- Should the redesign introduce a `tailwind.config` inline script (custom palette/fonts) or stay within stock Tailwind color/spacing scales? This determines whether "visual design system" work is just consistent reuse of existing utilities or a genuinely new palette.
- Is card imagery (Tier 3: new `ImageField` + migration + media storage + placeholder fallback) in scope for this change, or should it be split into a separate, larger change given every prior UI change here stayed tightly scoped and migration-free?
- Should this change also fix the still-open Load-More filter-param lesson while touching `filter_results.html`/`cards_append.html`, or is that explicitly out of scope to keep the diff focused on visuals?
- Does "visually appealing" call for copy/tone changes too (e.g., the unresolved tourist-vs-local ordering question in `prd.md:129-131`), or is this purely a visual/styling pass?
