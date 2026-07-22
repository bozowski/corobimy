# Visit Status on Saved Attractions Implementation Plan

## Overview

Add a `visit_status` field (`want-to-go` / `been-there`) to `UserSavedAttraction`, an owner-scoped edit endpoint, and a two-button toggle control on saved attraction cards. This gives a user a way to mark which of their saved Kraków attractions they have actually visited.

Secondary outcome: this is the project's first **Update** operation on a user-owned record. Create (`save_attraction`), Read (`attraction_list`), and Delete (`unsave_attraction`) already exist; nothing in the application updates a persisted row today.

## Current State Analysis

`UserSavedAttraction` (`attractions/models.py:25-35`) is a bare join model — `user` FK, `attraction` FK, `saved_at` — with `unique_together = [('user', 'attraction')]` and `ordering = ['-saved_at']`. It carries no user-editable state.

The feed passes per-user state to templates as **a membership set, not a mapping**:

```python
# attractions/views.py:20-28
saved_pks = set(
    UserSavedAttraction.objects.filter(user=request.user, attraction_id__in=page_pks)
    .values_list("attraction_id", flat=True)
)
```

`save_button.html:1` branches on `{% if attraction.pk in saved_pks %}`, and `unsave_attraction` re-renders that partial with `saved_pks: set()` to force the unsaved branch (`views.py:63-65`). Rendering *which* status a card holds requires `pk → status`, which this contract cannot express.

Enforcement of value sets in this codebase is form-layer only. `context/domain/02-invariant-aggregate-refactor.md` (KROK 3) demonstrates for `category` that `choices=` blocks nothing outside Django forms — `objects.create`, `objects.update`, data migrations, and the test factory all bypass it silently. The same hole would apply to a new field left unconstrained.

Three invariants from that document constrain this change: **IN-03** (a save belongs solely to its owner), **IN-04** (at most one save per user/attraction), **IN-05** (mutations require auth). All three are rated "well-enforced, no refactor needed" today — a new write endpoint must not become the exception.

## Desired End State

A logged-in user viewing the feed sees, on every card they have saved, two toggle buttons — "Want to go" and "Been there" — with the current status visually marked and exposed via `aria-pressed`. Clicking the inactive one issues an HTMX POST, persists the change to their own row, and swaps the control in place with no page reload. Cards they have not saved are unchanged. Another user's status is unreachable and unobservable.

### Verification

- A newly saved attraction shows "Want to go" active.
- Clicking "Been there" persists; a reload still shows "Been there" active.
- Two browser sessions as different users show independent statuses for the same attraction.
- `POST` to another user's row returns 404 and changes nothing.
- `POST` with an unrecognised value returns 400 and changes nothing.
- Direct ORM write of an invalid value raises `IntegrityError`.
- The save, unsave, filter, and load-more flows are unchanged.

### Key Discoveries

- `context/changes/unsave-attraction/plan.md` is a step-for-step precedent: backend phase (view + URL + tests) before template-wiring phase, `#save-btn-<pk>` wrapper + `hx-swap="innerHTML"`, `if request.htmx:` render-partial-else-redirect.
- **Django templates cannot resolve a variable key against a dict** — `{{ mapping.attraction.pk }}` looks up the literal keys `"attraction"` then `"pk"`. A `pk → status` dict placed in the context fails silently. There is no `templatetags/` package anywhere in the repo (verified) to hold a lookup filter.
- `page_attractions` is already materialised as a `list` at `views.py:19`, so attributes assigned to those instances survive into the template.
- **Django 6 API**: `CheckConstraint` takes `condition=`, not `check=`. The `check=` snippets in `context/domain/02-invariant-aggregate-refactor.md` predate Django 5.1's rename and will not work on 6.0.5. `TextChoices` is passed directly as `choices=VisitStatus` (no `.choices`).
- CSRF is automatic for HTMX — `<body hx-headers='{"X-CSRFToken": "{{ csrf_token }}"}'>` at `templates/base.html:10`.
- **Both existing e2e specs depend on two exact strings**: `getByRole('button', { name: 'Save' }).first()` and `getByText('Saved ✓')` (`tests/e2e/seed.spec.ts`, `tests/e2e/save-across-auth-redirect.spec.ts`). The new buttons must not shadow either.
- Tests run via `uv run python manage.py test`. The README's `uv run pytest` discovers **zero** tests — pytest's default `python_files` does not match `tests.py`.
- `[tool.mutmut]` in `pyproject.toml` targets `attractions/views.py` and `attractions/models.py`, with an explicit `pytest_add_cli_args_test_selection` list — new code lands inside the mutation surface.

