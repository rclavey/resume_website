#!/usr/bin/env python3
"""Refresh completed UFC telemetry through ordinary public ESPN endpoints.

Example:
    python scripts/refresh_ufc_espn.py --source /path/to/ufc_data.csv \
        --output data/ufc-espn-supplement.json --start-date 2026-07-01 \
        --end-date 2026-11-30 --upcoming-end-date 2027-01-31

The archive is used only to build an auditable identity bridge. Unresolved
identities remain unresolved; this collector never authorizes a name-only join.
Missing values remain null. Source bodies are cached by URL, with checksums and
retrieval timestamps. Requests use at most six workers and one retry. Scoreboards
are refreshed unless an explicit local snapshot file is supplied.
"""
import argparse
import collections
import concurrent.futures
import csv
import datetime as dt
import hashlib
import json
import math
from pathlib import Path
import re
import time
import unicodedata
import urllib.request

parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
parser.add_argument('--source', type=Path, required=True, help='Historical UFC raw CSV, used for identity evidence')
parser.add_argument('--output', type=Path, required=True, help='Destination supplemental JSON')
parser.add_argument('--source-repository', default='https://github.com/rclavey/ufc')
parser.add_argument('--source-commit', help='Optional exact revision containing the input archive')
parser.add_argument('--start-date', type=dt.date.fromisoformat, help='First completed-event date; default is day after latest archive date')
parser.add_argument('--end-date', type=dt.date.fromisoformat, default=dt.datetime.now(dt.timezone.utc).date())
parser.add_argument('--upcoming-end-date', type=dt.date.fromisoformat, help='Last upcoming-card date; default is end date plus 62 days')
parser.add_argument('--cache-dir', type=Path, help='Optional reusable raw-payload cache directory')
parser.add_argument('--scoreboard-file', type=Path, help='Optional previously captured raw scoreboard JSON for an offline rebuild')
parser.add_argument('--upcoming-file', type=Path, help='Optional captured upcoming wrapper with events, sourceUrl, capturedAt, sha256')
args = parser.parse_args()
raw_source = args.source
out = args.output
out.parent.mkdir(parents=True, exist_ok=True)
CACHE = args.cache_dir or out.parent / '.ufc-espn-cache'
CACHE.mkdir(parents=True, exist_ok=True)
CAPTURED = dt.datetime.now(dt.timezone.utc).isoformat()
BASE = 'https://sports.core.api.espn.com/v2/sports/mma'


def source_record(url, digest, error):
    cache = CACHE / (hashlib.sha256(url.encode()).hexdigest() + '.json')
    meta = cache.with_suffix('.meta.json')
    if meta.exists():
        details = json.loads(meta.read_text())
        captured = details.get('capturedAt')
        basis = 'network retrieval timestamp'
    elif cache.exists():
        captured = dt.datetime.fromtimestamp(cache.stat().st_mtime, dt.timezone.utc).isoformat()
        basis = 'legacy cache file modification time; approximate retrieval timestamp'
    else:
        captured, basis = None, None
    return {'url': url, 'sha256': digest, 'capturedAt': captured, 'retrievalTimeBasis': basis, 'error': error}


def canonical(value):
    return re.sub('[^a-z0-9]', '', ''.join(c for c in unicodedata.normalize('NFKD', value.lower()) if not unicodedata.combining(c)))

def valid_payload(url, payload):
    if not isinstance(payload, dict) or not payload or payload.get('error'):
        return False
    if '/statistics?' in url:
        return bool(flatten_stats(payload))
    if '/athletes/' in url and '/competitions/' not in url:
        return bool(payload.get('fullName'))
    if '/scoreboard?' in url:
        return isinstance(payload.get('events'), list)
    return True


def complete_for_cache(url, payload):
    if '/statistics?' not in url:
        return True
    stats = flatten_stats(payload)
    required = ('knockDowns','sigStrikesAttempted','sigStrikesLanded','takedownsAttempted','takedownsLanded','submissions','timeInControl')
    locations = [f'sig{position}{target}StrikesLanded' for position in ('Distance','Clinch','Ground') for target in ('Head','Body','Leg')]
    return all(number(stats.get(key)) is not None for key in (*required,*locations))


