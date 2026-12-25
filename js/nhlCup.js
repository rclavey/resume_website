(() => {
'use strict'
const byId = id => document.getElementById(id)
const status = byId('race-loading')
const archived = new URLSearchParams(location.search).get('date') === '20261217'
const suffix = archived ? '-20261217' : ''
const html = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const date = (iso, year = true) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: year ? 'numeric' : undefined, timeZone: 'UTC'
})
const stageFields = ['playoffProbability', 'roundTwoProbability', 'conferenceFinalProbability', 'cupFinalProbability', 'playoffWinProbability']
const trophyField = 'regularSeasonWinProbability'
const fields = [...stageFields, trophyField]
const slots = [16, 8, 4, 2, 1, 1]

function validate(input) {
    const {runs, scenarios, played, remaining, forecastDate, through} = input
    function requireValue(ok) {
        if (!ok) throw new Error('Inconsistent NHL projection')
    }
    requireValue([runs, played, remaining].every(n => Number.isInteger(n) && n >= 0) && runs > 0)
    requireValue([through, forecastDate].every(v => /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v))) && through < forecastDate)
    if (archived) requireValue(forecastDate === '2026-12-17')
    requireValue(scenarios.length === 3)
    const clubs = new Map(scenarios[0].map(r => [r.abbrev, r]))
    for (const rows of scenarios) {
        requireValue(rows.length === 32 && new Set(rows.map(r => r.abbrev)).size === 32)
        requireValue(rows.reduce((n, r) => n + r.gamesPlayed, 0) === 2 * played)
        const sums = slots.map(() => 0)
        for (const r of rows) {
            const ref = clubs.get(r.abbrev)
            requireValue(ref && /^[A-Z]{2,3}$/.test(r.abbrev) && r.name && r.conference && r.division)
            requireValue(['name', 'conference', 'division', 'gamesPlayed', 'currentPoints'].every(key => ref[key] === r[key]))
            requireValue([r.averagePoints, r.averageWins, r.currentPoints, r.gamesPlayed].every(n => Number.isFinite(n) && n >= 0))
            fields.forEach((key, index) => {
                const v = r[key]
                requireValue(Number.isFinite(v) && v >= 0 && v <= 1)
                if (index > 0 && index < stageFields.length) requireValue(v <= r[fields[index - 1]])
                sums[index] += Math.round(v * runs)
            })
        }
        requireValue(sums.every((sum, i) => sum === slots[i] * runs))
    }
}

