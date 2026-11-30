"""Regression checks for temporal integrity, missingness and source semantics."""
import copy
import csv
import importlib.util
import json
import tempfile
import unittest
import sys
from datetime import datetime,timezone,timedelta
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("mma_builder", ROOT / "scripts/build_ufc_model_bundle.py")
mma = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mma)
sys.path.insert(0,str(ROOT/"scripts"))
from build_ufc_dashboard_data import make_cards, update_forecast_ledger


def row(day="2020-01-01", a="Alpha", b="Bravo", winner="Alpha", seconds=300):
    result = {"date":day,"fighter_one":a,"fighter_two":b,"winner":winner,"win_type":"Decision - Unanimous",
              "weightclass":"Lightweight","time_in_fight":seconds,"fighter_one_stance":"Orthodox","fighter_two_stance":"Southpaw"}
    for side in ("fighter_one","fighter_two"):
        for name,value in zip(mma.COUNT_NAMES,[0,10,20,1,2,1,30]):
            result[f"{name}_{side}"] = value
        for part,value in zip(("head","body","leg"),[.7,.2,.1]):
            result[f"strike_landed_to_{part}_{side}"] = value
    return result


def parse(rows, as_of="2026-11-29"):
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory)/"ufc_data.csv"
        keys = sorted(set().union(*(r.keys() for r in rows)))
        with path.open("w",newline="") as handle:
            writer = csv.DictWriter(handle,fieldnames=keys)
            writer.writeheader(); writer.writerows(rows)
        bouts,rejected,_ = mma.read_bouts(path,as_of=as_of)
    return bouts,rejected


