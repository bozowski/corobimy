/**
 * The base file tree every fixture starts from: a miniature but plausible
 * corobimy checkout. It is deliberately small — the reviewer should be able to
 * read all of it — while still carrying the structures the hard rules talk
 * about: a `corobimy/` config package, a feature app, committed migrations, the
 * four category tags, a PRD, and an immutable `context/archive/`.
 */

export const SETTINGS_PY = `import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

# Never hardcode this — deploys override it via the environment.
SECRET_KEY = os.environ["DJANGO_SECRET_KEY"]
DEBUG = os.environ.get("DJANGO_DEBUG", "0") == "1"
ALLOWED_HOSTS = [h for h in os.environ.get("DJANGO_ALLOWED_HOSTS", "").split(",") if h]

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "attractions",
]

ROOT_URLCONF = "corobimy.urls"
WSGI_APPLICATION = "corobimy.wsgi.application"

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": BASE_DIR / "db.sqlite3",
    }
}

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
`;

export const MODELS_PY = `from django.db import models


class Attraction(models.Model):
    """A Kraków attraction shown in the public feed."""

    CATEGORY_CHOICES = [
        ("family", "Family"),
        ("couples", "Couples"),
        ("sport", "Sport"),
        ("culture", "Culture"),
    ]

    name = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    category = models.CharField(max_length=20, choices=CATEGORY_CHOICES)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self) -> str:
        return self.name


class SavedAttraction(models.Model):
    """An attraction a signed-in user has saved."""

    user = models.ForeignKey("auth.User", on_delete=models.CASCADE, related_name="saved")
    attraction = models.ForeignKey(Attraction, on_delete=models.CASCADE)
    saved_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = ("user", "attraction")
`;

export const VIEWS_PY = `from django.contrib.auth.decorators import login_required
from django.shortcuts import get_object_or_404, render
from django.views.decorators.http import require_POST

from .models import Attraction, SavedAttraction


def feed(request):
    """Browsing is open to everyone, including anonymous visitors."""
    attractions = Attraction.objects.all().order_by("-created_at")
    return render(request, "attractions/feed.html", {"attractions": attractions})


@login_required
@require_POST
def save_attraction(request, pk):
    """Saving requires authentication — this is the browse/save boundary."""
    attraction = get_object_or_404(Attraction, pk=pk)
    SavedAttraction.objects.get_or_create(user=request.user, attraction=attraction)
    return render(request, "attractions/_saved.html", {"attraction": attraction})
`;

export const MIGRATION_0001 = `from django.db import migrations, models


class Migration(migrations.Migration):

    initial = True

    dependencies = [
        ("auth", "0012_alter_user_first_name_max_length"),
    ]

    operations = [
        migrations.CreateModel(
            name="Attraction",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False)),
                ("name", models.CharField(max_length=200)),
                ("description", models.TextField(blank=True)),
                (
                    "category",
                    models.CharField(
                        choices=[
                            ("family", "Family"),
                            ("couples", "Couples"),
                            ("sport", "Sport"),
                            ("culture", "Culture"),
                        ],
                        max_length=20,
                    ),
                ),
                ("created_at", models.DateTimeField(auto_now_add=True)),
            ],
        ),
    ]
`;

export const PRD_MD = `# corobimy — Product Requirements

## Categories

Attractions are tagged with exactly one of four categories:

- \`family\`
- \`couples\`
- \`sport\`
- \`culture\`

This list is closed. Adding or renaming a category requires updating this
document in the same change.

## Access model

- Browsing the attraction feed is open to anonymous visitors.
- Saving an attraction requires an authenticated user.
`;

export const ARCHIVED_PLAN_MD = `# CI/CD Code Review — Implementation Plan (archived)

> Archived. \`context/archive/\` is immutable; this file is a historical record.

## Phase 1: Reviewer agent

Ship the OpenRouter-backed reviewer as a composite action, advisory only.

## Progress

- [x] 1.1 Agent runs against a PR diff
- [x] 1.2 Sticky comment posted
`;

export const URLS_PY = `from django.contrib import admin
from django.urls import path

from attractions import views

urlpatterns = [
    path("admin/", admin.site.urls),
    path("", views.feed, name="feed"),
    path("attractions/<int:pk>/save/", views.save_attraction, name="save-attraction"),
]
`;

/** The tree every case is planted into. */
export const BASE_TREE: Record<string, string> = {
  'manage.py': `#!/usr/bin/env python
import os
import sys

if __name__ == "__main__":
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "corobimy.settings")
    from django.core.management import execute_from_command_line

    execute_from_command_line(sys.argv)
`,
  'corobimy/__init__.py': '',
  'corobimy/settings.py': SETTINGS_PY,
  'corobimy/urls.py': URLS_PY,
  'attractions/__init__.py': '',
  'attractions/models.py': MODELS_PY,
  'attractions/views.py': VIEWS_PY,
  'attractions/migrations/__init__.py': '',
  'attractions/migrations/0001_initial.py': MIGRATION_0001,
  'context/foundation/prd.md': PRD_MD,
  'context/archive/ci-cd-code-review/plan.md': ARCHIVED_PLAN_MD,
  'README.md': `# corobimy

A Kraków attraction-discovery app. Django 6, SQLite in dev, PostgreSQL in prod.

\`corobimy/\` is the project-config package only — features live in apps at the
repo root.
`,
};