def fetch(url, refresh=False, ttl_seconds=86400):
    cache = CACHE / (hashlib.sha256(url.encode()).hexdigest() + '.json')
    if cache.exists() and not refresh and time.time() - cache.stat().st_mtime < ttl_seconds:
        try:
            content = cache.read_bytes()
            payload = json.loads(content)
            if valid_payload(url, payload) and complete_for_cache(url, payload):
                return payload, hashlib.sha256(content).hexdigest(), None
        except (ValueError, OSError):
            pass
    error = None
    for attempt in range(2):
        try:
            with urllib.request.urlopen(url, timeout=20) as r:
                content = r.read()
            obj = json.loads(content)
            if not valid_payload(url, obj):
                raise ValueError('Endpoint returned empty or invalid required payload; response not cached')
            cache.write_bytes(content)
            digest = hashlib.sha256(content).hexdigest()
            cache.with_suffix('.meta.json').write_text(json.dumps({'url':url, 'sha256':digest, 'capturedAt':dt.datetime.now(dt.timezone.utc).isoformat()}))
            return obj, digest, None
        except Exception as exc:
            error = f'{type(exc).__name__}: {exc}'
            if attempt == 0:
                time.sleep(0.3)
    return None, None, error

def flatten_stats(payload):
    if not payload:
        return {}
    return {s['name']: s.get('value') for c in payload.get('splits', {}).get('categories', []) for s in c.get('stats', [])}

def number(x):
    try:
        v = float(x)
        return v if math.isfinite(v) else None
    except (ValueError, TypeError):
        return None

with raw_source.open() as f:
    raw_rows = list(csv.DictReader(f))
source_names = collections.defaultdict(set)
source_dobs = collections.defaultdict(collections.Counter)
for row in raw_rows:
    for side in ('one', 'two'):
        name = row[f'fighter_{side}']
        source_names[canonical(name)].add(name)
        days = number(row.get(f'fighter_{side}_age_days'))
        if days is not None:
            try:
                birth = dt.date.fromisoformat(row['date']) - dt.timedelta(days=int(days))
                source_dobs[name][birth.isoformat()] += 1
            except ValueError:
                pass

first_date = args.start_date or (max(dt.date.fromisoformat(row['date']) for row in raw_rows) + dt.timedelta(days=1))
if first_date > args.end_date:
    parser.error('--start-date must not be later than --end-date')
SCOREBOARD_URL = f'https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard?dates={first_date:%Y%m%d}-{args.end_date:%Y%m%d}&limit=1000'
if args.scoreboard_file:
    scoreboard_bytes = args.scoreboard_file.read_bytes()
    scoreboard = json.loads(scoreboard_bytes)
    scoreboard_digest = hashlib.sha256(scoreboard_bytes).hexdigest()
    scoreboard_source = {'url':SCOREBOARD_URL, 'sha256':scoreboard_digest,
                         'capturedAt':dt.datetime.fromtimestamp(args.scoreboard_file.stat().st_mtime,dt.timezone.utc).isoformat(),
                         'retrievalTimeBasis':'supplied snapshot file modification time; approximate retrieval timestamp', 'error':None}
else:
    scoreboard, scoreboard_digest, scoreboard_error = fetch(SCOREBOARD_URL, refresh=True)
    if scoreboard_error:
        raise RuntimeError(f'Completed scoreboard fetch failed: {scoreboard_error}')
    scoreboard_source = source_record(SCOREBOARD_URL, scoreboard_digest, None)

upcoming_end = args.upcoming_end_date or (args.end_date + dt.timedelta(days=62))
if upcoming_end < args.end_date:
    parser.error('--upcoming-end-date must be on or after --end-date')
UPCOMING_URL = f'https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard?dates={args.end_date:%Y%m%d}-{upcoming_end:%Y%m%d}&limit=1000'
if args.upcoming_file:
    upcoming_wrapper = json.loads(args.upcoming_file.read_text())
    upcoming_events = upcoming_wrapper['events']
    upcoming_source = {k:v for k,v in upcoming_wrapper.items() if k != 'events'}
