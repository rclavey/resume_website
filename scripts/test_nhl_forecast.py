"""Behavioral checks for chronology, NHL scoring/qualification and published inputs."""
from __future__ import annotations

import copy
import json
import math
import unittest
from pathlib import Path

from nhl_forecast import (ROOT, apply_game, build, calibration, empty_table, head_to_head,
                          metrics, probability, rank_teams, seed_conference, sequential_elo,
                          series_win_probability, simulate, validate_source)


def game(identifier=1, day="2025-10-01", home="A", away="B", hs=3, aws=1, outcome="REG", season=20252026):
    return {"id": identifier, "date": day, "home": home, "away": away,
            "homeScore": hs, "awayScore": aws, "outcome": outcome,
            "season": season, "completed": True}


def teams():
    return {f"{conference[0]}{division}{i}": {
        "name": f"{conference[0]}{division}{i}", "conference": conference,
        "division": f"{conference}-{division}", "points": 100 - i,
        "gp": 84, "wins": 40, "rw": 30, "row": 36, "gf": 220, "ga": 200,
    } for conference in ("Eastern", "Western") for division in ("A", "B") for i in range(8)}


class ChronologyTests(unittest.TestCase):
    def test_future_result_does_not_change_past_forecasts(self):
        original = [game(), game(2, "2025-10-02", hs=2, aws=1), game(3, "2025-10-03", hs=1, aws=4)]
        altered = copy.deepcopy(original)
        altered[-1]["homeScore"], altered[-1]["awayScore"] = 9, 0
        _, before = sequential_elo(original)
        _, after = sequential_elo(altered)
        self.assertEqual([r["home_probability"] for r in before], [r["home_probability"] for r in after])

    def test_same_date_games_use_prior_date_ratings(self):
        batch = [game(), game(2, home="A", away="C")]
        _, rows = sequential_elo(batch)
        self.assertEqual(rows[0]["home_probability"], rows[1]["home_probability"])
        self.assertTrue(all(row["home_rating_before"] == 1000 for row in rows))
        self.assertTrue(all(row["inputsThrough"] is None for row in rows))

    def test_incomplete_game_cannot_enter_ratings(self):
        g = game()
        g["completed"] = False
        with self.assertRaises(ValueError):
            sequential_elo([g])

    def test_home_advantage_and_neutral_symmetry(self):
        self.assertEqual(probability(1000, 1000, True), .5)
        self.assertGreater(probability(1000, 1000), .5)
        self.assertAlmostEqual(probability(1050, 1000, True) + probability(1000, 1050, True), 1)

    def test_all_rows_have_strict_prior_date_cutoff(self):
        _, rows = sequential_elo([game(), game(2), game(3, "2025-10-02")])
        self.assertTrue(all(r["inputsThrough"] is None or r["inputsThrough"] < r["date"] for r in rows))

    def test_calibration_accounts_for_every_prediction(self):
        _, rows = sequential_elo([game(), game(2, "2025-10-02")])
        self.assertEqual(sum(b["games"] for b in calibration(rows)), len(rows))
        self.assertTrue(math.isfinite(metrics(rows)["log_loss"]))