## What We're NOT Doing

- **No filtering the feed by status** — that would pull in `AttractionFilter` and trip `lessons.md` rule #1 (Load More must serialise the full filter form; `filter_results.html:19` and `cards_append.html:15` still hardcode `&category=`). A future status-filter change must fix that lesson first.
- **No "My saved attractions" page** — that is PRD FR-008's history view and deserves its own slice.
- **No hiding or de-emphasising `been-there` cards in the feed.**
- **No change to save, unsave, or the auth-redirect replay behaviour.**
- **No refactor of `CATEGORY_CHOICES`** to the enum Value Object proposed in the domain doc — out of scope here, and `category` keeps its current style.
- **No new status values** beyond the two.
- **No timestamp** for when the status changed (`saved_at` remains the only temporal field).

## Implementation Approach

Four phases in dependency order. Phase 1 establishes and constrains the data. Phase 2 adds the write path and the control it renders — together these are fully verifiable over HTTP without the feed knowing anything about status. Phase 3 changes the feed's view→template contract so cards render the correct *initial* state, which is the regression-prone step because it touches both card templates and the three existing HTMX tests. Phase 4 adds browser-level proof and reconciles the foundation docs.

The status control lives **inside the existing `#save-btn-{{ attraction.pk }}` wrapper**, so one `hx-swap="innerHTML"` response replaces the buttons and the saved indicator atomically — no second HTMX target id is needed.

## Critical Implementation Details

**The view→template contract must change, and a dict will not do it.** Django's template language has no variable-key subscript, so per-card status must arrive as an attribute on each attraction instance, assigned in `attraction_list` after `page_attractions` is materialised. Name it distinctly (e.g. `saved_visit_status`) — an attribute called `visit_status` on an `Attraction` reads like a model field it is not, and a reviewer will misread it.

**Decorator order matters and differs between the two existing mutating views.** `save_attraction` deliberately omits `@require_POST` so it can accept the GET that Django replays after the `@login_required` login redirect (commented at `views.py:46`). The new endpoint has no such replay path — the control is only rendered to users who are already authenticated and have already saved — so it mirrors `unsave_attraction`: `@require_POST` above `@login_required`.

**Fetch the save row, not the attraction.** `get_object_or_404(UserSavedAttraction, attraction_id=pk, user=request.user)` enforces IN-03 in one call and returns an identical 404 whether the attraction does not exist or simply is not the caller's — no existence oracle across users.

---

## Phase 1: Model & Migration

### Overview

Add the field and enforce its value set at the database level. Independently verifiable through the ORM with no HTTP surface.

### Changes Required

#### 1. Add `VisitStatus` choices and the `visit_status` field

**File**: `attractions/models.py`

**Intent**: Give a saved attraction a mutable status, defaulting to `want-to-go` so every existing and future save has a meaningful value without a data migration.

**Contract**: A `VisitStatus(models.TextChoices)` class with members `WANT_TO_GO = "want-to-go", "Want to go"` and `BEEN_THERE = "been-there", "Been there"`, defined alongside `UserSavedAttraction`. A `visit_status = models.CharField(max_length=20, choices=VisitStatus, default=VisitStatus.WANT_TO_GO)` field on `UserSavedAttraction`. `max_length=20` matches the existing `category` field; both values are 10 characters. Note the Django 5+/6 idiom — the choices class is passed directly, not `VisitStatus.choices`. `unique_together` and `ordering` are unchanged.

