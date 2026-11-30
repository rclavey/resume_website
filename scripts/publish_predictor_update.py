#!/usr/bin/env python3
"""Build predictor website data in an isolated worktree and publish it to GitHub Pages."""

from __future__ import annotations

import argparse
import fcntl
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path


RESUME_REPO = Path(__file__).resolve().parents[1]
DEFAULT_SOURCES = {
    "ufc": Path(os.environ.get("LAVEY_MMA_SOURCE", str(RESUME_REPO.parent / "ufc"))),
    "hockey": RESUME_REPO / "data/nhl-source-snapshot.json",
    "march-madness": Path("/Users/richie/Documents/eloSports/MarchMadness"),
}
OUTPUT_PATHS = {
    "ufc": ["data/ufc-dashboard.json", "data/ufc-model.json",
            "data/ufc-evaluation.json", "data/ufc-holdout-predictions.csv",
            "data/ufc-routing-holdout.csv", "data/ufc-parity-fixtures.json",
            "data/ufc-forecast-ledger.json", "data/ufc-identity-repairs.json"],
    "hockey": ["data/hockey-predictor.json", "data/hockey-dashboard.json", "data/nhl-source-snapshot.json",
               "data/nhl-backtest-predictions.json", "data/nhl-forecast-ledger.json"],
    "march-madness": ["data/march-madness-dashboard.json"],
}
COMMIT_MESSAGES = {
    "ufc": "Update MMA fight predictor data",
    "hockey": "Refresh audited NHL benchmark and forecast ledger",
    "march-madness": "Update March Madness predictor data",
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Rebuild one predictor's static website data and publish it to resume_website."
    )
    parser.add_argument("predictor", choices=sorted(DEFAULT_SOURCES))
    parser.add_argument("--source", type=Path, help="MMA raw UFC checkout/CSV, NHL snapshot JSON, or legacy project directory.")
    parser.add_argument("--supplement", type=Path, action="append", default=[],
                        help="Explicit MMA supplemental input(s), replacing the default versioned supplement.")
    parser.add_argument("--refresh", action="store_true",
                        help="MMA: refresh official ESPN results/statistics and upcoming cards before building.")
    parser.add_argument("--as-of", help="MMA maximum completed-result date (YYYY-MM-DD).")
    parser.add_argument("--offline", action="store_true",
                        help="NHL: reuse the explicitly dated snapshot instead of refreshing official sources.")
    parser.add_argument("--runs", type=int, default=10000, help="NHL deterministic simulation count.")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Build and report changes without committing or pushing.",
    )
    return parser.parse_args()


def run(
    command: list[str],
    *,
    cwd: Path | None = None,
    capture: bool = False,
) -> subprocess.CompletedProcess[str]:
    print("+", " ".join(command), flush=True)
    return subprocess.run(
        command,
        cwd=cwd,
        check=True,
        text=True,
        capture_output=capture,
    )


def build_commands(predictor: str, source: Path, worktree: Path, *,
                   supplements: list[Path] | None = None, as_of: str | None = None,
                   offline: bool = False, runs: int = 10000) -> list[list[str]]:
    python = sys.executable
    scripts = worktree / "scripts"
    if predictor == "ufc":
        extra = []
        default_supplement = worktree / "data/ufc-espn-supplement.json"
        sources = list(supplements) if supplements else ([default_supplement] if default_supplement.exists() else [])
        for supplement in dict.fromkeys(path.resolve() for path in sources):
            extra += ["--supplement", str(supplement)]
        if as_of:
            extra += ["--as-of", as_of]
        return [[python, str(scripts / "build_ufc_model_bundle.py"),
                 "--source", str(source), "--output", str(worktree / "data/ufc-model.json"), *extra],
                [python, str(scripts / "build_ufc_dashboard_data.py"),
                 "--source", str(source), "--model", str(worktree / "data/ufc-model.json"),
                 "--output", str(worktree / "data/ufc-dashboard.json"), *extra]]
    if predictor == "hockey":
        return [[
            python,
            str(scripts / "build_hockey_predictor_data.py"),
            "--source",
            str(source),
            "--output",
            str(worktree / "data/hockey-predictor.json"),
            "--runs", str(runs), "--offline" if offline else "--refresh",
        ]]
    return [[
        python,
        str(scripts / "build_march_madness_dashboard_data.py"),
        "--project-root",
        str(source),
        "--output",
        str(worktree / "data/march-madness-dashboard.json"),
    ]]


