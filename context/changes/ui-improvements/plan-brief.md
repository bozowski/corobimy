# UI Improvements — Plan Brief

> Full plan: `context/changes/ui-improvements/plan.md`
> Research: `context/changes/ui-improvements/research.md`

## What & Why

Corobimy's UI is functionally complete but visually flat: gray/white everywhere, one untokenized blue accent, no shared card/button styling, and zero loading feedback anywhere. This plan introduces a small, consistent visual design system — defined entirely inside `templates/base.html` via an inline `tailwind.config` extension and a Tailwind component-class layer, no build step — and applies it across the header, browse feed, filter controls, save/visit-status control, and auth pages.

## Starting Point

Tailwind is loaded via CDN with no config (`templates/base.html:8`), a deliberate MVP decision reaffirmed across multiple past changes. Attraction-card markup is duplicated verbatim between two templates; "primary button" exists in four inconsistent variants; the category filter renders as a fully unstyled default Django `<select>`; no `focus-visible` styling exists anywhere; card imagery isn't possible without a new model field.

## Desired End State

One design system, defined once, consumed everywhere: a semantic primary color and two named radius tokens, plus reusable `.card`/`.btn-primary`/`.pill`/`.btn-toggle`/`.focus-ring` component classes. Cards share one partial, show color-coded category pills, and truncate evenly. The filter is a styled, real `<select>`. Every htmx action shows a spinner and can't be double-fired. Auth pages share one card layout. Visit-status toggles are color-differentiated. No model changes, no migrations — the entire test suite and Playwright e2e suite pass unchanged.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
|---|---|---|---|
| Design-system mechanism | Inline `tailwind.config` + `<style type="text/tailwindcss">` component layer in `base.html` | Gives a genuinely designed look with zero build step, verified against Tailwind's own Play CDN docs | Plan |
| Card/button duplication | Extract one shared `card.html` partial + reusable `.btn-primary`/`.btn-toggle`/`.auth-card` classes | Matches the existing `save_button.html` include precedent and eliminates the exact duplication research flagged | Plan |
| Category differentiation | Color-coded pill via a small Python dict/template filter | The 4 categories are a fixed enum — a lookup is trivial and gives the grid instant scannability | Plan |
| Loading feedback | `hx-indicator` spinner + `hx-disabled-elt="this"` on every htmx action | htmx 2.0.7 (already loaded) supports both natively; also fixes the double-click/double-append risk research flagged | Plan |
| Card imagery | Deferred to a separate future change | `Attraction` has no image field — adding one breaks the migration-free, tightly-scoped precedent every past UI change followed | Plan |
| Extra scope (filter-param lesson, copy/tone) | Declined — stay purely visual | Keeps the diff small and reviewable; both are unrelated to visual polish | Plan |
| Visit-status toggle icons | Rejected — color/background only, no icons | A regex-based Python test (`STATUS_BUTTON_RE`) requires the toggle buttons' inner content to stay plain text | Plan |

## Scope

**In scope:** header/global shell, browse feed & attraction cards, filter/search control styling, auth pages (login/register/logout), save/visit-status control, loading states for all htmx interactions, a small inline Tailwind design-token layer.

**Out of scope:** card imagery/location display (needs a migration), the Load-More filter-param lesson fix, copy/tone changes, any new visible feature (e.g. save counts), dark mode, custom fonts, a build step.

## Architecture / Approach

Everything lives in the presentation layer. `templates/base.html` gains a `tailwind.config` extension (2 semantic colors, 2 radius tokens) and a component-class layer (`@apply`-based, Tailwind JIT via the Play CDN). Attraction cards move from duplicated inline markup to one `card.html` partial. Auth pages move from three copy-pasted card wrappers to one shared `auth_card.html` base template. A new small `attractions/templatetags/attraction_extras.py` supplies the category→color mapping. No Python view logic, no models, no migrations change.

## Phases at a Glance

| Phase | What it delivers | Key risk |
|---|---|---|
| 1. Design tokens & global shell | `tailwind.config` + component CSS layer in `base.html`, header polish | Config script ordering (must load after the CDN script) |
| 2. Shared attraction-card partial | One `card.html` partial replacing duplicated markup | None — pure structural extraction |
| 3. Card polish | Category color pills, description clamp, richer empty states | Must preserve the exact empty-state test string |
| 4. Filter & loading states | Styled `<select>`, spinners + double-submit guards on filter/Load-more | Must keep a real `<select name="category">` |
| 5. Auth pages polish | Shared auth-card layout, styled form fields | Must preserve exact labels/headings the e2e specs `getByLabel`/`getByRole` on |
| 6. Save/visit-status refresh | Color-differentiated toggles, restyled Saved state, loading guards | Toggle buttons must stay plain-text-only (regex-based test) |

**Prerequisites:** none — builds directly on the current `main`-derived `feat/ui-improvements` branch state.
**Estimated effort:** ~6 focused sessions, one per phase; each phase is independently shippable and gated by the full test + e2e suite.

## Open Risks & Assumptions

- Assumes the Tailwind Play CDN build currently pulled from `cdn.tailwindcss.com` supports `borderRadius`/`colors` theme extension and the `text/tailwindcss` style-tag mechanism as documented for v3 — verified against current docs, but the CDN is unpinned/unversioned so behavior could drift if Tailwind ships a breaking CDN update later.
- `line-clamp-3` is assumed available without a plugin flag (core since Tailwind v3.3); if the CDN build predates that, Phase 3 needs `?plugins=line-clamp` appended to the CDN script URL as a one-line fallback.
- Every phase's manual verification depends on visually inspecting the running app — no automated visual-regression tooling exists in this repo.

## Success Criteria (Summary)

- Every page looks visibly more polished (consistent color system, spacing, hover/focus states) with no functional regressions.
- `uv run pytest`, `uv run ruff check .`, and `npm run test:e2e` all pass unchanged after every phase.
- No migrations, no new dependencies, no build step introduced.