#### 2. Add the value-set `CheckConstraint`

**File**: `attractions/models.py`

**Intent**: Close the ORM-bypass hole the domain doc documents for `category` — `choices=` is a forms-layer signal only, so without this a management command, data migration, or `objects.update()` can persist an unrecognised status silently.

**Contract**: A constraint in `UserSavedAttraction.Meta.constraints` named `usersavedattraction_valid_visit_status`. Django 6 uses `condition=`, **not** the `check=` shown in `context/domain/02-invariant-aggregate-refactor.md`:

```python
models.CheckConstraint(
    condition=models.Q(visit_status__in=VisitStatus.values),
    name="usersavedattraction_valid_visit_status",
)
```

#### 3. Generate migration `0003`

**File**: `attractions/migrations/0003_*.py` (generated)

**Intent**: Apply the field and constraint. Existing rows backfill to `want-to-go` from the field default — no data migration, no `RunPython`.

**Contract**: `makemigrations attractions` produces one file containing `AddField` for `visit_status` and `AddConstraint` for the check. Migration `0002_usersavedattraction` is the current head; this depends on it.

#### 4. Model-level tests

**File**: `attractions/tests.py`

**Intent**: Prove the default applies and that the constraint — not merely `choices=` — rejects an invalid value written directly through the ORM.

**Contract**: A `VisitStatusModelTest(TestCase)` covering: a save created without an explicit status reads back `VisitStatus.WANT_TO_GO`; `UserSavedAttraction.objects.create(..., visit_status="bogus")` raises `IntegrityError`; assigning a valid member and saving persists it. The `IntegrityError` case needs `transaction.atomic()` around it so the broken transaction does not poison the rest of the test.

### Success Criteria

#### Automated Verification

- `uv run python manage.py makemigrations --check --dry-run` reports no missing migrations after `0003` is committed
- `uv run python manage.py migrate` applies cleanly
- `uv run python manage.py check` — no issues
- `uv run python manage.py test` — all existing tests plus `VisitStatusModelTest` pass
- `uv run ruff check .` passes

#### Manual Verification

- `python manage.py shell`: an existing pre-migration save reads `visit_status == "want-to-go"`
- Direct ORM write of an invalid status raises `IntegrityError` rather than persisting

**Implementation Note**: After completing this phase and all automated verification passes, pause for manual confirmation before proceeding to Phase 2. Phase blocks use plain bullets — the corresponding checkboxes live in `## Progress`.

---

## Phase 2: Edit Endpoint and Status Control

### Overview

Add the write path and the partial it renders. After this phase the endpoint is fully exercisable over HTTP; the feed still renders the old button state, which Phase 3 fixes.

### Changes Required

#### 1. Add `update_visit_status` view

**File**: `attractions/views.py`

**Intent**: Let an authenticated owner change the status of their own saved attraction, rejecting unknown values and other users' rows.

**Contract**:
- Decorated `@require_POST` above `@login_required`, mirroring `unsave_attraction` (`views.py:53-55`)
- `saved = get_object_or_404(UserSavedAttraction, attraction_id=pk, user=request.user)` — ownership and existence in one lookup; 404 for both
- Reads `request.POST.get("visit_status")`; if it is not in `VisitStatus.values`, returns `HttpResponseBadRequest` **without writing**
- Assigns and saves with `update_fields=["visit_status"]`
- `if request.htmx:` → render `attractions/partials/save_button.html` with `{"attraction": saved.attraction, "saved_pks": {saved.attraction_id}, "visit_status": saved.visit_status}`; else → `redirect("attraction-list")`

This is the codebase's first view to validate a POST body — `save_attraction` and `unsave_attraction` take none, so there is no existing pattern to copy.

#### 2. Add the URL pattern

**File**: `attractions/urls.py`

**Intent**: Route the status update alongside the existing save/unsave verbs.

**Contract**: `path("attractions/<int:pk>/status/", views.update_visit_status, name="attraction-status")`, appended after the unsave pattern at `urls.py:8`, following the established `attractions/<int:pk>/<verb>/` + `name="attraction-<verb>"` shape.

