---
date: 2026-07-22T14:17:45+02:00
researcher: Przemek
git_commit: 80f986c132e3531e3b5d4a5696e8889242716eca
branch: want-to-go-been-there
repository: bozowski/corobimy
topic: "Visit status on saved attractions (want-to-go / been-there) — model, edit endpoint, and UI"
tags: [research, codebase, attractions, user-saved-attraction, htmx, django-6, crud-update]
status: complete
last_updated: 2026-07-22
last_updated_by: Przemek
---

# Research: Visit status on saved attractions (want-to-go / been-there)

**Date**: 2026-07-22T14:17:45+02:00
**Researcher**: Przemek
**Git Commit**: `80f986c132e3531e3b5d4a5696e8889242716eca` (== `origin/main`)
**Branch**: `want-to-go-been-there`
**Repository**: bozowski/corobimy

## Research Question

Ground the `visit-status` change: add a visit status (`want-to-go` / `been-there`) to a user's saved attraction, with an edit endpoint and a UI control to select it. Where does each piece land, which conventions must it follow, and what will it break?

**Scope locked during this session** (user interview):

- **Semantics**: status is an *attribute of an existing save* — a field on `UserSavedAttraction`, defaulting to `want-to-go`. You must save first; the control only appears on already-saved cards. `unique_together` and the save/unsave flow are untouched.
- **Scope**: edit endpoint + card control only. **Not** in scope: filtering the feed by status, a "My saved attractions" page (that is PRD FR-008, its own slice).

## Summary

The model and endpoint are the easy parts. Four findings matter:

1. **The real obstacle is the view→template contract, not the schema.** The feed passes `saved_pks: set[int]` — a *membership* set. Rendering a per-attraction status needs `pk → status`, and **Django templates cannot do variable-key dict lookup**, so putting a dict in the context silently fails. The fix is to annotate the model instances in the view (details in §3). This is the one decision that, if made wrong, forces a rewrite mid-implementation.

2. **`unsave-attraction` (S-06) is a step-for-step precedent.** Same shape: new field-less endpoint → `save_button.html` partial → HTMX `innerHTML` swap into `#save-btn-<pk>` → `UnsaveViewTest`. Follow `context/changes/unsave-attraction/plan.md` closely; its two-phase split (backend then template wiring) applies almost verbatim.

3. **Django 6 API drift.** `models.TextChoices` passed *directly* to `choices=` is the current idiom, and `CheckConstraint` takes **`condition=`**, not `check=`. The domain doc `context/domain/02-invariant-aggregate-refactor.md` still shows `check=` — copying it verbatim will not work on Django 6.0.5.

4. **Ownership check is the load-bearing test.** `get_object_or_404(UserSavedAttraction, attraction_id=pk, user=request.user)` enforces invariant IN-03 and test-plan risk #3 in one call. Without it, the endpoint is a cross-user write primitive.

Secondary: this change closes the **CRUD Update gap** flagged in the MVP analysis (create/read/delete exist, update does not); it has **no roadmap slice and no PRD ref**; and it lands inside the **mutation-testing surface** and near **e2e locators** that will break if the "Save" / "Saved ✓" labels move.

## Detailed Findings

### 1. Model layer — where the field goes

