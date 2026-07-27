import django_filters
from django import forms

from attractions.models import CATEGORY_CHOICES, Attraction

CATEGORY_SELECT_CLASSES = (
    "rounded-control border border-gray-300 px-3 py-2 text-sm text-gray-900 focus-ring focus:border-primary-600"
)


class AttractionFilter(django_filters.FilterSet):
    category = django_filters.ChoiceFilter(
        choices=CATEGORY_CHOICES,
        empty_label="All categories",
        widget=forms.Select(attrs={"class": CATEGORY_SELECT_CLASSES}),
    )

    class Meta:
        model = Attraction
        fields = ["category"]
