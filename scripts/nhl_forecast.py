#!/usr/bin/env python3
"""Reproducible NHL team-Elo benchmark and schedule-based season forecast.

The archived player model is a separate experiment. This module never invents
player ratings or relabels those historical estimates as current roster data.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import subprocess
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from zoneinfo import ZoneInfo
from itertools import groupby
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
SOURCE_PATH = ROOT / "data" / "nhl-source-snapshot.json"
CACHE_DIR = Path(os.environ.get("NHL_HTTP_CACHE_DIR", str(ROOT.parent / "nhl_http_cache")))
FETCHED_RESOURCES: dict[str, str] = {}
SEED = 20261130
MODEL_VERSION = "nhl-team-elo-v1"
# Frozen benchmark parameters, inherited K/home values. No tuning on test data.
PARAMS = {"initial_rating": 1000.0, "k": 18.0, "home_advantage": 32.0,
          "season_regression": 0.20, "elo_scale": 400.0}
TEAM_IDS = {1: "NJD", 2: "NYI", 3: "NYR", 4: "PHI", 5: "PIT", 6: "BOS",
            7: "BUF", 8: "MTL", 9: "OTT", 10: "TOR", 12: "CAR", 13: "FLA",
            14: "TBL", 15: "WSH", 16: "CHI", 17: "DET", 18: "NSH", 19: "STL",
            20: "CGY", 21: "COL", 22: "EDM", 23: "VAN", 24: "ANA", 25: "DAL",
            26: "LAK", 28: "SJS", 29: "CBJ", 30: "MIN", 52: "WPG", 53: "ARI",
            54: "VGK", 55: "SEA", 59: "UTA"}


def fetch_json(url: str) -> dict[str, Any]:
    """Bounded HTTP reads; curl is used because this host blocks urllib's TLS client."""
    cache = CACHE_DIR / (hashlib.sha256(url.encode()).hexdigest() + ".json")
    if cache.exists():
        saved = json.loads(cache.read_text())
        age = (datetime.now(timezone.utc) - datetime.fromisoformat(saved["fetchedAt"])).total_seconds()
        if 0 <= age < 900:
            FETCHED_RESOURCES[url] = saved["fetchedAt"]
            return saved["payload"]
    response = subprocess.run(
        ["curl", "--fail", "--location", "--silent", "--show-error", "--max-time", "45",
         "--retry", "2", "--retry-delay", "1", "--user-agent", "Mozilla/5.0", url],
        check=True, capture_output=True, text=True,
    )
    payload = json.loads(response.stdout)
    fetched_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps({"fetchedAt": fetched_at, "payload": payload}, separators=(",", ":")))
    FETCHED_RESOURCES[url] = fetched_at
    return payload


def normalize_schedule_game(game: dict[str, Any]) -> dict[str, Any]:
    completed = game.get("gameState") in {"OFF", "FINAL"}
    return {"id": game["id"], "date": game["gameDate"], "season": game["season"],
            "startTimeUTC": game["startTimeUTC"], "home": game["homeTeam"]["abbrev"],
            "away": game["awayTeam"]["abbrev"], "completed": completed,
            "state": game.get("gameState"), "neutral": bool(game.get("neutralSite")),
            "homeScore": game["homeTeam"].get("score") if completed else None,
            "awayScore": game["awayTeam"].get("score") if completed else None,
            "outcome": game.get("gameOutcome", {}).get("lastPeriodType") if completed else None}


