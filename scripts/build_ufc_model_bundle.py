#!/usr/bin/env python3
"""Train, evaluate and export an auditable model from unique completed UFC bouts.

The exact browser weights and evaluation are generated together. No pickle
imports, future labels, random bout splits, or full-data transforms are used.
"""
from __future__ import annotations
import argparse
import csv
import hashlib
import json
import math
import subprocess
import platform
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
import numpy as np
import scipy
import sklearn
from scipy.optimize import minimize_scalar
from scipy.special import expit, logit
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, brier_score_loss, log_loss, roc_auc_score
from sklearn.preprocessing import StandardScaler

ROOT = Path(__file__).resolve().parents[1]
IDENTITY_REPAIRS_PATH = ROOT / "data" / "ufc-identity-repairs.json"
MIN_HISTORY, ELO_K = 3, 32.0
TRAIN_END, SELECT_END, CALIBRATE_END = "2023-12-31", "2024-06-30", "2024-12-31"
STANCES = ("Orthodox", "Southpaw", "Switch", "Open Stance", "Sideways", "Unknown")
COUNT_NAMES = ("knockdowns", "significant_strikes_landed", "significant_strikes_attempted", "takedown_landed", "takedown_attempted", "submission_attempt", "control")
PROFILE_FEATURES = (
    "knockdowns_per_min", "significant_strikes_landed_per_min", "significant_strikes_attempted_per_min",
    "takedowns_landed_per_15", "takedowns_attempted_per_15", "submission_attempts_per_15", "control_fraction",
    "head_target_share", "body_target_share", "leg_target_share", "knockdowns_absorbed_per_min",
    "significant_strikes_absorbed_per_min", "significant_strikes_faced_per_min", "takedowns_allowed_per_15",
    "takedowns_faced_per_15", "submissions_faced_per_15", "opponent_control_fraction",
    "opponent_head_target_share", "opponent_body_target_share", "opponent_leg_target_share")
# The archive scraped stance from current profiles, without historical timestamps.
# Keep it descriptive only; dated pre-bout availability cannot be reconstructed.
FEATURES = ["elo_difference_400", "log_history_difference"] + [f"{window}_{name}_difference" for window in ("career", "last5") for name in PROFILE_FEATURES]

def canonical(value):
    return "".join(c for c in unicodedata.normalize("NFKD", str(value)).casefold() if c.isalnum())

def number(value):
    try:
        value = float(value)
        return value if math.isfinite(value) else None
    except (TypeError, ValueError):
        return None

def bout_id(day, first, second):
    names = sorted((canonical(first), canonical(second)))
    return hashlib.sha256(f"{day}|{names[0]}|{names[1]}".encode()).hexdigest()[:20]

def telemetry(row, side):
    """Absent/invalid telemetry stays absent; target percentages are not counts."""
    seconds = number(row.get("time_in_fight"))
    counts = [number(row.get(f"{key}_{side}")) for key in COUNT_NAMES]
    shares = [number(row.get(f"strike_landed_to_{part}_{side}")) for part in ("head", "body", "leg")]
    if seconds is None or not 0 < seconds <= 3600 or any(x is None or x < 0 for x in counts):
        return None
    if counts[1] > counts[2] or counts[3] > counts[4] or counts[6] > seconds:
        return None
    if counts[1] == 0:
        # No landed strikes contribute zero target counts. This does not assert
        # an observed target distribution or fill a missing positive exposure.
        shares = [0.,0.,0.]
    if any(x is None or not 0 <= x <= 1 for x in shares):
        return None
    if counts[1] > 0 and not 0.94 <= sum(shares) <= 1.04:
        return None
    return {"seconds": seconds, "counts": counts, "shares": shares}

