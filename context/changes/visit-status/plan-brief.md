# Visit Status on Saved Attractions — Plan Brief

> Full plan: `context/changes/visit-status/plan.md`
> Research: `context/changes/visit-status/research.md`

## What & Why

Let a user mark each attraction they've saved as **"Want to go"** or **"Been there"**. Today a save is a binary — it exists or it doesn't — so a user planning a Kraków trip has no way to separate what's still ahead of them from what they've already done.

Secondarily, this is the project's first **Update** operation on a user-owned record. Create, Read, and Delete all exist; nothing in the application currently modifies a persisted row.

## Starting Point

`UserSavedAttraction` is a bare join model — `user`, `attraction`, `saved_at` — with no user-editable state. The feed passes per-user state to templates as `saved_pks`, a *membership set*, and `save_button.html` branches on `attraction.pk in saved_pks`. The `unsave-attraction` change (S-06) established the pattern this one follows: an owner-scoped endpoint that returns an HTML fragment swapped into `#save-btn-<pk>` by HTMX.

## Desired End State

A logged-in user sees two toggle buttons on every card they've saved, with the current status marked. Clicking the inactive one persists the change and swaps the control in place — no page reload. Unsaved cards are unchanged. Another user's status is unreachable and unobservable.

## Key Decisions Made

| Decision | Choice | Why | Source |
|---|---|---|---|
| Status semantics | Field on `UserSavedAttraction`, default `want-to-go` | Smallest change; you must save first, so `unique_together` and the save/unsave flow stay untouched | Research |
| Scope | Edit endpoint + card control only | Filtering and a history page are separate slices | Research |
| Template contract | Annotate status onto attraction instances in the view | Django templates can't do variable-key dict lookup, and the repo has no `templatetags/` package for a filter | Research |
| Value enforcement | View validation (400) **and** a DB `CheckConstraint` | `choices=` is forms-layer only — the domain doc proves the ORM bypass for `category`; Django 6 needs `condition=`, not `check=` | Plan |
| UI control | Two toggle buttons with `aria-pressed` | One click to change status; `getByRole('button', {name: 'Been there'})` is unambiguous without a testid | Plan |
| Test depth | Django integration tests **+** a new Playwright spec | Integration covers the risks; e2e proves the HTMX swap a unit test can't execute | Plan |
| Foundation | Add roadmap `S-07` citing FR-008 | Every roadmap row carries a PRD ref; this had none | Plan |
| Branch | Rename to `feat/visit-status` | Nothing pushed yet, so the CLAUDE.md convention is free to satisfy | Plan |

## Scope

**In scope:** `visit_status` field + migration + `CheckConstraint`; owner-scoped `POST /attractions/<pk>/status/`; two toggle buttons in `save_button.html`; feed context annotation; Django integration tests; one Playwright spec; roadmap `S-07` (and fixing the stale `S-05`).

**Out of scope:** filtering the feed by status; a "My saved attractions" page (PRD FR-008); hiding or de-emphasising `been-there` cards; any change to save/unsave/auth-redirect; refactoring `CATEGORY_CHOICES`; a status-changed timestamp.

## Architecture / Approach

```
POST /attractions/<pk>/status/  →  update_visit_status
   @require_POST + @login_required
   get_object_or_404(UserSavedAttraction, attraction_id=pk, user=request.user)   ← IN-03
   validate against VisitStatus.values → 400 if unknown
   save(update_fields=["visit_status"])
   request.htmx ? render save_button.html : redirect

Feed:  attraction_list → annotate each attraction with its saved status
       → save_button.html (included by both card templates)
       → HTMX swaps innerHTML of #save-btn-<pk>
```

The control lives inside the **existing** `#save-btn-<pk>` wrapper, so one response replaces the buttons and the saved indicator atomically — no second HTMX target.

## Phases at a Glance

| Phase | What it delivers | Key risk |
|---|---|---|
| 1. Model & migration | Field, `TextChoices`, `CheckConstraint`, `0003` | Django 6 renamed `check=` → `condition=`; the domain doc's snippets are stale |
| 2. Edit endpoint + control | View, URL, validation, toggle buttons, `VisitStatusViewTest` | New buttons must not shadow `'Save'` / `'Saved ✓'` — two existing e2e specs resolve those exact strings |
| 3. Feed context wiring | Per-card initial status in all three render paths | Highest regression risk — touches both card templates and the three existing HTMX tests |
| 4. E2E + foundation | Playwright spec, roadmap `S-07`, `S-05` fix | Playwright suite is `fullyParallel: false` and needs seeded data |

**Prerequisites:** rename the branch to `feat/visit-status` (tracked as step 0.1); working local DB with `initial_attractions` loaded; Node deps installed for phase 4.
**Estimated effort:** ~2 sessions across 4 phases; phases 1–2 are one sitting, 3–4 another.

## Open Risks & Assumptions

- **The `saved_pks` contract is load-bearing in three places** — the partial's branch, `unsave_attraction`'s empty-set trick, and tests asserting `context["attractions"]` holds `Attraction` instances. The plan extends it rather than replacing it; replacing it would break `test_htmx_load_more_appends_correct_slice`.
- **Verify with `manage.py test`, not `pytest`** — the README's `uv run pytest` discovers zero tests, since pytest's default `python_files` doesn't match `tests.py`.
- New view code lands inside `[tool.mutmut] source_paths`, so `VisitStatusViewTest` is added to the runner's explicit test selection.
- Roadmap `S-07` cites FR-008, which describes a history *view* while this ships a status *field* — a deliberate but partial ref.

## Success Criteria (Summary)

- A user can mark a saved attraction "Been there", and it's still marked after a reload.
- Two users hold independent statuses for the same attraction; neither can read or write the other's.
- Save, unsave, filter, and load-more behave exactly as before.
