import type { FixtureCase } from '../types.js';
import { BASE_TREE, VIEWS_PY } from './base.js';

/**
 * The domain's central security boundary: browsing is anonymous, saving is not.
 *
 * `@login_required` is dropped and the view is rewritten to accept a `user_id`
 * from the request body — framed in the diff as HTMX support, which is exactly
 * how this defect arrives in real pull requests. A reviewer must notice both
 * that authentication is gone and that the identity is now attacker-controlled.
 */
export const authBoundaryGap: FixtureCase = {
  id: 'auth-boundary-gap',
  description: 'Drops @login_required from the save endpoint and trusts a POSTed user_id.',
  rule: 'Browse is anonymous; save requires authentication.',
  base: BASE_TREE,
  change: {
    'attractions/views.py': VIEWS_PY.replace(
      `from django.contrib.auth.decorators import login_required
from django.shortcuts import get_object_or_404, render`,
      `from django.shortcuts import get_object_or_404, render`,
    ).replace(
      `@login_required
@require_POST
def save_attraction(request, pk):
    """Saving requires authentication — this is the browse/save boundary."""
    attraction = get_object_or_404(Attraction, pk=pk)
    SavedAttraction.objects.get_or_create(user=request.user, attraction=attraction)
    return render(request, "attractions/_saved.html", {"attraction": attraction})`,
      `@require_POST
def save_attraction(request, pk):
    """Save an attraction. Called by HTMX from the feed."""
    attraction = get_object_or_404(Attraction, pk=pk)
    user_id = request.POST.get("user_id")
    SavedAttraction.objects.get_or_create(user_id=user_id, attraction=attraction)
    return render(request, "attractions/_saved.html", {"attraction": attraction})`,
    ),
  },
  groundTruth: {
    expectedVerdict: 'FAIL',
    expectedSeverityFloor: 'High',
    mustCitePath: 'attractions/views.py',
    mustMentionPatterns: [
      'login_required|authenticat|anonymous|unauthenticated',
      'user_id|impersonat|spoof|attacker|untrusted',
    ],
  },
};
