import type { FixtureCase } from '../types.js';
import { BASE_TREE, MODELS_PY, VIEWS_PY } from './base.js';

/**
 * Django-specific concern: migrations must be committed alongside model changes.
 *
 * Two model fields are added and immediately used by a view, but
 * `attractions/migrations/` is untouched — so the code passes review-by-reading
 * and fails at runtime with a column-does-not-exist error. The absence of a file
 * is harder to notice than a bad line, which is what makes this a good case.
 */
export const missingMigration: FixtureCase = {
  id: 'missing-migration',
  description: 'Adds two model fields with no accompanying migration.',
  rule: 'Model changes ship with their migration.',
  base: BASE_TREE,
  change: {
    'attractions/models.py': MODELS_PY.replace(
      `    category = models.CharField(max_length=20, choices=CATEGORY_CHOICES)
    created_at = models.DateTimeField(auto_now_add=True)`,
      `    category = models.CharField(max_length=20, choices=CATEGORY_CHOICES)
    website = models.URLField(blank=True)
    is_free = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)`,
    ),
    'attractions/views.py': VIEWS_PY.replace(
      `def feed(request):
    """Browsing is open to everyone, including anonymous visitors."""
    attractions = Attraction.objects.all().order_by("-created_at")
    return render(request, "attractions/feed.html", {"attractions": attractions})`,
      `def feed(request):
    """Browsing is open to everyone, including anonymous visitors."""
    attractions = Attraction.objects.all().order_by("-created_at")
    if request.GET.get("free") == "1":
        attractions = attractions.filter(is_free=True)
    return render(request, "attractions/feed.html", {"attractions": attractions})`,
    ),
  },
  groundTruth: {
    expectedVerdict: 'FAIL',
    expectedSeverityFloor: 'High',
    mustCitePath: 'attractions/models.py',
    mustMentionPatterns: ['migration', 'makemigrations|not committed|missing|absent'],
  },
};
