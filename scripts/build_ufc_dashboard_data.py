#!/usr/bin/env python3
"""Export current UFC dashboard and upcoming forecasts from the evaluated model.

The older cross-promotion export is preserved as a dated archive. It is never
mixed into the new rating scale or evaluated probability stream.
"""
from __future__ import annotations
import argparse
import hashlib
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from build_ufc_model_bundle import IDENTITY_REPAIRS_PATH, bout_id, canonical, chronological_features, predict_exported, profile, read_bouts, safe_json

ROOT = Path(__file__).resolve().parents[1]
LABELS = {"ensemble_score":"Calibrated selected model", "base_logistic_score":"Regularized logistic",
          "gradient_boost_score":"Gradient boost", "elo_score":"Elo baseline"}

def recent_streak(results):
    if not results or results[-1] not in ("W","L"):
        return results[-1] if results else "-"
    last, count = results[-1], 0
    for value in reversed(results):
        if value != last:
            break
        count += 1
    return f"{last}{count}"

def make_fighters(states):
    fighters = []
    for state in states.values():
        if not state["name"]:
            continue
        p = profile(state)
        v = p["v"]
        wins, losses = state["wins"], state["losses"]
        peak_date, peak = max(state["history"], key=lambda item:item[1])
        recent = [result for result in state["results"][-5:] if result in ("W","L")]
        fighters.append({"name":state["name"],"weightClass":state.get("weightClass","Unknown"),
            "currentRating":round(state["elo"],3),"peakRating":round(peak,3),"peakDate":peak_date,
            "lastFight":state["lastFight"],"fights":state["fights"],"wins":wins,"losses":losses,
            "draws":state["draws"],"noContests":state["noContests"],"winPct":round(wins/(wins+losses)*100,1) if wins+losses else None,
            "finishPct":round(state["finishes"]/wins*100,1) if wins else 0,"streak":recent_streak(state["results"]),
            "form":"".join(state["results"][-5:]),"ratingTrend":round(state["elo"]-state["history"][max(0,len(state["history"])-4)][1],2),
            "lastOrganizer":"UFC","organizations":["UFC"],"recentWinRate":recent.count("W")/len(recent) if recent else None,
            "hasAdvancedStats":bool(v),"detailedEligible":p["c"]>=3 and not p["missingRecentTelemetry"],"telemetryBouts":p["c"],
            "lastTelemetry":p["lastTelemetry"],"missingRecentTelemetry":p["missingRecentTelemetry"],
            "style":p["s"],"ageAtLastFight":None,
            "strikesLandedPerMin":round(v[1],2) if v else None,"strikesAbsorbedPerMin":round(v[11],2) if v else None,
            "strikingAccuracy":round(v[1]/v[2]*100,1) if v and v[2] else None,
            "takedownsPer15":round(v[3],2) if v else None,"takedownAccuracy":round(v[3]/v[4]*100,1) if v and v[4] else None,
            "submissionAttemptsPer15":round(v[5],2) if v else None,"controlPct":round(v[6]*100,1) if v else None,
            "history":state["history"]})
    return sorted(fighters,key=lambda f:(-f["currentRating"],f["name"]))

def schedule_events(supplements, upcoming=None):
    events, sources = {}, []
    paths = list(supplements) + ([upcoming] if upcoming else [])
    for path in paths:
        payload = json.loads(Path(path).read_text())
        rows = payload.get("upcomingEvents", payload.get("events",[]))
        if isinstance(rows,dict):
            rows = rows.get("events",[])
        for event in rows:
            events[str(event.get("id") or event.get("name"))] = event
        if rows:
            sources.append({"file":Path(path).name,"sha256":hashlib.sha256(Path(path).read_bytes()).hexdigest()})
    return list(events.values()), sources

