# UI Improvements Implementation Plan

## Overview

Introduce a small, consistent visual design system for corobimy — currently unstyled-feeling Tailwind-via-CDN with no shared tokens — and apply it across the global shell, browse/attraction cards, filter controls, the save/visit-status control, and the auth pages. The system lives entirely inside `templates/base.html` (an inline `tailwind.config` extension plus a `<style type="text/tailwindcss">` component layer), so it requires no build step and no new dependency. The two structural smells research flagged — duplicated card markup and four divergent "primary button" implementations — are fixed by extracting one shared card partial and one small set of reusable component classes. No model changes, no migrations; this is a presentation-layer-only change.

## Current State Analysis

Corobimy is Django + HTMX (django-htmx) + django-filters, styled with Tailwind loaded via `<script src="https://cdn.tailwindcss.com">` (`templates/base.html:8`) — the classic Tailwind v3 Play CDN, confirmed live at htmx 2.0.7 (`.venv/Lib/site-packages/django_htmx/static/django_htmx/htmx.min.js`). There is no `tailwind.config` file, no build step, and this is a deliberate, twice-reaffirmed MVP decision (`context/changes/attraction-browse-feed/plan.md:45`, `context/changes/visit-status/research.md:151`).

Today: gray/white dominates everywhere, blue-600/700 is the de-facto but untokenized primary action color (~10 occurrences), green appears exactly once (the "Saved ✓" state), there is no `focus-visible` styling anywhere, and three different border-radius values (`rounded-xl`, `rounded-lg`, `rounded`) are used ad hoc across auth cards, attraction cards, and buttons respectively. The attraction-card markup is duplicated byte-for-byte between `attractions/templates/attractions/partials/filter_results.html:3-10` and `attractions/templates/attractions/partials/cards_append.html:2-9`. The category filter renders via Django's fully unstyled default `{{ filter.form.as_p }}` (`attractions/templates/attractions/list.html:17`). No htmx interaction (filter change, Load more, save/status toggles) shows any loading feedback or guards against double-submission.

### Key Discoveries:

