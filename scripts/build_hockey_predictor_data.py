#!/usr/bin/env python3
"""Build the current NHL benchmark and preserve dated multi-league research."""
from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone, timedelta
from pathlib import Path

from nhl_forecast import SOURCE_PATH, MODEL_VERSION, download_source, build

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUTPUT = ROOT / "data" / "hockey-predictor.json"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=SOURCE_PATH)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--runs", type=int, default=10000)
    parser.add_argument("--refresh", action="store_true", help="Fetch and reconcile official current NHL sources.")
    parser.add_argument("--offline", action="store_true", help="Use the versioned, dated source snapshot without a network refresh.")
    return parser.parse_args()


def utc(value: str) -> datetime:
    stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if stamp.tzinfo is None:
        raise ValueError("A timezone is required for all ledger timestamps")
    return stamp.astimezone(timezone.utc)


def update_ledger(ledger, nhl, source, issued_at):
    """Preserve every revision. Only valid, pre-start versions may be scored."""
    ledger["scoringPolicy"] = (
        "One forecast per game ID and model version, choosing the latest issued strictly before both known starts. "
        "Require matching teams and an input timestamp no later than issue. Keep all revisions, including exclusions. "
        "Generated timestamps need public commit evidence for any claim of prospective publication."
    )
    known = {(r["id"], r["modelVersion"], r["sourceSha256"]) for r in ledger["records"]}
    cutoff = utc(source["fetchedAt"])
    if cutoff > issued_at:
        raise ValueError("Source snapshot is dated after forecast issue")
    for game in nhl["upcoming"]:
        start = utc(game["startTimeUTC"])
        key = (game["id"], MODEL_VERSION, nhl["sourceSha256"])
        if (issued_at < start <= issued_at + timedelta(days=14) and key not in known
                and issued_at - cutoff < timedelta(days=2) and game.get("state") in {"FUT", "PRE"}):
            ledger["records"].append({"id": game["id"], "date": game["date"], "startTimeUTC": game["startTimeUTC"],
                "home": game["home"], "away": game["away"], "homeProbability": game["homeProbability"],
                "issuedAt": issued_at.isoformat(timespec="seconds"), "sourceFetchedAt": cutoff.isoformat(),
                "modelVersion": MODEL_VERSION, "sourceSha256": nhl["sourceSha256"], "result": None})
            known.add(key)
    by_id = {g["id"]: g for g in source["schedule"]}
    latest = {}
    for r in ledger["records"]:
        game = by_id.get(r["id"])
        stamp = utc(r["issuedAt"])
        eligible = (utc(r["sourceFetchedAt"]) <= stamp < utc(r["startTimeUTC"])
                    and 0 < r["homeProbability"] < 1)
        if game:
            eligible = (eligible and stamp < utc(game["startTimeUTC"]) and
                        (r["home"], r["away"]) == (game["home"], game["away"]))
            r["result"] = int(game["homeScore"] > game["awayScore"]) if game["completed"] and eligible else None
        if not eligible or r.get("excluded"):
            r["excluded"] = r.get("excluded") or "Timestamp, matchup or probability check failed"
            continue
        key = r["id"], r["modelVersion"]
        if key not in latest or stamp > utc(latest[key]["issuedAt"]):
            latest[key] = r
    scored = [r for r in latest.values() if r["result"] is not None]
    ledger["settledUniqueGames"] = len(scored)
    ledger["pendingUniqueGames"] = len(latest) - len(scored)
    ledger["settledByModel"] = {}
    for model in sorted({r["modelVersion"] for r in scored}):
        rows = [r for r in scored if r["modelVersion"] == model]
        ledger["settledByModel"][model] = {
            "games": len(rows),
            "correct": sum((r["homeProbability"] >= .5) == r["result"] for r in rows),
            "brier": sum((r["homeProbability"] - r["result"]) ** 2 for r in rows) / len(rows),
            "first": min(r["date"] for r in rows), "last": max(r["date"] for r in rows),
        }
    return ledger


