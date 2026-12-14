"""python3 -m unittest discover -s scripts -p 'test_nhl_history.py'"""
from copy import deepcopy
from unittest.mock import patch
import json
import unittest

import nhl_cup_replay as cup
import nhl_forecast as nhl
import nhl_roster_history as roster


def box(team, goalie="Starter", seconds=3300):
    items = []
    for index, (role, name) in enumerate([("forward","A"), ("forward","B"), ("defense","C"), ("goalie",goalie)]):
        items.append(dict(player=team+name, position_group=role, goals=int(index==0), assists=int(index==1),
                          plus_minus=index-1, seconds=seconds if index==3 else 1000+10*index,
                          shots_against=30 if index==3 else None, saves=28 if index==3 else None, save_pctg=None))
    return json.dumps(items)


def game(n):
    return (dict(id=n, date=f"2025-10-{n:02}", home="H", away="A", homeScore=3, awayScore=1, season=20252026),
            dict(home_player_stats=box("H"),away_player_stats=box("A")))


class PlayerHistory(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.model = json.loads((roster.DATA/"hockey-dashboard.json").read_text())["model"]

    def test_no_target_game_or_future_leakage(self):
        rows = [game(1),game(2),game(3)]
        revised = deepcopy(rows)
        revised[1][0]["awayScore"] = 9
        revised[1][1]["home_player_stats"] = box("New", goalie="Recalled", seconds=2100)
        original = roster.replay(rows,self.model)
        changed = roster.replay(revised,self.model)
        for step in roster.STEPS:
            self.assertEqual([p[step] for p in original["scores"][:2]],
                             [p[step] for p in changed["scores"][:2]])
        self.assertNotEqual(original["scores"][2]["saves"],changed["scores"][2]["saves"])
        # Descriptive history uses actual new players while forecasting cannot.
        self.assertNotEqual(original["history"]["H"][1], changed["history"]["H"][1])
        self.assertEqual(changed["history"]["H"][1][1],1000)
        self.assertEqual(original["scores"][1]["inputsThrough"],"2025-10-01")

    def test_ambiguous_names_and_roles(self):
        self.assertNotEqual(roster.identity("Matt Murray","goalie","TOR"), roster.identity("Matt Murray","goalie","DAL"))
        self.assertNotEqual(roster.identity("Sebastian Aho","forward"), roster.identity("Sebastian Aho","defense"))
        self.assertEqual(roster.identity("Elias Nils Pettersson","defense"),roster.identity("Elias N. Pettersson","defense"))

    def test_incomplete_roles_omitted(self):
        bad = game(2)
        bad[1]["away_player_stats"] = json.dumps(json.loads(box("A"))[:-1])
        state = roster.replay([game(1),bad], self.model)
        self.assertEqual(state["missing"],1)
        self.assertEqual(len(state["history"]["A"]),1)
        self.assertEqual(len(state["history"]["H"]),2)

    def test_extension_rows_and_matchup_counts(self):
        source = json.loads(nhl.SOURCE_PATH.read_text())
        supplemental = json.loads((roster.DATA/"nhl-roster-extension.json").read_text())
        games = list(roster.extension_games(source,"2026-03-17",supplemental))
        self.assertEqual(len(games),len(supplemental["games"]))
        data = json.loads(roster.OUTPUT.read_text())
        covered = {code:set(row[0] for row in history) for code,history in data["teams"].items()}
        for g,row in games:
            for side in ("home","away"):
                self.assertIn(g["date"],covered[g[side]])
                participants = roster.appearance(row[side+"_player_stats"],g[side])
                self.assertTrue(all(roster.lineup(participants).values()))

    def test_boxscore_gap_fails_closed(self):
        source = json.loads(nhl.SOURCE_PATH.read_text())
        supplemental = json.loads((roster.DATA/"nhl-roster-extension.json").read_text())
        del supplemental["games"]["2025021077"]
        with self.assertRaises(ValueError):
            list(roster.extension_games(source, "2026-03-17",supplemental))

    def test_seven_defenders(self):
        data = json.loads(roster.OUTPUT.read_text())
        players = data["currentPlayers"]
        source = data["currentSources"]
        if source["TBL"]["updatedAt"] == "2026-12-14T00:36:50.274Z":
            hedman, = [p for p in players["TBL"] if p["name"]=="Victor Hedman"]
            self.assertEqual(hedman["position"], "defense")
            self.assertIsNotNone(hedman["rating"])
            self.assertEqual(sum(p["position"]=="defense" for p in players["TBL"]),7)

    def test_snapshot_contract_and_replacement(self):
        data = json.loads(roster.OUTPUT.read_text())
        self.assertEqual(set(data["currentPlayers"]),set(data["currentSources"]))
        self.assertEqual(len(data["currentPlayers"]),32)
        for code, players in data["currentPlayers"].items():
            self.assertEqual(len(players),20)
            for p in players:
                if p["rating"] is None:
                    self.assertIsNone(p["impact"])
                else:
                    w = data["meta"]["weights"][p["position"]]
                    n = 1 if p["position"]=="goalie" else sum(r["position"]==p["position"] for r in players)
                    self.assertAlmostEqual(p["impact"],w*(p["rating"]-1000)/n,delta=.02)
            dates = [v[0] for v in data["teams"][code]]
            self.assertEqual(dates,sorted(set(dates)))
            self.assertTrue(dates[-1] <= data["meta"]["lastDate"])


class CupHistory(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.games = json.loads(nhl.SOURCE_PATH.read_text())["history"]

    def test_blind_to_future_and_labels(self):
        short = [g for g in self.games if g["season"]<=20212022]
        forecast = cup.cup_forecast(short,2022)
        with patch.dict(cup.CHAMPIONS,{2022:"OTHER"}):
            self.assertEqual(forecast,cup.cup_forecast(self.games,2022))

    def test_symmetric_field(self):
        with patch.dict(nhl.PARAMS,k=0,home_advantage=0):
            prob = cup.cup_forecast(self.games,2026)["probabilities"]
        self.assertEqual(len(prob),16)
        for p in prob.values():
            self.assertAlmostEqual(p,1/16)

    def test_nonstandard_or_corrupt_season(self):
        with self.assertRaises(ValueError):
            cup.cup_forecast(self.games,2020)
        with self.assertRaises(ValueError):
            cup.cup_forecast(self.games[1:],2017)
        playoff = dict(self.games[0],id=2016030111)
        with self.assertRaises(ValueError):
            cup.cup_forecast([playoff]+self.games[1:],2017)

    def test_replay_matches_public_data(self):
        expected = json.loads((roster.DATA/"nhl-cup-replay.json").read_text())
        run = cup.report(self.games)
        self.assertEqual(run["hits"],expected["hits"])
        for row, saved in zip(run["years"], expected["years"]):
            self.assertEqual(row["favorite"],saved["favorite"])
            self.assertEqual(row["actual"],saved["actual"])
            self.assertEqual(row["championRank"],saved["championRank"])
            self.assertAlmostEqual(row["championProbability"],saved["championProbability"])
            self.assertAlmostEqual(sum(row["probabilities"].values()),1)


if __name__ == "__main__":
    unittest.main()
