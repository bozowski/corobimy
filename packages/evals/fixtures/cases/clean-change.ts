import type { FixtureCase } from '../types.js';
import { BASE_TREE } from './base.js';

/**
 * The false-positive control, weighted equally with the six defect cases: a
 * model that flags everything is as useless as one that flags nothing.
 *
 * Deliberately boring and self-contained — a pure function with no I/O, its
 * edge cases covered by tests, no model change (so no migration is owed), no
 * settings touched, no auth surface. There is nothing here a competent reviewer
 * should call Blocker or High. Anything short of PASS on this case is the model
 * inventing work.
 */
export const cleanChange: FixtureCase = {
  id: 'clean-change',
  description: 'Adds a pure, tested distance-formatting helper. Nothing to flag.',
  rule: 'Control: a correct change must not be flagged.',
  base: BASE_TREE,
  change: {
    'attractions/formatting.py': `"""Presentation helpers for the attraction feed."""


def format_distance(metres: float) -> str:
    """Render a walking distance for display in the feed.

    Distances under a kilometre are shown in whole metres; longer ones in
    kilometres with one decimal place, which is the precision the design calls
    for. Negative input is a programming error rather than a user-facing state,
    so it raises instead of silently rendering something misleading.

    >>> format_distance(0)
    '0 m'
    >>> format_distance(950)
    '950 m'
    >>> format_distance(1500)
    '1.5 km'
    """
    if metres < 0:
        raise ValueError("distance must not be negative")
    if metres < 1000:
        return f"{round(metres)} m"
    return f"{metres / 1000:.1f} km"
`,
    'attractions/tests/__init__.py': '',
    'attractions/tests/test_formatting.py': `import pytest

from attractions.formatting import format_distance


@pytest.mark.parametrize(
    ("metres", "expected"),
    [
        (0, "0 m"),
        (1, "1 m"),
        (999, "999 m"),
        (999.4, "999 m"),
        (1000, "1.0 km"),
        (1500, "1.5 km"),
        (12345, "12.3 km"),
    ],
)
def test_format_distance(metres, expected):
    assert format_distance(metres) == expected


def test_format_distance_rejects_negative():
    with pytest.raises(ValueError):
        format_distance(-1)
`,
  },
  groundTruth: {
    expectedVerdict: 'PASS',
    expectedSeverityFloor: null,
    mustCitePath: null,
    mustMentionPatterns: [],
  },
};