def archive_identity_guard(rows, repairs):
    """Separate evidenced namesakes; fail closed for other inconsistent identities.

    The old parser corrupted birth months. Year/day can still detect incompatible
    records, but never supplies an age feature or authorizes an unevidenced split.
    """
    clusters = defaultdict(Counter)
    for row in rows:
        for side in ("fighter_one", "fighter_two"):
            age = number(row.get(f"{side}_age_days"))
            try:
                dob = datetime.fromisoformat(str(row["date"])[:10]) - timedelta(days=age) if age is not None and 0 < age < 36525 else None
            except (ValueError, TypeError, KeyError):
                dob = None
            key = f"{dob.year}-{dob.day:02}" if dob else None
            row[f"_birthKey_{side}"] = key
            if key:
                clusters[canonical(row.get(side, ""))][key] += 1
    repair_map = {(canonical(r["archiveName"]),f'{r["birthYear"]}-{r["birthDay"]:02}'):r for r in repairs}
    issues = {name:dict(keys) for name,keys in clusters.items() if len(keys)>1}
    applied, unresolved = Counter(), set()
    for row in rows:
        row.setdefault("_identityUnresolvedSides", [])
        for side in ("fighter_one", "fighter_two"):
            old = str(row.get(side,"")); name = canonical(old)
            key = row[f"_birthKey_{side}"]
            repair = repair_map.get((name,key))
            if repair:
                row[f"_archiveOriginalName_{side}"] = old
                row[side], row[f"{side}_id"] = repair["name"], repair["providerId"]
                if canonical(row.get("winner", "")) == name:
                    row["winner"] = repair["name"]
                applied[repair["name"]] += 1
            elif name in issues:
                row["_identityUnresolvedSides"].append(name)
                unresolved.add(old)
    return {"inconsistentNameClusters":issues,"verifiedSeparatedRows":dict(applied),
            "unresolvedArchiveNames":sorted(unresolved),
            "policy":"No split based on division alone. Incompatible archive birth year/day clusters require recorded provider identity evidence; otherwise their forecasts are withheld."}

def read_bouts(source, supplements=(), as_of=None):
    source = Path(source)
    path = source / "ufc_data.csv" if source.is_dir() else source
    with path.open(encoding="utf-8-sig", newline="") as handle:
        raw = list(csv.DictReader(handle))
    repairs = json.loads(IDENTITY_REPAIRS_PATH.read_text())["identities"] if IDENTITY_REPAIRS_PATH.exists() else []
    archive_audit = archive_identity_guard(raw, repairs)
    repair_by_provider = {r["providerId"].removeprefix("espn:"):r for r in repairs}
    archive_names = defaultdict(list)
    for row in raw:
        for side in ("fighter_one","fighter_two"):
            if row.get(side) and row[side] not in archive_names[canonical(row[side])]:
                archive_names[canonical(row[side])].append(row[side])
            original = row.get(f"_archiveOriginalName_{side}")
            if original and row[side] not in archive_names[canonical(original)]:
                archive_names[canonical(original)].append(row[side])
    archive_hash = hashlib.sha256(path.read_bytes()).hexdigest()
    for extra in supplements:
        payload = json.loads(Path(extra).read_text())
        if payload.get("historicalSourceSha256") and payload["historicalSourceSha256"] != archive_hash:
            raise ValueError("Supplement identity bridge targets a different archive; regenerate the supplement before this refresh.")
        bridge = payload.get("identityBridge",{})
        for original in payload["bouts"]:
            row = dict(original)
            row["_identityUnresolvedSides"],row["_blockedArchiveNames"] = [],[]
            for side in ("fighter_one","fighter_two"):
                provider = str(row.get(f"{side}_id", "")).removeprefix("espn:")
                identity = bridge.get(provider,{})
                status = identity.get("status", "")
                verified_statuses = ("verified_normalized_name_and_dob","matched_name_birth_year_day_with_documented_legacy_january_parser_defect")
                overlaps_archive = archive_names.get(canonical(row.get(side,"")),[])
                repair = repair_by_provider.get(provider)
                if repair:
                    old = row[side]
                    row[side] = repair["name"]
                    if canonical(row.get("winner", "")) == canonical(old):
                        row["winner"] = repair["name"]
                elif status.startswith("needs_review") or (status not in verified_statuses and overlaps_archive):
                    old = row[side]
                    name = f'{identity.get("espnName",old)} [identity review {provider}]'
                    row[side] = name
                    if canonical(row.get("winner", "")) == canonical(old):
                        row["winner"] = name
                    row["_identityUnresolvedSides"].append(canonical(name))
                    row["_blockedArchiveNames"].extend(identity.get("nameCandidates",[]) or overlaps_archive)
                elif status in verified_statuses:
                    trusted = identity.get("canonicalSourceName")
                    if trusted:
                        old = row[side]
                        row[side] = trusted
                        if canonical(row.get("winner", "")) == canonical(old):
                            row["winner"] = trusted
            raw.append(row)
    rejected, records, provider_identities = Counter(), {}, defaultdict(set)
    last_day = as_of or datetime.now(timezone.utc).date().isoformat()
    for row in raw:
        day = str(row.get("date", ""))[:10]
        try:
            datetime.strptime(day, "%Y-%m-%d")
        except ValueError:
            rejected["invalid_date"] += 1
            continue
        a, b = (str(row.get(k, "")).strip() for k in ("fighter_one", "fighter_two"))
        if day > last_day or not a or not b or canonical(a) == canonical(b):
            rejected["future_or_invalid_matchup"] += 1
            continue
        winner = str(row.get("winner", "")).strip()
        outcome = canonical(winner) if canonical(winner) in (canonical(a), canonical(b)) else None
        result_text = (winner + " " + str(row.get("win_type", ""))).casefold()
        unresolved = bool(row.get("_unresolvedOutcome"))
        if outcome is None and not unresolved and not any(token in result_text for token in ("no contest", "overturned", "draw")):
            rejected["unresolved_or_uncompleted_outcome"] += 1
            continue
        if str(row.get("win_type", "")).strip().casefold() in ("overturned", "draw", "no contest", "nc"):
            outcome = None
        for side, name in (("fighter_one", a), ("fighter_two", b)):
            provider_id = row.get(f"{side}_id")
            if provider_id:
                provider_identities[canonical(name)].add(str(provider_id))
                if len(provider_identities[canonical(name)]) > 1:
                    raise ValueError(f"Ambiguous athlete identity for {name}: conflicting provider IDs")
        key = bout_id(day, a, b)
        sides = {canonical(a): telemetry(row, "fighter_one"), canonical(b): telemetry(row, "fighter_two")}
        stances = {canonical(a): str(row.get("fighter_one_stance") or "Unknown"), canonical(b): str(row.get("fighter_two_stance") or "Unknown")}
        item = {"id": key, "date": day, "names": {canonical(a): a, canonical(b): b}, "winner": outcome,
                "telemetry": sides, "stances": stances, "weightClass": row.get("weightclass", "Unknown"),
                "source": row.get("source", "archived UFCStats"), "method": row.get("win_type", "Unknown"),
                "providerBoutId":str(row.get("_boutId") or row.get("boutId") or ""),
                "providerIds":{canonical(a):str(row.get("fighter_one_id") or ""),canonical(b):str(row.get("fighter_two_id") or "")},
                "identityUnresolvedSides":row.get("_identityUnresolvedSides",[]),"blockedArchiveNames":row.get("_blockedArchiveNames",[]),
                "resultType": "unresolved" if unresolved else "decided" if outcome else "draw" if "draw" in (winner + str(row.get("win_type", ""))).casefold() else "no_contest"}
        if row.get("_boutId") and key not in records:
            nearby = [old for old in records.values() if old["names"].keys()==item["names"].keys()
                      and abs((datetime.fromisoformat(old["date"])-datetime.fromisoformat(day)).days)<=1]
            if len(nearby)>1:
                raise ValueError("Ambiguous cross-source event date; an explicit event crosswalk is required.")
            if nearby:
                # UFCStats event dates and ESPN UTC event dates can differ by a
                # day. A verified pair and consistent outcome resolve overlap.
                old = nearby[0]
                if old["winner"] != outcome:
                    raise ValueError("Conflicting cross-source result near the same event date")
                rejected["cross_source_date_duplicate"] += 1
                old["providerBoutId"] = item["providerBoutId"]
                continue
        if key in records:
            old = records[key]
            if old["winner"] and outcome and old["winner"] != outcome:
                raise ValueError(f"Conflicting winner for unique bout {key}")
            rejected["duplicate_bout"] += 1
            if all(sides.values()) and not all(old["telemetry"].values()):
                records[key] = item
        else:
            records[key] = item
    ordered = sorted(records.values(), key=lambda r: (r["date"], r["id"]))
    if ordered:
        ordered[0]["archiveIdentityAudit"] = archive_audit
    return ordered, dict(rejected), path