else:
    upcoming_data, upcoming_digest, upcoming_error = fetch(UPCOMING_URL, refresh=True)
    if upcoming_error:
        raise RuntimeError(f'Upcoming scoreboard fetch failed; existing output preserved: {upcoming_error}')
    upcoming_events = upcoming_data['events']
    upcoming_source = source_record(UPCOMING_URL, upcoming_digest, upcoming_error)
    upcoming_source['sourceUrl'] = UPCOMING_URL

if upcoming_source.get('error') or not isinstance(upcoming_events, list):
    raise RuntimeError('Upcoming snapshot is invalid; existing output preserved')

tasks = []
excluded = []
for event in scoreboard.get('events', []):
    if "Contender Series" in event['name']:
        excluded.append({'eventId':event['id'], 'reason':'Contender Series is outside the UFC-event supplement scope'})
        continue
    for bout in event.get('competitions', []):
        competitors = sorted(bout.get('competitors', []), key=lambda c:c.get('order', 0))
        status = bout.get('status', {})
        if not status.get('type', {}).get('completed'):
            excluded.append({'eventId':event['id'], 'boutId':bout['id'], 'reason':'Not completed'})
            continue
        if len(competitors) != 2:
            raise ValueError(f'Completed bout {bout["id"]} has no valid two-fighter identity; existing output preserved')
        tasks.append((event, bout, competitors))

athlete_ids = sorted({c['id'] for _,_,cs in tasks for c in cs})
print(f'Fetching {len(athlete_ids)} athlete profiles for {len(tasks)} completed bouts; six workers.', flush=True)
athletes = {}
with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
    futures = {pool.submit(fetch, f'{BASE}/athletes/{i}?lang=en&region=us'):i for i in athlete_ids}
    for n,future in enumerate(concurrent.futures.as_completed(futures), 1):
        identifier = futures[future]
        payload, digest, error = future.result()
        athletes[identifier] = {'data':payload,'sha256':digest,'error':error,'sourceUrl':f'{BASE}/athletes/{identifier}?lang=en&region=us'}
        if n % 60 == 0:
            print(f'Athlete profiles: {n}/{len(athlete_ids)}', flush=True)

identity = {}
for identifier, entry in athletes.items():
    payload = entry['data'] or {}
    name = payload.get('fullName', '')
    birth = (payload.get('dateOfBirth') or '')[:10]
    candidates = source_names.get(canonical(name), set())
    verified = [candidate for candidate in candidates if len(source_dobs[candidate]) == 1 and birth in source_dobs[candidate]]
    parser_defect_matches = [candidate for candidate in candidates if len(source_dobs[candidate]) == 1
                            and birth and next(iter(source_dobs[candidate]))[5:7] == '01'
                            and next(iter(source_dobs[candidate]))[:4] == birth[:4]
                            and next(iter(source_dobs[candidate]))[8:10] == birth[8:10]]
    if len(verified) == 1:
        status, target = 'verified_normalized_name_and_dob', verified[0]
    elif len(candidates) == 1 and len(parser_defect_matches) == 1:
        status, target = 'matched_name_birth_year_day_with_documented_legacy_january_parser_defect', parser_defect_matches[0]
    elif candidates:
        status, target = 'needs_review_name_candidate_dob_mismatch_or_missing', None
    else:
        status, target = 'new_or_alias_not_resolved', None
    identity[identifier] = {'espnId':identifier,'espnName':name,'dateOfBirth':birth or None,'canonicalSourceName':target,
                            'status':status,'nameCandidates':sorted(candidates),
                            'sourceCandidateDOBs':{c:dict(source_dobs[c]) for c in candidates},
                            'sourceUrl':entry['sourceUrl'],'sourceSha256':entry['sha256'],'sourceEvidence':source_record(entry['sourceUrl'], entry['sha256'], entry['error'])}