class UfcIntegrityTests(unittest.TestCase):
    def test_actual_elapsed_time_weights_rates(self):
        first,second = row(seconds=60),row(seconds=600)
        own1,own2 = mma.telemetry(first,"fighter_one"),mma.telemetry(second,"fighter_one")
        aggregate = mma.aggregated([{"own":own1,"against":own1},{"own":own2,"against":own2}])
        self.assertAlmostEqual(aggregate[1],20/(660/60))
        self.assertAlmostEqual(aggregate[7],.7)  # Target share is not divided by time.

    def test_absent_invalid_telemetry_stays_absent(self):
        missing = row(); del missing["control_fighter_one"]
        self.assertIsNone(mma.telemetry(missing,"fighter_one"))
        impossible = row(); impossible["significant_strikes_landed_fighter_one"] = 99
        self.assertIsNone(mma.telemetry(impossible,"fighter_one"))
        percentages_as_counts = row(); percentages_as_counts["strike_landed_to_head_fighter_one"] = 70
        self.assertIsNone(mma.telemetry(percentages_as_counts,"fighter_one"))

    def test_mirrored_duplicate_and_future_rows_not_extra_labels(self):
        base = row()
        mirrored = row(a="Bravo",b="Alpha",winner="Alpha")
        future = row(day="2099-01-01",winner="0")
        bouts,rejected = parse([base,mirrored,future])
        self.assertEqual(len(bouts),1)
        self.assertEqual(rejected["duplicate_bout"],1)
        self.assertEqual(rejected["future_or_invalid_matchup"],1)
        rows,_ = mma.chronological_features(bouts)
        self.assertEqual(len(rows),1)

    def test_conflicting_results_and_provider_ids_fail(self):
        with self.assertRaisesRegex(ValueError,"Conflicting winner"):
            parse([row(),row(winner="Bravo")])
        a,b = row(),row(day="2020-02-01")
        a["fighter_one_id"],b["fighter_one_id"] = "101","202"
        with self.assertRaisesRegex(ValueError,"Ambiguous athlete"):
            parse([a,b])

    def test_draws_and_no_contests_do_not_create_losses(self):
        bouts,_ = parse([row(winner="Draw"),row(day="2020-02-01",winner="No Contest")])
        rows,states = mma.chronological_features(bouts)
        self.assertEqual(rows,[])
        for state in states.values():
            self.assertEqual(state["elo"],1000)
            self.assertEqual(state["losses"],0)
            self.assertEqual(state["draws"],1)
            self.assertEqual(state["noContests"],1)

    def test_event_date_features_are_frozen_before_all_results(self):
        raw = []
        for day in range(1,4):
            raw += [row(day=f"2020-01-0{day}"),row(day=f"2020-01-0{day}",a="Charlie",b="Delta",winner="Charlie")]
        raw += [row(day="2020-02-01",a="Alpha",b="Charlie",winner="Alpha"),row(day="2020-02-01",a="Alpha",b="Delta",winner="Alpha")]
        bouts,_ = parse(raw)
        baseline,_ = mma.chronological_features(bouts)
        changed = copy.deepcopy(bouts)
        for bout in changed:
            if bout["date"] == "2020-02-01":
                bout["winner"] = next(key for key in bout["names"] if key != bout["winner"])
                for telemetry in bout["telemetry"].values():
                    telemetry["counts"][1] = 19
        alternative,_ = mma.chronological_features(changed)
        for old,new in zip(baseline,alternative):
            if old["date"] == "2020-02-01":
                np.testing.assert_array_equal(old["x"],new["x"])
                self.assertLess(old["featureAsOf"],old["date"])

    def test_missing_supplement_cannot_silently_reuse_old_rates(self):
        raw = [row(day=f"2020-01-0{d}") for d in range(1,4)]
        incomplete = row(day="2020-02-01"); incomplete.pop("control_fighter_one")
        raw += [incomplete,row(day="2020-03-01")]
        bouts,_ = parse(raw); rows,states = mma.chronological_features(bouts)
        last = rows[-1]
        self.assertFalse(last["eligible"])
        self.assertEqual(last["exclusion"],"recent_bout_missing_telemetry")

    def test_profile_metadata_cannot_change_fitted_features(self):
        bouts,_ = parse([row(day=f"2020-01-0{d}") for d in range(1,5)])
        _,states = mma.chronological_features(bouts)
        a,b = map(mma.profile,states.values())
        original = mma.matchup_features(a,b)
        a["s"],b["s"] = "Southpaw","Switch"
        np.testing.assert_array_equal(original,mma.matchup_features(a,b))
        self.assertFalse(any("stance" in f or "age" in f for f in mma.FEATURES))

    def test_future_ledger_is_immutable_and_settles_separately(self):
        now = datetime(2026,11,29,21,tzinfo=timezone.utc)
        bundle = {"meta":{"modelSha256":"model","allSourcesSha256":"sources","snapshotSha256":"snapshot","resultsAsOf":"2026-11-21"}}
        fight = {"eventId":"event","boutId":"bout","date":"2026-12-05","scheduledAt":"2026-12-05T22:00:00Z",
                 "fighterOne":"Alpha","fighterTwo":"Bravo","probabilityOne":.6,"modelType":"Calibrated model","telemetryDates":["2026-01-01","2026-02-01"]}
        cards = [{"event":"Future event","predicted":[fight]}]
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)/"ledger.json"
            first = update_forecast_ledger(path,cards,[],bundle,now)
            self.assertEqual(len(first["records"]),1)
            self.assertEqual(first["records"][0]["issuedAt"],now.isoformat())
            fight["probabilityOne"] = .9
            second = update_forecast_ledger(path,cards,[],bundle,now+timedelta(minutes=1))
            self.assertEqual(len(second["records"]),1)
            self.assertEqual(second["records"][0]["probabilityOne"],.6)
            bouts,_ = parse([row(day="2026-12-05",winner="Bravo")],as_of="2026-12-06")
            settled = update_forecast_ledger(path,[],bouts,bundle,now+timedelta(days=8))
            self.assertEqual(settled["records"][0]["settlement"]["outcome"],0)
            self.assertEqual(settled["records"][0]["probabilityOne"],.6)
            past = Path(directory)/"past.json"
            self.assertEqual(update_forecast_ledger(past,cards,[],bundle,now+timedelta(days=8))["records"],[])

    def test_replaced_opponent_never_settles_original_forecast(self):
        now = datetime(2026,11,29,21,tzinfo=timezone.utc)
        bundle = {"meta":{"modelSha256":"model","allSourcesSha256":"sources","snapshotSha256":"snapshot","resultsAsOf":"2026-11-21"}}
        fight = {"eventId":"event","boutId":"same-provider-id","date":"2026-12-05","scheduledAt":"2026-12-05T22:00:00Z",
                 "fighterOne":"Alpha","fighterTwo":"Bravo","probabilityOne":.6,"modelType":"Elo only","telemetryDates":[None,None]}
        replacement = row(day="2026-12-05",a="Alpha",b="Charlie",winner="Alpha")
        replacement["_boutId"] = "same-provider-id"
        bouts,_ = parse([replacement],as_of="2026-12-06")
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)/"ledger.json"
            update_forecast_ledger(path,[{"event":"Upcoming","predicted":[fight]}],[],bundle,now)
            result = update_forecast_ledger(path,[],bouts,bundle,now+timedelta(days=8))
            self.assertIsNone(result["records"][0]["settlement"])
            self.assertIn("Opponent changed",result["records"][0]["fixtureStatus"])

    def test_unverified_name_overlap_is_quarantined(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)/"ufc_data.csv"
            base = row()
            with path.open("w",newline="") as handle:
                writer = csv.DictWriter(handle,fieldnames=list(base));writer.writeheader();writer.writerow(base)
            extra = row(day="2020-02-01");extra["fighter_one_id"]="espn:101";extra["fighter_two_id"]="espn:202"
            supplement = Path(directory)/"extra.json"
            supplement.write_text(json.dumps({"bouts":[extra],"identityBridge":{"101":{"status":"new_or_alias_not_resolved","espnName":"Alpha"},"202":{"status":"verified_normalized_name_and_dob","canonicalSourceName":"Bravo"}}}))
            bouts,_,_ = mma.read_bouts(path,[supplement])
            _,states = mma.chronological_features(bouts)
            self.assertTrue(states["alpha"]["identityUnresolved"])
            self.assertEqual(states["alpha"]["fights"],1)
            self.assertEqual(sum(s["fights"] for k,s in states.items() if k.startswith("alpha")),2)

    def test_archive_namesakes_require_evidence_and_provider_id_routes_schedule(self):
        first = row(day="2020-01-01",a="Bruno Silva",winner="Bruno Silva")
        second = row(day="2020-02-01",a="Bruno Silva",b="Charlie",winner="Charlie")
        for r,dob in ((first,"1990-01-16"),(second,"1989-01-13")):
            r["fighter_one_age_days"] = (datetime.fromisoformat(r["date"])-datetime.fromisoformat(dob)).days
        bouts,_ = parse([first,second]);_,states=mma.chronological_features(bouts)
        self.assertNotIn("brunosilva",states)
        profiles={s["name"]:mma.profile(s) for s in states.values()}
        self.assertEqual(profiles["Bruno Silva (born 1990)"]["providerIds"],["espn:3895544"])
        self.assertEqual(profiles["Bruno Silva (born 1989)"]["providerIds"],["espn:4333158"])
        event={"id":"event","date":"2026-12-05T22:00Z","competitions":[{"id":"bout","date":"2026-12-05T22:00Z","competitors":[
            {"id":"3895544","athlete":{"displayName":"Bruno Silva"}},{"id":"new","athlete":{"displayName":"Bravo"}}]}]}
        bundle={"fighters":profiles,"meta":{"resultsAsOf":"2020-02-01","modelSha256":"model"}}
        cards,_=make_cards([event],bundle,[{"name":n} for n in profiles],"2026-11-29",datetime(2026,11,29,tzinfo=timezone.utc))
        self.assertEqual(cards[0]["predicted"][0]["fighterOne"],"Bruno Silva (born 1990)")
        conflicting=[row(),row(day="2020-02-01")]
        for r,dob in zip(conflicting,("1990-01-01","1980-01-01")):
            r["fighter_one_age_days"]=(datetime.fromisoformat(r["date"])-datetime.fromisoformat(dob)).days
        parsed,_=parse(conflicting);rows,unknown=mma.chronological_features(parsed)
        self.assertTrue(unknown["alpha"]["identityUnresolved"])
        self.assertTrue(all(not r["forecastable"] for r in rows))

    def test_unresolved_completed_result_is_not_a_loss_and_blocks_forecasts(self):
        unknown=row(winner="0");unknown["_unresolvedOutcome"]=True
        bouts,_=parse([unknown,row(day="2020-02-01")]);rows,states=mma.chronological_features(bouts)
        self.assertEqual(len(rows),1)
        self.assertFalse(rows[0]["forecastable"])
        self.assertEqual(states["alpha"]["unresolvedResults"],1)
        self.assertEqual(states["alpha"]["losses"],0)
        self.assertIsNone(mma.predict_exported({},mma.profile(states["alpha"]),mma.profile(states["bravo"])))

    def test_committed_ledger_split_and_coverage_integrity(self):
        path = ROOT/"data/ufc-evaluation.json"
        if not path.exists():
            self.skipTest("Generated release artifacts not present")
        report = json.loads(path.read_text())
        parts = report["partitions"]
        for left,right in zip(("train","selection","calibration"),("selection","calibration","holdout")):
            self.assertLess(parts[left]["through"],parts[right]["from"])
        with (ROOT/"data/ufc-routing-holdout.csv").open() as handle:
            rows = list(csv.DictReader(handle))
        self.assertEqual(len(rows),report["routing"]["allDecidedBouts"])
        self.assertEqual(len(rows),len({r["bout_id"] for r in rows}))
        self.assertTrue(all(r["feature_as_of"]<r["date"] for r in rows))
        self.assertTrue(all(r["model_sha256"]==report["modelSha256"] for r in rows))
        self.assertEqual(sum(r["route"]=="detailed" for r in rows),report["routing"]["detailedEligibleBouts"])


if __name__ == "__main__":
    unittest.main()