function mount(input) {
    const {runs: paths, scenarios, through, forecastDate, played, remaining} = input
    const teams = Object.fromEntries(scenarios[0].map(t => [t.abbrev, t]))
    const data = scenarios.map(rows => Object.fromEntries(rows.map(t => [
        t.abbrev, fields.map(key => Math.round(paths * t[key]))
    ])))
    const records = scenarios.map(rows => Object.fromEntries(rows.map(r => [r.abbrev, r])))
    const model = !archived && input.modelName
    const captions = model ? ['Rolling Glicko', 'Team Elo', 'Fixed Glicko'] : ['Rolling blend', 'Team Elo', 'Fixed blend']
    byId('forecast-model').textContent = (model || 'Lineup & Shot Quality Blend') + '.'
    for (const selector of ['.modes button', '#standing-mode option', '.method-grid h3']) {
        document.querySelectorAll(selector).forEach((item, i) => { item.textContent = captions[i] })
    }
    const notes = [
        model ? 'Player and team Glicko sets starting strengths from projected lineups. Elo updates them after each simulated regular-season date.' :
            'Ratings start from the earlier lineup and shot blend and update through the regular season.',
        'Ratings start from past wins and losses and update through the regular season.',
        'Each matchup keeps its original probability throughout the simulation.'
    ]
    const stages = ['Make playoffs', 'Round 2', 'Conference finals', 'Cup Final', 'Win the Cup']
    const events = ['made the playoffs', 'reached round 2', 'reached the conference finals', 'reached the Cup Final', 'won the Cup']
    const names = Object.keys(teams)
    const count = (code, m, s) => data[m][code][s]
    const values = (code, s) => scenarios.map((_, m) => count(code, m, s))
    const spread = (code, s) => Math.max(...values(code, s)) - Math.min(...values(code, s))
    const rank = (code, m, s) => 1 + names.filter(other => count(other, m, s) > count(code, m, s)).length
    const ordered = (m, s) => names.slice().sort((a, b) => count(b, m, s) - count(a, m, s) ||
        records[m][b].averagePoints - records[m][a].averagePoints || a.localeCompare(b))
    const comma = n => n.toLocaleString('en-US')
    const rate = (n, s, total = paths) => {
        if (!total) return 'No simulations'
        if (n === 0 || n === total) return n ? '100%' : '0%'
        const digits = s >= 4 ? 2 : 1
        const p = 100 * n / total
        const step = 10 ** -digits
        if (p < step) return '<' + step.toFixed(digits) + '%'
        if (p >= 100 - step / 2) return '>' + (100 - step).toFixed(digits) + '%'
        return p.toFixed(digits) + '%'
    }
    const percent = (...args) => html(rate(...args))
    const bar = (n, scale = 100) =>
        '<span aria-hidden="true" class="track"><i style="width:' + (10000 * n / paths / scale) + '%"></i></span>'
    let mode = 0
    let stage = 4
    let team = ordered(mode, stage)[0]
    const mobile = matchMedia('(max-width: 850px)')


    function renderDates() {
        for (const [id, value] of [['forecast-date', forecastDate], ['through-date', through]]) {
            byId(id).dateTime = value
            byId(id).textContent = date(value)
        }
        const edition = nhlEdition(input)
        const label = archived ? 'Archived projection' : (edition.stale ? 'Older snapshot · ' : '') + edition.label
        byId('forecast-summary').textContent = label + ' · ' + comma(played) + ' games through ' + date(through) +
            ' · ' + comma(remaining) + ' regular-season games to simulate'
        byId('run-count').textContent = byId('total-paths').textContent = comma(paths)
        byId('run-count').parentElement.hidden = false
        byId('games-left').textContent = comma(remaining)
        byId('other-date').hidden = false
        if (archived) {
            byId('other-date').href = 'nhl_cup.html'
            byId('other-date').textContent = 'Latest projection'
        }
        byId('download-standings').href = 'data/nhl-standings' + suffix + '.csv?v=' + encodeURIComponent(input.activeModel || forecastDate)
        byId('download-standings').textContent = 'Download ' + date(forecastDate, false) + ' ' + captions[0].toLowerCase() + ' CSV'
        byId('source-nhl').href = 'https://www.nhl.com/standings/' + through
    }

    const optionalOdds = (record, field) => {
        const p = record[field]
        if (!Number.isFinite(p) || p < 0 || p > 1) return null
        return rate(Math.round(p * paths), 4)
    }
    function renderAwards() {
        for (const [id, s] of [['regular-favorite', 5], ['cup-favorite', 4]]) {
            const favorite = ordered(mode, s)[0]
            const r = records[mode][favorite]
            const wins = count(favorite, mode, s)
            const note = s === 5 ? r.currentPoints + ' points now' : rate(count(favorite, mode, 3), 3) + ' to reach the Final'
            byId(id).innerHTML = `<div><b>${html(r.name)}</b><strong>${percent(wins, s)}</strong></div>
                ${bar(wins)}<p>${r.averagePoints.toFixed(1)} projected points · ${html(note)}</p>`
        }
        const leader = ordered(mode, 4)[0]
        const r = records[mode][leader]
        const both = leader === ordered(mode, 5)[0] && optionalOdds(r, 'bothProbability')
        byId('shared-leader').hidden = !both
        byId('shared-leader').textContent = both ? 'The ' + r.name + ' won both trophies in ' + both + ' of simulated seasons.' : ''
    }

    function addGroups() {
        for (const key of ['conference', 'division']) {
            const group = document.createElement('optgroup')
            const label = key === 'conference' ? 'Conference' : 'Division'
            group.label = label
            const groups = [...new Set(scenarios[0].map(r => r[key]))].sort()
            for (const name of groups) group.append(new Option(name + ' ' + label, name))
            byId('standing-group').append(group)
        }
    }

    function renderStandings() {
        const select = byId('standing-group')
        const filter = select.value
        const rows = scenarios[mode].filter(r => !filter || filter === r.conference || filter === r.division)
            .sort((a, b) => b.averagePoints - a.averagePoints || a.name.localeCompare(b.name))
        byId('standing-mode').value = String(mode)
        byId('standings-label').textContent = captions[mode] + ' · ' + rows.length + ' teams · ' + date(forecastDate)
        byId('group-summary').textContent = select.selectedOptions[0].textContent + ', ' + captions[mode] + ', ranked by mean final points'
        byId('season-rows').innerHTML = rows.map(r => {
            const t = r.abbrev
            const placement = 1 + rows.filter(other => other.averagePoints > r.averagePoints).length
            return `<tr>
                <th scope="row"><button data-open-team="${t}" aria-label="Rank ${placement}, ${html(r.name)}. Show playoff path">
                <span>${placement}</span><b>${html(r.name)}</b><abbr title="${html(r.name)}">${t}</abbr></button></th>
                <td class="final-points">${r.averagePoints.toFixed(1)}</td><td>${r.averageWins.toFixed(1)}</td>
                <td>${percent(count(t, mode, 0), 0)}</td>
                <td class="president-pct">${percent(count(t, mode, 5), 5)}</td>
                <td class="cup-pct">${percent(count(t, mode, 4), 4)}</td>
                <td>${r.gamesPlayed}</td><td>${r.currentPoints}</td>
            </tr>`
        }).join('')
        const region = byId('season-rows').closest('.season-table')
        region.scrollTop = 0
        region.scrollLeft = 0
    }

    function renderBoard() {
        const gapSort = byId('sort').value === 'gap'
        const order = gapSort ? names.slice().sort((a, b) => spread(b, stage) - spread(a, stage) || a.localeCompare(b)) : ordered(mode, stage)
        const peak = Math.max(...names.flatMap(t => values(t, stage))) * 100 / paths
        const scale = Math.ceil(peak / 5) * 5
        byId('scale').textContent = captions[mode] + ' · ' + stages[stage] + ' · Bars from 0 to ' + scale + '%' +
            (gapSort ? ' · Gap in percentage points' : ' · Select a team for details')
        byId('clubs').innerHTML = order.map(t => {
            const n = count(t, mode, stage)
            const gap = gapSort ? '<small>Gap ' + (100 * spread(t, stage) / paths).toFixed(2) + ' pts</small>' : ''
            return `<button data-club="${t}" aria-pressed="${team === t}">
                <span class="rank">${rank(t, mode, stage)}</span>
                <span class="club-name">${html(teams[t].name)}${gap}</span>
                ${bar(n, scale)}<strong>${percent(n, stage)}</strong>
            </button>`
        }).join('')
        document.querySelectorAll('.stages button').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.stage === stage)))
    }

    function renderClub() {
        const stats = teams[team]
        const rounds = data[mode][team].slice(0, 5)
        const current = rounds[stage]
        const last = rounds[stage - 1]
        byId('team-choice').value = team
        byId('mode-name').textContent = captions[mode]
        byId('club-title').textContent = stats.name
        byId('club-summary').textContent = stats.division + ' Division · No. ' + rank(team, mode, 4) + ' in Cup odds'
        byId('points').innerHTML = `<span>${date(through, false)} · ${stats.gamesPlayed} games<b>${stats.currentPoints} points</b></span>
            <span>Projected average<b>${records[mode][team].averagePoints.toFixed(1)} points</b></span>`
        byId('path-bars').innerHTML = rounds.map((n, i) => `
            <button data-stage="${i}" aria-pressed="${stage === i}">
            <span>${stages[i]}</span>${bar(n)}<strong>${percent(n, i)}</strong></button>`).join('')
        let detail = 'The ' + stats.name + ' ' + events[stage] + ' in ' + comma(current) + ' of ' + comma(paths) + ' simulations.'
        if (!stage) detail += ' They missed the playoffs in ' + rate(paths - current, 0) + '.'
        else if (last) detail += ' They ' + (stage === 4 ? 'won ' : 'advanced in ') + rate(current, 0, last) + ' of the ' + comma(last) + ' simulations where they ' + events[stage - 1] + '.'
        byId('path-detail').textContent = detail
        const additional = []
        for (const [key, label] of [['divisionProbability', 'Win the division'], ['bothProbability', 'Win both trophies']]) {
            const chance = optionalOdds(records[mode][team], key)
            if (chance) additional.push(`<span>${label}<b>${html(chance)}</b></span>`)
        }
        byId('other-odds').hidden = !additional.length
        byId('other-odds').innerHTML = additional.join('')
        byId('scenario-title').textContent = ['Playoff chances', 'Round 2 chances', 'Conference finals chances', 'Cup Final chances', 'Cup odds'][stage] + ' by scenario'
        byId('comparison').innerHTML = values(team, stage).map((n, i) => `
            <button class="scenario-${i}" data-mode="${i}" aria-pressed="${mode === i}">
            <span>${captions[i]}</span>${bar(n)}<strong>${percent(n, stage)}</strong></button>`).join('')
        byId('race-status').textContent = captions[mode] + ', ' + stats.name + ', ' + stages[stage] + ', ' + rate(current, stage)
    }

    function refresh(resetTable = true) {
        byId('main-content').dataset.scenario = mode
        document.querySelectorAll('.modes button').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.mode === mode)))
        byId('mode-detail').textContent = notes[mode]
        if (resetTable) {
            renderAwards()
            renderStandings()
        }
        renderBoard()
        renderClub()
    }
    function showTeam(code, jump = false) {
        team = code
        document.querySelectorAll('[data-club]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.club === team)))
        renderClub()
        if (jump || mobile.matches) {
            byId('team-path').focus({preventScroll: true})
            byId('team-path').scrollIntoView({block:'start'})
        }
    }
    for (const t of names.slice().sort((a, b) => teams[a].name.localeCompare(teams[b].name))) {
        byId('team-choice').add(new Option(teams[t].name, t))
    }
    renderDates()
    addGroups()
    byId('team-choice').addEventListener('change', e => showTeam(e.target.value, true))
    byId('standing-mode').addEventListener('change', e => {
        mode = Number(e.target.value)
        refresh()
    })
    byId('standing-group').addEventListener('change', () => {
        renderStandings()
        byId('race-status').textContent = byId('group-summary').textContent
    })
    byId('sort').addEventListener('change', renderBoard)
    byId('main-content').addEventListener('click', e => {
        const b = e.target.closest('button')
        if (!b) return
        if (b.dataset.openTeam) return showTeam(b.dataset.openTeam, true)
        if (b.dataset.club) return showTeam(b.dataset.club)
        const parent = b.parentElement
        const index = [...parent.children].indexOf(b)
        if (b.hasAttribute('data-mode')) mode = Number(b.dataset.mode)
        if (b.hasAttribute('data-stage')) stage = Number(b.dataset.stage)
        refresh(b.hasAttribute('data-mode'))
        if (!b.isConnected) parent.children[index].focus({preventScroll:true})
    })
    refresh()
    status.hidden = true
    byId('projection').hidden = false
    const anchor = byId(location.hash.slice(1))
    if (anchor && byId('projection').contains(anchor)) anchor.scrollIntoView({behavior: 'instant'})
}

status.textContent = 'Loading season projections…'
fetch('data/nhl-season' + suffix + '.json', {cache: 'no-cache'})
    .then(response => {
        if (!response.ok) throw new Error('Season projection unavailable')
        return response.json()
    })
    .then(input => {
        validate(input)
        mount(input)
    })
    .catch(() => {
        status.hidden = false
        status.textContent = 'The season projection could not be loaded. Refresh the page to try again.'
    })
})()
