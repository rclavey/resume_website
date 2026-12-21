'use strict';

// This illustration represents an expected count, not a simulation result.
function initWinDemo() {
    const input = document.getElementById('lab-chance');
    const grid = document.querySelector('.lab-grid');
    const dots = Array.from({ length: 100 }, () => grid.appendChild(document.createElement('i')));
    const update = () => {
        const wins = Number(input.value);
        dots.forEach((dot, i) => dot.classList.toggle('win', i < wins));
        input.setAttribute('aria-valuetext', wins + '%');
        document.getElementById('lab-percent').textContent = wins + '%';
        document.getElementById('lab-count').textContent = wins + (wins === 1 ? ' win' : ' wins');
    };
    input.addEventListener('input', update);
    update();
    document.querySelector('.lab-demo').hidden = false;
}

function labDate(day) {
    return new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', {
        timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric'
    });
}

function renderLabSport(sport, summary, now = Date.now()) {
    const panel = document.getElementById(sport);
    const date = panel.querySelector('.lab-date');
    const daysSince = Math.floor(now / 86400000) - Date.parse(summary.through) / 86400000;
    const edition = sport === 'nhl' ? nhlEdition(summary, now) : null;
    const stale = edition ? edition.stale : daysSince > 8;
    date.textContent = (stale ? 'Older snapshot · ' : '') + (edition ? edition.label + ' · ' : '') +
        'Results through ' + labDate(summary.through);
    if (sport === 'ufc' && summary.stats !== summary.through) {
        date.textContent += ' · Detailed stats through ' + labDate(summary.stats);
    }
    date.title = 'Generated ' + new Date(summary.built).toLocaleString();
    date.classList.toggle('stale', stale);
    const list = panel.querySelector('ol');
    list.replaceChildren();
    summary.leaders.forEach(([name, value], i) => {
        const row = document.createElement('li');
        const rank = document.createElement('span');
        rank.textContent = String(i + 1).padStart(2, '0');
        const number = document.createElement('strong');
        number.textContent = sport === 'nhl' ? (100 * value).toFixed(2) + '%' : value.toFixed(1);
        row.append(rank, name, number);
        list.append(row);
    });
    if (sport === 'nhl') {
        panel.querySelector('#lab-cup-basis').textContent =
            'Top three by Cup wins in ' + summary.runs.toLocaleString('en-US') + ' simulated seasons.';
        if (summary.presidents?.length) {
            const [team, odds, points] = summary.presidents[0];
            const leader = panel.querySelector('#lab-season-leader');
            leader.hidden = false;
            leader.textContent = `The ${team} lead the Presidents’ Trophy race at ${(100 * odds).toFixed(2)}%, averaging ${points.toFixed(1)} points.`;
        }
    }
}

async function loadLab() {
    // A missing summary must never prevent access to either predictor.
    try {
        const response = await fetch('data/lab-snapshot.json', { cache: 'no-cache' });
        if (!response.ok) return;
        const digest = await response.json();
        for (const sport of ['ufc', 'nhl']) {
            if (digest[sport]?.leaders?.length) renderLabSport(sport, digest[sport]);
        }
    } catch (error) {
        console.warn('Lab summary unavailable', error);
    }
}

initWinDemo();
loadLab();