`UserSavedAttraction` ([attractions/models.py:25-35](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/models.py#L25-L35)) is a plain join model: `user` FK, `attraction` FK, `saved_at`, with `unique_together = [('user', 'attraction')]` and `ordering = ['-saved_at']`.

- **Last migration is `0002_usersavedattraction`** ([attractions/migrations/0002_usersavedattraction.py](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/migrations/0002_usersavedattraction.py)) → the new one is `0003_*`.
- **No data migration needed.** A non-null `AddField` with a `default` backfills existing rows in a single operation. Every existing save becomes `want-to-go`, which is the correct semantic.
- **Choices style — a live decision.** The existing precedent is a module-level list of tuples, `CATEGORY_CHOICES` ([models.py:4-9](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/models.py#L4-L9)). The domain doc proposes replacing that with an enum Value Object, but **that refactor is not implemented** — `models.py` still has the tuple list. Recommendation: use `models.TextChoices` for the new field and leave `category` alone. It is the Django 6 idiom, it moves in the direction the domain doc argues for, and it avoids dragging an unrelated refactor into this change.

  Verified against Django 6.0 docs (Context7) — the class is passed directly, no `.choices`:

  ```python
  class VisitStatus(models.TextChoices):
      WANT_TO_GO = "want-to-go", "Want to go"
      BEEN_THERE = "been-there", "Been there"

  visit_status = models.CharField(
      max_length=20,                    # both values are 10 chars; 20 matches the category field
      choices=VisitStatus,              # Django 5+/6: pass the class, not VisitStatus.choices
      default=VisitStatus.WANT_TO_GO,
  )
  ```

- **`choices=` is form-layer only — not a DB constraint.** The domain doc proves this for `category` with a table of write paths that bypass it (`objects.create`, `objects.update`, data migrations, test factories — [02-invariant-aggregate-refactor.md KROK 3](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/context/domain/02-invariant-aggregate-refactor.md)). The same hole applies to `visit_status`. A `CheckConstraint` is a cheap, local close — but note the Django 6 signature:

  ```python
  # Django 6.0 — `condition=`, NOT the `check=` shown in the domain doc
  models.CheckConstraint(
      condition=models.Q(visit_status__in=VisitStatus.values),
      name="usersavedattraction_valid_visit_status",
  )
  ```

### 2. View layer — the edit endpoint

Three views exist today ([attractions/views.py](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/views.py)), and the decorator choices are deliberate:

| View | Decorators | Why |
|---|---|---|
| `attraction_list` (line 11) | none | anonymous browse is the product (PRD §Access Control) |
| `save_attraction` (line 44-45) | `@login_required` only | **intentionally accepts GET** — `@login_required` bounces anonymous users to login, then Django replays the `?next=` URL as a GET. The comment at [views.py:46](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/views.py#L46) says so; `get_or_create` makes both methods safe |
| `unsave_attraction` (line 53-55) | `@require_POST` then `@login_required` | no auth-replay path needed — you must already be saved (hence logged in) to see the control |

**The new endpoint mirrors `unsave_attraction`, not `save_attraction`** — same reasoning: the status control is only rendered on saved cards, so the actor is already authenticated and there is no pending-intent-across-auth problem to solve.

Two things have no precedent in this codebase and need deciding in the plan:

- **Ownership lookup.** Existing views fetch `Attraction` then filter by `request.user` ([views.py:48-49](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/views.py#L48-L49), [views.py:56-57](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/views.py#L56-L57)). For an update, fetch the *save row* directly:
  ```python
  saved = get_object_or_404(UserSavedAttraction, attraction_id=pk, user=request.user)
  ```
  One call enforces IN-03 and returns 404 for both "no such attraction" and "not yours" — no existence leak across users.

- **POST-body validation is new.** `save`/`unsave` take no body; nothing in the codebase validates request data today. The endpoint must reject an unknown `visit_status` value (400) rather than writing it — `choices=` will not stop it (see §1), and a bad write here is exactly the invariant hole the domain doc describes.

The HTMX response branch is established at [views.py:58-67](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/views.py#L58-L67): `if request.htmx:` → render the partial; else → `redirect('attraction-list')`. `django_htmx.middleware.HtmxMiddleware` is wired at [settings.py:65](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/corobimy/settings.py#L65), so `request.htmx` is always available.

URLs go in [attractions/urls.py:6-8](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/urls.py#L6-L8), following the existing `attractions/<int:pk>/<verb>/` + `name="attraction-<verb>"` shape.

### 3. ⚠ The context-contract problem — the main technical finding

This is where a naive implementation breaks.

`attraction_list` computes **a set of primary keys**, not a mapping ([views.py:20-28](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/views.py#L20-L28)):

```python
saved_pks = set(
    UserSavedAttraction.objects.filter(user=request.user, attraction_id__in=page_pks)
    .values_list("attraction_id", flat=True)
)
```

and the partial branches on membership alone ([save_button.html:1](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/templates/attractions/partials/save_button.html#L1)):

```django
{% if attraction.pk in saved_pks %}
```

The unsave view exploits this by re-rendering the partial with `saved_pks: set()` to force the "Save" branch — a deliberate trick, annotated inline at [views.py:63-65](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/views.py#L63-L65).

To render *which* status each card has, the template needs `pk → status`. **A dict in the context will not work**: Django's template language resolves `{{ mapping.attraction.pk }}` as the literal keys `"attraction"` then `"pk"` — there is no variable-key subscript syntax, and there is **no `templatetags/` package anywhere in this repo** to hold a custom filter (verified: zero `templatetags` directories outside `.venv`).

Three ways out:

| Option | Shape | Cost |
|---|---|---|
| **(a) Annotate instances in the view** ✅ recommended | `for a in page_attractions: a.visit_status = status_by_pk.get(a.pk)` → template reads `{{ attraction.visit_status }}` | No new files, no queryset change, works identically in all three render paths. `page_attractions` is already materialised as a `list` at [views.py:19](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/views.py#L19), so attributes stick |
| (b) Custom template filter | `{{ status_by_pk\|get_item:attraction.pk }}` | Requires creating the first `templatetags/` package in the project — new convention for one field |
| (c) Restructure context into view-model dicts | `attractions` becomes a list of dicts | **Breaks existing tests** — `test_htmx_load_more_appends_correct_slice` runs `assertQuerySetEqual(response.context["attractions"], expected)` against `Attraction` instances ([tests.py](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/tests.py)) |

Note the field-name collision in option (a): if the annotated attribute is called `visit_status` it shadows nothing on `Attraction` (the field lives on `UserSavedAttraction`), so it is safe — but it is *not* the model field, and a reviewer will misread it. Prefer an explicit name (e.g. `saved_visit_status`) or a small dataclass.

Whatever is chosen, **the standalone-render path needs a parallel**: both `unsave_attraction` and the new endpoint render `save_button.html` directly, outside the feed loop, and must supply the same variables the partial expects.

### 4. Template layer

`save_button.html` is the single source of truth, `{% include %}`d by both card templates, each wrapping it in the HTMX target div:

- [filter_results.html:7-8](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/templates/attractions/partials/filter_results.html#L7-L8) — `<div class="mt-3" id="save-btn-{{ attraction.pk }}">`
- [cards_append.html:6-7](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/templates/attractions/partials/cards_append.html#L6-L7) — identical

Both must stay in sync — the `unsave-attraction` plan calls the template refactor "the highest-regression risk" of that change, and the three `AttractionListViewTest` HTMX tests are what caught it.

- **Put the status control inside the same `#save-btn-<pk>` wrapper.** One `hx-swap="innerHTML"` response can then replace the button *and* the control atomically, and no second target id is needed.
- **CSRF is free for HTMX**: `<body hx-headers='{"X-CSRFToken": "{{ csrf_token }}"}'>` at [base.html:10](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/templates/base.html#L10). A plain `<form>` fallback still needs `{% csrf_token %}`.
- **Styling is unconstrained** — Tailwind via CDN at [base.html:8](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/templates/base.html#L8), no build step.
- **Locator discipline (CLAUDE.md hard rule)**: the control must be reachable via `getByRole`/`getByLabel`. A `<select name="visit_status">` with a real `<label>`, or two `<button>`s with distinct accessible names — not a bare styled `<div>`.

### 5. Test layer

**Django conventions to copy** (all in [attractions/tests.py](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/tests.py)): `TestCase` + `setUpTestData`, the `make_attraction()` helper (lines 11-12), `self.client.force_login(user)`, and `HTTP_HX_REQUEST="true"` to hit the partial branch.

A `VisitStatusTest` mirroring `UnsaveViewTest` should cover:

| Case | Why it matters |
|---|---|
| new save defaults to `want-to-go` | the migration default is the whole data story |
| anonymous POST → 302 to login, row unchanged | test-plan risk #2, matches `test_anonymous_post_redirects_to_login` |
| owner POST changes the persisted value | the actual Update operation |
| **another user's row → 404, value unchanged** | **test-plan risk #3 / invariant IN-03 — the load-bearing one** |
| invalid status value → 400, value unchanged | the `choices=`-is-not-a-constraint hole (§1) |
| invalid pk → 404 | matches existing `test_invalid_pk_returns_404` |
| HTMX response renders the new state | test-plan risk #4 |
| non-HTMX POST → redirect to list | matches `test_non_htmx_post_redirects_to_list` |

**Risk mapping** (`context/foundation/test-plan.md`): this change does not introduce a new risk row — it *extends* **#3** (cross-user leak) and **#4** (HTMX partial regression) to a new endpoint. §3 Phase 2 of the rollout ("HTMX regression guard … extend with S-02-introduced partials") is the row that already anticipates this. The plan should say so rather than inventing a risk.

**Three operational gotchas:**

1. **Use `manage.py test`, not `pytest`.** CI runs `uv run python manage.py test` ([.github/workflows/ci.yml](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/.github/workflows/ci.yml)); the README's `uv run pytest` discovers **0 tests** (pytest's default `python_files` does not match `tests.py`). Confirmed by running both: `manage.py test` → `Ran 27 tests … OK`; `pytest -q` → `no tests ran`.
2. **New code lands inside the mutation-testing surface.** `[tool.mutmut] source_paths = ["attractions/views.py", "attractions/models.py"]` ([pyproject.toml](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/pyproject.toml)) — and `pytest_add_cli_args_test_selection` names specific classes (`SaveAuthGateTest`, `UserSaveIsolationTest`, …). Consider adding `VisitStatusTest` there, or mutants in the new view will be evaluated against tests that never exercise it.
3. **Existing e2e specs are locator-fragile.** Both `tests/e2e/seed.spec.ts` and `tests/e2e/save-across-auth-redirect.spec.ts` assert `getByText('Saved ✓')` and `getByRole('button', { name: 'Save' }).first()`. If the status control introduces another element whose accessible name contains "Save", or if the "Saved ✓" label moves, **both specs go red for the wrong reason**. Keep those two strings and their roles exactly as they are. `seed.spec.ts` is explicitly the project's "quality lever" documenting the four e2e patterns — read it before writing any new spec.

### 6. Foundation alignment (gaps worth naming)

- **No roadmap slice, no PRD ref.** Grepping `context/foundation/` for `visit|been|status|wishlist` returns nothing relevant. The nearest hooks are **FR-006** (dismiss so it does not reappear, *nice-to-have*) and **FR-008** (history of previously selected attractions, *nice-to-have*) — both in [prd.md:75-81](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/context/foundation/prd.md#L75-L81). Every roadmap row carries a PRD ref; this change currently cannot. Recommend adding an `S-07` row citing FR-008, or a new FR.
- **Roadmap is stale**: `S-05 login-logout-button` shows `Status: new` ([roadmap.md:114](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/context/foundation/roadmap.md#L114)) but is shipped — the header UI is live in `base.html` and the change folder exists. Worth correcting while touching the roadmap.
- **Privacy NFR unchanged in kind**: "saved attractions … used only to serve that user's own feed" ([prd.md:90](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/context/foundation/prd.md#L90)). `visit_status` is more per-user behavioural data under the same posture — no new policy question, but it is why the cross-user 404 test is non-negotiable.
- **`lessons.md` #1 does not bite this change** (it fires only when a *filter* is added, which the interview put out of scope) — but note the lesson is **still unfixed** in the codebase: the Load More button hardcodes `&category={{ request.GET.category }}` at [filter_results.html:19](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/templates/attractions/partials/filter_results.html#L19) and [cards_append.html:15](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/templates/attractions/partials/cards_append.html#L15). A future "filter by status" change must fix that first.

### 7. Branch state

`HEAD` is `80f986c` and identical to `origin/main`, but the working branch is **`want-to-go-been-there`** — which does not match the `feat/<change-id>` convention that `CLAUDE.md` makes mandatory (`feat/visit-status`). `/10x-implement`'s branch guard will hit the "Any other branch → warn and ask" row. Decide before implementing; renaming now (`git branch -m feat/visit-status`) is free since nothing is pushed.

## Code References

- [`attractions/models.py:25-35`](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/models.py#L25-L35) — `UserSavedAttraction`; the field lands here
- [`attractions/models.py:4-9`](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/models.py#L4-L9) — `CATEGORY_CHOICES`, the existing (tuple-list) choices precedent
- [`attractions/views.py:11-41`](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/views.py#L11-L41) — `attraction_list`; `saved_pks` contract and the three render paths
- [`attractions/views.py:53-67`](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/views.py#L53-L67) — `unsave_attraction`; the endpoint to mirror
- [`attractions/urls.py:6-8`](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/urls.py#L6-L8) — URL naming convention
- [`attractions/templates/attractions/partials/save_button.html`](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/templates/attractions/partials/save_button.html) — single source of truth for card button state
- [`attractions/templates/attractions/partials/filter_results.html:7-8`](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/templates/attractions/partials/filter_results.html#L7-L8) and [`cards_append.html:6-7`](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/templates/attractions/partials/cards_append.html#L6-L7) — the two `#save-btn-<pk>` wrappers that must stay in sync
- [`templates/base.html:10`](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/templates/base.html#L10) — `hx-headers` CSRF for all HTMX POSTs
- [`attractions/tests.py:11-12`](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/tests.py#L11-L12) — `make_attraction()` factory
- [`attractions/migrations/0002_usersavedattraction.py`](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/attractions/migrations/0002_usersavedattraction.py) — latest migration; next is `0003_*`
- [`corobimy/settings.py:65`](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/corobimy/settings.py#L65) — `HtmxMiddleware`
- [`tests/e2e/seed.spec.ts`](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/tests/e2e/seed.spec.ts) — the four mandatory e2e patterns; fragile `'Saved ✓'` / `'Save'` locators
- [`pyproject.toml`](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/pyproject.toml) — `[tool.mutmut]` source paths and test selection

## Architecture Insights

- **No service layer — logic lives in views.** Stated explicitly in the domain distillation ("Logika biznesowa nie ma oddzielnej warstwy serwisowej — żyje bezpośrednio w widokach Django"). Keep the new endpoint thin and consistent; do not introduce `services.py` for one field.
- **The HTMX idiom here is fixed and worth obeying**: one shared partial → wrapped in `id="<component>-<pk>"` → `hx-swap="innerHTML"` targeting that id → view branches on `request.htmx` and falls back to a redirect. Every in-place interaction in the app is built this way.
- **Per-user state is computed in Python, not annotated on the queryset** (`set()` of pks built from a second query). At `PAGE_SIZE = 6` this is two queries per page and fine; a queryset annotation would be premature.
- **Invariant enforcement is uniformly form-layer only.** The domain doc's central finding — `choices=` blocks nothing outside Django forms — applies verbatim to the new field. Enforcement of the new value set therefore has to be explicit: validate in the view, and optionally add a DB `CheckConstraint`.
- **Invariants that constrain this change**: IN-03 (a save belongs solely to its owner) and IN-05 (mutations require auth) are both rated "well-enforced, no refactor needed" — the new endpoint must not be the exception that breaks them. IN-04 (at most one save per user/attraction) is untouched, since status is a column on the existing row.

## Historical Context (from prior changes)

- [`context/changes/unsave-attraction/plan.md`](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/context/changes/unsave-attraction/plan.md) — **the template for this change.** Two phases (backend view+URL+tests, then template wiring), explicit per-file "Contract" blocks, automated + manual verification split, and a `## Progress` section with commit shas. Its "Key Discoveries" section already documents that `{% include %}` inherits parent context and that a standalone render must pass `saved_pks` explicitly.
- [`context/changes/browse-first-save/plan.md`](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/context/changes/browse-first-save/plan.md) — origin of `UserSavedAttraction`, `saved_pks`, and the auth-replay GET behaviour of `save_attraction`.
- [`context/changes/testing-s02-critical-path/`](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/context/changes/testing-s02-critical-path/) — the rollout phase that produced `SaveAuthGateTest` / `UserSaveIsolationTest` / `SaveAcrossAuthTest`; the isolation test there is the direct model for this change's cross-user test.
- [`context/domain/02-invariant-aggregate-refactor.md`](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/context/domain/02-invariant-aggregate-refactor.md) — invariant catalogue IN-01…IN-07 and the "choices is not a constraint" proof. **Proposed, not implemented** — treat as direction, not as current state, and note its `CheckConstraint(check=…)` snippets predate Django 6.
- [`context/changes/login-logout-button/plan.md`](https://github.com/bozowski/corobimy/blob/80f986c132e3531e3b5d4a5696e8889242716eca/context/changes/login-logout-button/plan.md) — precedent for a pure-template change and the Django 6 POST-only logout constraint.

## Related Research

- `context/changes/browse-first-save/research.md` — save flow and auth boundary
- `context/changes/unsave-attraction/` — no `research.md` (the change went straight to plan; its "Current State Analysis" carries the findings)
- `context/changes/testing-s02-critical-path/research.md` — where the risk-to-test mapping was established
- `context/changes/attraction-browse-feed/research.md` — feed, filter, and pagination origins

## Open Questions

1. **Branch name** — rename `want-to-go-been-there` → `feat/visit-status` to satisfy the CLAUDE.md guard, or keep it and accept the warning? (Free to rename; nothing pushed.)
2. **`CheckConstraint` on `visit_status`** — add it (closes the ORM bypass, one extra migration operation, Django 6 `condition=`), or match the existing `category` precedent and rely on view-level validation only?
3. **Annotation naming** — if option (a) from §3 is taken, what is the attribute called so nobody mistakes it for a field on `Attraction`?
4. **Roadmap/PRD entry** — add `S-07` citing FR-008, add a new FR, or ship without a PRD ref and note the divergence?
5. **`mutmut` test selection** — add `VisitStatusTest` to `pytest_add_cli_args_test_selection`, given the new view code is inside `source_paths`?
6. **E2E coverage** — is a new Playwright spec wanted for the status change, or do the Django integration tests suffice? (Test-plan §4 says "e2e — none yet, not planned for this rollout"; two specs exist anyway.)
7. **Deferred by scope** — should `been-there` cards eventually be visually de-emphasised or filtered out of the feed? Out of scope here; would resurrect `lessons.md` #1.
