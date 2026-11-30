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
    nhl, history = build(source, args.runs)
    original = payload["leagues"]["NHL"]
    if original.get("status") != "current-benchmark":
        nhl["archivedPlayerModel"] = {
            "sourceLastGame": original["sourceLastGame"], "metrics": original["metrics"],
            "players": original["players"], "teams": original["teams"],
            "note": "Historical player/transfer model; source engine unavailable for refresh. Do not compare its aggregate metrics directly with the current benchmark season check.",
        }
    elif "archivedPlayerModel" in original:
        nhl["archivedPlayerModel"] = original["archivedPlayerModel"]
    archived_dashboard = args.output.parent / "hockey-dashboard.json"
    if archived_dashboard.exists():
        experiment = json.loads(archived_dashboard.read_text())
        nhl["archivedPlayerModel"]["separatePlayerStudy"] = {
            "dataEnd": experiment["meta"]["dataEnd"],
            "validation": experiment["model"]["validationMetrics"],
            "reportedHoldout": experiment["model"]["holdoutMetrics"],
            "holdoutCandidateCount": experiment["model"]["topCandidatesEvaluated"],
            "completedTrials": experiment["model"]["completedTrials"],
            "note": "This separate historical NHL report records multiple finalists evaluated on the stated holdout. It should not be described as an untouched final test; the original selection code is unavailable, so its exact selection role cannot be verified.",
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
        "method": "Current fixed-parameter NHL team benchmark; official remaining schedule and division/wildcard playoffs. Other leagues and player Elo remain dated research archives.",
    })
    payload["model"]["selection_rule"] = "Current NHL benchmark parameters are fixed; no test-result selection. Archived league comparisons are retrospective."
    payload["sources"] = [
        {"label": "Official NHL standings", "url": "https://api-web.nhle.com/v1/standings/now"},
        {"label": "Official NHL season schedule", "url": f"https://api-web.nhle.com/v1/club-schedule-season/BOS/{source['season']}"},
        {"label": "NHL playoff format", "url": "https://www.nhl.com/info/standings-info/playoff-format"},
        {"label": "NHL standings tie-breakers", "url": "https://www.nhl.com/info/standings-info/tie-breaking-procedure"},
        {"label": "Download chronological benchmark predictions", "url": "data/nhl-backtest-predictions.json"},
        {"label": "Download timestamped forecast ledger", "url": "data/nhl-forecast-ledger.json"},
    ]
    args.output.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (args.output.parent / "nhl-backtest-predictions.json").write_text(json.dumps(history, separators=(",", ":")))
    ledger_path = args.output.parent / "nhl-forecast-ledger.json"
    ledger = json.loads(ledger_path.read_text()) if ledger_path.exists() else {"records": [], "note": "Prospective forecasts are first saved by this publisher before scheduled start. Retrospective backtests are a separate file."}
    ledger["scoringPolicy"] = "Score one forecast per official game ID and model version: the latest stored forecast issued strictly before scheduled start. Keep all earlier published versions in the record. Include every settled eligible game, without confidence filtering."
    known = {(r["id"], r["modelVersion"], r["sourceSha256"]) for r in ledger["records"]}
    cutoff = datetime.fromisoformat(source["fetchedAt"])
    issued_at = datetime.now(timezone.utc)
    for game in nhl["upcoming"]:
        start = datetime.fromisoformat(game["startTimeUTC"].replace("Z", "+00:00"))
        key = (game["id"], MODEL_VERSION, nhl["sourceSha256"])
        if issued_at < start <= issued_at + timedelta(days=14) and key not in known:
            ledger["records"].append({"id": game["id"], "date": game["date"], "startTimeUTC": game["startTimeUTC"],
                "home": game["home"], "away": game["away"], "homeProbability": game["homeProbability"],
                "issuedAt": issued_at.isoformat(timespec="seconds"), "sourceFetchedAt": cutoff.isoformat(),
                "modelVersion": MODEL_VERSION, "sourceSha256": nhl["sourceSha256"], "result": None})
    outcomes = {g["id"]: int(g["homeScore"] > g["awayScore"]) for g in source["schedule"] if g["completed"]}
    for record in ledger["records"]:
        if record["id"] in outcomes:
            record["result"] = outcomes[record["id"]]
    latest_records = {}
    for record in ledger["records"]:
        key = (record["id"], record["modelVersion"])
        if key not in latest_records or record["issuedAt"] > latest_records[key]["issuedAt"]:
            latest_records[key] = record
    ledger["settledUniqueGames"] = sum(r["result"] is not None for r in latest_records.values())
    ledger["pendingUniqueGames"] = sum(r["result"] is None for r in latest_records.values())
    ledger_path.write_text(json.dumps(ledger, separators=(",", ":")))
    print(f"Wrote {args.output}: {nhl['coverage']['games']} completed history games; {len(nhl['upcoming'])} remaining; {args.runs} deterministic simulations")
    print(json.dumps({"holdout": nhl["evaluation"]["holdout"], "homeBaseline": nhl["evaluation"]["homeBaseline"], "currentSeason": nhl["evaluation"]["currentSeason"]}, indent=2))


if __name__ == "__main__":
    main()