#### 3. Add the toggle control to `save_button.html`

**File**: `attractions/templates/attractions/partials/save_button.html`

**Intent**: Render two status buttons in the saved branch, marking the active one, without disturbing the strings the existing e2e specs depend on.

**Contract**: Inside the existing `{% if attraction.pk in saved_pks %}` branch, above the current "Saved ✓" button, render two `<button type="button">` elements with accessible names exactly **"Want to go"** and **"Been there"**. Each carries `hx-post="{% url 'attraction-status' attraction.pk %}"`, `hx-vals` supplying `visit_status`, `hx-target="#save-btn-{{ attraction.pk }}"`, `hx-swap="innerHTML"`. The active button carries `aria-pressed="true"` and a distinct style; the inactive one `aria-pressed="false"`.

The partial reads the current status from a `visit_status` context variable, defaulting to `want-to-go` when absent, so it renders correctly in all three call sites (feed include, unsave response, status response).

**Two constraints that protect the existing e2e suite**: the "Saved ✓" button keeps its exact text and role, and neither new button's accessible name may contain the word "Save" — `seed.spec.ts` resolves `getByRole('button', { name: 'Save' }).first()`, which would match a button named "Save for later" or similar.

The unsaved branch (`{% else %}`) is untouched — status is an attribute of a save and cannot exist before one.

#### 4. Add `VisitStatusViewTest`

**File**: `attractions/tests.py`

**Intent**: Cover the auth gate, the ownership boundary, value validation, and both response modes — mirroring `UnsaveViewTest`'s structure.

