'use strict';

// All three views use the same saved probability, including scheduled rest and neutral ice.
function hpCreatePicks(league) {
    const controls = Object.fromEntries(['search','team','month','date','side','chance','sort'].map(key =>
        [key, hp('hp-upcoming-' + key)]));
    const {search, team, month, date, side, chance, sort} = controls;
    const list = hp('hp-upcoming-table');
    const toggle = hp('hp-toggle-filters');
    const scopeButtons = document.querySelectorAll('[data-picks-scope]');
    const stamp = options => new Intl.DateTimeFormat('en-US', {timeZone:'America/New_York', ...options});
    const startDay = stamp({month:'short', day:'numeric', year:'numeric'});
    const startTime = stamp({hour:'numeric', minute:'2-digit'});
    const monthTitle = stamp({month:'long', year:'numeric'});
    const abbreviations = new Set(league.teams.map(t => t.abbrev.toLowerCase()));
    const format = new Intl.NumberFormat('en-US', {style:'percent', minimumFractionDigits:2, maximumFractionDigits:2});
    const fold = text => hpLineupFold(text).replace(/[^a-z0-9]+/g,' ').trim();
    const entries = league.upcoming.map(g => {
        const start = Date.parse(g.startTimeUTC);
        const picked = g.homeProbability >= .5 ? 'home' : 'away';
        const winner = g[picked + 'Name'];
        const p = Math.max(g.homeProbability, 1 - g.homeProbability);
        const tokens = fold([g.away, g.awayName, g.home, g.homeName, g.date, startDay.format(start)].join(' '));
        return {g, start, winner, p, tokens, picked, day:startDay.format(start), time:startTime.format(start)};
    }).sort((a,b) => a.start - b.start || a.g.id - b.g.id);
    const byId = new Map(entries.map(e => [e.g.id,e]));
    let scope = 'future';
    let nextStart = 0;
    let future = [];
    let rendered = false;

    team.add(new Option('All teams',''));
    for (const t of [...league.teams].sort((a,b) => a.name.localeCompare(b.name))) {
        team.add(new Option(t.name, t.abbrev));
    }
    month.add(new Option('All months',''));
    for (const m of new Set(entries.map(e => e.g.date.slice(0,7)))) {
        month.add(new Option(monthTitle.format(new Date(m + '-01T12:00:00Z')),m));
    }
    if (entries.length) {
        date.min = entries[0].g.date;
        date.max = entries.at(-1).g.date;
    }
    if (matchMedia('(max-width: 490px)').matches) search.placeholder = 'Try Bruins or BOS TOR';
    hp('hp-picks-season').textContent = `NHL · ${league.season} regular season`;
    const edition = nhlEdition(league);
    hp('hp-picks-edition').textContent = `${edition.stale ? 'Older snapshot · ' : ''}${edition.label} · ${hpDate(league.forecastDate)} · Results through ${hpDate(league.sourceLastGame)}`;

    function isUpcoming(entry, now) {
        return entry.start > now && !entry.g.completed && !['LIVE','CRIT','OFF','FINAL'].includes(entry.g.state);
    }
    function row(entry, now) {
        const {g, day, time, p, winner} = entry;
        const label = g.neutral ? 'Neutral ice' : 'Home';
        const matchup = `${g.awayName} ${g.neutral ? 'vs.' : 'at'} ${g.homeName}`;
        const started = !isUpcoming(entry, now);
        const club = (k, probability) => `<span class="hp-pick-club hp-pick-${k}">
            <span class="hp-club-code" style="--club:${hpRosterColours[g[k]]}">${hpEscape(g[k])}</span>
            <span>${hpEscape(g[k+'Name'])}<small>${format.format(probability)}${k==='home' ? ' · '+label : ''}</small></span>
        </span>`;
        const accessible = `${day} at ${time} ET, ${matchup}${g.neutral?', neutral ice':''}. ${g.away} ${format.format(1-g.homeProbability)}, ${g.home} ${format.format(g.homeProbability)}. Pick ${winner} at ${format.format(p)}. Open in Matchup Lab.`;
        return `<a href="#matchup/${g.id}" data-game="${g.id}" class="hp-pick-grid hp-pick-row"
                   aria-label="${hpEscape((started?'Past start time. ':'')+accessible)}">
            <time datetime="${hpEscape(g.startTimeUTC)}">${day} <small>${time} ET</small>${started?'<small class="hp-past-start">Past start time</small>':''}</time>
            ${club('away',1-g.homeProbability)}${club('home',g.homeProbability)}
            <span class="hp-pick-choice"><small>Pick</small><strong class="hp-pick-team">${hpEscape(winner)}</strong></span>
            <span class="hp-pick-value"><strong class="hp-pick-pct">${format.format(p)}</strong>
                <span aria-hidden="true"><i style="width:${p*100}%"></i></span></span>
            <span class="hp-pick-link">Matchup Lab <span aria-hidden="true">→</span></span>
        </a>`;
    }

    function render() {
        const now = Date.now();
        const pool = scope === 'future' ? future : entries;
        const terms = fold(search.value).split(' ').filter(t => t && !['at','vs','versus'].includes(t));
        const rows = pool.filter(({g, tokens, p, picked}) =>
            (!team.value || team.value === g.home || team.value === g.away) &&
            (!month.value || g.date.startsWith(month.value)) &&
            (!date.value || date.value === g.date) &&
            (!side.value || side.value === (g.neutral ? 'neutral' : picked)) &&
            p * 100 >= Number(chance.value) &&
            terms.every(word => abbreviations.has(word)
                ? g.home.toLowerCase() === word || g.away.toLowerCase() === word
                : tokens.includes(word))
        );
        if (sort.value === 'strongest') rows.sort((a,b) => b.p-a.p);
        if (sort.value === 'closest') rows.sort((a,b) => a.p-b.p);
        const count = rows.length === pool.length ? hpFormat(rows.length) : `${hpFormat(rows.length)} of ${hpFormat(pool.length)}`;
        hp('hp-upcoming-period').textContent = `${count} ${scope==='future'?'upcoming ':''}${pool.length===1?'game':'games'}`;
        const filters = [team,month,date,side,chance].filter(c => c.value).length + Number(sort.value!=='time');
        toggle.textContent = filters ? `Filters (${filters})` : 'Filters';
        for (const button of scopeButtons) button.setAttribute('aria-pressed', String(button.dataset.picksScope === scope));
        hp('hp-pick-empty').hidden = rows.length !== 0;
        if (!rows.length) {
            hp('hp-pick-empty-note').textContent = !future.length && scope==='future'
                ? 'All games in this forecast have reached their scheduled start.'
                : 'Try another team or date, or show all picks from this forecast.';
        }
        list.innerHTML = rows.map(entry => row(entry,now)).join('');
        rendered = true;
    }

    // Reuse the list across lab visits. Refresh the time cutoff when a faceoff passes.
    function refresh() {
        const now = Date.now();
        if (now >= nextStart) {
            future = entries.filter(e => isUpcoming(e,now));
            nextStart = future[0]?.start ?? Infinity;
            hp('hp-next-picks').innerHTML = future.slice(0,3).map(entry => row(entry,now)).join('') ||
                '<p>All games in this forecast have reached their scheduled start.</p>';
            hp('hp-all-games').textContent = future.length ? `Search all ${future.length} upcoming games →` : 'See full forecast →';
            rendered = false;
        }
        if (hpState.view === 'upcoming' && !rendered) render();
    }
    function clear(nextScope) {
        Object.values(controls).forEach(c => { c.value = c === sort ? 'time' : ''; });
        scope = nextScope;
        render();
    }
    function focusSearch(event) {
        event.preventDefault();
        search.focus({preventScroll:true});
        hp('hp-upcoming-card').scrollIntoView({block:'start'});
    }
    function open(entry) {
        hpState.board?.clear();
        hpChooseTeams(entry.g.awayName,entry.g.homeName);
        hpState.fixture = entry.g;
        hp('hp-venue').value = entry.g.neutral ? 'neutral' : 'b';
        hpInvalidate();
        hp('hp-picked-info').textContent = `${entry.day} · ${entry.time} ET · ${entry.g.away} ${entry.g.neutral?'vs.':'at'} ${entry.g.home}${entry.g.neutral?' · Neutral ice':''}`;
        const baseline = league.forecastStatus === 'reconstruction' ? 'Rebuilt after play began' : 'Original pick';
        hp('hp-picked-baseline').textContent = `${baseline} · ${entry.winner} ${format.format(entry.p)}`;
        hp('hp-picked-game').hidden = false;
    }
    function navigate(event) {
        const anchor = event.target.closest('a[data-game]');
        if (!anchor || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        history.pushState(null, '', anchor.hash);
        hpRoute();
    }
    function returnToPicks() {
        const game = hpState.fixture;
        hpNavigate('upcoming');
        const target = game && list.querySelector(`[data-game="${game.id}"]`);
        if (target) {
            target.focus({preventScroll:true});
            target.scrollIntoView({block:'center',behavior:'instant'});
        }
    }

    list.addEventListener('click', navigate);
    hp('hp-next-picks').addEventListener('click', navigate);
    hp('hp-picks-back').addEventListener('click', returnToPicks);
    hp('hp-edit-lines').addEventListener('click', () => {
        hp('hp-board').focus({preventScroll:true});
        hp('hp-board').scrollIntoView({block:'start'});
    });
    hp('hp-edit-filters').addEventListener('click', focusSearch);
    hp('hp-picks-top').addEventListener('click', focusSearch);
    toggle.addEventListener('click', () => {
        const open = toggle.getAttribute('aria-expanded') !== 'true';
        toggle.setAttribute('aria-expanded', String(open));
        hp('hp-pick-filters').classList.toggle('hp-show-filters',open);
    });
    for (const b of scopeButtons) b.addEventListener('click', () => {
        scope = b.dataset.picksScope;
        render();
    });
    search.addEventListener('input', render);
    for (const select of [team,side,chance,sort]) select.addEventListener('change', render);
    month.addEventListener('change', () => {
        date.value = '';
        render();
    });
    date.addEventListener('change', () => {
        if (date.value && !date.value.startsWith(month.value)) month.value = '';
        render();
    });
    hp('hp-upcoming-clear').addEventListener('click', () => clear(scope));
    hp('hp-picks-show-all').addEventListener('click', e => { clear('all'); focusSearch(e); });
    hp('hp-all-games').addEventListener('click', () => clear(future.length ? 'future' : 'all'));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
    setInterval(refresh, 30000);
    return { refresh, select(id) {
        const entry = byId.get(id);
        if (entry) open(entry);
        return Boolean(entry);
    }};
}
