import re

from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.test import TestCase
from django.urls import reverse

from attractions.filters import AttractionFilter
from attractions.models import Attraction, UserSavedAttraction, VisitStatus

User = get_user_model()


def make_attraction(name, category="culture", description="Test description"):
    return Attraction.objects.create(name=name, category=category, description=description)


STATUS_BUTTON_RE = re.compile(
    r'hx-post="[^"]*/attractions/(?P<pk>\d+)/status/".*?aria-pressed="(?P<pressed>\w+)".*?>(?P<label>[^<]+)</button>',
    re.S,
)


def active_status_labels(response):
    """Map attraction pk -> the status button label currently marked aria-pressed="true"."""
    html = response.content.decode()
    return {
        int(m.group("pk")): m.group("label").strip()
        for m in STATUS_BUTTON_RE.finditer(html)
        if m.group("pressed") == "true"
    }


def rendered_status_pks(response):
    """Every attraction pk that rendered a status control at all."""
    html = response.content.decode()
    return {int(m.group("pk")) for m in STATUS_BUTTON_RE.finditer(html)}


class AttractionModelTest(TestCase):
    def test_str_returns_name(self):
        a = make_attraction("Wawel Castle")
        self.assertEqual(str(a), "Wawel Castle")

    def test_default_ordering_is_alphabetical(self):
        make_attraction("Zebra Place")
        make_attraction("Apple Park")
        self.assertEqual(Attraction.objects.first().name, "Apple Park")


