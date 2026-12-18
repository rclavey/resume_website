/* Independent December 18 forecasts. No changes to the earlier published record. */
(function () {
    'use strict';
    const SHA = 'c7e4e8821869c7be543b95ebde327ad526d2f6277b449698eed3888688d22e29';
    const pct = (p, places = 2) => (p * 100).toFixed(places) + '%';
    const signed = x => (x >= 0 ? '+' : '') + (100 * x).toFixed(2);
    const clean = name => String(name).normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    const time = date => Date.parse(date);
    const day = date => new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', {
        timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric'
    });
    const valid = v => Number.isFinite(v) && v > 0 && v < 1;
    const band = r => pct(r.lower) + ' to ' + pct(r.upper);
    const oriented = (p, reverse) => reverse ? 1 - p : p;
    function requireValue(test) {
        if (!test) throw new Error('The forecast data failed a release check.');
    }
    function wilson(k, n) {
        const z = 1.959963984540054;
        const c = (k + z * z / 2) / (n + z * z);
        const h = z * Math.sqrt(k * (1 - k / n) + z * z / 4) / (n + z * z);
        return [k ? c - h : 0, k === n ? 1 : c + h];
    }
    // Invert the score test for the smallest integer count. Compare before display rounding.
    function minimum(n, target) {
        requireValue(Number.isSafeInteger(n) && n > 0 && n <= 1000000 && valid(target));
        let low = 0, high = n + 1;
        while (low < high) {
            const mid = Math.floor((low + high) / 2);
            if (wilson(mid, n)[0] >= target) high = mid;
            else low = mid + 1;
        }
        return low <= n ? low : null;
    }
    // These prespecified history cutoffs use the same 834 resolved original decisions.
    // The timing analysis was run after the primary study.
    const timing = [
        ['Through the prior day',568],['35 days earlier',568],
        ['70 days earlier',561],['Six-week cycle',562]
    ];
    function checkRate(r) {
        requireValue(Number.isInteger(r.correct) && Number.isInteger(r.n) && r.n > 0 && r.correct >= 0 && r.correct <= r.n);
        const [low, high] = wilson(r.correct, r.n);
        requireValue(Math.abs(r.accuracy - r.correct / r.n) < 1e-12 &&
            Math.abs(r.lower - low) < 1e-12 && Math.abs(r.upper - high) < 1e-12);
    }
    function indexData(data) {
        requireValue(data.version === '2026-12-18.1' && data.through === '2026-12-12' && data.reference === '2027-01-16');
        const names = new Map(), byPair = new Map(), seen = new Set();
        requireValue(data.people.length === 2566 && data.cards.length === 6 && time(data.issued) > time(data.through));
        const size = data.groups.length;
        for (const row of data.groups) requireValue(row.length === size && row.every(i => Number.isInteger(i) && i >= 0 && i < size));
        data.people.forEach(([name, mode, projections], idx) => {
            requireValue(clean(name) && !names.has(clean(name)) && Number.isInteger(mode) && mode >= 0 && mode < size);
            requireValue(projections.length === size && projections.every(a => a.length === 2 && a.every(valid)));
            names.set(clean(name), idx);
        });
        for (const [name, idx] of Object.entries(data.aliases)) {
            requireValue(!names.has(name) && Number.isInteger(idx) && !!data.people[idx]);
            names.set(name, idx);
        }
        for (const card of data.cards) {
            requireValue(time(card.day) > time(data.issued) && typeof card.event === 'string');
            for (const fight of card.fights) {
                const [a, b] = fight.pair;
                requireValue(a !== b && [a,b].every(n => Number.isInteger(n) && data.people[n] && !seen.has(n)));
                requireValue(time(fight.start) >= time(card.day) && time(fight.start) < time(card.day) + 2 * 86400000);
                requireValue([fight.p, fight.ufc, fight.career, fight.low, fight.high].every(valid) &&
                    fight.low <= fight.high && fight.changes >= 0 && fight.changes <= 1 &&
                    (fight.previous === null || valid(fight.previous)) &&
                    Math.abs(fight.p - (.75 * fight.career + .25 * fight.ufc)) < 1e-12);
                seen.add(a); seen.add(b);
                byPair.set(a + '/' + b, {card, fight, reversed:false});
                byPair.set(b + '/' + a, {card, fight, reversed:true});
            }
        }
        requireValue(seen.size === 132);
        const {groups, market, thresholds} = data.results;
        for (const row of Object.values(groups)) Object.values(row).forEach(checkRate);
        thresholds.forEach(checkRate);
        checkRate(market.primary); checkRate(market.open);
        requireValue(groups.covered.primary.n === 834 && groups.covered.previous.n === 834 &&
            market.primary.n === market.open.n && market.open.n === 802 && thresholds.length === 4);
        return {data, names, byPair};
    }
    function estimate(book, a, b) {
        const {people, groups, reference} = book.data;
        if (a === b || !Number.isInteger(a) || !Number.isInteger(b) || !people[a] || !people[b]) return null;
        const stored = book.byPair.get(a + '/' + b);
        if (stored) {
            const {fight,card,reversed} = stored;
            const orient = p => oriented(p, reversed);
            return {planned:true, date:card.day, event:card.event, start:fight.start,
                p:orient(fight.p), career:orient(fight.career), ufc:orient(fight.ufc),
                previous:valid(fight.previous) ? orient(fight.previous) : null,
                low:orient(reversed ? fight.high : fight.low), high:orient(reversed ? fight.low : fight.high),
                changes:fight.changes, newcomer:fight.new};
        }
        // Neutral-opponent projections in the common comparison group.
        // The ratio of the two odds cancels the reference opponent.
        const x = people[a], y = people[b], type = groups[x[1]][y[1]];
        function pair(i) {
            const u = x[2][type][i], v = y[2][type][i];
            const first = u * (1 - v), second = (1 - u) * v;
            return first / (first + second);
        }
        const career = pair(0), ufc = pair(1);
        return {planned:false, date:reference, p:.75 * career + .25 * ufc, career, ufc};
    }
    // December 12 snapshot. Only the five leaders per division are shipped.
    const classicLeaders = {
        peak: [["Jon Jones", 1272.558, "2024-11-16"], ["Islam Makhachev", 1251.897, "2026-08-15"], ["Georges St-Pierre", 1236.774, "2017-11-04"]],
        recent: [["Islam Makhachev", 1251.897, "2026-08-15"], ["Alexander Volkanovski", 1192.74, "2026-10-24"], ["Max Holloway", 1188.067, "2026-07-11"]]
    };
    // Each row holds the division size and the five [name, mean chance, UFC bouts] entries.
    const divisionLeaders = {
        "Flyweight": [54, [
            ["Joshua Van", 0.8642866206888514, 12],
            ["Tatsuro Taira", 0.8311790200531057, 10],
            ["Rei Tsuruya", 0.8205099852803232, 4],
            ["Kyoji Horiguchi", 0.8036500666125327, 12],
            ["Manel Kape", 0.7323143743024175, 11]
        ]],
        "Bantamweight": [96, [
            ["Umar Nurmagomedov", 0.8838732448580544, 10],
            ["Petr Yan", 0.8811637311171673, 17],
            ["Merab Dvalishvili", 0.8656238896959845, 18],
            ["Sean O'Malley", 0.803854850336764, 16],
            ["Payton Talbott", 0.7923166191496998, 7]
        ]],
        "Featherweight": [106, [
            ["Movsar Evloev", 0.8414964189550056, 11],
            ["Kevin Vallejos", 0.8132083345905934, 5],
            ["Aaron Pico", 0.8128812270028527, 3],
            ["Alexander Volkanovski", 0.8112269099061931, 19],
            ["Luke Riley", 0.7897787506750312, 4]
        ]],
        "Lightweight": [114, [
            ["Arman Tsarukyan", 0.8816124200083454, 13],
            ["Ilia Topuria", 0.8655873545390524, 10],
            ["Quillan Salkilld", 0.8504225970272686, 6],
            ["Axel Sola", 0.8113919581668022, 4],
            ["Mateusz Gamrot", 0.8010329929693765, 14]
        ]],
        "Welterweight": [90, [
            ["Ian Machado Garry", 0.8854697342545905, 13],
            ["Michael Morales", 0.8817088676057964, 7],
            ["Islam Makhachev", 0.8571077912442094, 19],
            ["Daniil Donchenko", 0.7938861050069389, 4],
            ["Sean Brady", 0.7898192694751038, 11]
        ]],
        "Middleweight": [85, [
            ["Khamzat Chimaev", 0.9137877221707361, 10],
            ["Dricus Du Plessis", 0.829986795803121, 11],
            ["Nassourdine Imavov", 0.8186754351657723, 12],
            ["Christian Leroy Duncan", 0.7987350812295653, 11],
            ["Caio Borralho", 0.7689576213016626, 10]
        ]],
        "Light Heavyweight": [58, [
            ["Navajo Stirling", 0.8501421395567518, 7],
            ["Magomed Ankalaev", 0.8050483881598791, 17],
            ["Abdul Rakhman Yakhyaev", 0.7959857090039951, 4],
            ["Carlos Ulberg", 0.7674156522981245, 11],
            ["Reinier de Ridder", 0.7568760591958523, 7]
        ]],
        "Heavyweight": [63, [
            ["Ciryl Gane", 0.8997133915990267, 15],
            ["Josh Hokit", 0.8541942040618772, 5],
            ["Tom Aspinall", 0.8212150009363968, 10],
            ["Mario Pinto", 0.8084524101350052, 4],
            ["Sergei Pavlovich", 0.795926049950507, 13]
        ]],
        "Women's Strawweight": [54, [
            ["Fatima Kline", 0.8889017910346212, 5],
            ["Tatiana Suarez", 0.7623562795903237, 11],
            ["Denise Gomes", 0.7511966345275761, 9],
            ["Alexia Thainara", 0.7246942170925371, 4],
            ["Loopy Godinez", 0.6991477783952754, 16]
        ]],
        "Women's Flyweight": [42, [
            ["Erin Blanchfield", 0.7806692327606098, 10],
            ["Natalia Silva", 0.7767215364917237, 9],
            ["Manon Fiorot", 0.7438815207136316, 10],
            ["Valentina Shevchenko", 0.7212783019730437, 19],
            ["Alexa Grasso", 0.7140016402991597, 16]
        ]],
        "Women's Bantamweight": [31, [
            ["Kayla Harrison", 0.8958021046800673, 4],
            ["Luana Santos", 0.805757739059778, 8],
            ["Bia Mesquita", 0.7319716004214012, 4],
            ["Ailin Perez", 0.7290859931187782, 8],
            ["Amanda Nunes", 0.7124677257316152, 19]
        ]]
    };
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = {SHA, clean, indexData, estimate, wilson, minimum, timing, classicLeaders, divisionLeaders};
        return;
    }
    const $ = id => document.getElementById(id);
    const text = (id, s) => { $(id).textContent = s; };
    function el(tag, value, cls) {
        const n = document.createElement(tag);
        if (value !== undefined) n.textContent = value;
        if (cls) n.className = cls;
        return n;
    }
    function table(id, headers, rows, highlight = -1) {
        const t = el('table'), head = t.createTHead().insertRow(), body = t.createTBody();
        for (const label of headers) {
            const cell = el('th', label);
            cell.scope = 'col'; head.append(cell);
        }
        rows.forEach((values, r) => {
            const row = body.insertRow();
            if (r === highlight) row.className = 'highlight';
            values.forEach((value,i) => {
                const cell = row.insertCell();
                cell.textContent = value; cell.dataset.label = headers[i];
            });
        });
        const box = el('div', undefined, 'table-wrap');
        box.append(t);
        $(id).replaceChildren(box); $(id).hidden = false;
    }
    function rankings() {
        const elo = new Intl.NumberFormat('en-US', {minimumFractionDigits: 1, maximumFractionDigits: 1});
        function entry(name, detail, value, probability) {
            const item = el('li'), row = el('div', undefined, 'rank-row');
            const identity = el('div');
            identity.append(el('b', name), el('small', detail));
            row.append(identity, el('strong', value));
            if (probability !== undefined) {
                const track = el('div', undefined, 'rank-track'), fill = el('i');
                track.setAttribute('aria-hidden', 'true');
                fill.style.width = pct(probability, 5);
                track.append(fill);
                row.append(track);
            }
            item.append(row);
            return item;
        }
        for (const [kind, fighters] of Object.entries(classicLeaders)) {
            $('rank-' + kind).replaceChildren(...fighters.map(([name, rating, date]) =>
                entry(name, day(date), elo.format(rating))));
        }
        const select = $('division');
        for (const division of Object.keys(divisionLeaders)) select.append(new Option(division, division));
        select.value = 'Welterweight';
        function showDivision() {
            const [size, leaders] = divisionLeaders[select.value];
            text('division-title', select.value + ' · Top five');
            text('division-count', 'Average win chance against ' + (size - 1) + ' other fighters in this division.');
            $('division-leaders').replaceChildren(...leaders.map(([name, mean, bouts]) =>
                entry(name, bouts + (bouts === 1 ? ' UFC bout on file' : ' UFC bouts on file'), pct(mean, 1), mean)));
        }
        select.addEventListener('change', showDivision);
        showDivision();
    }
    function scenario(data) {
        const {groups, target} = data.results;
        const size = $('trial-n'), count = $('trial-k');
        const scheduled = data.cards.flatMap(c => c.fights);
        const expected = Math.round(scheduled.reduce((sum, f) => sum + Math.max(f.p, 1 - f.p), 0));
        const original = groups.covered.primary, resolved = groups.resolved.primary;
        const defaults = new Map([[original.n, original.correct], [resolved.n, resolved.correct], [scheduled.length, expected]]);
        function draw() {
            const n = +size.value, k = +count.value, need = minimum(n, target);
            const [lo, hi] = wilson(k, n);
            const detail = k < need ? (need-k) + ' more correct ' + (need-k === 1 ? 'pick' : 'picks') + ' needed.' :
                'The lower limit reaches 66%.';
            text('trial-count', k.toLocaleString('en-US') + ' / ' + n.toLocaleString('en-US'));
            text('trial-rate', pct(k/n));
            text('trial-interval', pct(lo) + ' to ' + pct(hi));
            text('trial-note', 'At least ' + need.toLocaleString('en-US') + ' of ' + n.toLocaleString('en-US') + ' must be right. ' + detail);
            $('trial-less').disabled = k === 0;
            $('trial-more').disabled = k === n;
            $('trial-band').style.left = pct(lo,6);
            $('trial-band').style.width = pct(hi-lo,6);
            $('trial-point').style.left = pct(k/n,6);
        }
        function reset() {
            const n = +size.value;
            count.max = n;
            count.value = defaults.get(n) ?? Math.round(.68*n);
            const hint = n === scheduled.length ? 'All 66 remain ungraded. The starting value of ' + expected +
                ' rounds the sum of their favorite probabilities and assumes every bout has a winner.' :
                defaults.has(n) ? 'The starting count comes from the historical replay. The sample here stays fixed.' :
                'This example starts at 68% accuracy.';
            text('trial-hint', 'The dot shows accuracy and the line shows its interval. ' + hint);
            draw();
        }
        size.onchange = reset;
        count.oninput = draw;
        $('trial-less').onclick = () => { count.stepDown(); draw(); };
        $('trial-more').onclick = () => { count.stepUp(); draw(); };
        $('trial-goal').onclick = () => { count.value = minimum(+size.value, target); draw(); };
        reset();
    }
    function results(data) {
        const {groups, paired, market, thresholds} = data.results;
        const m = groups.covered, s = m.primary;
        text('accuracy', pct(s.accuracy));
        text('count', s.correct + ' correct in ' + s.n + ' fights');
        text('wilson', band(s));
        text('gain', signed(paired.change) + ' pts');
        text('paired', (s.correct - m.previous.correct) + ' additional winners');
        const columns = ['Model','Correct','Accuracy','95% Wilson interval','Brier score'];
        const metrics = (name, r) => [name, r.correct + ' / ' + r.n, pct(r.accuracy), band(r), r.brier.toFixed(4)];
        table('comparison', columns, [metrics('New predictor', s), metrics('Original system', m.previous), metrics('Original Elo', m.elo)], 0);
        text('paired-summary', 'The new model fixed ' + paired.gained + ' misses and lost ' + paired.lost + ' previous hits. The paired 95% range for the gain was ' +
            signed(paired.paired_lo) + ' to ' + signed(paired.paired_hi) + ' percentage points. A lower Brier score means smaller squared probability errors.');
        const labels = [['2025','2025'],['2026','2026'],['Detailed group','detailed'],['Elo fallback group','fallback'],
            ['Added fights','no_history'],['All resolved','resolved'],['Full sample with ties','all']];
        table('splits', ['Sample', ...columns.slice(1)], labels.map(([t,k]) => metrics(t, groups[k].primary)));
        table('market', columns, [metrics('New predictor', market.primary), metrics('Opening favorite', market.open)], 0);
        text('market-delta', 'The model led by ' + pct(market.paired.change).slice(0,-1) +
            ' percentage points. The paired 95% interval ran from ' + signed(market.paired.paired_lo) + ' to ' +
            signed(market.paired.paired_hi) + ' points, including zero. These results do not establish an edge over sportsbooks.');
        table('cutoffs', ['Minimum estimate','Coverage','Correct','Accuracy','95% Wilson interval'],
            thresholds.map(t => [pct(t.cutoff,0), pct(t.n/s.n), t.correct + ' / ' + t.n, pct(t.accuracy), band(t)]));
        const goal = data.results.target;
        const need = minimum(s.n, goal);
        requireValue(timing[0][1] === s.correct && goal === .66);
        table('advance', columns.slice(0,4).map((v,i) => i === 0 ? 'History cutoff' : v),
            timing.map(([label,k]) => [label, k + ' / ' + s.n, pct(k/s.n), wilson(k,s.n).map(p=>pct(p)).join(' to ')]), 3);
        scenario(data);
        text('target', 'We wanted the lower end to reach 66%. That required ' + need + ' correct winners out of ' +
            s.n + '. We finished ' + (need-s.correct) + ' short. Reaching that limit on a smaller subset answers a different question.');
    }
    function install(book) {
        const {data, names} = book, {people, cards} = data;
        const name = i => people[i][0];
        const nav = document.querySelectorAll('[data-tab]');
        let panel;
        const hash = () => {
            const key = location.hash.slice(1);
            if (key === 'scenario') return 'results';
            return ['matchup','cards','results','rankings'].includes(key) ? key : 'matchup';
        };
        function selectTab() {
            if (location.hash === '#main-content' && panel) return;
            const fromCards = panel === 'cards';
            panel = hash();
            for (const a of nav) {
                const on = a.dataset.tab === panel;
                if (on) a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current');
                $('panel-' + a.dataset.tab).hidden = !on;
            }
            if (panel === 'cards') showCard();
            if (location.hash === '#scenario') {
                if (fromCards) {
                    $('trial-n').value = '66';
                    $('trial-n').onchange();
                }
                $('scenario').focus({preventScroll:true});
                $('scenario').scrollIntoView({block:'start'});
            }
        }
        function match() {
            const a = names.get(clean($('red').value)), b = names.get(clean($('blue').value));
            const f = estimate(book,a,b);
            $('forecast').hidden = !f;
            $('problem').hidden = !!f;
            if (!f) {
                text('problem', a !== undefined && a === b ? 'Those names resolve to one person. Choose two different fighters.' :
                    'Choose two exact roster names. Specify a birth year for Bruno Silva. Fighters with unresolved identities have no estimate.');
                return;
            }
            $('red').value = name(a); $('blue').value = name(b);
            text('left-name',name(a)); text('right-name',name(b));
            text('left-p',pct(f.p,1)); text('right-p',pct(1-f.p,1));
            $('bar').style.width = pct(f.p,6);
            text('category', f.planned ? 'Recorded card pick' : 'Hypothetical matchup');
            text('asof', (f.planned ? f.event + ' · ' : 'Reference date · ') + day(f.date));
            const close = Math.abs(f.p-.5) < .0005;
            text('pick', close ? 'Too close to separate at this precision' : name(f.p > .5 ? a : b) + ' favored');
            text('difference', Math.max(f.p,1-f.p) < .55 ? 'Below the 55% cutoff' : 'Meets the 55% cutoff');
            $('fit').hidden = !f.planned;
            if (f.planned) {
                text('fit', 'Across 8,192 training samples, the middle 95% of estimates for ' + name(a) + ' ran from ' +
                    pct(f.low,1) + ' to ' + pct(f.high,1) + '. The pick switched in ' + pct(f.changes,1) +
                    ' of refits. This measures sensitivity to the training sample, separate from the accuracy interval.');
            }
            const row = (label,p) => [label,pct(p,1),pct(1-p,1)];
            const rows = [row('New predictor',f.p),row('Broader career model',f.career),row('UFC-focused model',f.ufc)];
            if (valid(f.previous)) rows.push(row('Earlier card pick',f.previous));
            table('models',['Estimate','First fighter','Second fighter'],rows,0);
            text('qualifier', f.planned ?
                (f.newcomer ? 'An entrant has earlier professional history but no matched previous UFC appearance. ' : '') +
                'This forecast belongs only to the recorded pairing. It stays on file if the card changes.' :
                'This scenario uses the January 16 reference date with no intervening results. It does not imply that a fight is booked or that the athletes compete in the same division.');
        }
        function pair(a,b) { $('red').value=name(a); $('blue').value=name(b); match(); }
        function updateLocation(addHistory = false) {
            const url = new URL(location.href);
            url.search = new URLSearchParams({a:$('red').value,b:$('blue').value}).toString();
            url.hash='matchup';
            if (addHistory) history.pushState(null,'',url);
            else history.replaceState(null,'',url);
        }
        function go(f) {
            pair(...f.pair);
            updateLocation(true);
            selectTab(); $('switch').focus({preventScroll:true}); $('pair').scrollIntoView({block:'center'});
        }
        function showCard() {
            const card = cards[Number($('event').value)];
            const box = $('cards-list'); box.replaceChildren();
            const showAll = $('scope').value === 'archive';
            const fights = card.fights.filter(f => showAll || time(f.start) > Date.now());
            text('card-title',card.event + ' · ' + fights.length + (fights.length === 1 ? ' matchup' : ' matchups'));
            if (!fights.length) box.append(el('p','No unstarted fights remain on this card. Select All recorded matchups to see the archived picks.'));
            for (const f of fights) {
                const [a,b] = f.pair;
                const button = el('button', undefined, 'pick-row');
                button.type='button';
                const matchup=el('span'), chance=el('span');
                matchup.append(el('b',name(a)),el('small','vs. '+name(b)));
                chance.append(el('b',name(f.p >= .5 ? a : b)),el('small',f.new ? 'Pro history only' : 'Predicted winner'));
                button.append(matchup,chance,el('strong',pct(Math.max(f.p,1-f.p),1)+' ›'));
                button.onclick=()=>go(f);
                box.append(button);
            }
        }
        function loadPair() {
            const params = new URLSearchParams(location.search);
            if (params.has('a') || params.has('b')) {
                $('red').value=params.get('a') || ''; $('blue').value=params.get('b') || '';
                match();
            } else {
                const opener=cards[0].fights.find(f=>f.pair.some(i=>name(i)==='Yair Rodriguez')) || cards[0].fights[0];
                pair(...opener.pair);
            }
        }
        const roster=people.map(row=>row[0]).sort((a,b)=>a.localeCompare(b));
        for (const person of roster) {
            const option=el('option');option.value=person;$('fighter-names').append(option);
        }
        text('tips', people.length.toLocaleString('en-US') + ' fighters. Pick two names from the list. Listed opponents bring up the recorded card estimate.');
        text('card-total', cards.reduce((n,c)=>n+c.fights.length,0)+' picks on '+cards.length+' cards');
        text('issued','Recorded '+day(data.issued.slice(0,10))+'. Each percentage is the predicted winner’s chance of winning. Matchups may change.');
        for (let i=0;i<cards.length;i++) {
            const option=el('option',day(cards[i].day)+' · '+cards[i].event);option.value=String(i);
            $('event').append(option);
        }
        const next=cards.findIndex(c=>c.fights.some(f=>time(f.start)>Date.now()));
        if (next>=0) $('event').value=String(next); else $('scope').value='archive';
        for (const id of ['scope','event']) $(id).onchange=showCard;
        for (const id of ['red','blue']) $(id).oninput=()=>{ $('forecast').hidden=true; $('problem').hidden=true; };
        $('pair').onsubmit=e=>{e.preventDefault();match();if (!$('forecast').hidden) updateLocation();};
        $('switch').onclick=()=>{const a=$('red').value;$('red').value=$('blue').value;$('blue').value=a;match();if (!$('forecast').hidden) updateLocation();};
        window.addEventListener('hashchange',selectTab);
        window.addEventListener('popstate',()=>{selectTab();if(panel==='matchup')loadPair();});
        document.addEventListener('visibilitychange',()=>{if(!document.hidden&&panel==='cards')showCard();});
        window.setInterval(()=>{if(panel==='cards'&&$('scope').value==='future'&&!document.hidden&&!$('cards-list').contains(document.activeElement))showCard();},60000);
        rankings();results(data);loadPair();$('notice').hidden=true;selectTab();
    }
    async function load() {
        const res=await fetch('data/ufc-research.json?v=20261218a',{cache:'no-cache'});
        requireValue(res.ok);
        const bytes=await res.arrayBuffer();
        if (globalThis.crypto?.subtle) {
            const digest=await crypto.subtle.digest('SHA-256',bytes);
            requireValue(Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')===SHA);
        }
        install(indexData(JSON.parse(new TextDecoder().decode(bytes))));
    }
    load().catch(err=>{
        console.error(err);
        text('notice','This forecast file could not be verified. Refresh the page or open the original models below.');
        $('notice').hidden=false;
        for(const id of ['matchup','cards','results','rankings']) $('panel-'+id).hidden=true;
    });
})();