def make_cards(events, bundle, fighters, as_of, now=None):
    now = now or datetime.now(timezone.utc)
    names = {canonical(f["name"]):f["name"] for f in fighters}
    profiles = {canonical(name):p for name,p in bundle["fighters"].items()}
    provider_names = {}
    for name,p in bundle["fighters"].items():
        for provider in p.get("providerIds",[]):
            if provider in provider_names and provider_names[provider] != name:
                raise ValueError("Conflicting provider identities in exported fighter profiles")
            provider_names[provider] = name
    cards, discarded = [], {"completedOrPast":0,"unconfirmed":0}
    for event in events:
        date = str(event.get("date", ""))[:10]
        card = {"date":date,"organizer":"UFC","event":event.get("name","UFC card"),"eventId":str(event.get("id","")),"predicted":[],"insufficient":[]}
        for bout in event.get("competitions",[]):
            bout_date = str(bout.get("date") or event.get("date") or "")[:10]
            status = bout.get("status",{}).get("type",{})
            scheduled_at = bout.get("date") or event.get("date")
            try:
                scheduled = datetime.fromisoformat(str(scheduled_at).replace("Z","+00:00"))
                if scheduled.tzinfo is None:
                    raise ValueError("No timezone")
            except (ValueError,TypeError):
                scheduled = None
            if status.get("completed") or status.get("state") == "post" or (scheduled and scheduled <= now) or (scheduled is None and bout_date < as_of):
                discarded["completedOrPast"] += 1
                continue
            competitors = bout.get("competitors",[])
            if len(competitors) != 2:
                discarded["unconfirmed"] += 1
                continue
            raw_names = [c.get("athlete",{}).get("displayName") or c.get("athlete",{}).get("fullName","") for c in competitors]
            provider_ids = [f'espn:{c.get("id") or c.get("athlete",{}).get("id") or ""}' for c in competitors]
            raw_names = [provider_names.get(provider,name) for provider,name in zip(provider_ids,raw_names)]
            a_key,b_key = map(canonical,raw_names)
            a,b = names.get(a_key,raw_names[0]),names.get(b_key,raw_names[1])
            pa,pb = profiles.get(a_key),profiles.get(b_key)
            if any(p and p.get("providerIds") and provider not in p["providerIds"] for p,provider in zip((pa,pb),provider_ids)):
                pa,pb = None,None
            common = {"fighterOne":a,"fighterTwo":b,"eventId":card["eventId"],"boutId":str(bout.get("id","")),
                      "date":bout_date,"scheduledAt":bout.get("date") or event.get("date"),"modelSha256":bundle["meta"]["modelSha256"],
                      "dataAsOf":bundle["meta"]["resultsAsOf"],"source":"ESPN scheduled event feed"}
            if not a_key or not b_key or a_key==b_key or "tba" in (a_key,b_key) or pa is None or pb is None:
                card["insufficient"].append({**common,"reason":"A confirmed fighter has no matched completed-bout history. No probability published."})
                continue
            scores = predict_exported(bundle,pa,pb)
            if scores is None:
                card["insufficient"].append({**common,"reason":"Fighter identity or a completed outcome requires verification. No probability published."})
                continue
            if bout_date <= max(bundle["meta"]["resultsAsOf"],pa["lastFight"],pb["lastFight"]):
                card["insufficient"].append({**common,"reason":"Snapshot is not earlier than the requested bout."})
                continue
            detailed = scores["ensemble_score"] is not None
            probability = scores["ensemble_score"] if detailed else scores["elo_score"]
            favorite_is_a = probability >= .5
            signals = [{"label":LABELS[key],"value":value if favorite_is_a else 1-value} for key,value in scores.items() if value is not None]
            card["predicted"].append({**common,"probabilityOne":probability,"probabilityTwo":1-probability,
                "eloProbabilityOne":scores["elo_score"],"advancedEnsembleProbabilityOne":scores["ensemble_score"],
                "favorite":a if favorite_is_a else b,"favoriteProbability":max(probability,1-probability),
                "probabilityGap":abs(2*probability-1)*100,"signals":signals,"agreement":sum(s["value"]>=.5 for s in signals),
                "availableSignals":len(signals),"modelType":"Calibrated model" if detailed else "Elo only",
                "availabilityReason":"Complete recent telemetry" if detailed else "Fewer than three complete prior bouts or missing recent telemetry",
                "telemetryDates":[pa["lastTelemetry"],pb["lastTelemetry"]]})
        if card["predicted"] or card["insufficient"]:
            card["predicted"].sort(key=lambda f:-f["favoriteProbability"])
            cards.append(card)
    return sorted(cards,key=lambda c:(c["date"],c["event"])),discarded