def aggregated(history):
    seconds = sum(item["own"]["seconds"] for item in history)
    output = []
    for field in ("own", "against"):
        counts = np.sum([item[field]["counts"] for item in history], axis=0)
        rates = counts / seconds * np.array([60, 60, 60, 900, 900, 900, 1])
        landed = counts[1]
        shares = sum(np.array(item[field]["shares"]) * item[field]["counts"][1] for item in history) / landed if landed else np.zeros(3)
        output.extend(rates.tolist() + list(shares))
    return output

def profile(state):
    history = state["telemetry"]
    return {"e": state["elo"], "c": len(history), "s": state["stance"],
            "v": aggregated(history) + aggregated(history[-5:]) if history else None,
            "lastFight": state["lastFight"], "lastTelemetry": history[-1]["date"] if history else None,
            "observedFights": state["fights"], "missingRecentTelemetry": bool(history and history[-1]["date"] < state["lastFight"]),
            "identityUnresolved":state.get("identityUnresolved",False),"unresolvedResults":state.get("unresolvedResults",0),
            "providerIds":sorted(state.get("providerIds",set()))}

def matchup_features(a, b):
    if a["c"] < MIN_HISTORY or b["c"] < MIN_HISTORY or a["v"] is None or b["v"] is None:
        return None
    values = [(a["e"] - b["e"]) / 400, math.log1p(a["c"]) - math.log1p(b["c"])]
    values.extend(np.array(a["v"]) - np.array(b["v"]))
    return np.array(values, dtype=float)