def publish(predictor: str, source: Path, dry_run: bool, *,
            supplements: list[Path] | None = None, as_of: str | None = None,
            offline: bool = False, runs: int = 10000, refresh: bool = False) -> int:
    if runs < 1:
        raise ValueError("Simulation count must be positive")
    if predictor != "hockey" and not source.exists():
        raise FileNotFoundError(f"Predictor source is unavailable: {source}. Pass --source explicitly.")
    if predictor == "hockey" and offline and not source.is_file():
        raise FileNotFoundError(f"Offline NHL source snapshot is unavailable: {source}")
    if refresh and (offline or supplements):
        raise ValueError("Choose a live --refresh or explicit/offline inputs, not both")

    run(["git", "fetch", "origin", "main"], cwd=RESUME_REPO)
    with tempfile.TemporaryDirectory(prefix=f"resume-{predictor}-") as temporary_directory:
        worktree = Path(temporary_directory) / "site"
        run(["git", "worktree", "add", "--detach", str(worktree), "origin/main"], cwd=RESUME_REPO)
        try:
            extra_paths = []
            if predictor == "ufc":
                # origin/main is authoritative unless fresh inputs are explicitly
                # requested. A stale caller checkout must never roll it backward.
                if refresh:
                    raw = source / "ufc_data.csv" if source.is_dir() else source
                    command = [sys.executable, str(worktree / "scripts/refresh_ufc_espn.py"),
                               "--source", str(raw), "--output", str(worktree / "data/ufc-espn-supplement.json"),
                               "--cache-dir", str(RESUME_REPO.parent / "ufc_http_cache")]
                    if as_of:
                        command += ["--end-date", as_of]
                    run(command, cwd=worktree)
                elif supplements:
                    staged_inputs = []
                    for index, supplied in enumerate(supplements):
                        relative = ("data/ufc-espn-supplement.json" if len(supplements) == 1 else
                                    f"data/ufc-supplements/input-{index + 1}.json")
                        destination = worktree / relative
                        destination.parent.mkdir(parents=True, exist_ok=True)
                        shutil.copy2(supplied, destination)
                        extra_paths.append(relative)
                        staged_inputs.append(destination)
                    supplements = staged_inputs
            if predictor == "hockey":
                destination = worktree / "data/nhl-source-snapshot.json"
                if source.is_file():
                    shutil.copy2(source, destination)
                source = destination
            for command in build_commands(predictor, source, worktree, supplements=supplements,
                                          as_of=as_of, offline=offline, runs=runs):
                run(command, cwd=worktree)

            paths = list(OUTPUT_PATHS[predictor]) + extra_paths
            if predictor == "ufc" and (worktree / "data/ufc-espn-supplement.json").is_file():
                paths.append("data/ufc-espn-supplement.json")
            missing = [path for path in paths if not (worktree / path).is_file()]
            if missing:
                raise RuntimeError(f"Build omitted required release artifacts: {missing}")
            if predictor == "hockey":
                run([sys.executable, "-m", "unittest", "discover", "-s", "scripts",
                     "-p", "test_nhl_forecast.py"], cwd=worktree)
            elif predictor == "ufc":
                run([sys.executable, "-m", "unittest", "discover", "-s", "tests",
                     "-p", "test_ufc_pipeline.py"], cwd=worktree)
                run(["node", "tests/test_ufc_browser.js"], cwd=worktree)
            status = run(
                ["git", "status", "--short", "--", *paths],
                cwd=worktree,
                capture=True,
            ).stdout.strip()
            if not status:
                print(f"{predictor}: website data is already current.", flush=True)
                return 0
            print(status, flush=True)
            if dry_run:
                print(f"{predictor}: dry run complete; no commit or push was made.", flush=True)
                return 0

            run(["git", "add", "--", *paths], cwd=worktree)
            run(["git", "commit", "-m", COMMIT_MESSAGES[predictor]], cwd=worktree)
            # A competing update must trigger a fresh build using the new source,
            # not a rebase of already generated artifacts onto different code.
            run(["git", "push", "origin", "HEAD:main"], cwd=worktree)
            print(
                f"Published {predictor} data. GitHub Pages will deploy from "
                "https://github.com/rclavey/resume_website/actions",
                flush=True,
            )
            return 0
        finally:
            run(["git", "worktree", "remove", "--force", str(worktree)], cwd=RESUME_REPO)


def main() -> int:
    args = parse_args()
    if os.environ.get("RESUME_WEBSITE_SKIP_PUBLISH") == "1":
        print("Predictor website publishing skipped by RESUME_WEBSITE_SKIP_PUBLISH=1.")
        return 0
    source = (args.source or DEFAULT_SOURCES[args.predictor]).expanduser().resolve()
    lock_path = Path(tempfile.gettempdir()) / "resume-website-predictor-publish.lock"
    with lock_path.open("w", encoding="utf-8") as lock_file:
        fcntl.flock(lock_file, fcntl.LOCK_EX)
        return publish(args.predictor, source, args.dry_run, supplements=args.supplement,
                       as_of=args.as_of, offline=args.offline, runs=args.runs, refresh=args.refresh)


if __name__ == "__main__":
    raise SystemExit(main())