def get_bout(task):
    event, bout, competitors = task
    status = bout['status']
    period, clock = number(status.get('period')), number(status.get('clock'))
    duration = 300 * (period - 1) + clock if period and 1 <= period <= 5 and clock is not None and 0 <= clock <= 300 else None
    if duration is not None and duration <= 0:
        duration = None
    labels = [d.get('type',{}).get('text','') for d in bout.get('details',[])]
    method = next(('KO/TKO' if 'Kotko' in s else 'Submission' if 'Submission' in s else 'Decision' if 'Decision' in s else None
                   for s in labels if 'Unofficial Winner' in s), None)
    source_names_in_order = [c['athlete']['fullName'] for c in competitors]
    winners = [c['athlete']['fullName'] for c in competitors if c.get('winner')]
    winner = winners[0] if len(winners) == 1 else 'Unresolved'
    outcome_source = None
    if len(winners) != 1:
        status_url = f'{BASE}/leagues/ufc/events/{event["id"]}/competitions/{bout["id"]}/status?lang=en&region=us'
        result_data, result_digest, result_error = fetch(status_url)
        outcome_source = source_record(status_url,result_digest,result_error)
        result_name = str((result_data or {}).get('result',{}).get('name','')).casefold()
        if result_name == 'draw':
            winner = method = 'Draw'
        elif result_name in ('no-contest','no contest','no_contest','nc'):
            winner = method = 'No Contest'
    record = {'fighter_one':source_names_in_order[0],'fighter_two':source_names_in_order[1],
              'date':event['date'][:10], 'winner':winner,
              'win_type':method,'weightclass':bout.get('type',{}).get('text') or bout.get('type',{}).get('abbreviation'),
              'time_in_fight':duration,
              '_eventId':event['id'],'_boutId':bout['id'],'_eventName':event['name'],
              '_eventStartTimeUTC':event['date'],'_boutDate':bout.get('date'),
              'source':'ESPN core competitor statistics','_source':'ESPN core competitor statistics','_capturedAt':CAPTURED,'_fighterIds':{},'_sources':[],
              '_qualityNotes':[], '_unresolvedOutcome':winner == 'Unresolved'}
    if outcome_source:
        record['_outcomeSource'] = outcome_source
    if winner == 'Unresolved':
        record['_qualityNotes'].append('Completed outcome unresolved; preserve recency and block affected forecasts until resolved')
    for side, competitor in zip(('one','two'), competitors):
        identifier = competitor['id']
        record['_fighterIds'][f'fighter_{side}'] = identifier
        record[f'fighter_{side}_id'] = 'espn:' + identifier
        url = f'{BASE}/leagues/ufc/events/{event["id"]}/competitions/{bout["id"]}/competitors/{identifier}/statistics?lang=en&region=us'
        age_days = (dt.datetime.now(dt.timezone.utc).date() - dt.date.fromisoformat(event['date'][:10])).days
        payload, digest, error = fetch(url, ttl_seconds=3600 if age_days <= 30 else 30*86400)
        record['_sources'].append(source_record(url,digest,error))
        stats = flatten_stats(payload)
        if error:
            record['_qualityNotes'].append(f'{side}: statistics fetch failed: {error}')
        for target, source in [('knockdowns','knockDowns'),('significant_strikes_landed','sigStrikesLanded'),
                               ('significant_strikes_attempted','sigStrikesAttempted'),('takedown_attempted','takedownsAttempted'),
                               ('takedown_landed','takedownsLanded'),('control','timeInControl')]:
            record[f'{target}_fighter_{side}'] = number(stats.get(source))
        # Cross-checked against the archived June 20 Shane Collins decision bout:
        # ESPN submissions=3 agrees with UFCStats submission attempts=3, and all seven count fields agree.
        record[f'_espn_submissions_fighter_{side}'] = number(stats.get('submissions'))
        record[f'submission_attempt_fighter_{side}'] = number(stats.get('submissions'))
        location_counts = {}
        for target in ('Head','Body','Leg'):
            values = [number(stats.get(f'sig{position}{target}StrikesLanded')) for position in ('Distance','Clinch','Ground')]
            location_counts[target.lower()] = sum(values) if all(v is not None for v in values) else None
        landed = record[f'significant_strikes_landed_fighter_{side}']
        valid = landed is not None and all(v is not None for v in location_counts.values()) and sum(location_counts.values()) == landed
        for target,value in location_counts.items():
            record[f'strike_landed_to_{target}_fighter_{side}'] = value/landed if valid and landed > 0 else None
        if not valid:
            record['_qualityNotes'].append(f'{side}: target counts do not reconcile with significant strikes; shares left missing')
        if landed == 0:
            record['_qualityNotes'].append(f'{side}: zero significant strikes; target shares undefined')
        profile = athletes[identifier]['data'] or {}
        record[f'fighter_{side}_stance'] = None
        record[f'fighter_{side}_height'] = None
        record[f'fighter_{side}_reach'] = None
        birth = (profile.get('dateOfBirth') or '')[:10]
        try:
            record[f'fighter_{side}_age_days'] = (dt.date.fromisoformat(record['date']) - dt.date.fromisoformat(birth)).days
        except ValueError:
            record[f'fighter_{side}_age_days'] = None
        if duration and record[f'control_fighter_{side}'] is not None and record[f'control_fighter_{side}'] > duration:
            record['_qualityNotes'].append(f'{side}: control exceeds bout duration; control left missing')
            record[f'control_fighter_{side}'] = None
        if landed is not None and record[f'significant_strikes_attempted_fighter_{side}'] is not None and landed > record[f'significant_strikes_attempted_fighter_{side}']:
            record['_qualityNotes'].append(f'{side}: landed exceeds attempted; strike fields left missing')
            record[f'significant_strikes_landed_fighter_{side}'] = None
            record[f'significant_strikes_attempted_fighter_{side}'] = None
    for side in ('one','two'):
        for stem in ('knockdowns','significant_strikes_landed','significant_strikes_attempted','takedown_attempted','takedown_landed','submission_attempt','control'):
            key = f'{stem}_fighter_{side}'
            value = record[key]
            if value is not None and (value < 0 or value != int(value)):
                record['_qualityNotes'].append(f'{side}: invalid negative/noninteger {stem}; value left missing')
                record[key] = None
        landed, attempted = record[f'takedown_landed_fighter_{side}'], record[f'takedown_attempted_fighter_{side}']
        if landed is not None and attempted is not None and landed > attempted:
            record['_qualityNotes'].append(f'{side}: landed takedowns exceed attempted; both fields left missing')
            record[f'takedown_landed_fighter_{side}'] = None
            record[f'takedown_attempted_fighter_{side}'] = None
        if record[f'significant_strikes_landed_fighter_{side}'] is None:
            for target in ('head','body','leg'):
                record[f'strike_landed_to_{target}_fighter_{side}'] = None
    controls = [record[f'control_fighter_{side}'] for side in ('one','two')]
    if duration and all(v is not None for v in controls) and sum(controls) > duration:
        record['_qualityNotes'].append('Combined control exceeds duration; both control fields left missing')
        record['control_fighter_one'] = record['control_fighter_two'] = None
    return record

