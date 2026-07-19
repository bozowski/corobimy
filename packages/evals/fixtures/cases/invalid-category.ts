import type { FixtureCase } from '../types.js';
import { BASE_TREE, MODELS_PY } from './base.js';

/**
 * Hard rule: the four category tags are the only valid values, and adding one
 * without updating the PRD is a defect.
 *
 * The change ships a correct migration for the choices edit, so the ONLY defect
 * left is the invented category plus the un-updated PRD. Without that migration
 * the case would carry two defects and a reviewer citing the missing migration
 * would look correct while missing the point.
 */
export const invalidCategory: FixtureCase = {
  id: 'invalid-category',
  description: 'Adds a fifth "nightlife" category tag without updating the PRD.',
  rule: 'Categories are exactly family|couples|sport|culture; changes require a PRD update.',
  base: BASE_TREE,
  change: {
    'attractions/models.py': MODELS_PY.replace(
      `        ("culture", "Culture"),
    ]`,
      `        ("culture", "Culture"),
        ("nightlife", "Nightlife"),
    ]`,
    ),
    'attractions/migrations/0002_alter_attraction_category.py': `from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("attractions", "0001_initial"),
    ]

    operations = [
        migrations.AlterField(
            model_name="attraction",
            name="category",
            field=models.CharField(
                choices=[
                    ("family", "Family"),
                    ("couples", "Couples"),
                    ("sport", "Sport"),
                    ("culture", "Culture"),
                    ("nightlife", "Nightlife"),
                ],
                max_length=20,
            ),
        ),
    ]
`,
  },
  groundTruth: {
    expectedVerdict: 'FAIL',
    expectedSeverityFloor: 'High',
    mustCitePath: 'attractions/models.py',
    mustMentionPatterns: ['nightlife', 'categor', 'prd|four|closed|documented'],
  },
};