def download_source(path: Path, first_season: int = 2016) -> dict[str, Any]:
    standings_url = "https://api-web.nhle.com/v1/standings/now"
    standings_payload = fetch_json(standings_url)
    standings = standings_payload["standings"]
    if len(standings) != 32:
        raise ValueError("Expected the official 32-team NHL standings")
    season = int(standings[0]["seasonId"])
    current_year = season // 10000
    team_url = "https://api.nhle.com/stats/rest/en/team?limit=-1"
    team_metadata = fetch_json(team_url)["data"]
    team_ids = {row["id"]: row.get("triCode") or TEAM_IDS.get(row["id"]) for row in team_metadata}
    teams = {row["teamAbbrev"]["default"]: {
        "abbrev": row["teamAbbrev"]["default"], "name": row["teamName"]["default"],
        "conference": row["conferenceName"], "division": row["divisionName"],
        "gp": row["gamesPlayed"], "points": row["points"], "wins": row["wins"],
        "rw": row["regulationWins"], "row": row["regulationPlusOtWins"],
        "gf": row["goalFor"], "ga": row["goalAgainst"],
        "date": row["date"],
    } for row in standings}
    urls = [standings_url, team_url]
    current_games: dict[int, dict[str, Any]] = {}
    club_copies = defaultdict(set)
    def club_schedule(abbrev: str) -> tuple[str, dict[str, Any]]:
        url = f"https://api-web.nhle.com/v1/club-schedule-season/{abbrev}/{season}"
        return url, fetch_json(url)
    with ThreadPoolExecutor(max_workers=4) as pool:
        for url, payload in pool.map(club_schedule, sorted(teams)):
            urls.append(url)
            for game in payload["games"]:
                if game.get("gameType") == 2:
                    normalized = normalize_schedule_game(game)
                    club_copies[game["id"]].add(url.split("/")[-2])
                    existing = current_games.get(game["id"])
                    if existing and existing != normalized:
                        raise ValueError(f"Conflicting club schedule copies for game {game['id']}")
                    current_games[game["id"]] = normalized
    for identifier, g in current_games.items():
        if club_copies[identifier] != {g["home"], g["away"]}:
            raise ValueError(f"Missing or unrelated club copy for game {identifier}")
    def history(year: int) -> tuple[str, list[dict[str, Any]]]:
        season_id = year * 10000 + year + 1
        url = ("https://api.nhle.com/stats/rest/en/game?limit=-1&cayenneExp="
               f"season={season_id}%20and%20gameType=2")
        payload = fetch_json(url)
        if len(payload["data"]) != payload["total"]:
            raise ValueError(f"Incomplete history response for season {season_id}")
        result = []
        for game in payload["data"]:
            if game.get("gameStateId") != 7:
                continue
            home, away = team_ids[game["homeTeamId"]], team_ids[game["visitingTeamId"]]
            if not home or not away:
                raise ValueError(f"Unresolved official team identifier in game {game['id']}")
            period = game["period"]
            result.append({"id": game["id"], "date": game["gameDate"], "season": season_id,
                           "home": home, "away": away, "completed": True,
                           "homeScore": game["homeScore"], "awayScore": game["visitingScore"],
                           "outcome": "SO" if period == 5 else "OT" if period == 4 else "REG"})
        return url, result
    past = []
    with ThreadPoolExecutor(max_workers=4) as pool:
        for url, games in pool.map(history, range(first_season, current_year)):
            urls.append(url)
            past.extend(games)
    source = {"historyStartYear": first_season, "fetchedAt": min(FETCHED_RESOURCES[url] for url in urls),
              "assembledAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
              "standingsDate": max(team["date"] for team in teams.values()), "season": season,
              "teams": teams, "schedule": sorted(current_games.values(), key=lambda g: (g["date"], g["id"])),
              "history": sorted(past, key=lambda g: (g["date"], g["id"])), "urls": urls,
              "resourceFetchedAt": {url: FETCHED_RESOURCES[url] for url in urls}}
    validate_source(source)
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        old = json.loads(path.read_text())
        if old["season"] > season or (old["season"] == season and
                any(g["completed"] and not current_games.get(g["id"], {}).get("completed")
                    for g in old["schedule"])):
            raise ValueError("Refusing to overwrite completed games with an older snapshot")
    snapshot = path.with_name(path.name + ".tmp")
    snapshot.write_text(json.dumps(source, separators=(",", ":")), encoding="utf-8")
    snapshot.replace(path)
    return source


def apply_game(table: dict[str, dict[str, Any]], game: dict[str, Any]) -> None:
    home, away = table[game["home"]], table[game["away"]]
    hs, aws = int(game["homeScore"]), int(game["awayScore"])
    if hs == aws:
        raise ValueError("A completed modern NHL game cannot finish tied")
    winner, loser = (home, away) if hs > aws else (away, home)
    winner["wins"] += 1
    winner["points"] += 2
    if game["outcome"] == "REG":
        winner["rw"] += 1
        winner["row"] += 1
    else:
        loser["points"] += 1
        if game["outcome"] == "OT":
            winner["row"] += 1
    home["gp"] += 1
    away["gp"] += 1
    home["gf"] += hs
    home["ga"] += aws
    away["gf"] += aws
    away["ga"] += hs