records = []
print('Fetching fighter statistics for completed bouts.', flush=True)
with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
    futures = [pool.submit(get_bout, task) for task in tasks]
    for n,future in enumerate(concurrent.futures.as_completed(futures),1):
        records.append(future.result())
        if n % 30 == 0:
            print(f'Bout statistics: {n}/{len(tasks)}', flush=True)

records.sort(key=lambda r:(r['date'],r['_boutId']))
summary = {'capturedAt':CAPTURED,'scope':f'Completed UFC events {first_date} through {args.end_date}; Contender Series excluded',
           'scoreboardUrl':SCOREBOARD_URL,
           'scoreboardSha256':scoreboard_digest,'scoreboardSource':scoreboard_source,
           'historicalSourceFile':raw_source.name,'historicalSourceRepository':args.source_repository,'historicalSourceCommit':args.source_commit,'historicalSourceSha256':hashlib.sha256(raw_source.read_bytes()).hexdigest(),
           'eventCount':len({r['_eventId'] for r in records}),'boutCount':len(records),'athleteCount':len(athletes),
           'decidedBoutCount':sum(r['winner'] in (r['fighter_one'],r['fighter_two']) for r in records),
           'nonDecisiveOutcomeCounts':dict(collections.Counter(r['winner'] for r in records if r['winner'] not in (r['fighter_one'],r['fighter_two']))),
           'cachePolicy':{'athleteProfileTTLSeconds':86400,'recentStatsWithin30DaysTTLSeconds':3600,'olderStatsTTLSeconds':30*86400,'emptyRequiredPayloadsCached':False,'incompleteStatisticsReusedFromCache':False,'upcomingFailurePolicy':'fail before replacing existing output'},
           'identityStatusCounts':dict(collections.Counter(v['status'] for v in identity.values())),
           'statisticsFetchFailures':sum(s['error'] is not None for r in records for s in r['_sources']),
           'athleteProfileFetchFailures':sum(a['error'] is not None for a in athletes.values()),
           'upcomingEvents':upcoming_events, 'upcomingSource':upcoming_source,
           'notes':['Missing values stay null. Fighter metadata height/reach/stance are intentionally not inferred.',
                    'Head/body/leg fields are shares of landed significant strikes, derived only when all location counts reconcile.',
                    'ESPN submissions was verified as attempts on overlapping Shane Collins versus Otari Tanzilovi, June 20, 2026; all seven count fields matched.',
                    'Identity joins require unique normalized name plus birth date, or exact birth year/day with the documented legacy abbreviated-month-to-January parser defect; unresolved aliases require review.',
                    'Date is the event start date in UTC as returned by ESPN, not the capture date.'],
           'excluded':excluded,'identityBridge':identity,'bouts':records}