def main() -> None:
    """Publish the audited NHL benchmark while preserving dated research archives."""
    args = parse_args()
    if args.offline and args.refresh:
        raise ValueError("Choose either --offline or --refresh")
    if args.runs < 1:
        raise ValueError("Simulation runs must be positive")
    if not args.output.exists():
        raise FileNotFoundError("The versioned multi-league archive is required for this incremental publisher")
    payload = json.loads(args.output.read_text(encoding="utf-8"))
    if args.refresh or (not args.source.exists() and not args.offline):
        source = download_source(args.source)
    else:
        source = json.loads(args.source.read_text(encoding="utf-8"))
    original = payload["leagues"]["NHL"]
    if (original.get("sourceFetchedAt") and utc(original["sourceFetchedAt"]) > utc(source["fetchedAt"])):
        raise ValueError("Older input would roll back the NHL release")
    nhl, history = build(source, args.runs)
    if (original.get("sourceLastGame") and original["sourceLastGame"] > nhl["sourceLastGame"]):
        raise ValueError("Source is missing previously recorded results")
    if original.get("status") != "current-benchmark":
        nhl["archivedPlayerModel"] = {
            "sourceLastGame": original["sourceLastGame"], "metrics": original["metrics"],
            "players": original["players"], "teams": original["teams"],
            "note": "Archived player/transfer study used game-day participants and minutes. Excluded from forecasts and forward performance claims.",
        }
    elif "archivedPlayerModel" in original:
        nhl["archivedPlayerModel"] = original["archivedPlayerModel"]
    if "archivedPlayerModel" in nhl:
        nhl["archivedPlayerModel"]["note"] = "Archived player/transfer study used game-day participants and minutes. Excluded from forecasts and forward performance claims."
    archived_dashboard = args.output.parent / "hockey-dashboard.json"
    if archived_dashboard.exists() and "archivedPlayerModel" in nhl:
        experiment = json.loads(archived_dashboard.read_text())
        nhl["archivedPlayerModel"]["separatePlayerStudy"] = {
            "dataEnd": experiment["meta"]["dataEnd"],
            "validation": experiment["model"]["validationMetrics"],
            "reportedHoldout": experiment["model"]["holdoutMetrics"],
            "holdoutCandidateCount": experiment["model"]["topCandidatesEvaluated"],
            "completedTrials": experiment["model"]["completedTrials"],
            "note": "Archived player study. Multiple finalists evaluated on the same test period, with same-game participation information. Excluded from live probabilities.",
        }
    payload["leagues"]["NHL"] = nhl
    for key, league in payload["leagues"].items():
        if key != "NHL":
            league["status"] = "archived-research"
            league["archiveNote"] = "Historical rating snapshot. Generic balanced-season scenarios are archived and are not current competition forecasts."
    payload["meta"].update({
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "asOf": source["standingsDate"], "season": nhl["season"], "runsPerModel": args.runs,
        "historicalGames": nhl["coverage"]["games"], "nhlScheduleGames": len(source["schedule"]),
        "nhlCompletedGames": nhl["simulations"]["combined"]["completedGames"],
        "nhlRemainingGames": len(nhl["upcoming"]), "nhlRosterTeams": 0,
        "activeModel": MODEL_VERSION, "sourceFetchedAt": source["fetchedAt"],
        "method": "Fixed-parameter team Elo. Each simulated regular-season date updates ratings before the next. Playoff series use that path’s final regular-season ratings. Player studies and other leagues are separate.",
    })
    payload["model"]["selection_rule"] = "Current NHL benchmark parameters are fixed; no test-result selection. Archived league comparisons are retrospective."
    payload["sources"] = [
        {"label": "Dated source data and refresh notes", "url": "data/nhl-source-snapshot.json"},
        {"label": "Official NHL standings", "url": "https://api-web.nhle.com/v1/standings/now"},
        {"label": "Official NHL season schedule", "url": f"https://api-web.nhle.com/v1/club-schedule-season/BOS/{source['season']}"},
        {"label": "NHL playoff format", "url": "https://www.nhl.com/info/standings-info/playoff-format"},
        {"label": "NHL standings tie-breakers", "url": "https://www.nhl.com/info/standings-info/tie-breaking-procedure"},
        {"label": "Download chronological benchmark predictions", "url": "data/nhl-backtest-predictions.json"},
        {"label": "Download timestamped forecast ledger", "url": "data/nhl-forecast-ledger.json"},
    ]
    ledger_path = args.output.parent / "nhl-forecast-ledger.json"
    ledger = json.loads(ledger_path.read_text()) if ledger_path.exists() else {"records": [], "note": "Prospective forecasts are first saved by this publisher before scheduled start. Retrospective backtests are a separate file."}
    update_ledger(ledger, nhl, source, datetime.now(timezone.utc))
    args.output.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (args.output.parent / "nhl-backtest-predictions.json").write_text(json.dumps(history, separators=(",", ":")))
    ledger_path.write_text(json.dumps(ledger, separators=(",", ":")))
    print(f"Wrote {args.output}: {nhl['coverage']['games']} completed history games; {len(nhl['upcoming'])} remaining; {args.runs} deterministic simulations")
    print(json.dumps({"holdout": nhl["evaluation"]["holdout"], "homeBaseline": nhl["evaluation"]["homeBaseline"], "currentSeason": nhl["evaluation"]["currentSeason"]}, indent=2))


if __name__ == "__main__":
    main()