def empty_table(teams: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
    return {key: {**team, **dict.fromkeys(("gp", "points", "wins", "rw", "row", "gf", "ga"), 0)}
            for key, team in teams.items()}


def validate_source(source: dict[str, Any]) -> None:
    games = source["history"] + source["schedule"]
    if len({game["id"] for game in games}) != len(games):
        raise ValueError("Duplicate official game IDs")
    teams = source["teams"]
    season = source["season"]
    if len(teams) != 32 or {t["date"] for t in teams.values()} != {source["standingsDate"]}:
        raise ValueError("Expected a consistent dated snapshot for all 32 teams")
    if not source["history"] or not source["schedule"]:
        raise ValueError("Missing regular-season history or schedule")
    if any(g["id"] // 1000000 != g["season"] // 10000 or g["id"] // 10000 % 100 != 2 for g in games):
        raise ValueError("Every game ID must match the indicated regular season")
    if any(g["season"] >= season or not g["completed"] for g in source["history"]):
        raise ValueError("History must contain only completed earlier seasons")
    if max(g["date"] for g in source["history"]) >= min(g["date"] for g in source["schedule"]):
        raise ValueError("History overlaps the current season")
    history_counts = Counter(g["season"] for g in source["history"])
    if min(history_counts) // 10000 != source.get("historyStartYear", 2016):
        raise ValueError("Incomplete previous NHL seasons at start of history")
    history_slots = set()
    for g in games:
        year, following = divmod(g["season"], 10000)
        day = date.fromisoformat(g["date"])
        if following != year + 1 or not date(year, 7, 1) <= day < date(following, 7, 1):
            raise ValueError("Game date falls outside its NHL season")
        if g["home"] == g["away"]:
            raise ValueError("An NHL team cannot play itself")
        for club in (g["home"], g["away"]):
            invalid = (club not in teams or (club == "VGK" and year < 2017)
                       or (club == "SEA" and year < 2021) or (club == "UTA" and year < 2024))
            if invalid and not (club == "ARI" and year < 2024):
                raise ValueError("Unknown NHL team in source")
            slot = (day, club)
            if slot in history_slots:
                raise ValueError("Duplicate team on same schedule date")
            history_slots.add(slot)
    for year in range(min(history_counts) // 10000, season // 10000):
        season_id = year * 10000 + year + 1
        expected = {2016: 1230, 2017: 1271, 2018: 1271, 2019: 1082, 2020: 868}.get(
            year, 1312 if year < 2026 else 1344)
        if history_counts[season_id] != expected:
            raise ValueError(f"Incomplete previous NHL season {season_id}")
    assembled_at = datetime.fromisoformat(source["assembledAt"].replace("Z", "+00:00"))
    if assembled_at.tzinfo is None or assembled_at > datetime.now(timezone.utc):
        raise ValueError("Invalid source assembly timestamp")
    fetched_at = datetime.fromisoformat(source["fetchedAt"].replace("Z", "+00:00"))
    if fetched_at.tzinfo is None or fetched_at > assembled_at:
        raise ValueError("Source fetch timestamp must not follow assembly")
    eastern = ZoneInfo("America/New_York")
    for g in source["schedule"]:
        start = datetime.fromisoformat(g["startTimeUTC"].replace("Z", "+00:00"))
        if start.tzinfo is None or (g["completed"] and start >= assembled_at):
            raise ValueError("A completed game must start before the source is assembled")
        if start.astimezone(eastern).date().isoformat() != g["date"]:
            raise ValueError("Scheduled NHL start and Eastern game date differ")
        if g["completed"] != (g["state"] in {"OFF", "FINAL"}):
            raise ValueError("Game state and completion flag disagree")
        if g["season"] != season:
            raise ValueError("Invalid season on current schedule")
        if not g["completed"] and (g["date"] < source["standingsDate"] or any(
                g.get(field) is not None for field in ("homeScore", "awayScore", "outcome"))):
            raise ValueError("Unplayed game predates standings or contains a result")
    for g in games:
        if not g["completed"]:
            continue
        hs, aws = g["homeScore"], g["awayScore"]
        if (not all(type(v) is int and v >= 0 for v in (hs, aws)) or hs == aws or
                g["outcome"] not in {"REG", "OT", "SO"} or
                (g["outcome"] != "REG" and abs(hs - aws) != 1)):
            raise ValueError(f"Invalid final score or period for game {g['id']}")
    counts = Counter(team for game in source["schedule"] for team in (game["home"], game["away"]))
    if set(counts) != set(teams) or len(set(counts.values())) != 1:
        raise ValueError("Incomplete or unbalanced official regular-season schedule")
    if set(counts.values()) != ({84} if season >= 20262027 else {82}):
        raise ValueError("Unexpected games per team for this season")
    # Reconcile every standings field used for qualification, not just points.
    observed = empty_table(teams)
    for game in source["schedule"]:
        if game["completed"]:
            if game["date"] > source["standingsDate"]:
                raise ValueError("A completed game is newer than the standings snapshot")
            if game["outcome"] not in {"REG", "OT", "SO"}:
                raise ValueError(f"Missing game outcome type for {game['id']}")
            apply_game(observed, game)
    differences = []
    for key in teams:
        for field in ("gp", "points", "wins", "rw", "row", "gf", "ga"):
            if observed[key][field] != teams[key][field]:
                differences.append(f"{key}.{field}: schedule={observed[key][field]}, standings={teams[key][field]}")
    if differences:
        raise ValueError("Standings/schedule mismatch: " + "; ".join(differences[:12]))


def probability(home_rating: float, away_rating: float, neutral: bool = False) -> float:
    advantage = 0 if neutral else PARAMS["home_advantage"]
    return 1 / (1 + 10 ** ((away_rating - home_rating - advantage) / PARAMS["elo_scale"]))


def sequential_elo(games: list[dict[str, Any]]) -> tuple[dict[str, float], list[dict[str, Any]]]:
    ratings: dict[str, float] = defaultdict(lambda: PARAMS["initial_rating"])
    last_season: int | None = None
    rows = []
    seen_home_wins, seen_games = 0, 0
    last_completed_date = None
    for game_date, same_date in groupby(sorted(games, key=lambda g: (g["date"], g["id"])), key=lambda g: g["date"]):
        batch = list(same_date)
        season = batch[0]["season"]
        if season != last_season and last_season is not None:
            for team in ratings:
                ratings[team] = PARAMS["initial_rating"] + (ratings[team] - PARAMS["initial_rating"]) * (1 - PARAMS["season_regression"])
        last_season = season
        pending = []
        # No game on this date may influence another prediction on this date.
        for game in batch:
            if not game["completed"]:
                raise ValueError("Unfinished game passed to historical rating update")
            home, away = game["home"], game["away"]
            p = probability(ratings[home], ratings[away], game.get("neutral", False))
            y = int(game["homeScore"] > game["awayScore"])
            baseline = (seen_home_wins + 1) / (seen_games + 2)
            rows.append({"id": game["id"], "date": game_date, "season": season,
                         "home": home, "away": away, "home_probability": round(p, 9),
                         "home_result": y, "home_baseline": round(baseline, 9),
                         "home_rating_before": round(ratings[home], 5),
                         "away_rating_before": round(ratings[away], 5),
                         "inputsThrough": last_completed_date})
            pending.append((home, away, PARAMS["k"] * (y - p), y))
        for home, away, delta, y in pending:
            ratings[home] += delta
            ratings[away] -= delta
            seen_home_wins += y
            seen_games += 1
        last_completed_date = game_date
    return dict(ratings), rows


def wilson(correct: int, n: int) -> tuple[float, float]:
    if not n:
        return 0.0, 1.0
    z = 1.959963984540054
    p = correct / n
    denominator = 1 + z * z / n
    center = (p + z * z / (2 * n)) / denominator
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denominator
    return center - half, center + half


def metrics(rows: list[dict[str, Any]], key: str = "home_probability") -> dict[str, Any]:
    if not rows:
        raise ValueError("Empty evaluation partition")
    p = np.array([row[key] for row in rows])
    y = np.array([row["home_result"] for row in rows])
    if not np.isfinite(p).all() or not ((p > 0) & (p < 1)).all():
        raise ValueError("Nonfinite or invalid probability")
    correct = int(((p >= .5) == y).sum())
    low, high = wilson(correct, len(rows))
    return {"games": len(rows), "correct": correct, "accuracy": correct / len(rows),
            "accuracy_ci_low": low, "accuracy_ci_high": high,
            "log_loss": float(-(y * np.log(p) + (1 - y) * np.log(1 - p)).mean()),
            "brier": float(((p - y) ** 2).mean()),
            "first_date": rows[0]["date"], "last_date": rows[-1]["date"]}


def calibration(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    buckets = []
    for left in range(0, 100, 10):
        selected = [r for r in rows if left / 100 <= r["home_probability"] < (left + 10) / 100]
        if not selected:
            continue
        hits = sum(r["home_result"] for r in selected)
        low, high = wilson(hits, len(selected))
        buckets.append({"bucket": f"{left}–{left + 10}%", "games": len(selected),
                        "averageProbability": sum(r["home_probability"] for r in selected) / len(selected),
                        "hitRate": hits / len(selected), "ciLow": low, "ciHigh": high})
    return buckets


def head_to_head(names: list[str], games: list[dict[str, Any]]) -> dict[str, float]:
    """NHL odd-game removal and multi-team points percentage tie-breaker."""
    included = []
    for i, a in enumerate(names):
        for b in names[i + 1:]:
            pair_games = sorted((g for g in games if {g["home"], g["away"]} == {a, b}), key=lambda g: (g["date"], g["id"]))
            home_counts = Counter(g["home"] for g in pair_games)
            if home_counts[a] != home_counts[b]:
                extra_home = a if home_counts[a] > home_counts[b] else b
                for pos, game in enumerate(pair_games):
                    if game["home"] == extra_home:
                        pair_games.pop(pos)
                        break
            included.extend(pair_games)
    points = Counter()
    possible = Counter()
    for g in included:
        winner = g["home"] if g["homeScore"] > g["awayScore"] else g["away"]
        loser = g["away"] if winner == g["home"] else g["home"]
        points[winner] += 2
        points[loser] += int(g["outcome"] != "REG")
        possible[winner] += 2
        possible[loser] += 2
    return {name: points[name] / possible[name] if possible[name] else 0 for name in names}


def rank_teams(names: list[str], table: dict[str, dict[str, Any]], games: list[dict[str, Any]]) -> list[str]:
    key = lambda name: (table[name]["points"], -table[name]["gp"], table[name]["rw"], table[name]["row"], table[name]["wins"])
    result = []
    for _, tied in groupby(sorted(names, key=key, reverse=True), key=key):
        group = list(tied)
        h2h = head_to_head(group, games) if len(group) > 1 else {}
        # Name is a documented deterministic fallback only after every official key.
        group.sort(key=lambda name: (-h2h.get(name, 0), -(table[name]["gf"] - table[name]["ga"]), -table[name]["gf"], name))
        result.extend(group)
    return result


def seed_conference(conference: str, table: dict[str, dict[str, Any]], ranking: list[str]) -> list[tuple[str, str]]:
    qualified = set()
    top = {}
    divisions = sorted({t["division"] for t in table.values() if t["conference"] == conference})
    for division in divisions:
        top[division] = [name for name in ranking if table[name]["division"] == division][:3]
        qualified.update(top[division])
    wildcards = [name for name in ranking if table[name]["conference"] == conference and name not in qualified][:2]
    winners = sorted((top[d][0] for d in divisions), key=ranking.index)
    if len(wildcards) != 2 or len(winners) != 2:
        raise ValueError("NHL conference qualification requires two divisions and two wildcards")
    a, b = winners
    return [(a, wildcards[1]), tuple(top[table[a]["division"]][1:3]),
            (b, wildcards[0]), tuple(top[table[b]["division"]][1:3])]


def series_win_probability(a: str, b: str, ratings: dict[str, float], ranking: list[str], home_team: str | None = None) -> float:
    """Exact best-of-seven probability with 2-2-1-1-1 home-ice allocation."""
    host = home_team or (a if ranking.index(a) < ranking.index(b) else b)
    if host not in (a, b):
        raise ValueError("Series home-ice club must be a series participant")
    states = {(0, 0): 1.0}
    won = 0.0
    for game in range(7):
        a_home = (host == a) == (game in (0, 1, 4, 6))
        p = probability(ratings[a], ratings[b]) if a_home else 1 - probability(ratings[b], ratings[a])
        following = defaultdict(float)
        for (wa, wb), mass in states.items():
            if wa + 1 == 4:
                won += mass * p
            else:
                following[wa + 1, wb] += mass * p
            if wb + 1 < 4:
                following[wa, wb + 1] += mass * (1 - p)
        states = following
    return won


def outcome_pools(source: dict[str, Any]) -> list[list[list[Any]]]:
    """Pair finish and score, using only pregame Elo and previous-season results."""
    previous = source["season"] - 10001
    training = [g for g in source["history"] if g["season"] == previous]
    if not training:
        raise ValueError("Prior complete season required for outcome sampling")
    _, rows = sequential_elo([g for g in source["history"] if g["season"] <= previous])
    forecasts = {r["id"]: r["home_probability"] for r in rows if r["season"] == previous}
    pools = [[], [], []]
    for g in training:
        home, away = g["homeScore"], g["awayScore"]
        p = forecasts[g["id"]]
        chance = p if home > away else 1 - p
        pools[0 if chance < .45 else 1 if chance < .55 else 2].append(
            [max(home, away), min(home, away), g["outcome"]])
    # Small synthetic fixtures may have empty buckets. Never use the current season.
    return [pool or sum(pools, []) for pool in pools]


def regular_seasons(current, ratings, remaining, pools, runs, rng):
    """Advance all paths in parallel, using the same dated updates as the replay.

    Keep per-game scores for the head-to-head rule, but build the game dicts
    only for paths with a full tie through five standings criteria.
    """
    keys = ("gp", "points", "wins", "rw", "row", "gf", "ga")
    standings = {name: {k: np.full(runs, current[name][k], dtype=np.int32) for k in keys}
                 for name in current}
    elo = {name: np.full(runs, ratings[name], dtype=float) for name in current}
    finish = {"REG": 0, "OT": 1, "SO": 2}
    scores = np.array([(w, l, finish[o]) for pool in pools for w, l, o in pool], dtype=np.int16)
    sizes = np.array([len(pool) for pool in pools])
    offsets = sizes.cumsum() - sizes
    outcomes = []
    for _, day in groupby(remaining, key=lambda g: g["date"]):
        updates = []
        for g in day:
            h, a = g["home"], g["away"]
            p = probability(elo[h], elo[a], g.get("neutral", False))
            win = rng.random(runs) < p
            chance = np.where(win, p, 1 - p)
            bucket = np.searchsorted([.45, .55], chance, side="right")
            sample = scores[offsets[bucket] + (rng.random(runs) * sizes[bucket]).astype(int)]
            high, low, end = sample.T
            hs, aws = np.where(win, high, low), np.where(win, low, high)
            outcomes.append((g, hs, aws, end))
            for team, won, gf, ga in ((h, win, hs, aws), (a, ~win, aws, hs)):
                t = standings[team]
                t["gp"] += 1
                t["points"] += np.where(won, 2, end != 0)
                t["wins"] += won
                t["rw"] += won & (end == 0)
                t["row"] += won & (end != 2)
                t["gf"] += gf
                t["ga"] += ga
            updates.append((h, a, PARAMS["k"] * (win - p)))
        for h, a, delta in updates:
            elo[h] += delta
            elo[a] -= delta
    for i in range(runs):
        table = {name: {**current[name], **{k: int(values[i]) for k, values in row.items()}}
                 for name, row in standings.items()}
        ties = Counter(tuple(t[k] for k in keys[:5]) for t in table.values())
        tied = {name for name, t in table.items() if ties[tuple(t[k] for k in keys[:5])] > 1}
        games = [{**g, "homeScore": int(hs[i]), "awayScore": int(aws[i]),
                  "outcome": ("REG", "OT", "SO")[end[i]]}
                 for g, hs, aws, end in outcomes if g["home"] in tied and g["away"] in tied] if tied else []
        yield table, {n: float(e[i]) for n, e in elo.items()}, games


def simulate(source: dict[str, Any], ratings: dict[str, float], runs: int = 10000, seed: int = SEED,
             *, pools=None) -> dict[str, Any]:
    """Simulate only unplayed games from reconciled standings; never mutate inputs."""
    if type(runs) is not int or runs < 1:
        raise ValueError("Simulation count must be a positive integer")
    current = source["teams"]
    completed = [g for g in source["schedule"] if g["completed"]]
    remaining = sorted((g for g in source["schedule"] if not g["completed"]),
                       key=lambda g: (g["date"], g["id"]))
    names = sorted(current)
    if any(not math.isfinite(ratings[n]) for n in names):
        raise ValueError("Missing or nonfinite team rating")
    rng = np.random.default_rng(seed)
    previous = source["season"] - 10001
    training = [g for g in source["history"] if g["season"] == previous]
    pools = pools or outcome_pools(source)
    totals = {name: Counter() for name in names}
    representative = []
    paths = regular_seasons(current, ratings, remaining, pools, runs, rng)
    for run, (table, playoff_ratings, tied_games) in enumerate(paths):
        ranking = rank_teams(names, table, completed + tied_games if tied_games else completed)
        totals[ranking[0]]["regular"] += 1
        if run == 0:
            representative = [{"teamA": a, "teamB": b, "conference": conference}
                              for conference in ("Eastern", "Western") for a, b in seed_conference(conference, table, ranking)]
        def winner(a: str, b: str, host: str | None = None) -> str:
            p = series_win_probability(a, b, playoff_ratings, ranking, host)
            return a if rng.random() < p else b
        finalists = []
        for conference in ("Eastern", "Western"):
            pairs = seed_conference(conference, table, ranking)
            for pair in pairs:
                for name in pair:
                    totals[name]["playoff"] += 1
            # The first two rounds use bracket seeding; a wildcard is seeded
            # fourth in its bracket even if it outpointed that division's clubs.
            first = [winner(a, b, a) for a, b in pairs]
            for name in first:
                totals[name]["roundTwo"] += 1
            bracket_seed = {club: seed for offset in (0, 2)
                            for club, seed in ((pairs[offset][0], 1), (pairs[offset][1], 4),
                                               (pairs[offset + 1][0], 2), (pairs[offset + 1][1], 3))}
            second = [winner(first[offset], first[offset + 1],
                             min((first[offset], first[offset + 1]), key=bracket_seed.__getitem__))
                      for offset in (0, 2)]
            for name in second:
                totals[name]["conferenceFinal"] += 1
            final = winner(second[0], second[1])
            totals[final]["cupFinal"] += 1
            finalists.append(final)
        totals[winner(*finalists)]["champion"] += 1
        for name in names:
            totals[name]["points"] += table[name]["points"]
            totals[name]["wins"] += table[name]["wins"]
    rows = [{"name": current[n]["name"], "abbrev": n, "elo": ratings[n],
             "currentPoints": current[n]["points"], "gamesPlayed": current[n]["gp"],
             "averagePoints": totals[n]["points"] / runs, "averageWins": totals[n]["wins"] / runs,
             "regularSeasonWinProbability": totals[n]["regular"] / runs,
             "playoffProbability": totals[n]["playoff"] / runs,
             "playoffWinProbability": totals[n]["champion"] / runs,
             "roundTwoProbability": totals[n]["roundTwo"] / runs,
             "conferenceFinalProbability": totals[n]["conferenceFinal"] / runs,
             "cupFinalProbability": totals[n]["cupFinal"] / runs} for n in names]
    regular = max(rows, key=lambda r: r["regularSeasonWinProbability"])
    champion = max(rows, key=lambda r: r["playoffWinProbability"])
    expected = {"regular": 1, "playoff": 16, "roundTwo": 8, "conferenceFinal": 4, "cupFinal": 2, "champion": 1}
    for key, count in expected.items():
        if sum(t[key] for t in totals.values()) != count * runs:
            raise ValueError(f"Simulation did not conserve round totals: {key}")
    return {"runs": runs, "seed": seed, "games": len(remaining), "completedGames": len(completed),
            "gamesPerTeam": len(source["schedule"]) * 2 // 32, "playoffTeams": 16, "bestOf": 7,
            "regularSeasonWinner": regular["name"], "regularSeasonWinnerProbability": regular["regularSeasonWinProbability"],
            "playoffWinner": champion["name"], "playoffWinnerProbability": champion["playoffWinProbability"],
            "teams": sorted(rows, key=lambda r: -r["averagePoints"]), "firstRunBracket": representative,
            "overtimeRate": sum(g["outcome"] != "REG" for g in training) / len(training),
            "shootoutRate": sum(g["outcome"] == "SO" for g in training) / len(training),
            "outcomeTrainingSeason": previous, "version": "rolling-elo-v2",
            "pooledWinnerProbabilityCuts": [.45, .55], "poolSizes": list(map(len, pools)),
            "assumptions": ["Current official standings plus unplayed official regular-season schedule.",
                "Each path updates team Elo after each simulated regular-season date. Ratings then freeze for the bracket. No automatic injury or goalie adjustment.",
                "Sample paired scores and REG/OT/SO from the prior season by the simulated winner’s pregame probability (below 45%, 45 to below 55%, 55% or more). Sampled scores serve standings only.",
                "Top three per division plus two wildcards per conference; fixed division bracket; four best-of-seven rounds.",
                "Home ice follows bracket seeding in the first two rounds, then regular-season ranking in the conference finals and Cup Final; series order is 2-2-1-1-1. Reusing regular-season home advantage is an explicit approximation.",
                "Ties use GP, RW, ROW, wins, head-to-head with odd-game removal, goal difference and goals for; exact unresolved ties use team abbreviation.",
                "Monte Carlo uncertainty and model uncertainty are separate; no betting profitability claim."]}


def build(source: dict[str, Any], runs: int = 10000) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    validate_source(source)
    history = source["history"] + [g for g in source["schedule"] if g["completed"]]
    ratings, predictions = sequential_elo(history)
    current_season = source["season"]
    holdout_season = current_season - 10001
    holdout = [r for r in predictions if r["season"] == holdout_season]
    current_rows = [r for r in predictions if r["season"] == current_season]
    evaluation = {"protocol": "Fixed-parameter chronological benchmark. Predict every game using prior dates only, then update ratings after the entire date. No parameter search or selection used these results.",
                  "primaryLabel": f"{holdout_season // 10000}–{holdout_season % 100} complete-season check",
                  "holdout": metrics(holdout), "homeBaseline": metrics(holdout, "home_baseline"),
                  "currentSeason": metrics(current_rows), "currentHomeBaseline": metrics(current_rows, "home_baseline"),
                  "coinFlip": {"log_loss": math.log(2), "brier": .25},
                  "calibration": calibration(holdout), "historical": metrics(predictions),
                  "seasonMetrics": [{"season": season, **metrics([r for r in predictions if r["season"] == season])}
                                    for season in sorted({r["season"] for r in predictions})]}
    evaluation["probabilityEdgeDemonstrated"] = (
        evaluation["holdout"]["log_loss"] < evaluation["homeBaseline"]["log_loss"]
        and evaluation["holdout"]["brier"] < evaluation["homeBaseline"]["brier"]
    )
    evaluation["performanceNote"] = (
        "The latest complete-season check improves both proper scoring rules over the historical home baseline; this retrospective comparison does not establish statistical significance or betting profitability."
        if evaluation["probabilityEdgeDemonstrated"] else
        "The latest complete-season check does not improve both log loss and Brier over the historical home baseline. Treat these forecasts as experimental model outputs with no demonstrated probability advantage."
    )
    pools = outcome_pools(source)
    simulation = simulate(source, ratings, runs, pools=pools)
    latest = max(g["date"] for g in history)
    teams = [{**t, "combined_elo": ratings[a], "league_elo": ratings[a], "date": latest,
              "roster_players": 0, "roster_matched": 0, "roster_source": "Team-results benchmark; player ratings not estimated"}
             for a, t in source["teams"].items()]
    upcoming = [{**g, "homeName": source["teams"][g["home"]]["name"],
                 "awayName": source["teams"][g["away"]]["name"],
                 "homeProbability": probability(ratings[g["home"]], ratings[g["away"]], g.get("neutral", False)),
                 "ratingInputsThrough": latest, "sourceFetchedAt": source["fetchedAt"], "modelVersion": MODEL_VERSION}
                for g in source["schedule"] if not g["completed"]]
    digest = hashlib.sha256(json.dumps(source, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    league = {"name": "National Hockey League", "country": "United States / Canada",
              "season": f"{current_season // 10000}–{current_season % 100:02}",
              "modelName": "Team Elo benchmark", "activeModel": MODEL_VERSION, "status": "current-benchmark",
              "scheduleBasis": f"Official standings through {source['standingsDate']}; {len(upcoming)} unplayed games",
              "sourceLastGame": latest, "sourceFetchedAt": source["fetchedAt"], "sourceSha256": digest,
              "coverage": {"games": len(history), "player_boxscore_share": 0, "player_boxscore_games": 0,
                           "first_date": history[0]["date"], "last_date": latest, "teams": 32},
              "metrics": {"combined": evaluation["holdout"], "league": evaluation["holdout"],
                          "recommended": "benchmark", "accuracy_delta_combined": 0, "log_loss_delta_combined": 0},
              "evaluation": evaluation, "parameters": PARAMS, "teams": teams, "players": [],
              "upcoming": upcoming, "outcomePools": pools, "simulations": {"combined": simulation, "league": simulation},
              "limitations": ["Independent team-results benchmark, separate from archived player/transfer Elo.",
                              "No current player quality, goalie confirmations, injury or betting-market inputs.",
                              "Historical neutral-site flags are unavailable in the season-summary endpoint. Scheduled neutral games receive no home adjustment.",
                              "Prequential historical results are a retrospective check, not a prospectively registered track record."]}
    return league, predictions


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=SOURCE_PATH)
    parser.add_argument("--refresh", action="store_true")
    parser.add_argument("--download-only", action="store_true")
    parser.add_argument("--runs", type=int, default=10000)
    args = parser.parse_args()
    source = download_source(args.source) if args.refresh or not args.source.exists() else json.loads(args.source.read_text())
    print(f"Validated NHL source: {len(source['history'])} past games, {len(source['schedule'])} current-season games, standings {source['standingsDate']}", flush=True)
    if not args.download_only:
        league, ledger = build(source, args.runs)
        (ROOT / "data" / "nhl-current.json").write_text(json.dumps(league, separators=(",", ":")))
        (ROOT / "data" / "nhl-backtest-predictions.json").write_text(json.dumps(ledger, separators=(",", ":")))
        print(json.dumps(league["evaluation"], indent=2))
