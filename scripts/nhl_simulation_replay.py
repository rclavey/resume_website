"""Retrospective December-equivalent NHL season forecasts.

Run from repository root: python3 scripts/nhl_simulation_replay.py
Use completed seasons with the modern 32-team league and 82-game schedule.
The actual regular-season dates and home/away pairings serve as a schedule
proxy, since as-issued historical schedules are unavailable. No final score,
future team standing or playoff result enters any forecast. Historical
neutral venue flags are unavailable. These are exploratory comparisons.
"""
from __future__ import annotations

import json
import math
from collections import Counter
from unittest.mock import patch

import nhl_forecast as nhl
from nhl_cup_replay import CHAMPIONS, standings

REPLAY_YEARS = range(2022, 2027)
RUNS = 5000


def midseason_input(history, year):
    season = (year - 1) * 10000 + year
    previous = [g for g in history if g["season"] < season]
    games = sorted([g for g in history if g["season"] == season], key=lambda g: (g["date"], g["id"]))
    # The end of the first game day at or above 40% of the schedule.
    cutoff = games[math.ceil(.4 * len(games)) - 1]["date"]
    played = [g for g in games if g["date"] <= cutoff]
    remaining = [{k: g[k] for k in ("id", "season", "date", "home", "away")}
                 for g in games if g["date"] > cutoff]
    # Use only franchise membership from the games already played.
    from nhl_cup_replay import DIVISIONS
    teams = {club: {"name": club, "division": d, "conference": c}
             for d, (c, clubs) in DIVISIONS.items() for club in clubs.split()}
    if year <= 2024:
        teams["ARI"] = {**teams.pop("UTA"), "name": "ARI"}
    counts = Counter(t for game in played for t in (game["home"], game["away"]))
    assert set(counts) == set(teams) and len(games) == 1312
    table = nhl.empty_table(teams)
    for game in played:
        nhl.apply_game(table, game)
    ratings, _ = nhl.sequential_elo(previous + played)
    source = {"season": season, "teams": table, "history": previous,
              "schedule": played + [{**g, "completed": False} for g in remaining]}
    return cutoff, source, ratings


def compare(history, year):
    cutoff, sample, ratings = midseason_input(history, year)
    pools = nhl.outcome_pools(sample)
    all_finishes = sum(pools, [])
    forecasts = {}
    # Precompute ratings and buckets before freezing *future* updates.
    settings = [("fixed", 0, [all_finishes] * 3),
                ("conditional", 0, pools),
                ("rolling", nhl.PARAMS["k"], pools)]
    for method, k, pool in settings:
        with patch.dict(nhl.PARAMS, k=k):
            forecasts[method] = nhl.simulate(sample, ratings, RUNS, seed=year, pools=pool)
    full_season = [g for g in history if g["season"] == sample["season"]]
    actual, rank = standings(full_season, year)
    field = {club for c in ("Eastern", "Western")
             for pair in nhl.seed_conference(c, actual, rank) for club in pair}
    assert len(field) == 16 and CHAMPIONS[year] in field
    result = {"year": year, "cutoff": cutoff, "completed": forecasts["fixed"]["completedGames"],
              "champion": CHAMPIONS[year]}
    for method, sim in forecasts.items():
        teams = sim["teams"]
        p = next(t["playoffWinProbability"] for t in teams if t["abbrev"] == CHAMPIONS[year])
        result[method] = {
            "playoffBrier": sum((t["playoffProbability"] - (t["abbrev"] in field)) ** 2 for t in teams)/32,
            "pointsMAE": sum(abs(t["averagePoints"] - actual[t["abbrev"]]["points"]) for t in teams)/32,
            "cupBrier": sum((t["playoffWinProbability"] - (t["abbrev"] == CHAMPIONS[year])) ** 2 for t in teams),
            "favorite": sim["playoffWinner"], "championProbability": p,
            "hit": sim["playoffWinner"] == CHAMPIONS[year],
        }
    return result


def main():
    history = json.loads(nhl.SOURCE_PATH.read_text())["history"]
    rows = [compare(history, y) for y in REPLAY_YEARS]
    summary = {m: {k: sum(r[m][k] for r in rows)/len(rows)
                   for k in ("playoffBrier", "pointsMAE", "cupBrier", "hit")}
               for m in ("fixed", "conditional", "rolling")}
    report = {
        "qualification": "Five retrospective end-of-day 40% cutoffs, using actual dates and pairings as schedule proxies. Neutral-site flags unavailable. Results shown for explanation only, not model selection.",
        "methods": {"fixed": "Static Elo, joint scores and finish sampled pooled from prior season.",
                    "conditional": "Static Elo, joint scores and finish sampled by winning side's pregame probability.",
                    "rolling": "Conditional scores and finish plus Elo updates after each future regular-season day."},
        "scoring": "Team playoff Brier and points MAE average over 32 teams, Cup Brier is summed over 32 outcomes. Lower is better except for hit rate.",
        "runsPerMethodPerYear": RUNS, "seed": "Cup year", "summary": summary, "seasons": rows}
    (nhl.ROOT / "data/nhl-simulation-replay.json").write_text(json.dumps(report, indent=2)+"\n")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