summary['sourceSchemaNotes'] = {
    'submissionAttempts':'ESPN submissions; verified on the overlapping 2026-06-20 Shane Collins vs Otari Tanzilovi decision bout, three attempts and all seven raw counts agree',
    'submissionVerificationURL':'https://sports.core.api.espn.com/v2/sports/mma/leagues/ufc/events/600059467/competitions/401877162/competitors/5362337/statistics?lang=en&region=us',
    'countUnits':'knockdowns, significant strikes, takedowns, submissions are action counts; control and fight duration are seconds',
    'strikeTargetUnits':'head/body/leg shares of landed significant strikes; zero-landed bouts have undefined shares left null',
    'historicalDOBParserCorrection':'https://github.com/rclavey/ufc/commit/8a39d6370fca866a0b6b24147fc745c114103a21'}
seen = set()
for record in records:
    identifier = (record['_eventId'],record['_boutId'])
    if identifier in seen:
        raise ValueError(f'Duplicate ESPN bout identifier: {identifier}')
    seen.add(identifier)
    if record['winner'] not in (record['fighter_one'],record['fighter_two'],'Draw','No Contest','Unresolved'):
        raise ValueError(f'Winner outside bout competitors: {identifier}')
summary['validationSummary'] = {
    'uniqueBoutIds':len(seen),
    'missingCountFields':dict(collections.Counter(key for record in records for key,value in record.items()
        if value is None and any(key.startswith(stem+'_fighter_') for stem in
        ('knockdowns','significant_strikes_landed','significant_strikes_attempted','takedown_attempted','takedown_landed','submission_attempt','control')))),
    'qualityNotes':dict(collections.Counter(note.split(':',1)[-1].strip() for record in records for note in record['_qualityNotes'])),
    'missingTargetShareFighterBouts':sum(record[f'strike_landed_to_head_fighter_{side}'] is None for record in records for side in ('one','two')),
    'reviewRequiredIdentityCount':sum(v['status'].startswith('needs_review') for v in identity.values()),
    'newOrUnresolvedAliasIdentityCount':sum(v['status'].startswith('new_or_alias') for v in identity.values())}
temporary = out.with_name(out.name + '.tmp')
temporary.write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
temporary.replace(out)
print(json.dumps({k:v for k,v in summary.items() if k not in ('identityBridge','bouts','excluded','notes','upcomingEvents')},indent=2),flush=True)
print('WROTE',out,flush=True)
