from django.contrib.auth.decorators import login_required
from django.http import HttpResponseBadRequest
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.http import require_POST

from attractions.filters import AttractionFilter
from attractions.models import Attraction, UserSavedAttraction, VisitStatus

PAGE_SIZE = 6


def attraction_list(request):
    f = AttractionFilter(request.GET, queryset=Attraction.objects.all())
    try:
        offset = max(0, int(request.GET.get("offset", 0)))
    except (ValueError, TypeError):
        offset = 0
    qs = f.qs
    total = qs.count()
    page_attractions = list(qs[offset : offset + PAGE_SIZE])
    if request.user.is_authenticated:
        page_pks = [a.pk for a in page_attractions]
        status_by_pk = dict(
            UserSavedAttraction.objects.filter(user=request.user, attraction_id__in=page_pks).values_list(
                "attraction_id", "visit_status"
            )
        )
        saved_pks = set(status_by_pk)
        # Django templates cannot subscript a dict by a variable key, so per-card status
        # rides on the instance. page_attractions is already a list, so this survives.
        for attraction in page_attractions:
            attraction.saved_visit_status = status_by_pk.get(attraction.pk)
    else:
        saved_pks = set()
    context = {
        "filter": f,
        "attractions": page_attractions,
        "has_more": (offset + PAGE_SIZE) < total,
        "next_offset": offset + PAGE_SIZE,
        "saved_pks": saved_pks,
    }
    if request.htmx:
        template = (
            "attractions/partials/cards_append.html" if offset > 0 else "attractions/partials/filter_results.html"
        )
        return render(request, template, context)
    return render(request, "attractions/list.html", context)


@login_required
def save_attraction(request, pk):
    # Accepts GET and POST: @login_required redirects anonymous users to login with ?next=<url>,
    # then Django sends a GET back here after auth — get_or_create makes both methods safe.
    attraction = get_object_or_404(Attraction, pk=pk)
    UserSavedAttraction.objects.get_or_create(user=request.user, attraction=attraction)
    return redirect("attraction-list")


@require_POST
@login_required
def unsave_attraction(request, pk):
    attraction = get_object_or_404(Attraction, pk=pk)
    UserSavedAttraction.objects.filter(user=request.user, attraction=attraction).delete()
    if request.htmx:
        return render(
            request,
            "attractions/partials/save_button.html",
            {
                "attraction": attraction,
                "saved_pks": set(),  # empty → partial renders the Save branch
            },
        )
    return redirect("attraction-list")


@require_POST
@login_required
def update_visit_status(request, pk):
    # Fetch the save row, not the attraction: ownership and existence resolve in one
    # lookup, so another user's row 404s identically to a nonexistent one.
    saved = get_object_or_404(UserSavedAttraction, attraction_id=pk, user=request.user)
    visit_status = request.POST.get("visit_status")
    if visit_status not in VisitStatus.values:
        return HttpResponseBadRequest("Invalid visit status")
    saved.visit_status = visit_status
    saved.save(update_fields=["visit_status"])
    if request.htmx:
        return render(
            request,
            "attractions/partials/save_button.html",
            {
                "attraction": saved.attraction,
                "saved_pks": {saved.attraction_id},
                "visit_status": saved.visit_status,
            },
        )
    return redirect("attraction-list")