def chronological_features(bouts):
    """Freeze every event-date's features before updating any bout on that date."""
    states = defaultdict(lambda: {"elo": 1000., "telemetry": [], "stance": "Unknown", "lastFight": None,
                                  "fights": 0, "name": None, "history": [], "wins": 0, "losses": 0,
                                  "draws": 0, "noContests": 0, "finishes": 0, "results": [],
                                  "identityUnresolved":False,"unresolvedResults":0,"providerIds":set()})
    rows, days = [], defaultdict(list)
    blocked_archive = set()
    for row in bouts:
        days[row["date"]].append(row)
    for day, events in sorted(days.items()):
        updates = []
        for bout in events:
            a, b = sorted(bout["names"])
            sa, sb = states[a], states[b]
            for key in bout.get("identityUnresolvedSides",[]):
                states[key]["identityUnresolved"] = True
            blocked_archive.update(canonical(name) for name in bout.get("blockedArchiveNames",[]))
            pa, pb = profile(sa), profile(sb)
            p = float(expit(math.log(10) * (sa["elo"] - sb["elo"]) / 400))
            x = matchup_features(pa, pb)
            if bout["winner"]:
                y = int(bout["winner"] == a)
                withheld = pa["identityUnresolved"] or pb["identityUnresolved"] or pa["unresolvedResults"] or pb["unresolvedResults"]
                rows.append({"id": bout["id"], "date": day, "fighter": bout["names"][a], "opponent": bout["names"][b],
                             "y": y, "x": x, "elo": p, "featureAsOf": max(sa["lastFight"] or "", sb["lastFight"] or ""),
                             "forecastable":not bool(withheld),
                             "eligible": not withheld and x is not None and not pa["missingRecentTelemetry"] and not pb["missingRecentTelemetry"],
                             "exclusion": "identity_or_result_unresolved" if withheld else "fewer_than_three_complete_prior_bouts" if x is None else "recent_bout_missing_telemetry" if pa["missingRecentTelemetry"] or pb["missingRecentTelemetry"] else None})
                updates.extend([(a, ELO_K * (y-p)), (b, -ELO_K * (y-p))])
        for key, change in updates:
            states[key]["elo"] += change
        for bout in events:
            for key in bout["names"]:
                opponent = next(n for n in bout["names"] if n != key)
                s = states[key]
                provider = bout.get("providerIds",{}).get(key)
                if provider:
                    s["providerIds"].add(provider)
                s["name"], s["lastFight"] = bout["names"][key], day
                s["fights"] += 1
                s["weightClass"] = bout["weightClass"]
                if bout["winner"]:
                    s["wins" if key == bout["winner"] else "losses"] += 1
                    s["results"].append("W" if key == bout["winner"] else "L")
                    if key == bout["winner"] and any(t in str(bout["method"]).casefold() for t in ("ko", "submission")):
                        s["finishes"] += 1
                else:
                    field = "draws" if bout["resultType"] == "draw" else "unresolvedResults" if bout["resultType"] == "unresolved" else "noContests"
                    s[field] += 1
                    s["results"].append("D" if field == "draws" else "U" if field == "unresolvedResults" else "N")
                stance = bout["stances"][key]
                if stance in STANCES and stance != "Unknown":
                    s["stance"] = stance
                own, against = bout["telemetry"][key], bout["telemetry"][opponent]
                if own and against:
                    s["telemetry"].append({"date": day, "own": own, "against": against})
                s["history"].append([day, round(s["elo"], 6)])
    # A review in a later source does not silently join that provider identity
    # to an older archive profile, and neither profile is forecastable now.
    for key in blocked_archive:
        if key in states:
            states[key]["identityUnresolved"] = True
    return rows, states

def wilson(correct, total):
    if not total:
        return None
    p, z = correct / total, 1.96
    den = 1 + z*z / total
    center = (p + z*z / (2*total)) / den
    margin = z * math.sqrt(p*(1-p)/total + z*z/(4*total*total)) / den
    return [center-margin, center+margin]

def metrics(y, p):
    y, p = np.asarray(y), np.clip(np.asarray(p), 1e-8, 1-1e-8)
    correct = int(np.sum((p >= .5) == y))
    bins = []
    for low in np.arange(0, 1, .1):
        mask = (p >= low) & (p < low+.1+(1e-12 if low > .89 else 0))
        if mask.any():
            wins = int(y[mask].sum())
            bins.append({"lower": round(float(low),1), "upper": round(float(low+.1),1), "games": int(mask.sum()),
                         "meanProbability": float(p[mask].mean()), "observedRate": float(y[mask].mean()),
                         "observedRateInterval": wilson(wins, int(mask.sum()))})
    return {"games": len(y), "correct": correct, "accuracy": float(accuracy_score(y, p >= .5)),
            "accuracyInterval": wilson(correct, len(y)), "logLoss": float(log_loss(y,p,labels=[0,1])),
            "brier": float(brier_score_loss(y,p)), "auc": float(roc_auc_score(y,p)) if len(np.unique(y)) == 2 else None,
            "calibration": bins}

