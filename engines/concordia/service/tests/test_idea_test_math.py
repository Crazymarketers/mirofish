"""Idea test arithmetic on known answers. Run: pytest engines/concordia/service/tests"""

from scenarios import idea_test_math as m


def test_acceptable_range_on_a_known_panel():
  answers = [m.PriceAnswers(20, 40, 80, 120), m.PriceAnswers(30, 50, 90, 130), m.PriceAnswers(25, 45, 85, 125),
             m.PriceAnswers(35, 60, 100, 150), m.PriceAnswers(15, 35, 70, 110), m.PriceAnswers(40, 70, 110, 160)]
  rng, opp = m.acceptable_range(answers)
  assert rng is not None and rng[0] < rng[1]
  assert 30 <= rng[0] <= 60 and 70 <= rng[1] <= 120
  assert opp is not None and rng[0] <= opp <= rng[1] + 20


def test_no_range_on_too_few_or_inconsistent_answers():
  assert m.acceptable_range([m.PriceAnswers(20, 40, 80, 120)] * 4) == (None, None)
  bad = [m.PriceAnswers(100, 50, 20, 10)] * 6 + [m.PriceAnswers(None, 40, 80, 120)]
  assert m.acceptable_range(bad) == (None, None)


def test_purchase_points_and_revenue_index():
  prices = [59, 99, 139]
  pts = m.purchase_points(prices, {59: [True] * 8 + [False] * 2, 99: [True] * 5 + [False] * 5, 139: [True] * 3 + [False] * 7}, 99)
  assert [p["purchase_rate"] for p in pts] == [0.8, 0.5, 0.3]
  assert [p["revenue_index"] for p in pts] == [95, 100, 84]
  assert all(p["n"] == 10 for p in pts)


def test_recommend_inside_the_range_ties_to_the_lower_price():
  pts = [{"price": 59, "revenue_index": 100}, {"price": 99, "revenue_index": 100}, {"price": 139, "revenue_index": 120}]
  assert m.recommend(pts, (50, 110), 99) == (59, "inside")


def test_recommend_falls_back_to_best_revenue_when_nothing_is_in_range():
  pts = [{"price": 59, "revenue_index": 90}, {"price": 99, "revenue_index": 100}, {"price": 139, "revenue_index": 120}]
  assert m.recommend(pts, (10, 20), 99) == (139, "above")
  assert m.recommend(pts, None, 99) == (139, "inside")
  assert m.recommend(pts, (120, 200), 99) == (139, "below")


def test_shares_add_up_to_exactly_one():
  s = m.shares({"a": 1, "b": 1, "c": 1}, ["a", "b", "c"])
  assert abs(sum(s.values()) - 1) < 1e-9
  assert m.shares({}, ["a", "b"]) == {"a": 1.0, "b": 0.0}


def test_retention_never_rises_and_ends_at_the_horizon():
  steps = m.horizon_steps(12)
  assert steps == [1, 3, 6, 12]
  curve = m.retention_curve(steps, [None, 3, 6, None, 1, 12])
  shares = [c["share"] for c in curve]
  assert shares == sorted(shares, reverse=True)
  assert curve[-1]["month"] == 12
  assert m.horizon_steps(3) == [1, 3]


def test_viability_thresholds():
  assert m.viability(0.9, "inside", 0.9, 0.9)[0] == "strong"
  assert m.viability(0.1, "above", 0.2, 0.1)[0] == "weak"
  rating, score = m.viability(0.5, "inside", 0.6, 0.5)
  assert rating == "promising" and score == 62.0


def test_elasticity_note_names_the_biggest_drop():
  pts = [{"price": 59, "purchase_rate": 0.8}, {"price": 99, "purchase_rate": 0.7}, {"price": 139, "purchase_rate": 0.2}]
  assert "99" in m.elasticity_note(pts, lambda p: f"${p}") and "139" in m.elasticity_note(pts, lambda p: f"${p}")
