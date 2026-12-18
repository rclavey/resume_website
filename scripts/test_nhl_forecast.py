"""Behavioral checks for chronology, NHL scoring/qualification and published inputs."""
from __future__ import annotations

import copy
import csv
import hashlib
import json
import math
import unittest

import numpy as np

from build_hockey_predictor_data import update_ledger, utc
from nhl_forecast import (ROOT, outcome_pools, regular_seasons, apply_game, calibration, empty_table, head_to_head,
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


class PathAndLedgerTests(unittest.TestCase):
    def test_path_updates_future_dates_and_conserves_points_and_elo(self):
        teams_now = empty_table({"A": {}, "B": {}})
        ratings = {"A": 1000, "B": 1000}
        # Both games use neutral ice. The second draw .51 only wins after
        # observing game one's Elo movement from .500 to approximately .526.
        fixtures = [{"id": i, "date": f"2026-10-0{i}", "home": "A", "away": "B", "neutral": True}
                    for i in (1, 2)]
        class Draws:
            values = iter((.49, 0., .51, 0.))
            def random(self, runs):
                return np.full(runs, next(self.values))
        pool = [[[4, 3, "OT"]], [[3, 2, "SO"]], [[6, 1, "REG"]]]
        table, elo, _ = next(regular_seasons(teams_now, ratings, fixtures, pool, 1, Draws()))
        self.assertEqual((table["A"]["points"], table["B"]["points"]), (4, 2))
        self.assertEqual((table["A"]["wins"], table["A"]["row"], table["A"]["rw"]), (2, 0, 0))
        self.assertEqual((table["A"]["gf"], table["B"]["ga"]), (6, 6))
        self.assertAlmostEqual(sum(elo.values()), 2000)
        self.assertEqual(teams_now["A"]["points"], 0)
        self.assertEqual(ratings["A"], 1000)

    def test_path_sorts_winner_probability_and_uses_joint_finish_score(self):
        class Draws:
            def random(self, runs):
                return np.array([0., .99999])
        pool = [[[3, 2, "SO"]], [[4, 3, "OT"]], [[6, 1, "REG"]]]
        paths = regular_seasons(empty_table({"A": {}, "B": {}}), {"A": 1200, "B": 900},
                                [game()], pool, 2, Draws())
        favorite, upset = [path[0]["A"] for path in paths]
        self.assertEqual((favorite["points"], favorite["gf"], favorite["rw"]), (2, 6, 1))
        self.assertEqual((upset["points"], upset["gf"], upset["ga"]), (1, 2, 3))

    def test_zero_runs_and_nonfinite_ratings_rejected(self):
        table = teams()
        source = {"teams": table, "season": 20262027, "schedule": [],
                  "history": [game(), game(2, outcome="OT", hs=3, aws=2)]}
        for runs, value in [(0, 1000), (1, math.nan)]:
            with self.assertRaises(ValueError):
                simulate(source, {name: value for name in table}, runs=runs)

    def test_ledger_rejects_post_start_mismatched_and_future_inputs(self):
        start = "2026-11-02T20:00:00Z"
        cutoff = "2026-11-02T12:00:00Z"
        forecast = dict(id=1, home="A", away="B", date="2026-11-02", startTimeUTC=start,
                        homeProbability=.7, issuedAt="2026-11-02T15:00:00Z", sourceFetchedAt=cutoff,
                        modelVersion="m", sourceSha256="v1", result=None)
        revisions = [dict(forecast, issuedAt="2026-11-02T14:00:00Z", homeProbability=.1), forecast,
                     dict(forecast, issuedAt=start), dict(forecast, away="C"),
                     dict(forecast, sourceFetchedAt=start)]
        source = {"fetchedAt": cutoff, "schedule": [dict(game(), startTimeUTC=start)]}
        ledger = update_ledger({"records": revisions}, {"upcoming": []}, source, utc(start))
        self.assertEqual(ledger["settledUniqueGames"], 1)
        self.assertEqual(ledger["settledByModel"]["m"]["correct"], 1)
        self.assertEqual(sum("excluded" in r for r in revisions), 3)
        self.assertEqual(len(ledger["records"]), 5)
        with self.assertRaises(ValueError):
            update_ledger(ledger, {"upcoming": []}, source, utc("2026-10-01T13:00:00Z"))

    def test_series_matches_independent_four_plus_wins_enumeration(self):
        import itertools
        ratings = {"A": 1102, "B": 975}
        p = probability(ratings["A"], ratings["B"])
        q = 1 - probability(ratings["B"], ratings["A"])
        win = sum(math.prod(prob if result else 1-prob
                            for result, prob in zip(sequence, [p, p, q, q, p, q, p]))
                  for sequence in itertools.product((0, 1), repeat=7) if sum(sequence) >= 4)
        self.assertAlmostEqual(series_win_probability("A", "B", ratings, ["A", "B"]), win)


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


    def test_history_and_schedule_must_be_disjoint_and_final(self):
        source = copy.deepcopy(self.source)
        first = source["history"][0]
        for change in [{"season": source["season"]}, {"completed": False},
                       {"outcome": "SO", "homeScore": 3, "awayScore": 0},
                       {"date": source["schedule"][0]["date"]}]:
            source["history"][0] = {**first, **change}
            with self.assertRaises(ValueError):
                validate_source(source)
        source["history"][0] = first
        source["history"].pop()
        with self.assertRaises(ValueError):
            validate_source(source)

    def test_history_dates_clubs_and_source_times_are_consistent(self):
        for defect in ("date", "unknown", "same", "duplicate", "start", "fetched", "season"):
            with self.subTest(defect=defect):
                src = copy.deepcopy(self.source)
                first, second = src["history"][:2]
                if defect == "date":
                    first["date"] = "2000-10-01"
                elif defect == "unknown":
                    first["home"] = "DUMMY"
                elif defect == "same":
                    first["home"] = first["away"]
                elif defect == "duplicate":
                    first.update({k:v for k,v in second.items() if k != "id"})
                elif defect == "start":
                    src["schedule"][-1]["startTimeUTC"] = "2000-10-01T18:00:00Z"
                elif defect == "fetched":
                    src["fetchedAt"] = "2099-01-01T00:00:00Z"
                else:
                    src["history"] = [g for g in src["history"] if g["season"] != first["season"]]
                with self.assertRaises(ValueError):
                    validate_source(src)

    def test_unplayed_scores_cannot_be_embedded(self):
        source = copy.deepcopy(self.source)
        unfinished = next((g for g in source["schedule"] if not g["completed"]), None)
        if unfinished is None:
            self.skipTest("No unplayed games")
        unfinished["awayScore"] = 1
        with self.assertRaisesRegex(ValueError, "Unplayed"):
            validate_source(source)

    def test_versioned_replay_predictions_and_ledger_are_consistent(self):
        league = json.loads((ROOT/"data/hockey-predictor.json").read_text())["leagues"]["NHL"]
        ledger = json.loads((ROOT/"data/nhl-forecast-ledger.json").read_text())
        rows = json.loads((ROOT/"data/nhl-backtest-predictions.json").read_text())
        source = self.source
        history = source["history"] + [g for g in source["schedule"] if g["completed"]]
        ratings, forecasts = sequential_elo(history)
        self.assertEqual(rows, forecasts)
        self.assertTrue(all(not r["inputsThrough"] or r["inputsThrough"] < r["date"] for r in rows))
        digest = hashlib.sha256(json.dumps(source, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        self.assertEqual(league["sourceSha256"], digest)
        self.assertEqual(league["outcomePools"], outcome_pools(source))
        self.assertEqual({g["id"] for g in league["upcoming"]},
                         {g["id"] for g in source["schedule"] if not g["completed"]})
        for g in league["upcoming"]:
            elo_key = "eloHomeProbability" if league.get("blendWeights") else "homeProbability"
            self.assertAlmostEqual(g[elo_key], probability(ratings[g["home"]], ratings[g["away"]], g["neutral"]))
            self.assertTrue(0 < g["homeProbability"] < 1)
            self.assertLess(g["ratingInputsThrough"], g["date"])
        if league.get("activeModel") == "nhl-blend-20261218":
            # Immutable reference from the sealed, pregame remaining.csv. Keep the
            # independent team Elo test above alongside the daily model check.
            picks = sorted((g["id"], g["date"], g["home"], g["away"], g["homeProbability"])
                           for g in league["upcoming"])
            self.assertEqual(len(picks), 786)
            self.assertEqual(hashlib.sha256(json.dumps(picks, separators=(",", ":")).encode()).hexdigest(),
                             "80875be1064b4ac4fd95d35888cef58c22ff6f548464686079a0947f6b2b7f7c")
            self.assertEqual(set(league["blendWeights"]), {"roster", "pressure", "shapes", "players"})
            self.assertAlmostEqual(sum(league["blendWeights"].values()), 1)
            evaluation = league["evaluation"]
            self.assertEqual(evaluation["holdout"]["correct"], 714)
            self.assertEqual(evaluation["eloBenchmark"]["correct"], 698)
            self.assertEqual(round(evaluation["holdout"]["accuracy_ci_low"] * 100, 2), 51.72)
        for r in ledger["records"]:
            if "excluded" not in r:
                self.assertLess(utc(r["issuedAt"]), utc(r["startTimeUTC"]))
                self.assertLessEqual(utc(r["sourceFetchedAt"]), utc(r["issuedAt"]))

    def test_published_season_tables_and_trophy_leaders(self):
        folder = ROOT / "data"
        league = json.loads((folder / "hockey-predictor.json").read_text())["leagues"]["NHL"]
        summary = json.loads((folder / "lab-snapshot.json").read_text())["nhl"]
        model = league["simulations"]["combined"]
        for suffix in ("", "-20261217"):
            data = json.loads((folder / f"nhl-season{suffix}.json").read_text())
            self.assertLess(data["through"], data["forecastDate"])
            self.assertEqual(data["played"] + data["remaining"], 1344)
            self.assertEqual(data["runs"], 750000)
            self.assertEqual(len(data["scenarios"]), 3)
            for field in data["scenarios"]:
                self.assertEqual({r["abbrev"] for r in field}, self.source["teams"].keys())
                self.assertEqual(len(field), 32)
                self.assertAlmostEqual(sum(r["averageWins"] for r in field), 1344)
                self.assertEqual(sum(r["gamesPlayed"] for r in field), 2 * data["played"])
                self.assertEqual(field, sorted(field, key=lambda r: -r["averagePoints"]))
                for k, total in [("regularSeasonWinProbability", 1), ("playoffProbability", 16),
                                 ("roundTwoProbability", 8), ("conferenceFinalProbability", 4),
                                 ("cupFinalProbability", 2), ("playoffWinProbability", 1)]:
                    self.assertTrue(all(0 <= r[k] <= 1 for r in field))
                    self.assertEqual(sum(round(r[k]*data["runs"]) for r in field), total*data["runs"])
            primary = data["scenarios"][0]
            with (folder / f"nhl-standings{suffix}.csv").open() as stream:
                downloads = list(csv.DictReader(stream))
            self.assertEqual(len(downloads), 32)
            for team, row in zip(primary, downloads):
                self.assertEqual(row["team"], team["abbrev"])
                self.assertEqual(row["forecast_date"], data["forecastDate"])
                self.assertAlmostEqual(float(row["mean_points"]), team["averagePoints"], delta=0.000006)
                self.assertAlmostEqual(float(row["presidents_trophy_pct"])/100, team["regularSeasonWinProbability"])
                self.assertAlmostEqual(float(row["stanley_cup_pct"])/100, team["playoffWinProbability"])
            if suffix:
                self.assertEqual(data["forecastDate"], "2026-12-17")
                continue
            self.assertEqual(data["through"], self.source["standingsDate"])
            self.assertEqual(data["forecastDate"], league["forecastDate"])
            self.assertEqual(summary["through"], data["through"])
            by_team = {r["abbrev"]: r for r in primary}
            for club in model["teams"]:
                team = by_team[club["abbrev"]]
                for k, v in club.items():
                    if k != "elo":
                        self.assertEqual(team[k], v)
                self.assertLessEqual(team["bothProbability"], min(team["regularSeasonWinProbability"],
                                                                team["playoffWinProbability"]))
                self.assertTrue(0 <= team["divisionProbability"] <= team["playoffProbability"])
            for division in {r["division"] for r in primary}:
                self.assertAlmostEqual(sum(r["divisionProbability"] for r in primary if r["division"] == division), 1)
            for prefix, key in [("regularSeason", "presidents"), ("playoff", "leaders")]:
                chance = prefix + "WinProbability"
                leaders = sorted(primary, key=lambda r: -r[chance])[:3]
                self.assertEqual(model[prefix+"Winner"], leaders[0]["name"])
                self.assertEqual(model[prefix+"WinnerProbability"], leaders[0][chance])
                self.assertEqual([r[:2] for r in summary[key]], [[r["name"], r[chance]] for r in leaders])

    def test_current_results_never_enter_outcome_training(self):
        original = outcome_pools(self.source)
        changed = {**self.source, "schedule": []}
        self.assertEqual(outcome_pools(changed), original)
        self.assertEqual(sum(map(len, original)), sum(g["season"] == self.source["season"] - 10001
                                                      for g in self.source["history"]))

    def test_playoff_data_and_unstarted_final_are_rejected(self):
        source = copy.deepcopy(self.source)
        source["history"][0]["id"] = 2016030111
        with self.assertRaisesRegex(ValueError, "regular season"):
            validate_source(source)
        source["history"][0] = self.source["history"][0]
        source["schedule"][0]["startTimeUTC"] = "2099-01-01T18:00:00Z"
        with self.assertRaisesRegex(ValueError, "assembled"):
            validate_source(source)

    def test_midseason_inputs_ignore_all_later_scores(self):
        from nhl_simulation_replay import midseason_input
        before = midseason_input(self.source["history"], 2026)
        flipped = [dict(g, homeScore=g["awayScore"], awayScore=g["homeScore"], outcome="REG")
                   if g["date"] > before[0] else g for g in self.source["history"]]
        self.assertEqual(before, midseason_input(flipped, 2026))
        for g in before[1]["schedule"]:
            if not g["completed"]:
                self.assertFalse({"homeScore", "awayScore", "outcome"}.intersection(g))

    def test_each_path_has_one_champion_and_round_totals(self):
        league = json.loads((ROOT/"data/hockey-predictor.json").read_text())["leagues"]["NHL"]
        summary = league["simulations"]["combined"]
        phases = {"playoffProbability": 16, "roundTwoProbability": 8,
                  "conferenceFinalProbability": 4, "cupFinalProbability": 2, "playoffWinProbability": 1}
        for key, count in phases.items():
            self.assertAlmostEqual(sum(t[key] for t in summary["teams"]), count)
        for t in summary["teams"]:
            progression = [t[k] for k in phases]
            self.assertEqual(progression, sorted(progression, reverse=True))
            self.assertGreaterEqual(t["averagePoints"], t["currentPoints"])
            self.assertLessEqual(t["averagePoints"], t["currentPoints"] + 2*(summary["gamesPerTeam"]-t["gamesPlayed"]))
        self.assertEqual(summary["completedGames"] + summary["games"], len(self.source["schedule"]))


if __name__ == "__main__":
    unittest.main()