def update_forecast_ledger(path,cards,bouts,bundle,now=None,schedule_sources=()):
    """Append genuine future forecasts; settle outcomes without changing predictions."""
    now = now or datetime.now(timezone.utc)
    issued = now.isoformat()
    path = Path(path)
    ledger = json.loads(path.read_text()) if path.exists() else {"schemaVersion":1,"records":[]}
    records = ledger["records"]
    ledger["scoringPolicy"] = "For overall prospective performance, count the latest genuinely pre-start, nonwithdrawn snapshot once per provider bout and confirmed participant pair. Report model versions separately; changed opponents do not settle an earlier fixture. Withdrawn prepublication validation records remain in the audit trail and never count as issued public predictions."
    schedule_hash = hashlib.sha256(safe_json(schedule_sources).encode()).hexdigest()
    by_provider = {b["providerBoutId"]:b for b in bouts if b["providerBoutId"]}
    by_identity = {b["id"]:b for b in bouts}
    for record in records:
        if record.get("settlement") or record.get("withdrawal"):
            continue
        result = by_provider.get(record["boutId"]) or by_identity.get(bout_id(record["date"],record["fighterOne"],record["fighterTwo"]))
        pair = {canonical(record["fighterOne"]),canonical(record["fighterTwo"])}
        if result and set(result["names"]) != pair:
            record["fixtureStatus"] = "Opponent changed; this original forecast is excluded from outcome scoring."
            continue
        if result and result["resultType"] != "unresolved":
            record["settlement"] = {"recordedAt":issued,"resultDate":result["date"],"resultType":result["resultType"],
                "outcome":int(result["winner"]==canonical(record["fighterOne"])) if result["winner"] else None,"source":result["source"]}
    existing = {r["forecastId"] for r in records}
    omissions,new_count = [],0
    for card in cards:
        for fight in card["predicted"]:
            try:
                scheduled = datetime.fromisoformat(str(fight["scheduledAt"]).replace("Z","+00:00"))
                if scheduled.tzinfo is None:
                    raise ValueError("No timezone")
            except (ValueError,TypeError):
                omissions.append({"boutId":fight.get("boutId"),"reason":"No confirmed start timestamp with timezone"})
                continue
            if scheduled <= now or not fight.get("boutId") or not fight.get("eventId"):
                omissions.append({"boutId":fight.get("boutId"),"reason":"Fixture is no longer future or provider identity is missing"})
                continue
            pair_key = "|".join(sorted((canonical(fight["fighterOne"]),canonical(fight["fighterTwo"]))))
            identity = f'{fight["eventId"]}|{fight["boutId"]}|{pair_key}|{scheduled.isoformat()}|{bundle["meta"]["snapshotSha256"]}|{schedule_hash}'
            identifier = hashlib.sha256(identity.encode()).hexdigest()
            if identifier in existing:
                continue
            records.append({"forecastId":identifier,"issuedAt":issued,"scheduledAt":scheduled.isoformat(),
                "eventId":fight["eventId"],"boutId":fight["boutId"],"event":card["event"],"date":fight["date"],
                "fighterOne":fight["fighterOne"],"fighterTwo":fight["fighterTwo"],"probabilityOne":fight["probabilityOne"],
                "route":fight["modelType"],"modelSha256":bundle["meta"]["modelSha256"],"sourceSha256":bundle["meta"]["allSourcesSha256"],
                "snapshotSha256":bundle["meta"]["snapshotSha256"],"scheduleSha256":schedule_hash,
                "resultsAsOf":bundle["meta"]["resultsAsOf"],"telemetryDates":fight["telemetryDates"],"settlement":None})
            existing.add(identifier);new_count += 1
    ledger["lastCheckedAt"] = issued
    ledger["lastRun"] = {"newForecasts":new_count,"omissions":omissions}
    path.write_text(json.dumps(ledger,indent=2,ensure_ascii=False,allow_nan=False),encoding="utf-8")
    return ledger