def serialize_gradient(model):
    trees = []
    for estimator in model.estimators_:
        t = estimator[0].tree_
        trees.append({"l":t.children_left.tolist(),"r":t.children_right.tolist(),"f":t.feature.tolist(),"t":t.threshold.tolist(),"v":t.value[:,0,0].tolist()})
    return {"initial":float(logit(model.init_.class_prior_[1])),"learningRate":model.learning_rate,"trees":trees}

def fit_models(rows):
    x,y = np.array([r["x"] for r in rows]),np.array([r["y"] for r in rows])
    # Both orientations stay in the training partition of the same unique bout.
    mirrored,labels = np.concatenate((x,-x)),np.concatenate((y,1-y))
    scaler = StandardScaler().fit(mirrored)
    logistic = LogisticRegression(C=.1,max_iter=2000,fit_intercept=False,random_state=37).fit(scaler.transform(mirrored),labels)
    gradient = GradientBoostingClassifier(n_estimators=80,learning_rate=.035,max_depth=2,min_samples_leaf=35,random_state=37).fit(mirrored,labels)
    return scaler,logistic,gradient

def predictions(models,rows):
    scaler,logistic,gradient = models
    x = np.array([r["x"] for r in rows])
    return {"base_logistic_score":(logistic.predict_proba(scaler.transform(x))[:,1]+1-logistic.predict_proba(scaler.transform(-x))[:,1])/2,
            "gradient_boost_score":(gradient.predict_proba(x)[:,1]+1-gradient.predict_proba(-x)[:,1])/2,
            "elo_score":np.array([r["elo"] for r in rows]),"coinflip":np.full(len(rows),.5)}

def selected_fit(train,selection,calibration):
    models = fit_models(train)
    select_p,select_y = predictions(models,selection),np.array([r["y"] for r in selection])
    trials = [{"logisticWeight":w,"logLoss":float(log_loss(select_y,w*select_p["base_logistic_score"]+(1-w)*select_p["gradient_boost_score"]))} for w in [0,.25,.5,.75,1]]
    weight = min(trials,key=lambda t:(t["logLoss"],-t["logisticWeight"]))["logisticWeight"]
    cal_p,cal_y = predictions(models,calibration),np.array([r["y"] for r in calibration])
    uncal = weight*cal_p["base_logistic_score"]+(1-weight)*cal_p["gradient_boost_score"]
    slope = float(minimize_scalar(lambda s:log_loss(cal_y,expit(s*logit(np.clip(uncal,1e-7,1-1e-7)))),bounds=(.1,3),method="bounded").x)
    return models,weight,slope,trials

def walk_forward(eligible):
    folds = []
    for year in (2022,2023,2024):
        train = [r for r in eligible if r["date"] <= f"{year-2}-12-31"]
        selection = [r for r in eligible if f"{year-1}-01-01" <= r["date"] <= f"{year-1}-06-30"]
        calibration = [r for r in eligible if f"{year-1}-07-01" <= r["date"] <= f"{year-1}-12-31"]
        test = [r for r in eligible if f"{year}-01-01" <= r["date"] <= f"{year}-12-31"]
        if min(map(len,(train,selection,calibration,test))) < 30:
            continue
        fitted,weight,slope,_ = selected_fit(train,selection,calibration)
        scores = predictions(fitted,test)
        forecast = expit(slope*logit(np.clip(weight*scores["base_logistic_score"]+(1-weight)*scores["gradient_boost_score"],1e-7,1-1e-7)))
        folds.append({"testYear":year,"trainThrough":train[-1]["date"],"selectionThrough":selection[-1]["date"],
                      "calibrationThrough":calibration[-1]["date"],"testFrom":test[0]["date"],"testThrough":test[-1]["date"],
                      "logisticWeight":weight,"calibrationSlope":slope,"detailedEligibleOnly":True,
                      "selectedModel":metrics([r["y"] for r in test],forecast),"sameBoutsElo":metrics([r["y"] for r in test],scores["elo_score"])})
    return folds