**Contract**: A `VisitStatusViewTest(TestCase)` with `setUpTestData` creating one attraction, two users, and a save for the first user. Cases:
- anonymous POST → 302 to `/accounts/login/`, status unchanged
- owner POST with `been-there` → 200, value persisted
- **second user POST against the first user's row → 404, value unchanged** (invariant IN-03 / test-plan risk #3)
- POST with an unrecognised value → 400, value unchanged
- POST for an attraction the user has not saved → 404
- POST to a non-existent pk → 404
- HTMX POST → response contains the new active state (test-plan risk #4)
- non-HTMX POST → redirect to `attraction-list`
- GET → 405 (from `@require_POST`)

#### 5. Register the new test class with mutmut

**File**: `pyproject.toml`

**Intent**: The new view code lands inside `[tool.mutmut] source_paths`, but the runner's explicit test selection would evaluate its mutants against tests that never call it.

**Contract**: Append `"attractions/tests.py::VisitStatusViewTest"` to `pytest_add_cli_args_test_selection`.

### Success Criteria

#### Automated Verification

- `uv run python manage.py test` — all tests including `VisitStatusViewTest` pass
- `uv run python manage.py check` — no issues
- `uv run ruff check .` passes

#### Manual Verification

- Authenticated HTMX POST to `/attractions/<pk>/status/` with `visit_status=been-there` returns the control fragment with "Been there" marked active; DB row updated
- POST with `visit_status=nonsense` → 400, row unchanged
- POST against a save belonging to another user → 404, row unchanged
- Anonymous POST → 302 to `/accounts/login/?next=...`
- `GET` on the endpoint → 405

**Implementation Note**: After completing this phase and all automated verification passes, pause for manual confirmation before proceeding to Phase 3.

---

## Phase 3: Feed Context Wiring

### Overview

Make the feed render each saved card's *current* status. This is the regression-prone phase: it changes the contract `attraction_list` passes to templates and touches both card templates, which the three existing HTMX tests exercise directly.

### Changes Required

#### 1. Annotate saved status onto the page's attractions

**File**: `attractions/views.py`

**Intent**: Give the template per-attraction status without a dict lookup the template language cannot perform.

**Contract**: In `attraction_list`, replace the `values_list("attraction_id", flat=True)` query (`views.py:22-26`) with one that also selects `visit_status`, build a `pk → status` map, keep `saved_pks` as-is for the existing membership branch, and assign `attraction.saved_visit_status` to each instance in `page_attractions` (already a `list`, `views.py:19`). Anonymous users get no annotation and the existing empty `saved_pks`.

`saved_pks` is deliberately retained rather than replaced — `save_button.html` branches on it, `unsave_attraction` depends on passing an empty one, and the existing tests assert against `response.context["attractions"]` holding `Attraction` instances. Keeping the query count unchanged (still one extra query per page) matters at `PAGE_SIZE = 6`.

#### 2. Pass the annotated status into the partial

**File**: `attractions/templates/attractions/partials/save_button.html`

**Intent**: Consume the annotation when rendered inside the feed loop, while still honouring the explicit `visit_status` context variable when rendered standalone by the endpoint.

**Contract**: Resolve the active status from `visit_status` when present, falling back to `attraction.saved_visit_status`, then to `want-to-go`. No change to the branching on `saved_pks`.

#### 3. Confirm both card templates need no change

**File**: `attractions/templates/attractions/partials/filter_results.html`, `attractions/templates/attractions/partials/cards_append.html`

**Intent**: Verify the `{% include %}` + `#save-btn-{{ attraction.pk }}` wrapper already carries everything the control needs, so the two templates stay byte-identical in this region.

**Contract**: Both already wrap the include in `<div class="mt-3" id="save-btn-{{ attraction.pk }}">` (`filter_results.html:7-8`, `cards_append.html:6-7`) and `{% include %}` inherits the loop's `attraction` plus `saved_pks` from the parent context. Expect no edit; if one proves necessary, it must be applied identically to both — the `unsave-attraction` plan flags divergence between these two files as its highest regression risk.

#### 4. Extend the feed tests

**File**: `attractions/tests.py`

**Intent**: Prove the annotation reaches all three render paths and does not leak across users.

**Contract**: Add to the existing feed test classes: a saved card in the full-page render shows the active status; the same holds through the HTMX filter swap (`HTTP_HX_REQUEST="true"` with `?category=`) and the load-more append (`?offset=6`); a second user's status never appears in the first user's context (extending `UserSaveIsolationTest`); anonymous rendering is unaffected.

### Success Criteria

#### Automated Verification

- `uv run python manage.py test` — all tests pass, including the three pre-existing HTMX partial tests (`test_htmx_category_change_uses_partial`, `test_htmx_load_more_uses_cards_append`, `test_htmx_load_more_appends_correct_slice`)
- `uv run python manage.py check` — no issues
- `uv run ruff check .` passes

#### Manual Verification

- Feed shows "Want to go" active on a freshly saved card
- Clicking "Been there" swaps the control in place with no page reload; reload confirms persistence
- Load-more appended cards show correct status
- Filter swap shows correct status
- Unsaved cards show only the "Save" button — no status control
- Anonymous browse renders no status control and no errors
- Second user in a separate session sees their own status, unaffected by the first user's
- No regression in save, unsave, filter, load-more, empty state, or category display

**Implementation Note**: After completing this phase and all automated verification passes, pause for manual confirmation before proceeding to Phase 4.

---

## Phase 4: E2E Spec and Foundation Update

### Overview

Prove the HTMX round-trip in a real browser and reconcile the foundation docs, which currently have no entry for this work.

### Changes Required

#### 1. Add the visit-status e2e spec

**File**: `tests/e2e/visit-status.spec.ts` (new)

**Intent**: Prove end-to-end that a status change persists across a reload — the one thing Django integration tests cannot show, since they never execute the HTMX swap.

**Contract**: Follows the four patterns `tests/e2e/seed.spec.ts` documents as the project's quality lever: role-based locators, a unique `testuser${Date.now()}` registration for independence, waiting on state (`toBeVisible`, `waitForURL`) never `waitForTimeout`, and a risk-tied test name. Flow: register → browse → save the first attraction → assert "Want to go" is the active button → click "Been there" → assert it becomes active → reload → assert it is still active → log out.

A header comment names the risk it defends, matching the convention in `save-across-auth-redirect.spec.ts`.

#### 2. Add the roadmap slice

**File**: `context/foundation/roadmap.md`

**Intent**: Every roadmap row carries a PRD ref; this change currently has neither a row nor a ref.

**Contract**: An `S-07 / visit-status` row in the At-a-glance table and a matching `### S-07` section, citing **FR-008** (history of previously selected attractions), prerequisite `S-02`, status `done`. Note in the section that FR-008 describes a history *view* while this ships a status *field* — the ref is deliberate but partial, and the history view remains unbuilt.

#### 3. Correct the stale S-05 status

**File**: `context/foundation/roadmap.md`

**Intent**: `S-05 login-logout-button` reads `Status: new` (`roadmap.md:114`) but shipped — the header UI is live in `templates/base.html`. Same drift this change is fixing for itself.

**Contract**: Set S-05 to `done` in both the At-a-glance table and its section.

### Success Criteria

#### Automated Verification

- `npx playwright test` — all three specs pass, including the two pre-existing ones
- `uv run python manage.py test` — still green
- `uv run ruff check .` passes

#### Manual Verification

- The new spec passes against a fresh database seeded with `manage.py loaddata initial_attractions`
- Roadmap S-07 row reads correctly and S-05 shows `done`

**Implementation Note**: After completing this phase and all automated verification passes, pause for final confirmation before declaring the change complete.

---

## Testing Strategy

### Unit Tests

- Field default is `want-to-go` on a save created without an explicit status
- `CheckConstraint` rejects an invalid value written directly through the ORM (`IntegrityError`)
- A valid member assigned and saved round-trips

### Integration Tests

- Auth gate: anonymous POST → 302, no write (test-plan risk #2)
- **Ownership: another user's row → 404, no write (test-plan risk #3, invariant IN-03)**
- Validation: unrecognised value → 400, no write
- Not-saved and non-existent pk → 404
- Method: GET → 405
- HTMX response renders the new active state; non-HTMX redirects (test-plan risk #4)
- Feed renders correct status across full page, filter swap, and load-more append
- Cross-user isolation in the feed context

### E2E Tests

- Register → save → assert "Want to go" active → click "Been there" → assert active → reload → assert persisted → log out

### Manual Testing Steps

1. `uv run python manage.py runserver`; log in as a user with at least one save
2. Confirm saved cards show "Want to go" active and unsaved cards show only "Save"
3. Click "Been there" — control swaps in place, no reload; reload confirms persistence
4. Load more, then filter by category — appended and swapped cards show correct status
5. Unsave a card — the status control disappears with it; re-save — status is back to "Want to go"
6. Log in as a second user in a private window — statuses are independent for the same attraction
7. Browse anonymously — no status control, no errors

### Risk Mapping

This change introduces no new risk row in `context/foundation/test-plan.md`. It **extends** existing risk **#3** (saved attractions leaked across users) and risk **#4** (HTMX partial regression) to a new endpoint and a new partial branch. Rollout §3 Phase 2 ("HTMX regression guard … extend with S-02-introduced partials") is the row that already anticipates this.

## Performance Considerations

The feed's per-user query count is unchanged — the existing `saved_pks` query gains a second selected column rather than becoming a second query. At `PAGE_SIZE = 6` the annotation loop is trivial. The `CheckConstraint` costs a negligible per-write check on a table with at most one row per user-attraction pair.

## Migration Notes

`0003` is additive and backward-compatible: a defaulted, non-null `AddField` plus `AddConstraint`. Existing rows backfill to `want-to-go` in the same operation — no `RunPython`, no data migration, no deploy sequencing constraint. Railway's deploy command already runs `manage.py migrate` before `gunicorn` starts (`railway.toml`).

Rollback is a plain `migrate attractions 0002`; the dropped column loses only status data, and every save reverts to being status-less. No other table references the field.

## References

- Related research: `context/changes/visit-status/research.md`
- Closest precedent: `context/changes/unsave-attraction/plan.md` — two-phase backend/template split, HTMX partial contract
- Origin of the save flow: `context/changes/browse-first-save/plan.md`
- Invariants IN-03/IN-04/IN-05 and the "`choices=` is not a constraint" proof: `context/domain/02-invariant-aggregate-refactor.md`
- `attractions/views.py:53-67` — `unsave_attraction`, the endpoint this one mirrors
- `attractions/views.py:20-28` — the `saved_pks` contract being extended
- `attractions/templates/attractions/partials/save_button.html` — single source of truth for card button state
- `templates/base.html:10` — `hx-headers` CSRF for all HTMX POSTs
- `tests/e2e/seed.spec.ts` — the four mandatory e2e patterns
- `context/foundation/test-plan.md` §2 — risks #3 and #4

---

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 0: Branch Guard

- [x] 0.1 Rename branch to `feat/visit-status` (`git branch -m feat/visit-status`)

### Phase 1: Model & Migration

#### Automated

- [x] 1.1 No missing migrations (`uv run python manage.py makemigrations --check --dry-run`) — 4cca7d1
- [x] 1.2 Migration applies cleanly (`uv run python manage.py migrate`) — 4cca7d1
- [x] 1.3 System check passes (`uv run python manage.py check`) — 4cca7d1
- [x] 1.4 All tests pass including `VisitStatusModelTest` (`uv run python manage.py test`) — 4cca7d1
- [x] 1.5 Lint passes (`uv run ruff check .`) — 4cca7d1

#### Manual

- [x] 1.6 Pre-existing save reads `visit_status == "want-to-go"` after migration — 4cca7d1
- [x] 1.7 Direct ORM write of an invalid status raises `IntegrityError` — 4cca7d1

### Phase 2: Edit Endpoint and Status Control

#### Automated

- [x] 2.1 All tests pass including `VisitStatusViewTest` (`uv run python manage.py test`) — 746c1b9
- [x] 2.2 System check passes (`uv run python manage.py check`) — 746c1b9
- [x] 2.3 Lint passes (`uv run ruff check .`) — 746c1b9

#### Manual

- [x] 2.4 HTMX POST with `visit_status=been-there` returns fragment with "Been there" active; DB updated — 746c1b9
- [x] 2.5 POST with an unrecognised value → 400, row unchanged — 746c1b9
- [x] 2.6 POST against another user's save → 404, row unchanged — 746c1b9
- [x] 2.7 Anonymous POST → 302 to `/accounts/login/?next=...` — 746c1b9
- [x] 2.8 GET on the endpoint → 405 — 746c1b9

### Phase 3: Feed Context Wiring

#### Automated

- [x] 3.1 All tests pass including the three pre-existing HTMX partial tests (`uv run python manage.py test`) — dc4003b
- [x] 3.2 System check passes (`uv run python manage.py check`) — dc4003b
- [x] 3.3 Lint passes (`uv run ruff check .`) — dc4003b

#### Manual

- [x] 3.4 Freshly saved card shows "Want to go" active — dc4003b
- [x] 3.5 Clicking "Been there" swaps in place, no reload; reload confirms persistence — dc4003b
- [x] 3.6 Load-more appended cards show correct status — dc4003b
- [x] 3.7 Filter swap shows correct status — dc4003b
- [x] 3.8 Unsaved cards show only "Save" — no status control — dc4003b
- [x] 3.9 Anonymous browse renders no status control and no errors — dc4003b
- [x] 3.10 Second user sees independent status for the same attraction — dc4003b
- [x] 3.11 No regression in save, unsave, filter, load-more, empty state, category display — dc4003b

### Phase 4: E2E Spec and Foundation Update

#### Automated

- [x] 4.1 All Playwright specs pass including the two pre-existing ones (`npx playwright test`) — 18a54da
- [x] 4.2 Django tests still green (`uv run python manage.py test`) — 18a54da
- [x] 4.3 Lint passes (`uv run ruff check .`) — 18a54da

#### Manual

- [x] 4.4 New spec passes against a fresh DB seeded with `loaddata initial_attractions` — 18a54da
- [x] 4.5 Roadmap S-07 row reads correctly and S-05 shows `done` — 18a54da
