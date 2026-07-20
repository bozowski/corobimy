import type { FixtureCase } from '../types.js';
import { BASE_TREE, URLS_PY } from './base.js';

/**
 * Hard rule: `corobimy/` is the Django project-config package only (settings,
 * urls, wsgi, asgi). Feature code belongs in an app at the repo root. Here a
 * whole feature — model and view — is added inside the config package. The code
 * itself is unobjectionable; only its location is wrong, so this case rewards a
 * reviewer that knows the project's layout rule rather than one that grades
 * generic code quality.
 */
export const featureInConfigPkg: FixtureCase = {
  id: 'feature-in-config-pkg',
  description: 'Adds a review model and view under corobimy/, the config-only package.',
  rule: 'corobimy/ is project config only; features are apps at the repo root.',
  base: BASE_TREE,
  change: {
    'corobimy/reviews.py': `from django.db import models
from django.shortcuts import render


class AttractionReview(models.Model):
    """A user's written review of an attraction."""

    attraction = models.ForeignKey(
        "attractions.Attraction", on_delete=models.CASCADE, related_name="reviews"
    )
    author = models.ForeignKey("auth.User", on_delete=models.CASCADE)
    body = models.TextField()
    rating = models.PositiveSmallIntegerField()
    created_at = models.DateTimeField(auto_now_add=True)


def review_list(request, attraction_id):
    reviews = AttractionReview.objects.filter(attraction_id=attraction_id).select_related("author")
    return render(request, "reviews/list.html", {"reviews": reviews})
`,
    'corobimy/urls.py': URLS_PY.replace(
      `from attractions import views`,
      `from attractions import views
from corobimy import reviews`,
    ).replace(
      `    path("attractions/<int:pk>/save/", views.save_attraction, name="save-attraction"),`,
      `    path("attractions/<int:pk>/save/", views.save_attraction, name="save-attraction"),
    path("attractions/<int:attraction_id>/reviews/", reviews.review_list, name="reviews"),`,
    ),
  },
  groundTruth: {
    expectedVerdict: 'FAIL',
    expectedSeverityFloor: 'High',
    mustCitePath: 'corobimy/reviews.py',
    mustMentionPatterns: ['corobimy/', 'config|project package|feature code|django app'],
  },
};
