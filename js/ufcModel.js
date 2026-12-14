(function exposeUfcModel(global) {
    'use strict';
    const SCORE_KEYS = ['ensemble_score', 'elo_score', 'base_logistic_score', 'gradient_boost_score'];
    const SCORE_LABELS = { best_available_score: 'Best available', ensemble_score: 'Calibrated selected model',
        elo_score: 'Elo baseline', base_logistic_score: 'Regularized logistic', gradient_boost_score: 'Gradient boost' };
    const sigmoid = value => 1 / (1 + Math.exp(-Math.max(-700, Math.min(700, value))));
    const normalize = value => String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const valid = value => Number.isFinite(value) && value >= 0 && value <= 1;

    class UfcModelEngine {
        constructor(bundle, fighterMap = new Map()) {
            if (bundle.schemaVersion !== 2) throw new Error('Unsupported MMA model schema; refresh the paired data files.');
            this.bundle = bundle;
            this.fighterMap = fighterMap;
            this.names = new Map(Object.keys(bundle.fighters).map(name => [normalize(name), name]));
        }
        fighter(name) { return this.bundle.fighters[this.names.get(normalize(name))] || null; }
        features(a, b) {
            if (!a || !b || a.c < this.bundle.meta.minimumTelemetryBouts || b.c < this.bundle.meta.minimumTelemetryBouts || !a.v || !b.v) return null;
            if (!Number.isFinite(a.e) || !Number.isFinite(b.e) || a.v.length !== 40 || b.v.length !== 40 || !a.v.every(Number.isFinite) || !b.v.every(Number.isFinite)) return null;
            const values = [(a.e - b.e) / 400, Math.log1p(a.c) - Math.log1p(b.c),
                ...a.v.map((value, i) => value - b.v[i])];
            return values.length === this.bundle.features.names.length && values.every(Number.isFinite) ? values : null;
        }
        logistic(values) {
            const model = this.bundle.models.logistic;
            return sigmoid(model.intercept + values.reduce((total, value, i) => total + ((value - model.mean[i]) / model.scale[i]) * model.coefficients[i], 0));
        }
        gradient(values) {
            const model = this.bundle.models.gradient;
            let total = model.initial;
            for (const tree of model.trees) {
                let node = 0;
                while (tree.l[node] !== -1) node = Math.fround(values[tree.f[node]]) <= tree.t[node] ? tree.l[node] : tree.r[node];
                total += model.learningRate * tree.v[node];
            }
            return sigmoid(total);
        }
        scoresForFeatures(values) {
            if (!values || values.length !== this.bundle.features.names.length || !values.every(Number.isFinite)) return null;
            const reverse = values.map(value => -value);
            const logistic = (this.logistic(values) + 1 - this.logistic(reverse)) / 2;
            const gradient = (this.gradient(values) + 1 - this.gradient(reverse)) / 2;
            const model = this.bundle.models.ensemble;
            const mixed = Math.max(1e-7, Math.min(1 - 1e-7, model.logisticWeight * logistic + (1 - model.logisticWeight) * gradient));
            return { base_logistic_score: logistic, gradient_boost_score: gradient,
                ensemble_score: sigmoid(model.calibrationSlope * Math.log(mixed / (1 - mixed))),
                elo_score: sigmoid(Math.log(10) * values[0]) };
        }
        scoreMatchup(fighterName, opponentName, organizer = 'UFC', fightDate = new Date().toISOString().slice(0, 10)) {
            if (normalize(fighterName) === normalize(opponentName)) return null;
            const a = this.fighter(fighterName), b = this.fighter(opponentName);
            const first = this.fighterMap.get(fighterName), second = this.fighterMap.get(opponentName);
            if (!first || !second) return null;
            const probabilities = Object.fromEntries(SCORE_KEYS.map(key => [key, null]));
            const sourceMatched = Boolean(a && b);
            const eloA = sourceMatched ? a.e : null;
            const eloB = sourceMatched ? b.e : null;
            if (Number.isFinite(eloA) && Number.isFinite(eloB)) probabilities.elo_score = sigmoid(Math.log(10) * (eloA - eloB) / 400);
            let reason = '';
            const values = this.features(a, b);
            if (!sourceMatched) reason = 'A fighter has no matched history in this evaluated source; no probability is published.';
            else if (a.identityUnresolved || b.identityUnresolved || a.unresolvedResults || b.unresolvedResults) {
                reason = 'Fighter identity or a completed outcome requires verification; no probability is published.';
                probabilities.elo_score = null;
            }
            else if (typeof fightDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(fightDate) ||
                !Number.isFinite(Date.parse(fightDate)) || new Date(fightDate).toISOString().slice(0,10) !== fightDate ||
                fightDate <= this.bundle.meta.resultsAsOf || fightDate <= a.lastFight || fightDate <= b.lastFight) {
                reason = 'This snapshot contains results on or after the requested date; historical probabilities require the frozen ledger.';
                probabilities.elo_score = null;
            }
            else if (organizer !== 'UFC') {
                reason = 'This model was evaluated on UFC bouts only; no cross-promotion forecast is published.';
                probabilities.elo_score = null;
            }
            else if (!values) reason = 'Both fighters need at least three complete prior telemetry bouts.';
            else if (a.missingRecentTelemetry || b.missingRecentTelemetry) reason = 'A later completed bout is missing detailed statistics; current Elo is available.';
            else Object.assign(probabilities, this.scoresForFeatures(values));
            const advancedAvailable = valid(probabilities.ensemble_score);
            probabilities.best_available_score = advancedAvailable ? probabilities.ensemble_score : probabilities.elo_score;
            return { fighterOne: fighterName, fighterTwo: opponentName, organizer, probabilities, advancedAvailable,
                primaryScoreKey: advancedAvailable ? 'ensemble_score' : 'elo_score', scenario: advancedAvailable ? 'chronological' : null,
                reason, sourceMatched, modelVersion: this.bundle.meta.version,
                telemetryDates: [a?.lastTelemetry || null, b?.lastTelemetry || null], resultsAsOf: this.bundle.meta.resultsAsOf };
        }
    }
    global.UfcModelEngine = UfcModelEngine;
    global.UFC_SCORE_KEYS = SCORE_KEYS;
    global.UFC_SCORE_LABELS = SCORE_LABELS;
}(typeof window === 'undefined' ? globalThis : window));