class RuleTests(unittest.TestCase):
    def test_regulation_overtime_and_shootout_standings(self):
        table = empty_table({"A": {"name": "A"}, "B": {"name": "B"}})
        apply_game(table, game())
        apply_game(table, game(2, hs=2, aws=3, outcome="OT"))
        apply_game(table, game(3, hs=3, aws=2, outcome="SO"))
        self.assertEqual((table["A"]["points"], table["B"]["points"]), (5, 3))
        self.assertEqual((table["A"]["rw"], table["A"]["row"], table["A"]["wins"]), (1, 1, 2))
        self.assertEqual((table["B"]["rw"], table["B"]["row"], table["B"]["wins"]), (0, 1, 1))

    def test_odd_head_to_head_home_game_is_removed(self):
        games = [game(1, "2025-10-01", hs=3, aws=1),
                 game(2, "2025-11-01", hs=1, aws=3),
                 game(3, "2025-12-01", home="B", away="A", hs=3, aws=1)]
        h2h = head_to_head(["A", "B"], games)
        self.assertEqual(h2h, {"A": 0, "B": 1})

    def test_regulation_wins_precede_total_wins_and_rating(self):
        table = {"A": {"points": 90, "gp": 84, "rw": 30, "row": 40, "wins": 41, "gf": 220, "ga": 200},
                 "B": {"points": 90, "gp": 84, "rw": 29, "row": 41, "wins": 43, "gf": 240, "ga": 180}}
        self.assertEqual(rank_teams(["B", "A"], table, []), ["A", "B"])

    def test_wildcards_are_conference_specific_and_can_share_division(self):
        table = teams()
        for name in table:
            if name.startswith("EB"):
                table[name]["points"] -= 20
        ranked = rank_teams(list(table), table, [])
        pairs = seed_conference("Eastern", table, ranked)
        field = [name for pair in pairs for name in pair]
        self.assertEqual(len(set(field)), 8)
        self.assertTrue(all(table[name]["conference"] == "Eastern" for name in field))
        self.assertEqual(sum(table[name]["division"] == "Eastern-A" for name in field), 5)
        self.assertEqual(pairs[0], ("EA0", "EA4"))
        self.assertEqual(pairs[2], ("EB0", "EA3"))
        self.assertEqual(pairs[1], ("EA1", "EA2"))

    def test_series_home_ice_changes_equal_team_probability(self):
        ratings = {"A": 1000, "B": 1000}
        p = series_win_probability("A", "B", ratings, ["A", "B"])
        q = series_win_probability("A", "B", ratings, ["B", "A"])
        self.assertGreater(p, .5)
        self.assertAlmostEqual(p + q, 1)

    def test_bracket_home_ice_override_can_beat_points_order(self):
        ratings = {"division-winner": 1000, "wildcard": 1000}
        p = series_win_probability("division-winner", "wildcard", ratings,
                                   ["wildcard", "division-winner"], home_team="division-winner")
        self.assertGreater(p, .5)

    def test_no_remaining_games_preserves_points_and_seed_is_reproducible(self):
        table = teams()
        source = {"teams": table, "season": 20262027, "schedule": [],
                  "history": [game(), game(2, outcome="OT", hs=3, aws=2)]}
        ratings = {name: 1000 for name in table}
        first, second = simulate(source, ratings, runs=4), simulate(source, ratings, runs=4)
        self.assertEqual(first, second)
        self.assertTrue(all(row["averagePoints"] == table[row["abbrev"]]["points"] for row in first["teams"]))
        self.assertEqual(sum(r["playoffProbability"] for r in first["teams"]), 16)
        self.assertEqual(sum(r["playoffWinProbability"] for r in first["teams"]), 1)


class ProductionSourceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.path = ROOT / "data" / "nhl-source-snapshot.json"
        cls.source = json.loads(cls.path.read_text()) if cls.path.exists() else None

    def test_versioned_official_source_reconciles(self):
        if self.source is None:
            self.skipTest("Run the bounded NHL source refresh first")
        validate_source(self.source)
        self.assertEqual(len(self.source["teams"]), 32)
        self.assertEqual(sum(g["completed"] for g in self.source["schedule"]) * 2,
                         sum(t["gp"] for t in self.source["teams"].values()))

    def test_changed_standings_are_rejected(self):
        if self.source is None:
            self.skipTest("Run the bounded NHL source refresh first")
        source = copy.deepcopy(self.source)
        source["teams"][next(iter(source["teams"]))]["points"] += 1
        with self.assertRaisesRegex(ValueError, "Standings/schedule mismatch"):
            validate_source(source)

    def test_duplicate_game_is_rejected(self):
        if self.source is None:
            self.skipTest("Run the bounded NHL source refresh first")
        source = copy.deepcopy(self.source)
        source["history"].append(source["history"][0])
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            validate_source(source)


if __name__ == "__main__":
    unittest.main()
