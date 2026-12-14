#!/usr/bin/env python3
"""Stanley Cup replay using the team benchmark at the end of each regular season.

Run from the repository root: python3 scripts/nhl_cup_replay.py
No postseason results go into Elo, eligibility, draws or series probabilities.
"""
from __future__ import annotations

import json
import math
from collections import Counter, defaultdict
from unittest.mock import patch

import nhl_forecast as nhl

# NHL's official championship ledger is used only to score a completed forecast.
CHAMPION_SOURCE = "https://www.nhl.com/news/topic/nhl-awards/nhl-stanley-cup-champions-winners-complete-list-287705398"
CHAMPIONS = {2017: "PIT", 2018: "WSH", 2019: "STL", 2022: "COL",
             2023: "VGK", 2024: "FLA", 2025: "FLA", 2026: "CAR"}
# Membership is explicitly historical. No use of present-day standings fields.
DIVISIONS = {
    "Atlantic": ("Eastern", "BOS BUF DET FLA MTL OTT TBL TOR"),
    "Metropolitan": ("Eastern", "CAR CBJ NJD NYI NYR PHI PIT WSH"),
    "Central": ("Western", "CHI COL DAL MIN NSH STL WPG UTA"),
    "Pacific": ("Western", "ANA CGY EDM LAK SEA SJS VAN VGK"),
}


def standings(games, year):
    membership = {club: dict(division=division, conference=conference)
                  for division, (conference, clubs) in DIVISIONS.items() for club in clubs.split()}
    membership["ARI"] = dict(division="Pacific" if year < 2022 else "Central", conference="Western")
    counts = Counter(c for g in games for c in (g["home"], g["away"]))
    if len(counts) != (30 if year == 2017 else 31 if year < 2022 else 32) or set(counts.values()) != {82}:
        raise ValueError(f"{year} does not have a full standard season")
    table = nhl.empty_table({name: membership[name] for name in counts})
    for game in games:
        nhl.apply_game(table, game)
    if year < 2020:
        # Until 2019–20, ROW came first, followed by H2H and goal differential.
        # Zero fields introduced later so they can't break a historical tie.
        for row in table.values():
            row["rw"] = row["wins"] = 0
    return table, nhl.rank_teams(sorted(table), table, games)


def cup_forecast(history, year):
    """Integrate the bracket exactly, with the production best-of-seven function."""
    if year in (2020, 2021):
        raise ValueError("Nonstandard playoff format")
    season = (year - 1) * 10000 + year
    through = [g for g in history if g["season"] <= season]
    games = [g for g in through if g["season"] == season]
    if len({g["id"] for g in through}) != len(through) or any(g["id"] // 10000 % 100 != 2 for g in through):
        raise ValueError("Expected unique regular-season games")
    table, rank = standings(games, year)
    ratings, _ = nhl.sequential_elo(through)

    def advance(left, right, host_order):
        totals = defaultdict(float)
        for a, pa in left.items():
            for b, pb in right.items():
                host = min((a, b), key=host_order)
                p = nhl.series_win_probability(a, b, ratings, rank, host)
                totals[a] += pa * pb * p
                totals[b] += pa * pb * (1 - p)
        if not math.isclose(sum(totals.values()), 1.0, abs_tol=1e-10):
            raise ValueError("Lost probability mass")
        return totals

    brackets, finalists = {}, []
    for conference in ("Eastern", "Western"):
        pairs = nhl.seed_conference(conference, table, rank)
        brackets[conference] = pairs
        division_winners = []
        for offset in (0, 2):
            (a, d), (b, c) = pairs[offset:offset+2]
            seed = [a, b, c, d].index
            r1 = advance({a: 1}, {d: 1}, seed)
            r2 = advance({b: 1}, {c: 1}, seed)
            division_winners.append(advance(r1, r2, seed))
        finalists.append(advance(*division_winners, rank.index))
    odds = advance(*finalists, rank.index)
    if len(odds) != 16:
        raise ValueError("Expected sixteen playoff qualifiers")
    ordered = dict(sorted(odds.items(), key=lambda x: -x[1]))
    return {"cupYear": year, "lastInput": max(g["date"] for g in games), "seasonGames": len(games),
            "bracket": brackets, "favorite": next(iter(ordered)), "probabilities": ordered}


def team_steps(games):
    """Same games, ordered by explanatory step, with each rating path replayed."""
    variants = {}
    for name, settings in [
        ("teamOnly", dict(home_advantage=0, season_regression=0)),
        ("plusHome", dict(season_regression=0)),
        ("plusRegression", {}),
    ]:
        with patch.dict(nhl.PARAMS, settings):
            _, rows = nhl.sequential_elo(games)
        if any(r["inputsThrough"] and r["inputsThrough"] >= r["date"] for r in rows):
            raise ValueError("Information cutoff violation")
        variants[name] = rows
    result = {}
    for label, first, last in [("2025-26", 20252026, 20252026), ("2021-22 to 2025-26", 20212022, 20252026)]:
        split = {name: [r for r in rows if first <= r["season"] <= last] for name, rows in variants.items()}
        reference = split["plusRegression"]
        result[label] = {"homeRate": nhl.metrics(reference, "home_baseline"),
                         **{name: nhl.metrics(rows) for name, rows in split.items()}}
    return result


def report(history):
    scored = []
    for year in sorted(CHAMPIONS):
        row = cup_forecast(history, year)
        winner = CHAMPIONS[year]
        row.update(actual=winner, championRank=list(row["probabilities"]).index(winner) + 1,
                   championProbability=row["probabilities"][winner], hit=row["favorite"] == winner)
        scored.append(row)
    n = len(scored)
    hits = sum(r["hit"] for r in scored)
    return {"model": nhl.MODEL_VERSION, "parameters": dict(nhl.PARAMS),
            "method": "Retrospective fixed Elo at regular-season close, all bracket paths integrated. No tuning. First year starts level. Historical neutral sites incomplete.",
            "excluded": {"2020": "Expanded field and qualification round", "2021": "Temporary divisions and reseeding"},
            "championSource": CHAMPION_SOURCE, "years": scored, "hits": hits, "contests": n,
            "accuracy": hits/n, "uniformPerYear": 1/16, "uniformExpectedHits": n/16,
            "uniformNoHitsProbability": (15/16)**n, "uniformAtLeastObserved":
                sum(math.comb(n, i) * (1/16)**i * (15/16)**(n-i) for i in range(hits, n+1)),
            "meanChampionLogLoss": -sum(math.log(r["championProbability"]) for r in scored)/n,
            "uniformChampionLogLoss": math.log(16),
            "teamFeatureChecks": team_steps(history)}


if __name__ == "__main__":
    data = report(json.loads(nhl.SOURCE_PATH.read_text())["history"])
    (nhl.ROOT / "data/nhl-cup-replay.json").write_text(json.dumps(data, indent=2, allow_nan=False) + "\n")
    for row in data["years"]:
        print(row["cupYear"], row["favorite"], row["actual"], row["championRank"], row["bracket"])
    print({k:v for k,v in data.items() if k not in ("years","teamFeatureChecks")})
    for window, steps in data["teamFeatureChecks"].items():
        for name, v in steps.items():
            print(window, name, v["games"], v["accuracy"], v["log_loss"], v["brier"])