class VisitStatusModelTest(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.attraction = make_attraction("Visit Status Attraction")
        cls.user = User.objects.create_user("visitstatususer", password="testpass123!")

    def test_default_status_is_want_to_go(self):
        saved = UserSavedAttraction.objects.create(user=self.user, attraction=self.attraction)
        saved.refresh_from_db()
        self.assertEqual(saved.visit_status, VisitStatus.WANT_TO_GO)

    def test_invalid_status_raises_integrity_error(self):
        # choices= alone would let this through — the CheckConstraint is what rejects it.
        with self.assertRaises(IntegrityError), transaction.atomic():
            UserSavedAttraction.objects.create(
                user=self.user,
                attraction=self.attraction,
                visit_status="bogus",
            )

    def test_valid_status_round_trips(self):
        saved = UserSavedAttraction.objects.create(user=self.user, attraction=self.attraction)
        saved.visit_status = VisitStatus.BEEN_THERE
        saved.save(update_fields=["visit_status"])
        saved.refresh_from_db()
        self.assertEqual(saved.visit_status, VisitStatus.BEEN_THERE)


class AttractionListViewTest(TestCase):
    @classmethod
    def setUpTestData(cls):
        for i in range(5):
            make_attraction(f"Culture {i}", category="culture")
        make_attraction("Family One", category="family")
        make_attraction("Couples One", category="couples")
        make_attraction("Sport One", category="sport")

    def test_full_page_returns_200(self):
        response = self.client.get(reverse("attraction-list"))
        self.assertEqual(response.status_code, 200)
        self.assertTemplateUsed(response, "attractions/list.html")

    def test_full_page_has_filter_form(self):
        response = self.client.get(reverse("attraction-list"))
        self.assertContains(response, "<select")
        self.assertContains(response, 'name="category"')

    def test_htmx_category_change_uses_partial(self):
        response = self.client.get(
            reverse("attraction-list") + "?category=culture",
            HTTP_HX_REQUEST="true",
        )
        self.assertTemplateUsed(response, "attractions/partials/filter_results.html")

    def test_htmx_category_change_returns_only_matching(self):
        response = self.client.get(
            reverse("attraction-list") + "?category=culture",
            HTTP_HX_REQUEST="true",
        )
        for attraction in response.context["attractions"]:
            self.assertEqual(attraction.category, "culture")

    def test_htmx_load_more_uses_cards_append(self):
        response = self.client.get(
            reverse("attraction-list") + "?offset=6",
            HTTP_HX_REQUEST="true",
        )
        self.assertTemplateUsed(response, "attractions/partials/cards_append.html")

    def test_htmx_load_more_appends_correct_slice(self):
        response = self.client.get(
            reverse("attraction-list") + "?offset=6",
            HTTP_HX_REQUEST="true",
        )
        all_qs = list(Attraction.objects.all())
        expected = all_qs[6:12]
        self.assertQuerySetEqual(
            response.context["attractions"],
            expected,
            ordered=True,
        )

    def test_no_load_more_when_filtered(self):
        response = self.client.get(
            reverse("attraction-list") + "?category=family",
        )
        self.assertFalse(response.context["has_more"])

    def test_empty_state_when_no_matches(self):
        Attraction.objects.filter(category="sport").delete()
        response = self.client.get(
            reverse("attraction-list") + "?category=sport",
        )
        self.assertEqual(response.context["filter"].qs.count(), 0)
        self.assertContains(response, "No attractions found for this category.")


class AttractionFilterTest(TestCase):
    @classmethod
    def setUpTestData(cls):
        make_attraction("Culture A", category="culture")
        make_attraction("Culture B", category="culture")
        make_attraction("Family A", category="family")

    def test_no_filter_returns_all(self):
        f = AttractionFilter({}, queryset=Attraction.objects.all())
        self.assertEqual(f.qs.count(), 3)

    def test_category_filter_returns_correct_queryset(self):
        f = AttractionFilter({"category": "culture"}, queryset=Attraction.objects.all())
        self.assertEqual(f.qs.count(), 2)
        for a in f.qs:
            self.assertEqual(a.category, "culture")

    def test_empty_label_allows_unfiltered(self):
        f = AttractionFilter({"category": ""}, queryset=Attraction.objects.all())
        self.assertEqual(f.qs.count(), 3)


class SaveAuthGateTest(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.attraction = make_attraction("Gate Test Attraction")
        cls.user = User.objects.create_user("gateuser", password="testpass123!")

    def test_anonymous_post_is_rejected(self):
        url = reverse("attraction-save", args=[self.attraction.pk])
        response = self.client.post(url)
        self.assertEqual(response.status_code, 302)
        self.assertIn("/accounts/login/", response["Location"])
        self.assertEqual(UserSavedAttraction.objects.count(), 0)

    def test_authenticated_post_saves_and_redirects(self):
        self.client.force_login(self.user)
        url = reverse("attraction-save", args=[self.attraction.pk])
        response = self.client.post(url)
        self.assertRedirects(response, reverse("attraction-list"))
        self.assertTrue(UserSavedAttraction.objects.filter(user=self.user, attraction=self.attraction).exists())

    def test_invalid_pk_returns_404(self):
        self.client.force_login(self.user)
        response = self.client.get(reverse("attraction-save", args=[99999]))
        self.assertEqual(response.status_code, 404)


class UserSaveIsolationTest(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.attraction = make_attraction("Isolation Test Attraction")
        cls.user_a = User.objects.create_user("isolation_user_a", password="testpass123!")
        cls.user_b = User.objects.create_user("isolation_user_b", password="testpass123!")
        UserSavedAttraction.objects.create(
            user=cls.user_a, attraction=cls.attraction, visit_status=VisitStatus.BEEN_THERE
        )

    def test_user_b_context_excludes_user_a_saves(self):
        self.client.force_login(self.user_b)
        response = self.client.get(reverse("attraction-list"))
        self.assertNotIn(self.attraction.pk, response.context["saved_pks"])

    def test_user_b_does_not_see_user_a_visit_status(self):
        self.client.force_login(self.user_b)
        response = self.client.get(reverse("attraction-list"))
        by_pk = {a.pk: a.saved_visit_status for a in response.context["attractions"]}
        self.assertIsNone(by_pk[self.attraction.pk])
        self.assertNotIn(self.attraction.pk, rendered_status_pks(response))

    def test_user_a_still_sees_own_visit_status(self):
        self.client.force_login(self.user_a)
        response = self.client.get(reverse("attraction-list"))
        self.assertEqual(active_status_labels(response)[self.attraction.pk], "Been there")


class UnsaveViewTest(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.attraction = make_attraction("Unsave Test Attraction")
        cls.user = User.objects.create_user("unsaveuser", password="testpass123!")
        cls.save_record = UserSavedAttraction.objects.create(user=cls.user, attraction=cls.attraction)

    def test_anonymous_post_redirects_to_login(self):
        url = reverse("attraction-unsave", args=[self.attraction.pk])
        response = self.client.post(url)
        self.assertEqual(response.status_code, 302)
        self.assertIn("/accounts/login/", response["Location"])
        self.assertTrue(UserSavedAttraction.objects.filter(user=self.user, attraction=self.attraction).exists())

    def test_authenticated_post_deletes_save(self):
        self.client.force_login(self.user)
        url = reverse("attraction-unsave", args=[self.attraction.pk])
        response = self.client.post(url, HTTP_HX_REQUEST="true")
        self.assertEqual(response.status_code, 200)
        self.assertFalse(UserSavedAttraction.objects.filter(user=self.user, attraction=self.attraction).exists())

    def test_invalid_pk_returns_404(self):
        self.client.force_login(self.user)
        response = self.client.post(reverse("attraction-unsave", args=[99999]), HTTP_HX_REQUEST="true")
        self.assertEqual(response.status_code, 404)

    def test_unsave_when_not_saved_is_idempotent(self):
        self.client.force_login(self.user)
        UserSavedAttraction.objects.filter(user=self.user, attraction=self.attraction).delete()
        url = reverse("attraction-unsave", args=[self.attraction.pk])
        response = self.client.post(url, HTTP_HX_REQUEST="true")
        self.assertEqual(response.status_code, 200)

    def test_htmx_response_contains_save_button(self):
        self.client.force_login(self.user)
        url = reverse("attraction-unsave", args=[self.attraction.pk])
        response = self.client.post(url, HTTP_HX_REQUEST="true")
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, reverse("attraction-save", args=[self.attraction.pk]))

    def test_non_htmx_post_redirects_to_list(self):
        self.client.force_login(self.user)
        url = reverse("attraction-unsave", args=[self.attraction.pk])
        response = self.client.post(url)
        self.assertRedirects(response, reverse("attraction-list"))


class FeedVisitStatusTest(TestCase):
    """The feed must render each saved card's current status across all three render paths."""

    @classmethod
    def setUpTestData(cls):
        cls.user = User.objects.create_user("feedstatususer", password="testpass123!")
        # Eight so that ?offset=6 yields a real second page.
        cls.attractions = [make_attraction(f"Feed Culture {i:02d}") for i in range(8)]
        cls.been_there = cls.attractions[0]
        cls.want_to_go = cls.attractions[1]
        cls.unsaved = cls.attractions[2]
        cls.second_page = cls.attractions[7]
        UserSavedAttraction.objects.create(
            user=cls.user, attraction=cls.been_there, visit_status=VisitStatus.BEEN_THERE
        )
        UserSavedAttraction.objects.create(user=cls.user, attraction=cls.want_to_go)
        UserSavedAttraction.objects.create(
            user=cls.user, attraction=cls.second_page, visit_status=VisitStatus.BEEN_THERE
        )

    def test_full_page_renders_each_saved_status(self):
        self.client.force_login(self.user)
        response = self.client.get(reverse("attraction-list"))
        labels = active_status_labels(response)
        self.assertEqual(labels[self.been_there.pk], "Been there")
        self.assertEqual(labels[self.want_to_go.pk], "Want to go")

    def test_unsaved_card_renders_no_status_control(self):
        self.client.force_login(self.user)
        response = self.client.get(reverse("attraction-list"))
        self.assertNotIn(self.unsaved.pk, rendered_status_pks(response))

    def test_context_annotates_saved_visit_status(self):
        self.client.force_login(self.user)
        response = self.client.get(reverse("attraction-list"))
        by_pk = {a.pk: a.saved_visit_status for a in response.context["attractions"]}
        self.assertEqual(by_pk[self.been_there.pk], VisitStatus.BEEN_THERE)
        self.assertEqual(by_pk[self.want_to_go.pk], VisitStatus.WANT_TO_GO)
        self.assertIsNone(by_pk[self.unsaved.pk])

    def test_htmx_filter_swap_renders_status(self):
        self.client.force_login(self.user)
        response = self.client.get(
            reverse("attraction-list") + "?category=culture",
            HTTP_HX_REQUEST="true",
        )
        self.assertTemplateUsed(response, "attractions/partials/filter_results.html")
        self.assertEqual(active_status_labels(response)[self.been_there.pk], "Been there")

    def test_htmx_load_more_renders_status(self):
        self.client.force_login(self.user)
        response = self.client.get(
            reverse("attraction-list") + "?offset=6",
            HTTP_HX_REQUEST="true",
        )
        self.assertTemplateUsed(response, "attractions/partials/cards_append.html")
        self.assertEqual(active_status_labels(response)[self.second_page.pk], "Been there")

    def test_anonymous_feed_renders_no_status_control(self):
        response = self.client.get(reverse("attraction-list"))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(rendered_status_pks(response), set())


class VisitStatusViewTest(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.attraction = make_attraction("Status Endpoint Attraction")
        cls.other_attraction = make_attraction("Unsaved Attraction")
        cls.owner = User.objects.create_user("statusowner", password="testpass123!")
        cls.intruder = User.objects.create_user("statusintruder", password="testpass123!")
        cls.save_record = UserSavedAttraction.objects.create(user=cls.owner, attraction=cls.attraction)

    def status_url(self, pk):
        return reverse("attraction-status", args=[pk])

    def current_status(self):
        self.save_record.refresh_from_db()
        return self.save_record.visit_status

    def test_anonymous_post_redirects_to_login_and_does_not_write(self):
        response = self.client.post(self.status_url(self.attraction.pk), {"visit_status": "been-there"})
        self.assertEqual(response.status_code, 302)
        self.assertIn("/accounts/login/", response["Location"])
        self.assertEqual(self.current_status(), VisitStatus.WANT_TO_GO)

    def test_owner_post_persists_been_there(self):
        self.client.force_login(self.owner)
        response = self.client.post(self.status_url(self.attraction.pk), {"visit_status": "been-there"})
        self.assertEqual(response.status_code, 302)
        self.assertEqual(self.current_status(), VisitStatus.BEEN_THERE)

    def test_other_user_post_returns_404_and_does_not_write(self):
        # Invariant IN-03: a save belongs solely to its owner.
        self.client.force_login(self.intruder)
        response = self.client.post(self.status_url(self.attraction.pk), {"visit_status": "been-there"})
        self.assertEqual(response.status_code, 404)
        self.assertEqual(self.current_status(), VisitStatus.WANT_TO_GO)

    def test_unrecognised_value_returns_400_and_does_not_write(self):
        self.client.force_login(self.owner)
        response = self.client.post(self.status_url(self.attraction.pk), {"visit_status": "nonsense"})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.current_status(), VisitStatus.WANT_TO_GO)

    def test_missing_value_returns_400_and_does_not_write(self):
        self.client.force_login(self.owner)
        response = self.client.post(self.status_url(self.attraction.pk), {})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.current_status(), VisitStatus.WANT_TO_GO)

    def test_attraction_not_saved_returns_404(self):
        self.client.force_login(self.owner)
        response = self.client.post(self.status_url(self.other_attraction.pk), {"visit_status": "been-there"})
        self.assertEqual(response.status_code, 404)

    def test_nonexistent_pk_returns_404(self):
        self.client.force_login(self.owner)
        response = self.client.post(self.status_url(99999), {"visit_status": "been-there"})
        self.assertEqual(response.status_code, 404)

    def test_htmx_post_renders_new_active_state(self):
        self.client.force_login(self.owner)
        response = self.client.post(
            self.status_url(self.attraction.pk),
            {"visit_status": "been-there"},
            HTTP_HX_REQUEST="true",
        )
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Been there")
        self.assertContains(response, 'aria-pressed="true"')
        # The saved branch rendered, so unsave is still reachable from the swapped fragment.
        self.assertContains(response, reverse("attraction-unsave", args=[self.attraction.pk]))

    def test_non_htmx_post_redirects_to_list(self):
        self.client.force_login(self.owner)
        response = self.client.post(self.status_url(self.attraction.pk), {"visit_status": "been-there"})
        self.assertRedirects(response, reverse("attraction-list"))

    def test_get_is_not_allowed(self):
        self.client.force_login(self.owner)
        response = self.client.get(self.status_url(self.attraction.pk))
        self.assertEqual(response.status_code, 405)


class SaveAcrossAuthTest(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.attraction = make_attraction("Auth Test Attraction")
        cls.user = User.objects.create_user("authuser", password="testpass123!")

    def test_login_path_save_persists(self):
        save_url = reverse("attraction-save", args=[self.attraction.pk])
        self.client.post(save_url)
        self.client.post(
            reverse("login"),
            {"username": "authuser", "password": "testpass123!", "next": save_url},
            follow=True,
        )
        self.assertTrue(UserSavedAttraction.objects.filter(user=self.user, attraction=self.attraction).exists())

    def test_register_path_save_persists(self):
        save_url = reverse("attraction-save", args=[self.attraction.pk])
        self.client.post(save_url)
        self.client.post(
            reverse("register"),
            {
                "username": "newreguser",
                "password1": "testpass123!",
                "password2": "testpass123!",
                "next": save_url,
            },
            follow=True,
        )
        new_user = User.objects.get(username="newreguser")
        self.assertTrue(UserSavedAttraction.objects.filter(user=new_user, attraction=self.attraction).exists())
