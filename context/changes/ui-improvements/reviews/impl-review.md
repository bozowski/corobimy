<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: UI Improvements Implementation Plan

- **Plan**: context/changes/ui-improvements/plan.md
- **Scope**: Full plan, Phases 1-6
- **Date**: 2026-07-27
- **Verdict**: APPROVED (2 minor warnings)
- **Findings**: 0 critical, 2 warnings, 0 observations

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | PASS |
| Scope Discipline | PASS |
| Safety & Quality | WARNING |
| Architecture | PASS |
| Pattern Consistency | WARNING |
| Success Criteria | PASS |

## Findings

### F1 — "Saved ✓" badge doesn't reuse the shared .pill class

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Pattern Consistency
- **Location**: attractions/templates/attractions/partials/save_button.html (unsave button)
- **Detail**: Phase 1 introduced `.pill` specifically as "the base rounded-full badge shape." Phase 6 restyled the "Saved ✓" control with its own hand-rolled utility string (rounded-full border-green-200 bg-green-50 text-green-700 px-3 py-1 text-sm font-medium hover:bg-green-100 focus-ring) instead of building on `.pill`. Text content stays exactly "Saved ✓" with no nested markup — no test risk — but it partially undercuts the plan's "one small set of reusable component classes" goal.
- **Fix A ⭐ Recommended**: Add a new `.btn-saved` component class in base.html's layer capturing the current green pill-button look, and apply it here instead of inline utilities.
  - Strength: `.pill` was sized for passive category labels (text-xs, px-2 py-0.5) — reusing it as-is would shrink an actual clickable action control's tap target. Adding one more named class still achieves "reusable, not hand-rolled" without a UX regression.
  - Tradeoff: One more component class to maintain (trivial).
  - Confidence: HIGH — the sizing mismatch between .pill and an interactive button is clear from the CSS itself.
  - Blind spot: None significant.
- **Fix B**: Reuse `.pill` directly, accepting the smaller size.
  - Strength: Zero new CSS, maximum consistency with category pills.
  - Tradeoff: Shrinks the "Saved ✓" control's tap target and visual weight, which currently reads as a small button, not a label.
  - Confidence: MEDIUM — depends how much the size difference matters visually; untested against real screenshots.
  - Blind spot: Haven't visually compared both sizes side by side.
- **Decision**: FIXED (via Fix A — added `.btn-saved` component class)

### F2 — Filter-form field error display dropped when replacing as_p

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: attractions/templates/attractions/list.html (category field render)
- **Detail**: Phase 4 replaced `{{ filter.form.as_p }}` with a manual label + `{{ filter.form.category }}` render but didn't carry over per-field error display. django-filter's normal behavior means an invalid `?category=bogus` URL fails safe (falls back to an unfiltered queryset, no crash) — but it's now silent, whereas login.html and register.html (touched in this same refactor) explicitly render `{% for error in field.errors %}`. Only reachable via direct URL tampering, not through the UI's own `<select>`, so real-world impact is low — but it's an inconsistency against the pattern this same change established two files over.
- **Fix A ⭐ Recommended**: Add the same field.errors loop under the category select, matching login.html/register.html.
  - Strength: Restores previously-existing behavior and matches the sibling pattern from the same PR; trivial, low-risk.
  - Tradeoff: None meaningful.
  - Confidence: HIGH — same one-line pattern already proven elsewhere in this diff.
  - Blind spot: None significant.
- **Fix B**: Leave as intentionally silent-fail; add a one-line comment documenting the decision.
  - Strength: Zero code risk.
  - Tradeoff: Anyone probing the URL/API gets no feedback on why results look unfiltered.
  - Confidence: MEDIUM — reasonable if "silent fail on tampering" is an accepted stance, but that's a judgment call, not verified against any explicit prior decision.
  - Blind spot: Haven't checked if any test or user relies on this error being visible.
- **Decision**: FIXED (via Fix A — added field.errors loop under the category select)

## Success criteria verification (final consolidated run)

- `SECRET_KEY=dev-only DEBUG=True uv run python manage.py test` — 48/48 passed
- `uv run ruff check .` — all checks passed
- `npm run test:e2e` — 3/3 passed