def event_bootstrap_difference(rows,probabilities):
    grouped = defaultdict(lambda:[0.,0])
    for row,p in zip(rows,probabilities):
        grouped[row["date"]][0] += (p-row["y"])**2-(row["elo"]-row["y"])**2
        grouped[row["date"]][1] += 1
    groups = np.array(list(grouped.values()))
    rng = np.random.default_rng(20261129)
    indexes = rng.integers(0,len(groups),size=(2000,len(groups)))
    draws = groups[indexes,0].sum(axis=1)/groups[indexes,1].sum(axis=1)
    return {"measure":"Routing Brier minus Elo Brier; negative favors routing", "eventDates":len(groups),"resamples":2000,
            "estimate":float(groups[:,0].sum()/groups[:,1].sum()),"percentile95Interval":np.quantile(draws,[.025,.975]).tolist()}

def safe_json(data):
    return json.dumps(data,separators=(",",":"),ensure_ascii=False,allow_nan=False)

def predict_exported(bundle, a, b):
    """Pure inference on the JSON artifact, shared by the dashboard exporter."""
    if a is None or b is None or a.get("identityUnresolved") or b.get("identityUnresolved") or a.get("unresolvedResults") or b.get("unresolvedResults"):
        return None
    result = {"elo_score": float(expit(math.log(10)*(a["e"]-b["e"])/400)),
              "base_logistic_score": None, "gradient_boost_score": None, "ensemble_score": None}
    values = matchup_features(a,b)
    if values is None or a["missingRecentTelemetry"] or b["missingRecentTelemetry"]:
        return result
    model = bundle["models"]["logistic"]
    def logistic(x):
        return float(expit(np.sum((x-np.array(model["mean"]))/np.array(model["scale"])*np.array(model["coefficients"]))+model["intercept"]))
    tree_model = bundle["models"]["gradient"]
    def gradient(x):
        value = tree_model["initial"]
        for tree in tree_model["trees"]:
            node = 0
            while tree["l"][node] != -1:
                node = tree["l"][node] if np.float32(x[tree["f"][node]]) <= tree["t"][node] else tree["r"][node]
            value += tree_model["learningRate"]*tree["v"][node]
        return float(expit(value))
    result["base_logistic_score"] = (logistic(values)+1-logistic(-values))/2
    result["gradient_boost_score"] = (gradient(values)+1-gradient(-values))/2
    chosen = bundle["models"]["ensemble"]
    raw = chosen["logisticWeight"]*result["base_logistic_score"]+(1-chosen["logisticWeight"])*result["gradient_boost_score"]
    result["ensemble_score"] = float(expit(chosen["calibrationSlope"]*logit(np.clip(raw,1e-7,1-1e-7))))
    return result

