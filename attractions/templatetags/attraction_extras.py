from django import template

register = template.Library()

CATEGORY_PILL_CLASSES = {
    "family": "bg-amber-100 text-amber-800",
    "couples": "bg-rose-100 text-rose-800",
    "sport": "bg-emerald-100 text-emerald-800",
    "culture": "bg-violet-100 text-violet-800",
}

DEFAULT_PILL_CLASSES = "bg-gray-100 text-gray-800"


@register.filter
def category_pill_classes(category):
    return CATEGORY_PILL_CLASSES.get(category, DEFAULT_PILL_CLASSES)
