#!/usr/bin/env python3
"""Build two isolated products from the March player experiment.

1. Descriptive historical lineups: who actually appeared, valued BEFORE that
   game's result. These are never fed back into a pregame forecast.
2. An exploratory rerun: forecast from each club's previous known lineup, then
   update participants from that game's box score after all forecasts that day.

Usage: python3 scripts/nhl_roster_history.py path/to/initial_data.csv
Optional --lines lines.json --sources sources.json supply new projected lines.
By default preserve the last dated projected lines from the existing output.
Only regular-season games that match the official source are used.
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime
from functools import lru_cache
from itertools import groupby
from pathlib import Path
from zoneinfo import ZoneInfo

import nhl_forecast as nhl

DATA = nhl.ROOT / "data"
OUTPUT = DATA / "nhl-roster-history.json"
GROUPS = ("forward", "defense", "goalie")
SLOTS = {"forward": 12, "defense": 6, "goalie": 1}
STEPS = ("teamResult", "goals", "assists", "plusMinus", "iceTime", "saves")


@lru_cache(maxsize=None)
def identity(name, group, team=None):
    # Keep identically named players at different positions distinct, e.g. the
    # two Sebastian Ahos and the two Elias Petterssons. No fuzzy matches.
    # The Seattle/Pittsburgh veteran is distinct from the Dallas/Nashville
    # goalie of the same name. Resolve alternate spellings conservatively.
    if name.casefold() == "matt murray" and team in ("DAL","NSH"):
        name += " Dallas"
    name = {"Alex Kerfoot":"Alexander Kerfoot", "Jacob Middleton":"Jake Middleton",
            "Elias Nils Pettersson":"Elias N Pettersson"}.get(name,name)
    clean = unicodedata.normalize("NFKD", name.lower().replace("ø","o")).encode("ascii", "ignore").decode()
    return "".join(c for c in clean.lower() if c.isalnum()), group


# Explicitly reconciled spelling variants between game reports and the original
# archive. Keep position in the key, never fuzzy-join similar names.
REPORT_NAMES = {
    "MAKSIM TSYPLAKOV":"Maxim Tsyplakov", "THOMAS NOVAK":"Tommy Novak",
    "ZACHARY BOLDUC":"Zack Bolduc", "JOSEPH VELENO":"Joe Veleno",
    "FREDDY GAUDREAU":"Frederick Gaudreau", "DANIL ZHILKIN":"Danny Zhilkin",
    "MAX SHABANOV":"Maxim Shabanov", "ZACH ASTON-REESE":"Zachary Aston-Reese",
    "JOSH MAHURA":"Joshua Mahura", "MAX CROZIER":"Maxwell Crozier",
    "NICHOLAS PAUL":"Nick Paul", "THEODOR BLUEGER":"Teddy Blueger",
    "JOHN (JACK) ROSLOVIC":"Jack Roslovic", "JOHN-JASON PETERKA":"JJ Peterka",
    "WILLIAM BORGEN":"Will Borgen", "JAMIESON OLEKSIAK":"Jamie Oleksiak",
    "NICK ROBERTSON":"Nicholas Robertson", "JEFF VIEL":"Jeffrey Viel",
    "MATTHEW GRZELCYK":"Matt Grzelcyk", "JACOB MIDDLETON":"Jake Middleton",
    "ANTHONY-JOHN (AJ) GREER":"A.J. Greer", "LUCAS GLENDENING":"Luke Glendening",
    "SAMUEL BLAIS":"Sammy Blais", "NICHOLAS ABRUZZESE":"Nick Abruzzese",
    "ALEXANDER NYLANDER":"Alex Nylander", "CAMERON LUND":"Cam Lund",
}


def display_name(name, pos):
    if name.upper()=="ELIAS PETTERSSON" and pos=="defense":
        return "Elias N. Pettersson"
    return REPORT_NAMES.get(name.upper(), name.title() if name.isupper() else name)


def extension_games(source, through, supplement):
    """Expand the checked, compact post-archive NHL box scores."""
    order = sorted([g for g in source["history"]+source["schedule"] if g["completed"] and g["date"] > through],
                   key=lambda g: (g["date"],g["id"]))
    seen = set()
    for game in order:
        if str(game["id"]) not in supplement["games"]:
            break
        away, home = supplement["games"][str(game["id"])]
        seen.add(str(game["id"]))
        row = {}
        for side, side_stats in (("away",away), ("home",home)):
            team = []
            for idx, seconds, *stats in side_stats:
                name, role = supplement["index"][idx]
                group = {"D":"defense","F":"forward","G":"goalie"}[role]
                if role == "G":
                    shots, saves = stats
                    if not 0 <= saves <= shots:
                        raise ValueError(f"Invalid goalie row for {name}")
                    # Use reported saves and shots. An own goal can cause
                    # goals against to differ from shots minus saves.
                    goals, assists, pm = 0, 0, 0
                else:
                    shots, saves = None, None
                    goals, assists, pm = stats
                team.append(dict(player=display_name(name,group), position_group=group, seconds=seconds,
                                 goals=goals, assists=assists, plus_minus=pm, shots_against=shots,
                                 saves=saves, save_pctg=None))
            recorded = sum(p["goals"] for p in team)
            # Two goals by goalies, excluded by the player model.
            goalie_goal = (game["id"],side) in {(2026020010,"home"), (2026020459,"away")}
            score = game[side+"Score"]
            so = game["outcome"] == "SO" and score == max(game["homeScore"],game["awayScore"])
            if recorded + goalie_goal + so != score or len(team)<17 or not all(p["seconds"]>0 for p in team):
                raise ValueError(f"Bad report for {game['id']} {side}")
            row[side+"_player_stats"] = json.dumps(team)
        yield game, row
    before = {str(g["id"]) for g in source["history"]+source["schedule"] if g["date"]<=through}
    if set(supplement["games"]) - before - seen:
        raise ValueError("A gap or unknown game in the extension would skew later ratings")


def archive_games(filename, source):
    names = {club["name"]:code for code,club in source["teams"].items()}
    names.update({"Montreal Canadiens":"MTL", "Arizona Coyotes":"ARI", "Utah Hockey Club":"UTA"})
    official = {(g["date"], g["home"], g["away"]):g for g in source["history"]+source["schedule"]
                if g["completed"] and g["season"] >= 20162017}
    prev, seen = "", set()
    first = min(key[0] for key in official)
    with filename.open(encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            if row["date"] < first:
                continue
            key = row["date"], names.get(row["home_team"]), names.get(row["away_team"])
            if key not in official:
                continue  # exhibitions, postseason, etc.
            g = official[key]
            if (int(row["home_score"]), int(row["away_score"])) != (g["homeScore"], g["awayScore"]):
                raise ValueError(f"Score mismatch {key}")
            if g["id"] in seen or g["date"] < prev:
                raise ValueError(f"Duplicate or unsorted source {key}")
            seen.add(g["id"])
            prev = g["date"]
            yield g, row
    missing = [g["id"] for g in official.values() if g["date"] <= prev and g["id"] not in seen]
    if missing:
        raise ValueError(f"Missing official games {missing[:5]}")
    if not prev:
        raise ValueError("No matched archive entries")
    yield from extension_games(source, prev, json.loads((DATA/"nhl-roster-extension.json").read_text()))


def appearance(raw, team):
    players = []
    keys = set()
    for p in json.loads(raw):
        if p["seconds"] <= 0:
            continue
        group = p["position_group"]
        if p["player"] == "Chad Johnson" and not p.get("position"):
            group = "goalie"  # archived goalie misclassified as a forward
        key = identity(p["player"], group, team)
        if key in keys or group not in GROUPS:
            raise ValueError(f"Ambiguous player or role {key}")
        keys.add(key)
        players.append(dict(p, key=key, group=group))
    return players


def lineup(players):
    """Most-used goalie describes that past game. Select only AFTER prediction."""
    groups = {group:[p for p in players if p["group"] == group] for group in GROUPS}
    groups["goalie"] = sorted(groups["goalie"], key=lambda p: -p["seconds"])[:1]
    return {group:[p["key"] for p in pp] for group, pp in groups.items()}


def collective(unit, ratings, weights):
    def mean(keys):
        return sum(ratings.get(k, 1000) for k in keys)/len(keys) if keys else 1000
    return sum(weights[g] * mean(unit.get(g, [])) for g in GROUPS)


def impacts(players, params):
    """Incremental impact in each cumulative feature experiment, after the game."""
    result = {}
    for g in GROUPS:
        group = [p for p in players if p["group"] == g]
        if not group:
            continue
        n = len(group)
        raw = []
        if g == "goalie":
            for p in group:
                shots, saves = p["shots_against"], p["saves"]
                save_rate = saves/shots if shots and saves is not None else p["save_pctg"]
                value = ((shots or params["goalie_save_pct_multiplier"]) *
                         (save_rate - params["league_average_save_pct"])) if save_rate is not None else 0
                raw.append([0,0,0,0,value])
        else:
            mean = sum(p["seconds"] for p in group)/n
            sd = math.sqrt(sum((p["seconds"]-mean)**2 for p in group)/n)
            for p in group:
                raw.append([params[g+"_goal_weight"] * p["goals"],
                            params[g+"_assist_weight"] * p["assists"],
                            params[g+"_plus_minus_weight"] * max(-3, min(3, p["plus_minus"])),
                            params[g+"_toi_share_weight"] * (p["seconds"] - mean)/(sd or 1), 0])
        avg = [sum(col)/n if g != "goalie" or n > 1 else 0 for col in zip(*raw)]
        for p, values in zip(group, raw):
            total = 0
            vec = [0.0]
            for v, center in zip(values, avg):
                total += (v - center)
                vec.append(params[g+"_individual_k"] * math.tanh(total / params[g+"_scale"]))
            result[p["key"]] = vec
    return result


def replay(events, model):
    params = model["params"]
    weights = {g:params["w_"+g[0]] for g in GROUPS}
    ratings = [dict() for _ in STEPS]
    latest, labels, last_seen = {}, {}, {}
    history, scores = defaultdict(list), []
    prior, season, last_played, absent = None, None, {}, 0
    for date, group in groupby(events, key=lambda item: item[0]["date"]):
        batch = list(group)
        if season != batch[0][0]["season"]:
            season = batch[0][0]["season"]
            for values in ratings:
                for k in values:
                    values[k] = 1000 + (values[k]-1000) * (1-model["regressionRate"])
        predictions = {}
        # Deliberately avoid even parsing today's lineups, minutes or scores here.
        for g, _ in batch:
            h, a = g["home"], g["away"]
            preds = []
            for values in ratings:
                gap = collective(latest.get(a, {}), values, weights) - collective(latest.get(h, {}), values, weights)
                preds.append(1 / (1 + 10 ** (gap/400)))
            predictions[g["id"]] = preds
        touched = set()
        for g, row in batch:
            preds = predictions[g["id"]]
            y = int(g["homeScore"] > g["awayScore"])
            if season >= 20252026:
                scores.append({"date":date, "id":g["id"], "inputsThrough":prior,
                               "home_result":y, **dict(zip(STEPS,preds))})
            for key, opp, sign in (("home", "away", 1), ("away", "home", -1)):
                team = g[key]
                players = appearance(row[key+"_player_stats"], team)
                unit = lineup(players)
                if all(unit.values()):
                    history[team].append([date,round(collective(unit, ratings[-1], weights),1),len(players),g[opp]])
                    latest[team] = unit
                    last_played[team] = date
                else:
                    absent += 1
                deltas = impacts(players, params)
                for p in players:
                    k = p["key"]
                    if k in touched:
                        raise ValueError(f"Player appears twice on {date}: {k}")
                    touched.add(k)
                    labels[k] = p["player"]
                    last_seen[k] = date
                    team_k = params[p["group"]+"_team_k"]
                    for i, values in enumerate(ratings):
                        values[k] = values.get(k, 1000) + sign * team_k * (y - preds[i]) + deltas[k][i]
        prior = date
    return dict(history=history, scores=scores, weights=weights, latest=latest, labels=labels,
                lastSeen=last_seen, values=ratings[-1], missing=absent, lastPlayed=last_played)


def player(name, pos, state, team, slots=None):
    key = identity(display_name(name,pos), pos, team)
    rating = state["values"].get(key)
    # Do not assign a player to an old namesake who was inactive last season.
    if state["lastSeen"].get(key, "") < "2025-10":
        rating = None
    return {"name":name, "position":pos, "rating":round(rating,1) if rating is not None else None,
            "impact":round((rating-1000)*state["weights"][pos]/(slots or SLOTS)[pos],2) if rating is not None else None}


def project(lines, sources, state):
    if set(lines) != set(sources) or len(lines) != 32:
        raise ValueError("Expected sources for 32 clubs")
    snapshots, points, seen = {}, {}, set()
    for team, roster in lines.items():
        # DFO placed Hedman in a forward slot on this 11F / 7D night.
        # Scope the correction to this specific snapshot, never future lines.
        if team == "TBL" and sources[team]["updatedAt"] == "2026-12-14T00:36:50.274Z":
            roster = [dict(p, position="defense") if p["name"] == "Victor Hedman" else p for p in roster]
            sources[team]["positionSource"] = "https://www.nhl.com/news/tampa-bay-lightning-st-louis-blues-game-preview-december-13-2026"
        counts = Counter(p["position"] for p in roster)
        if counts not in ({"forward":12, "defense":6, "goalie":2}, {"forward":11, "defense":7, "goalie":2}):
            raise ValueError(f"Bad projected lineup for {team}")
        for p in roster:
            unique = identity(display_name(p["name"], p["position"]), p["position"], team)
            if unique in seen:
                raise ValueError(f"Duplicate projected player {unique}")
            seen.add(unique)
        sources[team]["date"] = datetime.fromisoformat(sources[team]["updatedAt"].replace("Z","+00:00")).astimezone(
            ZoneInfo("America/New_York")).date().isoformat()
        slots = {**counts, "goalie": 1}
        snapshots[team] = [player(p["name"],p["position"],state,team,slots) for p in roster]
        estimates = {g:[p["rating"] if p["rating"] is not None else 1000
                        for p in snapshots[team] if p["position"] == g] for g in GROUPS}
        points[team] = round(sum(state["weights"][g]*sum(v)/len(v) for g,v in estimates.items()),1)
    return dict(currentSources=sources, currentPlayers=snapshots, currentRatings=points)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--lines", type=Path)
    parser.add_argument("--sources", type=Path)
    args = parser.parse_args()
    if bool(args.lines) != bool(args.sources):
        parser.error("Both --lines and --sources must be supplied")
    source = json.loads(nhl.SOURCE_PATH.read_text())
    model = json.loads((DATA/"hockey-dashboard.json").read_text())["model"]
    result = replay(archive_games(args.archive, source), model)
    history = result["history"]
    scores = [r for r in result["scores"] if r["date"] <= "2026-03-17"]
    if any(not row["inputsThrough"] or row["date"] <= row["inputsThrough"] for row in result["scores"]):
        raise ValueError("Temporal leakage")
    tested = {r["id"] for r in scores}
    reference = [r for r in nhl.sequential_elo(source["history"])[1] if r["id"] in tested]
    if [r["id"] for r in sorted(reference,key=lambda x:x["id"])] != sorted(tested):
        raise ValueError("Benchmark sample mismatch")
    stats = {"method": "Exploratory March coefficients, cumulative features in explanatory order. Prior available lineup only, with last game’s most-used goalie. Regular seasons since 2016-17. No new tuning. Earlier trial selection saw 2025–26. Top-level results run through March 17. fullSeason202526 covers all 2025–26 regular-season games. The fresh-season replay is 2026–27.",
             "steps":{step:nhl.metrics(scores, step) for step in STEPS},
             "teamElo":nhl.metrics(reference), "homeRate":nhl.metrics(reference, "home_baseline")}
    full = [r for r in result["scores"] if "2025-09" <= r["date"] < "2026-06"]
    full_ids = {r["id"] for r in full}
    official_ids = {g["id"] for g in source["history"] if g["season"] == 20252026}
    if full_ids != official_ids or len(full) != len(full_ids):
        raise ValueError("Incomplete or duplicate 2025–26 player replay")
    past = [r for r in nhl.sequential_elo(source["history"])[1] if r["id"] in full_ids]
    stats["fullSeason202526"] = {"steps":{step:nhl.metrics(full, step) for step in STEPS},
                                "teamElo":nhl.metrics(past), "homeRate":nhl.metrics(past,"home_baseline")}
    replay_rows = [r for r in result["scores"] if "2026-09" <= r["date"] < "2027-06"]
    benchmark = nhl.sequential_elo(source["history"]+[g for g in source["schedule"] if g["completed"]])[1]
    replay_ids = {x["id"] for x in replay_rows}
    official = [r for r in benchmark if r["id"] in replay_ids]
    if len(official)!=len(replay_rows):
        raise ValueError("Current comparison sample mismatch")
    stats["freshSeason"] = {"steps":{step:nhl.metrics(replay_rows, step) for step in STEPS},
                            "teamElo":nhl.metrics(official), "homeRate":nhl.metrics(official,"home_baseline")}
    (DATA/"nhl-player-checks.json").write_text(json.dumps(stats, indent=2)+"\n")
    print(json.dumps(stats, indent=2))
    meta = {"firstDate":min(v[0][0] for v in history.values()), "lastDate":max(v[-1][0] for v in history.values()),
            "method":"Regular-season participants at their individual Elo before that result, using positional means and the goalie who played most. Descriptive history only. Incomplete position groups omitted.",
            "source":"Archived box scores, NHL event and game reports, Hockey Boxes and CBS Sports. Matched to official regular-season results since 2016–17.",
            "weights":result["weights"], "omittedTeamGames":result["missing"],
            "impactMethod":"Position weight × (player Elo − 1000) divided by the lineup count at that position, or one for a starting goalie. Positive means the team loses Elo. Illustrative replacement only.",
            "neutralRating":1000,
            "currentMethod":"Daily Faceoff projected lines use player ratings through the latest box scores. Both goalies are averaged. Unmatched players rated 1000 for team totals only. Independent of official team forecasts."}
    archived = {team:[player(result["labels"][k], g, result,team,{g:len(unit[g])}) for g in GROUPS for k in unit[g]]
                for team,unit in result["latest"].items() if result["lastPlayed"][team] >= "2025-10"}
    if args.lines:
        lines, sources = json.loads(args.lines.read_text()), json.loads(args.sources.read_text())
    else:
        old = json.loads(OUTPUT.read_text())
        lines, sources = old["currentPlayers"], old["currentSources"]
    projected = project(lines, sources, result)
    meta["ratingCoverage"] = sum(p["rating"] is not None for players in projected["currentPlayers"].values() for p in players)
    meta["notes"] = [
        "Player identity uses reviewed name aliases plus position. Position changes and missing recent appearances can prevent a match.",
        "Only 2025–26 or newer appearances qualify for projected player estimates. A backup goalie is costed as if starting.",
        "Toronto and St. Louis each conceded an own goal on Dec 13. Goalie ratings use reported saves and shots faced."
    ]
    out = {"meta":meta, "teams":history, "players":archived, **projected}
    OUTPUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",",":"), allow_nan=False)+"\n")
    print(meta, sum(map(len,history.values())))


if __name__ == "__main__":
    main()