- Tailwind Play CDN config script must load **after** the CDN `<script>` tag, not before (verified against the official v3 docs) — `tailwind.config = {...}` is set as a property on the global `tailwind` object the CDN script defines.
- The Play CDN also supports a `<style type="text/tailwindcss">` block that is processed by Tailwind's JIT engine and supports `@layer components { … @apply …; }` — this is the vehicle for a real shared button/card component layer without introducing a build step.
- `attractions/tests.py` has a **regex-based** helper (`STATUS_BUTTON_RE`, `attractions/tests.py:18-21`) that parses the "Want to go"/"Been there" toggle buttons via `(?P<label>[^<]+)</button>` — this only matches when the button's rendered content between `>` and `</button>` is plain text with **no nested tags**. Any icon or nested `<span>` inside those two specific buttons will silently break `FeedVisitStatusTest` (`attractions/tests.py:271-`). This constraint applies only to the two visit-status toggle buttons — the "Save" (form submit) and "Saved ✓" (unsave) buttons are checked only via plain `assertContains`/`getByText`, not this regex.
- `attractions/tests.py:95-96` requires the category filter to render as a literal `<select` element with `name="category"` — styling it is fine, replacing it with a different control (e.g. category pill buttons) is not.
- `attractions/tests.py:145` requires the exact substring `"No attractions found for this category."` to remain present in the empty-state response.
- Three Playwright specs (`tests/e2e/seed.spec.ts`, `tests/e2e/save-across-auth-redirect.spec.ts`, `tests/e2e/visit-status.spec.ts`) collectively lock the exact accessible names/text: `"Discover Kraków"` (heading), `"Save"`, `"Saved ✓"`, `"Want to go"`, `"Been there"` (+ their `aria-pressed` true/false values), `"Logout"`, `"Log in"`, `"Create an account"`, `"Register"`, `"You have been logged out."`, and the auth form labels `"Username:"`, `"Password:"`, `"Password confirmation:"`. All of these must survive verbatim.
- `attractions/models.py:12-22` (`Attraction`) has no image or location field — card imagery is out of reach without a migration and is explicitly deferred (see What We're NOT Doing).
- `attractions/templatetags/` does not exist yet — a new package is needed for the category-color template filter.
- htmx 2.0.7 supports `hx-disabled-elt="this"` (disables the triggering element for the request duration) and the standard `hx-indicator` / `.htmx-request` class-toggling pattern — neither requires any additional script, but the `.htmx-indicator` visibility CSS is not auto-injected and must be hand-added.

## Desired End State

The app has one small, self-documenting visual language defined in `templates/base.html` (a handful of semantic color/radius tokens plus reusable component classes) that every template consumes instead of ad-hoc utility strings. Attraction cards share one partial, hover/transition on card hover, show a color-coded category pill, and truncate long descriptions evenly. The category filter is a real, styled `<select>`. Every htmx interaction (filter, Load more, save, unsave, status toggle) shows a loading indicator and can't be double-submitted. Auth pages share one card layout. The save/visit-status control visually differentiates "want to go" from "been there." All interactive elements have a visible focus ring. Every constraint listed under Key Discoveries still holds — full test suite (`uv run pytest`), lint (`uv run ruff check .`), and the Playwright e2e suite (`npm run test:e2e`) all pass unchanged.

## What We're NOT Doing

- No card imagery or location/map display (would require a new `ImageField`/geo field + migration + media storage + admin upload path — explicitly deferred to a future change).
- No fix to the Load-More filter-param lesson (`context/foundation/lessons.md`) — that's an unrelated behavioral bug, out of scope for a purely visual pass.
- No copy/tone changes (headings, empty-state wording, tourist-vs-local ordering) beyond what's needed to keep required test strings intact.
- No "saved by N people" count or other new visible features — this is styling only, not new functionality.
- No replacement of the category `<select>` with a different control type (e.g. pill buttons) — a real `<select name="category">` is required by `attractions/tests.py:95-96`.
- No icons inside the "Want to go"/"Been there" toggle buttons or the "Saved ✓" button — color/background differentiation only, to avoid breaking the regex-based test helper and text-based Playwright assertions.
- No custom font loading, no dark mode, no build step, no new npm/uv dependency.

## Implementation Approach

Layer the work bottom-up: first the tokens and shared CSS component classes (nothing user-visible changes yet beyond the header), then the structural card-partial extraction, then apply the new primitives to each surface (cards, filter, auth, save/status) in the order research prioritized them. Every phase after the first two is purely "apply existing classes to this template," which keeps each diff small and easy to verify against the locked test strings.

## Critical Implementation Details

**Tailwind Play CDN script ordering**: the `tailwind.config = {...}` script tag must appear **after** the existing `<script src="https://cdn.tailwindcss.com">` tag in `templates/base.html`, not before — the CDN script defines the global `tailwind` object the config script mutates. Getting this backwards means the config silently does nothing (no error, just unstyled defaults).

**Regex-sensitive toggle buttons**: when touching `attractions/templates/attractions/partials/save_button.html` in Phase 6, the "Want to go" and "Been there" `<button>` elements must keep plain-text content only (no child elements between the opening and closing tag) — `attractions/tests.py:18-21`'s `STATUS_BUTTON_RE` requires it, and `FeedVisitStatusTest` depends on that regex matching correctly.

## Phase 1: Design tokens & global shell

### Overview

Establish the visual design system entirely within `templates/base.html`: an inline `tailwind.config` extension defining a semantic primary color and two named border-radius tokens, plus a `<style type="text/tailwindcss">` component-class layer that every later phase consumes. Apply the new tokens to the header/nav so there's an immediately visible (low-risk) result.

### Changes Required:

#### 1. Design tokens + component CSS layer

**File**: `templates/base.html`

**Intent**: Add a `tailwind.config` script (after the CDN script) defining `colors.primary.600`/`700` (replacing the untokenized `blue-600`/`700`) and `borderRadius.card`/`control` (replacing the ad-hoc `rounded-xl`/`rounded-lg`/`rounded` mix). Add a `<style type="text/tailwindcss">` block defining the shared component classes every later phase will use: `.card`, `.auth-card`, `.btn-primary`, `.btn-primary-compact`, `.btn-toggle` (+ `.btn-toggle-active`/`.btn-toggle-inactive`), `.pill`, and `.focus-ring`. Also add the `.htmx-indicator` / `.htmx-request .htmx-indicator` visibility rules that Phases 4 and 6 rely on for loading states (htmx does not ship this CSS itself).

**Contract**:
- `tailwind.config` extends (does not replace) `theme.colors` with `primary: { 600: '#4f46e5', 700: '#4338ca' }` and `theme.borderRadius` with `card: '0.75rem'`, `control: '0.5rem'`.
- Component classes, each an `@apply` of existing utilities (no new visual behavior beyond what's described): `.card` = white surface, border, `rounded-card`, padding, shadow, hover-to-shadow-md transition (this is what gives every card its hover affordance). `.auth-card` = white surface, `rounded-card`, shadow, max-width, padding — shared by all three auth pages. `.btn-primary` = `bg-primary-600 hover:bg-primary-700 text-white font-semibold rounded-control` at standard button padding, replacing the four divergent button implementations research found. `.btn-primary-compact` = the same but at the smaller padding/text-size the Save button and Load-more button need. `.btn-toggle`/`.btn-toggle-active`/`.btn-toggle-inactive` = the visit-status toggle button base + active/inactive state, still respecting the plain-text constraint (classes only affect the `<button>` tag's own attributes, not its inner content). `.pill` = the base rounded-full badge shape the category label will use in Phase 3. `.focus-ring` = a `focus-visible:ring-2` treatment folded into every interactive component class above, plus applied directly to plain nav links/anchors — this closes the "no focus-visible styling anywhere" gap research flagged.
- `.htmx-indicator { opacity: 0 }` / `.htmx-request .htmx-indicator, .htmx-request.htmx-indicator { opacity: 1 }` (plain CSS, valid inside the same `text/tailwindcss` style block).

#### 2. Header polish

**File**: `templates/base.html`

**Intent**: Apply the new primary token to the brand link and add `.focus-ring` to the Login link and Logout button so keyboard focus is visible for the first time.

**Contract**: Brand link (`templates/base.html:14`) switches from `text-gray-900` to a primary-toned color; Login link (`templates/base.html:23`) and the Logout `<button>` (`templates/base.html:20`) gain the `focus-ring` class. No change to the header's DOM structure, container width, or the exact text "Logout"/"Login".

### Success Criteria:

#### Automated Verification:

- Django template loads without error: `uv run python manage.py check`
- Full test suite passes unchanged: `uv run pytest`
- Lint passes: `uv run ruff check .`
- E2E suite passes unchanged (header renders "Logout"/"Login" identically): `npm run test:e2e`

#### Manual Verification:

- Header renders correctly at desktop and mobile widths, brand color reads clearly against white
- Tab-key navigation shows a visible focus ring on the Login link and Logout button
- No visual regression on any other page (config-only change should be invisible outside the header)

---

## Phase 2: Shared attraction-card partial

### Overview

Extract the duplicated attraction-card markup into one partial, applying the `.card` component class from Phase 1.

### Changes Required:

#### 1. New card partial

**File**: `attractions/templates/attractions/partials/card.html` (new)

**Intent**: The single source of truth for an attraction card's DOM, replacing the byte-identical blocks currently duplicated in `filter_results.html` and `cards_append.html`. Relies on Django's automatic parent-context sharing on `{% include %}`, so it needs no explicit `with` parameters — it's always rendered inside a `{% for attraction in attractions %}` loop.

**Contract**: Same structural content as the current inline card block (title, category label, description, `{% include "attractions/partials/save_button.html" %}`), now wrapped in `<div class="card">` instead of the inline utility string. No change to the `id="save-btn-{{ attraction.pk }}"` wrapper — Phase 4/6's htmx targeting depends on it staying exactly as-is.

#### 2. Wire the partial into both call sites

**Files**: `attractions/templates/attractions/partials/filter_results.html`, `attractions/templates/attractions/partials/cards_append.html`

**Intent**: Replace each file's inline card `<div>` block with `{% include "attractions/partials/card.html" %}` inside the existing `{% for %}` loop.

**Contract**: `filter_results.html` keeps its `<div id="attraction-grid" class="grid …">` wrapper and `{% empty %}` block untouched at this phase (empty-state redesign is Phase 3). `cards_append.html` keeps its `hx-swap-oob="true"` Load-more container untouched at this phase.

### Success Criteria:

#### Automated Verification:

- Template names still used exactly as before: `uv run pytest attractions/tests.py -k "TemplateUsed or template_used"` (or full suite) — `assertTemplateUsed(..., "attractions/partials/filter_results.html")` / `"attractions/partials/cards_append.html")` must still pass
- Full test suite passes: `uv run pytest`
- Lint passes: `uv run ruff check .`
- E2E suite passes unchanged: `npm run test:e2e`

#### Manual Verification:

- Full page load, HTMX filter change, and Load More all render visually identical cards to before this phase (structure only, no style change yet beyond `.card`'s hover)
- Card hover shows the new shadow transition

---

## Phase 3: Card polish — category color, description clamp, empty states

### Overview

Apply category color-coding, even out card heights, and give both card-grid templates a richer (but test-string-preserving) empty state.

### Changes Required:

#### 1. Category → pill color mapping

**File**: `attractions/templatetags/__init__.py` (new), `attractions/templatetags/attraction_extras.py` (new)

**Intent**: A small, fixed lookup (family/couples/sport/culture are a closed enum in `CATEGORY_CHOICES`, `attractions/models.py:4-9`) exposed as a template filter, so `card.html` can render a color-coded pill without hardcoding Tailwind classes inline per category.

**Contract**: A template filter (e.g. `category_pill_classes`) taking the raw category value and returning a Tailwind class string pair (background + text) from a plain Python dict — `family` → amber, `couples` → rose, `sport` → emerald, `culture` → violet (standard Tailwind 100/800 shade pairs for adequate contrast). No new model field, no migration.

#### 2. Apply pill + description clamp

**File**: `attractions/templates/attractions/partials/card.html`

**Intent**: Replace the plain gray category text with a `.pill` element colored via the new filter; keep the description from producing uneven card heights.

**Contract**: Category label wraps in `<span class="pill {{ attraction.category|category_pill_classes }}">`; description paragraph gains `line-clamp-3` (a core Tailwind v3.3+ utility, no plugin flag needed on the Play CDN's latest build). Card title, description text, and category display text (`get_category_display`) remain unchanged.

#### 3. Richer, consistent empty states

**Files**: `attractions/templates/attractions/partials/filter_results.html`, `attractions/templates/attractions/partials/cards_append.html`

**Intent**: Give the "no results" case a real empty state (icon + message) instead of a bare gray line, and add the same `{% empty %}` handling to `cards_append.html` for consistency (currently absent, though unreachable in practice since Load More only renders when `has_more` is true).

**Contract**: The exact substring `"No attractions found for this category."` (`attractions/tests.py:145`) must remain present verbatim in `filter_results.html`'s empty-state markup; everything else around it (icon, spacing, a subtler container) is free to change.

### Success Criteria:

#### Automated Verification:

- Full test suite passes, including the empty-state substring check: `uv run pytest`
- Lint passes: `uv run ruff check .`
- E2E suite passes unchanged: `npm run test:e2e`

#### Manual Verification:

- Each category shows a visually distinct pill color; "All categories" (unfiltered) grid shows all four colors together
- Long descriptions truncate evenly with `line-clamp-3`, all cards in a row stay the same height
- Filtering to a category with zero results shows the improved empty state with the required text still present

---

## Phase 4: Filter styling & htmx loading states (filter + Load more)

### Overview

Style the previously-unstyled category dropdown and add loading feedback + double-submit protection to the filter form and the Load More button.

### Changes Required:

#### 1. Styled category select

**File**: `attractions/filters.py`

**Intent**: Give the `category` field's widget a Tailwind class so the rendered `<select>` matches the rest of the app instead of browser defaults.

**Contract**: `ChoiceFilter`'s `widget` gains `attrs={"class": "…"}` styling (border, radius via `rounded-control`, `.focus-ring`). Still a real `<select name="category">` — `attractions/tests.py:95-96` depends on this.

#### 2. Manually render the filter field with a visible label

**File**: `attractions/templates/attractions/list.html`

**Intent**: Replace `{{ filter.form.as_p }}` (fully unstyled, wraps in an unstyled `<p>`) with an explicit label + field render, since there's only one field in this form — gives full control over spacing/typography without needing to restyle Django's generic paragraph wrapper.

**Contract**: Renders `filter.form.category.label_tag` (or equivalent explicit label) plus `{{ filter.form.category }}` inside a styled wrapper; the `sr-only` submit button (`list.html:18`) stays for the no-JS fallback.

#### 3. Loading state + double-submit guard on filter and Load More

**Files**: `attractions/templates/attractions/list.html`, `attractions/templates/attractions/partials/filter_results.html`, `attractions/templates/attractions/partials/cards_append.html`

**Intent**: Show a spinner and prevent double-triggering while the filter's `hx-get` (on `change`) or the Load More button's `hx-get` is in flight.

**Contract**: Filter form gains `hx-disabled-elt="find select"` (disables the select itself during its own request) plus an `.htmx-indicator` spinner element near the form. Both Load More buttons (`filter_results.html` and `cards_append.html`, kept identical since one drives the OOB-swapped copy of the other) gain `hx-disabled-elt="this"` and restyle to `.btn-primary-compact` (replacing today's ad-hoc `rounded`/`px-6 py-2` combo) plus an inline `.htmx-indicator` spinner.

### Success Criteria:

#### Automated Verification:

- Full test suite passes (filter still renders a real `<select name="category">`, template names unchanged): `uv run pytest`
- Lint passes: `uv run ruff check .`
- E2E suite passes unchanged: `npm run test:e2e`

#### Manual Verification:

- Category select is visibly styled, keyboard-focusable with a visible ring, and filtering still works via `change`
- Rapid double-clicking Load More does not append duplicate cards
- A brief spinner is visible during the filter/Load-more request (throttle network in devtools to confirm if needed)

---

## Phase 5: Auth pages polish

### Overview

Give login, register, and logged-out a shared card layout and the new design tokens, without altering any text the e2e specs depend on.

### Changes Required:

#### 1. Shared auth-card base template

**File**: `templates/registration/auth_card.html` (new)

**Intent**: Replace the byte-identical `bg-gray-50` page wrapper + white card structure currently copy-pasted across `login.html`, `register.html`, and `logged_out.html` with one base template the three pages extend, using the `.auth-card` component class from Phase 1.

**Contract**: Extends `base.html`; defines blocks the three pages override (heading text, body content, footer link). Django's template loader resolves this by name regardless of which app's template directory the child template lives in, so `accounts/templates/accounts/register.html` can extend `"registration/auth_card.html"` without issue.

#### 2. Migrate the three auth pages

**Files**: `templates/registration/login.html`, `accounts/templates/accounts/register.html`, `templates/registration/logged_out.html`

**Intent**: Extend the new shared base instead of duplicating the card wrapper; apply `.btn-primary` to each submit/CTA button; manually render form fields (replacing `{{ form.as_p }}`) with visible, styled labels while preserving Django's default label text exactly.

**Contract**: The manually-rendered `username`/`password1`/`password2` fields on the register form must keep the exact label text `"Username:"`, `"Password:"`, `"Password confirmation:"` (Django's default label + label-suffix) so `getByLabel(...)` in `tests/e2e/seed.spec.ts`, `save-across-auth-redirect.spec.ts`, and `visit-status.spec.ts` keeps resolving them. Heading text ("Log in", "Create an account", "You have been logged out.") and button/link text ("Log in", "Register", "Browse attractions") stay byte-identical. The `mb-6` vs `mb-4` heading-margin inconsistency research flagged is resolved by both now inheriting the same heading style from the shared base.

### Success Criteria:

#### Automated Verification:

- Full test suite passes: `uv run pytest`
- Lint passes: `uv run ruff check .`
- E2E suite passes unchanged — this phase is the highest-risk one for the locked accessible names/labels, so this is the primary gate: `npm run test:e2e`

#### Manual Verification:

- Login, register, and logged-out pages render visually consistent with each other and with the new design tokens
- Tab through each form; labels are visibly associated with their inputs and focus rings are visible
- Register → login → logout round-trip still works end-to-end in a real browser

---

## Phase 6: Save/visit-status visual refresh

### Overview

Differentiate "want to go" from "been there" by color, restyle the "Saved ✓" state, and add loading feedback to all three save/status actions — while preserving the plain-text constraint the regex-based test helper requires.

### Changes Required:

#### 1. Visit-status toggle color differentiation

**File**: `attractions/templates/attractions/partials/save_button.html`

**Intent**: Replace the identical-blue active state on both toggle buttons with the `.btn-toggle`/`.btn-toggle-active`/`.btn-toggle-inactive` classes from Phase 1, and pick visually distinct active colors for "want to go" (still primary/indigo) vs. "been there" (a completed/done-feeling tone, e.g. the existing green already used for "Saved") so the two states read differently at a glance.

**Contract**: The two `<button>` elements (`save_button.html:7-15`, `16-24`) keep their exact text content ("Want to go", "Been there") as the only child content — per the Critical Implementation Details constraint, no icons or nested tags. `aria-pressed` logic and `hx-post`/`hx-vals` targets are unchanged.

#### 2. Restyle "Saved ✓" and the Save button

**File**: `attractions/templates/attractions/partials/save_button.html`

**Intent**: Give the "Saved ✓" unsave action a pill/badge treatment instead of bare green text; apply `.btn-primary-compact` to the unsaved-state "Save" button.

**Contract**: Text content stays exactly `Saved ✓` (no added/nested markup around the checkmark) so `getByText('Saved ✓')` and `assertContains(response, "Saved ✓")`-equivalent checks keep matching. "Save" button text stays exactly `Save`.

#### 3. Loading state on all three actions

**File**: `attractions/templates/attractions/partials/save_button.html`

**Intent**: Apply the same `hx-disabled-elt="this"` + `.htmx-indicator` spinner pattern from Phase 4 to the two status-toggle buttons, the unsave button, and the Save form's submit button, so rapid clicks can't double-fire any of the three `hx-post`/form-post actions.

**Contract**: Each of the four buttons (2 toggles + unsave + save) gets `hx-disabled-elt="this"` (or, for the plain `<form method="post">` Save button, a client-side-free equivalent — a `disabled` attribute is not applicable here since it's a full-page POST, so this one is skipped; htmx only applies to the three `hx-post` buttons in the saved-state branch).

### Success Criteria:

#### Automated Verification:

- Full test suite passes, including the regex-based `FeedVisitStatusTest` suite: `uv run pytest`
- Lint passes: `uv run ruff check .`
- E2E suite passes unchanged (`seed.spec.ts`, `save-across-auth-redirect.spec.ts`, `visit-status.spec.ts` all still find `"Save"`, `"Saved ✓"`, `"Want to go"`, `"Been there"`): `npm run test:e2e`

#### Manual Verification:

- Saving an attraction, toggling between "Want to go"/"Been there", and unsaving all show correct, visually distinct states
- Rapid double-clicking any of the three controls does not produce duplicate requests or inconsistent state
- Colors remain legible/accessible against the card's white background

---

## Testing Strategy

### Unit Tests:

- Existing `attractions/tests.py` suite is the primary regression gate — no new unit tests are needed since this change adds no new behavior, only presentation. Every phase's automated verification re-runs the full suite specifically because template changes are the highest-risk surface for silently breaking `assertContains`/`assertTemplateUsed`/regex-based checks.

### Integration Tests:

- Existing Playwright e2e suite (`tests/e2e/*.spec.ts`) is re-run after every phase for the same reason — it's the authority on exact accessible names/text across the auth and save/visit-status flows.

### Manual Testing Steps:

1. Walk through: browse → filter by each category → Load more → save an attraction → toggle want-to-go/been-there → unsave, at both desktop and mobile viewport widths.
2. Tab through every interactive element on the browse page and the auth pages, confirming a visible focus ring throughout.
3. Throttle network in devtools and confirm loading spinners appear on filter change, Load more, and all three save/status actions, with no double-submission possible.
4. Register a new account → log in → log out, confirming every heading/label/button reads correctly and matches what the e2e specs expect.

## Performance Considerations

None beyond what already exists — no new network requests, no new dependencies, no build step. The Play CDN's JIT compilation runs client-side on every page load regardless of this change; the added `tailwind.config`/component-class `<style>` block is negligible in size.

## Migration Notes

Not applicable — no model or schema changes in this plan.

## References

- Related research: `context/changes/ui-improvements/research.md`
- Prior design precedent: `context/changes/attraction-browse-feed/plan.md`, `context/changes/login-logout-button/plan.md`, `context/changes/visit-status/plan.md`
- Regex constraint: `attractions/tests.py:18-37`
- Locked e2e strings: `tests/e2e/seed.spec.ts`, `tests/e2e/save-across-auth-redirect.spec.ts`, `tests/e2e/visit-status.spec.ts`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Design tokens & global shell

#### Automated

- [x] 1.1 Django template loads without error: `uv run python manage.py check` — 26ff6c6
- [x] 1.2 Full test suite passes unchanged: `uv run pytest` — 26ff6c6
- [x] 1.3 Lint passes: `uv run ruff check .` — 26ff6c6
- [x] 1.4 E2E suite passes unchanged: `npm run test:e2e` — 26ff6c6

#### Manual

- [x] 1.5 Header renders correctly at desktop and mobile widths, brand color reads clearly against white — 26ff6c6
- [x] 1.6 Tab-key navigation shows a visible focus ring on the Login link and Logout button — 26ff6c6
- [x] 1.7 No visual regression on any other page — 26ff6c6

### Phase 2: Shared attraction-card partial

#### Automated

- [x] 2.1 Template names still used exactly as before (assertTemplateUsed checks pass) — 44ed01c
- [x] 2.2 Full test suite passes: `uv run pytest` — 44ed01c
- [x] 2.3 Lint passes: `uv run ruff check .` — 44ed01c
- [x] 2.4 E2E suite passes unchanged: `npm run test:e2e` — 44ed01c

#### Manual

- [x] 2.5 Full page load, HTMX filter change, and Load More all render visually identical cards to before this phase — 44ed01c
- [x] 2.6 Card hover shows the new shadow transition — 44ed01c

### Phase 3: Card polish — category color, description clamp, empty states

#### Automated

- [x] 3.1 Full test suite passes, including the empty-state substring check: `uv run pytest` — 2110d27
- [x] 3.2 Lint passes: `uv run ruff check .` — 2110d27
- [x] 3.3 E2E suite passes unchanged: `npm run test:e2e` — 2110d27

#### Manual

- [x] 3.4 Each category shows a visually distinct pill color — 2110d27
- [x] 3.5 Long descriptions truncate evenly with line-clamp-3 — 2110d27
- [x] 3.6 Filtering to a zero-result category shows the improved empty state with required text still present — 2110d27

### Phase 4: Filter styling & htmx loading states (filter + Load more)

#### Automated

- [x] 4.1 Full test suite passes: `uv run pytest` — 2e9bfaa
- [x] 4.2 Lint passes: `uv run ruff check .` — 2e9bfaa
- [x] 4.3 E2E suite passes unchanged: `npm run test:e2e` — 2e9bfaa

#### Manual

- [x] 4.4 Category select is visibly styled, keyboard-focusable with a visible ring, filtering still works — 2e9bfaa
- [x] 4.5 Rapid double-clicking Load More does not append duplicate cards — 2e9bfaa
- [x] 4.6 A brief spinner is visible during filter/Load-more requests — 2e9bfaa

### Phase 5: Auth pages polish

#### Automated

- [x] 5.1 Full test suite passes: `uv run pytest` — af3607f
- [x] 5.2 Lint passes: `uv run ruff check .` — af3607f
- [x] 5.3 E2E suite passes unchanged: `npm run test:e2e` — af3607f

#### Manual

- [x] 5.4 Login, register, and logged-out pages render visually consistent with each other and the new tokens — af3607f
- [x] 5.5 Tab through each form; labels visibly associated with inputs, focus rings visible — af3607f
- [x] 5.6 Register → login → logout round-trip works end-to-end in a real browser — af3607f

### Phase 6: Save/visit-status visual refresh

#### Automated

- [x] 6.1 Full test suite passes, including regex-based FeedVisitStatusTest suite: `uv run pytest` — 5c33932
- [x] 6.2 Lint passes: `uv run ruff check .` — 5c33932
- [x] 6.3 E2E suite passes unchanged: `npm run test:e2e` — 5c33932

#### Manual

- [x] 6.4 Saving, toggling want-to-go/been-there, and unsaving all show correct, visually distinct states — 5c33932
- [x] 6.5 Rapid double-clicking any of the three controls does not produce duplicate requests or inconsistent state — 5c33932
- [x] 6.6 Colors remain legible/accessible against the card's white background — 5c33932