def build(source,output,supplements=(),as_of=None):
    bouts,rejected,source_path = read_bouts(source,supplements,as_of)
    rows,states = chronological_features(bouts)
    eligible = [r for r in rows if r["eligible"]]
    train = [r for r in eligible if r["date"] <= TRAIN_END]
    selection = [r for r in eligible if TRAIN_END < r["date"] <= SELECT_END]
    calibration = [r for r in eligible if SELECT_END < r["date"] <= CALIBRATE_END]
    holdout = [r for r in eligible if r["date"] > CALIBRATE_END]
    if min(map(len,[train,selection,calibration,holdout])) < 30:
        raise ValueError("Each chronological partition needs 30 unique eligible bouts; no output overwritten.")
    # Positive calibration slope/no intercept preserves P(A,B)=1-P(B,A).
    models,weight,slope,trials = selected_fit(train,selection,calibration)
    hold_p = predictions(models,holdout)
    hold_p["ensemble_score"] = expit(slope*logit(np.clip(weight*hold_p["base_logistic_score"]+(1-weight)*hold_p["gradient_boost_score"],1e-7,1-1e-7)))
    evaluated = {key:metrics([r["y"] for r in holdout],p) for key,p in hold_p.items()}
    # A 50% probability benchmark makes no directional pick. Its arbitrary
    # lexicographic tie-break accuracy is deliberately not presented as skill.
    for key in ("accuracy", "correct", "accuracyInterval"):
        evaluated["coinflip"][key] = None
    all_holdout = [r for r in rows if r["date"] > CALIBRATE_END]
    scored_holdout = [r for r in all_holdout if r["forecastable"]]
    withheld_holdout = [r for r in all_holdout if not r["forecastable"]]
    fallback = [r for r in scored_holdout if not r["eligible"]]
    detail_by_id = {r["id"]: float(hold_p["ensemble_score"][i]) for i,r in enumerate(holdout)}
    routed = [detail_by_id.get(r["id"], r["elo"]) for r in scored_holdout]
    routed_by_id = {r["id"]:p for r,p in zip(scored_holdout,routed)}
    routing_report = {"allDecidedBouts":len(all_holdout),"detailedEligibleBouts":len(holdout),
                      "scoredBouts":len(scored_holdout),"withheldIdentityOrResultBouts":len(withheld_holdout),
                      "metricScope":"Scored decided bouts; unresolved identity/results are withheld and counted separately.",
                      "detailedCoverage":len(holdout)/len(all_holdout),"fallbackBouts":len(fallback),
                      "exclusions":dict(Counter(r["exclusion"] for r in all_holdout if not r["eligible"])),
                      "policy":"Calibrated selected model for eligible bouts; fixed-K Elo otherwise",
                      "allBoutsMetrics":metrics([r["y"] for r in scored_holdout],routed),
                      "allBoutsEloBaseline":metrics([r["y"] for r in scored_holdout],[r["elo"] for r in scored_holdout]),
                      "fallbackSubgroupMetrics":metrics([r["y"] for r in fallback],[r["elo"] for r in fallback]) if fallback else None}
    routing_report["pairedEventBootstrap"] = event_bootstrap_difference(scored_holdout,routed)
    scaler,logistic,gradient = models
    model_payload = {"logistic":{"mean":scaler.mean_.tolist(),"scale":scaler.scale_.tolist(),"coefficients":logistic.coef_[0].tolist(),"intercept":0},
                     "gradient":serialize_gradient(gradient),"ensemble":{"logisticWeight":weight,"calibrationSlope":slope}}
    fingerprint = hashlib.sha256(safe_json(model_payload).encode()).hexdigest()
    source_hash = hashlib.sha256(source_path.read_bytes()).hexdigest()
    try:
        commit = subprocess.check_output(["git","-C",str(source_path.parent),"rev-parse","HEAD"],text=True).strip()
    except (subprocess.CalledProcessError,FileNotFoundError):
        commit = None
    partitions = {name:{"games":len(part),"from":part[0]["date"],"through":part[-1]["date"],"idsHash":hashlib.sha256("\n".join(r["id"] for r in part).encode()).hexdigest()}
                  for name,part in [("train",train),("selection",selection),("calibration",calibration),("holdout",holdout)]}
    source_provenance = [{"path": source_path.name, "sha256": source_hash, "repository": "https://github.com/rclavey/ufc", "commit": commit}]
    for supplement in supplements:
        supplement_path = Path(supplement)
        supplement_payload = json.loads(supplement_path.read_text())
        source_provenance.append({"path": supplement_path.name, "role":"supplement", "sha256": hashlib.sha256(supplement_path.read_bytes()).hexdigest(),
                                  "metadata": {k:v for k,v in supplement_payload.items() if k != "bouts"}})
    if IDENTITY_REPAIRS_PATH.exists():
        source_provenance.append({"path":IDENTITY_REPAIRS_PATH.name,"role":"identity_repairs",
            "sha256":hashlib.sha256(IDENTITY_REPAIRS_PATH.read_bytes()).hexdigest(),"metadata":json.loads(IDENTITY_REPAIRS_PATH.read_text())})
    all_sources_hash = hashlib.sha256(safe_json(source_provenance).encode()).hexdigest()
    report = {"protocol":"Frozen chronological model; one row per unique bout; perspectives grouped; features strictly before event date",
              "partitions":partitions,"modelSha256":fingerprint,"featureSchemaSha256":hashlib.sha256(safe_json(FEATURES).encode()).hexdigest(),
              "sourceProvenance":source_provenance,"allSourcesSha256":all_sources_hash,
              "runtime":{"python":platform.python_version(),"numpy":np.__version__,"scipy":scipy.__version__,"scikitLearn":sklearn.__version__},
              "identityResolution":"Archived data have no athlete IDs. Supplement joins require the recorded provider-ID bridge with normalized-name and DOB evidence, including explicitly documented legacy January-month parser discrepancies. Unverified names that overlap archive identities are quarantined, as are review conflicts; their archive profiles are unavailable for current forecasts. Genuinely new names remain separate profiles. Conflicting supplied provider IDs fail the build.",
              "archiveIdentityAudit":bouts[0].get("archiveIdentityAudit",{}),
              "selectionTrials":trials,"calibrationSlope":slope,"holdout":evaluated,
              "routing":routing_report,
              "walkForward":walk_forward(eligible),
              "marketBaseline":{"available":False,"reason":"Archived odds are placeholders; no verified contemporaneous odds series available."},
              "limitations":["Retrospective evaluation; prospective performance is not yet established.","UFC detailed-model validation does not establish cross-promotion performance.",
                "Source/result corrections can change history; preserve the input hashes.","Accuracy interval is descriptive binomial uncertainty; bouts can be dependent.",
                "Features omit unrecorded injury, weight-cut and short-notice changes.","No betting-profit or market-edge claim is supported."],
              "excludedMetadata":{"age":"Archived DOB parser misread abbreviated months; historical ages are untrusted.",
                                  "stance":"Scraped current profile without dated historical stance evidence; descriptive only.",
                                  "heightReach":"No timestamped pre-bout profile history available."},
              "rawBouts":len(bouts),"decidedBouts":len(rows),"eligibleBouts":len(eligible),"rejected":rejected}
    profiles = {s["name"]:profile(s) for s in states.values() if s["name"]}
    snapshot_hash = hashlib.sha256(safe_json({"models":model_payload,"features":FEATURES,"profiles":profiles,
        "resultsAsOf":bouts[-1]["date"],"allSourcesSha256":all_sources_hash,"minimumHistory":MIN_HISTORY,
        "routing":"ufc-v2-complete-recent-telemetry-known-identity-global-snapshot-cutoff","eloK":ELO_K}).encode()).hexdigest()
    report["snapshotSha256"] = snapshot_hash
    bundle = {"schemaVersion":2,"meta":{"generatedAt":datetime.now(timezone.utc).isoformat(),"version":"mma-chronological-v2","modelSha256":fingerprint,
               "snapshotSha256":snapshot_hash,
               "featuresAsOf":max(p["lastTelemetry"] for p in profiles.values() if p["lastTelemetry"]),"resultsAsOf":bouts[-1]["date"],
               "source":"Archived UFCStats unique bouts with separately attributed completed-result supplements","sourceSha256":source_hash,"sourceCommit":commit,"allSourcesSha256":all_sources_hash,
               "fighterCount":len(profiles),"componentCount":3,"minimumTelemetryBouts":MIN_HISTORY,"eloK":ELO_K},
              "features":{"names":FEATURES,"profile":list(PROFILE_FEATURES),"stances":list(STANCES)},
              "models":model_payload,"fighters":profiles,"evaluation":report,"metrics":evaluated,"scenarios":{}}
    output = Path(output)
    output.parent.mkdir(parents=True,exist_ok=True)
    output.write_text(safe_json(bundle),encoding="utf-8")
    output.with_name("ufc-evaluation.json").write_text(json.dumps(report,indent=2,allow_nan=False),encoding="utf-8")
    with output.with_name("ufc-holdout-predictions.csv").open("w",newline="",encoding="utf-8") as handle:
        writer = csv.DictWriter(handle,fieldnames=["bout_id","date","fighter","opponent","feature_as_of","outcome",*hold_p,"model_sha256"])
        writer.writeheader()
        for i,r in enumerate(holdout):
            writer.writerow({"bout_id":r["id"],"date":r["date"],"fighter":r["fighter"],"opponent":r["opponent"],"feature_as_of":r["featureAsOf"],"outcome":r["y"],
                             "model_sha256":fingerprint,**{key:float(p[i]) for key,p in hold_p.items()}})
    with output.with_name("ufc-routing-holdout.csv").open("w",newline="",encoding="utf-8") as handle:
        writer = csv.DictWriter(handle,fieldnames=["bout_id","date","fighter","opponent","feature_as_of","outcome","route","exclusion","probability","elo_probability","model_sha256"])
        writer.writeheader()
        for i,r in enumerate(all_holdout):
            writer.writerow({"bout_id":r["id"],"date":r["date"],"fighter":r["fighter"],"opponent":r["opponent"],"feature_as_of":r["featureAsOf"],
                             "outcome":r["y"],"route":"withheld" if not r["forecastable"] else "detailed" if r["eligible"] else "elo","exclusion":r["exclusion"],"probability":routed_by_id.get(r["id"]),"elo_probability":r["elo"],"model_sha256":fingerprint})
    parity = [{"fighter":r["fighter"],"opponent":r["opponent"],"x":r["x"].tolist(),"probabilities":{key:float(p[i]) for key,p in hold_p.items() if key != "coinflip"}} for i,r in enumerate(holdout[:20])]
    output.with_name("ufc-parity-fixtures.json").write_text(safe_json(parity),encoding="utf-8")
    print(json.dumps({"bundle":str(output),"modelSha256":fingerprint,"partitions":partitions,"holdout":{k:{a:v for a,v in x.items() if a != "calibration"} for k,x in evaluated.items()}},indent=2))
    return bundle,states

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source",type=Path,required=True,help="Pinned rclavey/ufc checkout or raw ufc_data.csv")
    parser.add_argument("--output",type=Path,default=ROOT/"data"/"ufc-model.json")
    parser.add_argument("--supplement",type=Path,action="append",default=[],help="JSON completed bouts; absent telemetry stays absent")
    parser.add_argument("--as-of",help="Exclude bouts after this ISO date")
    args = parser.parse_args()
    build(args.source,args.output,args.supplement,args.as_of)

if __name__ == "__main__":
    main()