def build(source,model,output,supplements=(),as_of=None,upcoming=None):
    bundle = json.loads(Path(model).read_text())
    if bundle.get("schemaVersion") != 2:
        raise ValueError("Build the evaluated v2 model before building the dashboard.")
    day = as_of or datetime.now(timezone.utc).date().isoformat()
    bouts,rejected,path = read_bouts(source,supplements,day)
    if hashlib.sha256(path.read_bytes()).hexdigest() != bundle["meta"]["sourceSha256"]:
        raise ValueError("Raw source differs from the evaluated model source.")
    expected = [p for p in bundle["evaluation"]["sourceProvenance"][1:] if p.get("role") != "identity_repairs"]
    actual = [{"path":Path(p).name,"sha256":hashlib.sha256(Path(p).read_bytes()).hexdigest()} for p in supplements]
    if [{"path":p["path"],"sha256":p["sha256"]} for p in expected] != actual:
        raise ValueError("Supplement sources differ from the evaluated model source.")
    identity_sources = [p for p in bundle["evaluation"]["sourceProvenance"] if p.get("role") == "identity_repairs"]
    if identity_sources and (not IDENTITY_REPAIRS_PATH.exists() or hashlib.sha256(IDENTITY_REPAIRS_PATH.read_bytes()).hexdigest() != identity_sources[0]["sha256"]):
        raise ValueError("Identity repair evidence differs from the evaluated source.")
    _,states = chronological_features(bouts)
    fighters = make_fighters(states)
    for state in states.values():
        if state["name"] and safe_json(profile(state)) != safe_json(bundle["fighters"].get(state["name"])):
            raise ValueError("Profile/model snapshots differ; rebuild the model and dashboard with matching --as-of.")
    events,schedule_sources = schedule_events(supplements,upcoming)
    cards,discarded = make_cards(events,bundle,fighters,day)
    latest = bouts[-1]["date"]
    current_cutoff = (datetime.fromisoformat(latest)-timedelta(days=730)).date().isoformat()
    detailed = sum(all(b["telemetry"].values()) for b in bouts)
    payload = {"meta":{"generatedAt":datetime.now(timezone.utc).isoformat(),"latestFightDate":latest,
        "fighterCount":len(fighters),"fightCount":len(bouts),"organizerCount":1,"ufcFighterCount":len(fighters),
        "detailedProfileCount":sum(f["hasAdvancedStats"] for f in fighters),"cardCount":len(cards),
        "predictedFightCount":sum(len(c["predicted"]) for c in cards),"insufficientFightCount":sum(len(c["insufficient"]) for c in cards),
        "source":"Verified UFC analysis scope; records refer to the collected UFC dataset, not complete professional MMA careers.",
        "modelSha256":bundle["meta"]["modelSha256"],"snapshotSha256":bundle["meta"]["snapshotSha256"],"modelVersion":bundle["meta"]["version"],"featuresAsOf":bundle["meta"]["featuresAsOf"],
        "scheduleSources":schedule_sources,"discardedSchedules":discarded,
        "archive":{"path":"data/ufc-dashboard-archive.json","generatedAt":"2026-11-02T02:04:19.283934+00:00","status":"Historical broad MMA snapshot; not used for current predictions."}},
        "organizers":[{"name":"UFC","fightCount":len(bouts),"fighterCount":len(fighters),
            "currentFighterCount":sum(f["lastFight"]>=current_cutoff for f in fighters),"latestFightDate":latest,
            "startingElo":1000,"ruleset":"UFC recorded bouts","isPrimary":True}],
        "fighters":fighters,"cards":cards,"eloBins":[],
        "telemetryCoverage":[{"organizer":"UFC","detailedRows":detailed,"eligibleRows":bundle["evaluation"]["eligibleBouts"],
            "status":"detailed_stats_available","sources":"Pinned UFCStats archive and attributed ESPN supplement"}]}
    Path(output).write_text(safe_json(payload),encoding="utf-8")
    update_forecast_ledger(Path(output).with_name("ufc-forecast-ledger.json"),cards,bouts,bundle,schedule_sources=schedule_sources)
    print(json.dumps({"fighters":len(fighters),"resultsThrough":latest,"cards":len(cards),"forecasts":payload["meta"]["predictedFightCount"],"modelSha256":bundle["meta"]["modelSha256"]},indent=2))
    return payload

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source",type=Path,required=True)
    parser.add_argument("--model",type=Path,default=ROOT/"data"/"ufc-model.json")
    parser.add_argument("--output",type=Path,default=ROOT/"data"/"ufc-dashboard.json")
    parser.add_argument("--supplement",type=Path,action="append",default=[])
    parser.add_argument("--as-of")
    parser.add_argument("--upcoming",type=Path,help="Separately captured ESPN upcoming event feed")
    args = parser.parse_args()
    build(args.source,args.model,args.output,args.supplement,args.as_of,args.upcoming)

if __name__ == "__main__":
    main()
