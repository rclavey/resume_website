const UFC_CACHE_KEY = Date.now();
const UFC_DATA_URL = `data/ufc-dashboard.json?v=${UFC_CACHE_KEY}`;
const UFC_MODEL_URL = `data/ufc-model.json?v=${UFC_CACHE_KEY}`;

const dashboardState = {
    data: null,
    modelBundle: null,
    modelEngine: null,
    fighterMap: new Map(),
    charts: new Map(),
    currentView: 'overview',
    renderedViews: new Set(),
    leaderboardPage: 1,
    leaderboardRows: [],
    selectedCardIndex: 0,
    selectedFightIndex: 0,
    selectedFightKey: null,
    selectedOrganization: 'UFC',
    modelMatchups: []
};

const dashboardColors = {
    ink: '#111315',
    muted: '#66717d',
    line: '#dfe5eb',
    teal: '#008a7a',
    coral: '#f05a3b',
    violet: '#6251d8',
    gold: '#b77813',
    tealSoft: 'rgba(0, 138, 122, 0.18)',
    coralSoft: 'rgba(240, 90, 59, 0.18)',
    violetSoft: 'rgba(98, 81, 216, 0.18)',
    goldSoft: 'rgba(183, 120, 19, 0.18)'
};

const modelCatalog = [
    { key: 'ensemble_score', title: 'Calibrated Selected Model', type: 'Published forecast', primary: true,
      description: 'A blend weight is selected on January–June 2024 bouts. A separate July–December 2024 sample calibrates its probabilities. The 2025-onward results are excluded from model selection and calibration. A weight of 100% logistic means this is calibrated logistic regression.',
      equation: 'P = logistic(slope × logit(weight × P_logistic + (1 − weight) × P_tree))' },
    { key: 'elo_score', title: 'Elo Baseline', type: 'Transparent comparison and fallback',
      description: 'UFC fighters start at 1,000; completed wins and losses update a fixed K = 32 rating. Draws and no contests do not create wins or losses. Cross-promotion archived ratings have separate coverage and no validated cross-promotion accuracy claim.',
      equation: 'P(A) = 1 / (1 + 10 ^ ((R_B − R_A) / 400))' },
    { key: 'base_logistic_score', title: 'Regularized Logistic', type: 'Statistical component',
      description: 'Uses 42 differences in prior Elo, observed history, career and last-five striking/grappling rates and target shares. Historical profile age, stance, height and reach are excluded because their pre-bout timestamps are unverified. Scaling and coefficients are fitted on pre-2024 bouts only.',
      equation: 'P(A) = reconcile(logistic(beta × standardized differences))' },
    { key: 'gradient_boost_score', title: 'Gradient Boost', type: 'Nonlinear comparison',
      description: 'Eighty depth-two trees use the same strictly pre-bout features. Both fighter orientations are reconciled so swapping the names complements the probability.',
      equation: 'P(A) = (tree(A,B) + 1 − tree(B,A)) / 2' }
];

const element = id => document.getElementById(id);

function escapeHtml(value) {
    return String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#039;');
}

function formatNumber(value, digits = 0) {
    if (value === null || value === undefined || value === '') {
        return '-';
    }
    const number = Number(value);
    if (!Number.isFinite(number)) {
        return '-';
    }
    return number.toLocaleString('en-US', {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits
    });
}

function formatPercent(value, digits = 1) {
    if (value === null || value === undefined || value === '') {
        return '-';
    }
    return `${formatNumber(value, digits)}%`;
}

function formatDate(value, includeYear = true) {
    if (!value) {
        return '-';
    }
    const date = new Date(`${value}T00:00:00`);
    if (Number.isNaN(date.getTime())) {
        return value;
    }
    return date.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: includeYear ? 'numeric' : undefined
    });
}

function formatTimestamp(value) {
    if (!value) {
        return '-';
    }
    const date = new Date(value);
    return Number.isNaN(date.getTime())
        ? value
        : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function ratingProbability(ratingOne, ratingTwo) {
    return 1 / (1 + (10 ** ((ratingTwo - ratingOne) / 400)));
}


function fairOdds(probability) {
    const bounded = Math.min(0.999, Math.max(0.001, probability));
    const decimal = 1 / bounded;
    const american = bounded >= 0.5
        ? -Math.round((100 * bounded) / (1 - bounded))
        : Math.round((100 * (1 - bounded)) / bounded);
    return {
        american: american > 0 ? `+${american}` : String(american),
        decimal: decimal.toFixed(2)
    };
}

function fairOddsText(probability) {
    const odds = fairOdds(probability);
    return `${odds.american} | ${odds.decimal} decimal`;
}

function probabilityRangeMarkup(name, probability, interval, tone) {
    return `<div class="probability-range-row">
        <div class="probability-range-label"><strong>${escapeHtml(name)}</strong><span>${formatPercent(probability * 100, 1)} | Fair ${escapeHtml(fairOddsText(probability))}</span></div>
        <div class="probability-range-track" role="img" aria-label="${escapeHtml(name)} projected probability ${formatPercent(probability * 100, 1)}">
            <i class="probability-range-point ${tone}" style="left:${probability * 100}%"></i></div>
        <div class="probability-range-scale"><span>0%</span><strong>Model estimate</strong><span>100%</span></div></div>`;
}

function formDots(form) {
    if (!form) {
        return '<span>-</span>';
    }
    const dots = form.split('').map(result => {
        const className = result === 'W' ? 'win' : result === 'L' ? 'loss' : 'draw';
        return `<i class="${className}" title="${result === 'W' ? 'Win' : result === 'L' ? 'Loss' : result === 'N' ? 'No contest' : 'Draw'}"></i>`;
    }).join('');
    return `<span class="form-dots" aria-label="Last five results ${escapeHtml(form)}">${dots}</span>`;
}

function recordText(fighter) {
    return `${fighter.wins}-${fighter.losses}${fighter.draws ? `-${fighter.draws}` : ''}`;
}

function chartOptions(overrides = {}) {
    return {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { intersect: false, mode: 'nearest' },
        plugins: {
            legend: {
                labels: {
                    color: dashboardColors.muted,
                    usePointStyle: true,
                    boxWidth: 8,
                    font: { size: 11, weight: 600 }
                }
            },
            tooltip: {
                backgroundColor: dashboardColors.ink,
                titleFont: { weight: 800 },
                padding: 10,
                cornerRadius: 5
            }
        },
        scales: {
            x: {
                grid: { color: 'rgba(102, 113, 125, 0.12)' },
                ticks: { color: dashboardColors.muted, font: { size: 10 } }
            },
            y: {
                grid: { color: 'rgba(102, 113, 125, 0.12)' },
                ticks: { color: dashboardColors.muted, font: { size: 10 } }
            }
        },
        ...overrides
    };
}

function createChart(key, canvasId, configuration) {
    const canvas = element(canvasId);
    if (!canvas || typeof Chart === 'undefined') {
        return null;
    }
    dashboardState.charts.get(key)?.destroy();
    const chart = new Chart(canvas, configuration);
    dashboardState.charts.set(key, chart);
    return chart;
}

function histogram(values, size = 100) {
    if (!values.length) {
        return { labels: [], counts: [] };
    }
    const lower = Math.floor(Math.min(...values) / size) * size;
    const upper = Math.ceil(Math.max(...values) / size) * size;
    const labels = [];
    const counts = [];
    for (let start = lower; start < upper; start += size) {
        labels.push(`${start}-${start + size - 1}`);
        counts.push(values.filter(value => value >= start && value < start + size).length);
    }
    return { labels, counts };
}

function setDashboardView(view, updateHash = true) {
    if (!dashboardState.data) {
        return;
    }
    const available = ['overview', 'leaderboard', 'matchup', 'cards', 'models', 'methodology'];
    const nextView = available.includes(view) ? view : 'overview';
    dashboardState.currentView = nextView;

    document.querySelectorAll('[data-dashboard-panel]').forEach(panel => {
        panel.hidden = panel.dataset.dashboardPanel !== nextView;
    });
    document.querySelectorAll('[data-dashboard-view]').forEach(button => {
        button.setAttribute('aria-selected', String(button.dataset.dashboardView === nextView));
    });
    const selectedTab = document.querySelector(`[data-dashboard-view="${nextView}"]`);
    selectedTab?.scrollIntoView({ block: 'nearest', inline: 'center' });

    if (updateHash) {
        history.replaceState(null, '', `#${nextView}`);
    }
    renderView(nextView);
}

function renderView(view) {
    if (view === 'overview' && !dashboardState.renderedViews.has(view)) {
        renderOverviewCharts();
    }
    if (view === 'leaderboard') {
        renderLeaderboard();
    }
    if (view === 'matchup') {
        renderMatchup();
    }
    if (view === 'cards') {
        renderFightCard();
    }
    if (view === 'models') {
        renderModelExplorer();
    }
    if (view === 'methodology' && !dashboardState.renderedViews.has(view)) {
        renderMethodology();
    }
    dashboardState.renderedViews.add(view);
}

function renderOverview() {
    const { meta } = dashboardState.data;
    const organizer = selectedOrganizer();
    const fighters = fightersForOrganization(organizer?.name);
    element('snapshot-generated').textContent = formatTimestamp(meta.generatedAt);
    element('snapshot-latest').textContent = formatDate(meta.latestFightDate);
    element('metric-fighters').textContent = formatNumber(fighters.length);
    element('metric-established').textContent = formatNumber(organizer?.fightCount ?? meta.fightCount);
    element('metric-cards').textContent = formatNumber(meta.organizerCount);
    element('metric-predictions').textContent = formatNumber(
        cardsForOrganization(organizer?.name).reduce((total, card) => total + card.predicted.length, 0)
    );
    element('metric-insufficient').textContent = formatNumber(
        fighters.filter((fighter) => fighter.hasAdvancedStats).length
    );
    element('organization-fights').textContent = formatNumber(organizer?.fightCount ?? meta.fightCount);
    element('organization-fighters').textContent = formatNumber(fighters.length);
    element('organization-latest').textContent = formatDate(organizer?.latestFightDate ?? meta.latestFightDate);
    const badge = element('organization-primary-badge');
    badge.textContent = organizer?.name === 'UFC' ? 'Primary focus' : 'Cross-promotion coverage';
    badge.classList.toggle('is-secondary', organizer?.name !== 'UFC');
}

function renderOverviewCharts() {
    const fighters = fightersForOrganization();
    const topFighters = [...fighters].sort((a, b) => b.currentRating - a.currentRating).slice(0, 15);
    createChart('overview-top', 'top-ratings-chart', {
        type: 'bar',
        data: {
            labels: topFighters.map(fighter => fighter.name),
            datasets: [{
                label: 'Current Elo',
                data: topFighters.map(fighter => fighter.currentRating),
                backgroundColor: topFighters.map((_, index) => index < 3 ? dashboardColors.coral : dashboardColors.teal),
                borderRadius: 3
            }]
        },
        options: chartOptions({
            indexAxis: 'y',
            plugins: { legend: { display: false } },
            scales: {
                x: { min: 0, beginAtZero: true, grid: { color: 'rgba(102,113,125,.12)' }, ticks: { color: dashboardColors.muted } },
                y: { grid: { display: false }, ticks: { color: dashboardColors.ink, font: { size: 10, weight: 650 } } }
            }
        })
    });

    const distribution = histogram(fighters.map(fighter => fighter.currentRating));
    createChart('overview-distribution', 'rating-distribution-chart', {
        type: 'bar',
        data: {
            labels: distribution.labels,
            datasets: [{
                label: 'Fighters',
                data: distribution.counts,
                backgroundColor: dashboardColors.violet,
                borderRadius: 3
            }]
        },
        options: chartOptions({ plugins: { legend: { display: false } }, scales: { y: { min: 0, beginAtZero: true, grid: { color: 'rgba(102,113,125,.12)' }, ticks: { color: dashboardColors.muted } } } })
    });

    const experienceBuckets = [
        ['1-2', fighter => fighter.fights < 3],
        ['3-4', fighter => fighter.fights >= 3 && fighter.fights < 5],
        ['5-9', fighter => fighter.fights >= 5 && fighter.fights < 10],
        ['10-19', fighter => fighter.fights >= 10 && fighter.fights < 20],
        ['20+', fighter => fighter.fights >= 20]
    ];
    createChart('overview-experience', 'experience-chart', {
        type: 'doughnut',
        data: {
            labels: experienceBuckets.map(bucket => `${bucket[0]} fights`),
            datasets: [{
                data: experienceBuckets.map(bucket => fighters.filter(bucket[1]).length),
                backgroundColor: [dashboardColors.coral, dashboardColors.gold, dashboardColors.teal, dashboardColors.violet, dashboardColors.ink],
                borderColor: '#ffffff',
                borderWidth: 3
            }]
        },
        options: chartOptions({
            cutout: '62%',
            scales: {},
            plugins: {
                legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, color: dashboardColors.muted } }
            }
        })
    });
}

function selectedOrganizer() {
    return dashboardState.data.organizers.find(item => item.name === dashboardState.selectedOrganization)
        || dashboardState.data.organizers[0];
}

function fightersForOrganization(organization = dashboardState.selectedOrganization) {
    if (!organization || organization === 'all') return dashboardState.data.fighters;
    return dashboardState.data.fighters.filter(fighter => fighter.organizations?.includes(organization));
}

function cardsForOrganization(organization = dashboardState.selectedOrganization) {
    if (!organization || organization === 'all') return dashboardState.data.cards;
    return dashboardState.data.cards.filter(card => card.organizer === organization);
}

function organizationOptions(includeAll = false) {
    const organizers = [...dashboardState.data.organizers]
        .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || b.fightCount - a.fightCount);
    return [
        ...(includeAll ? ['<option value="all">All promotions</option>'] : []),
        ...organizers.map(item => `<option value="${escapeHtml(item.name)}">${escapeHtml(item.name)} · ${formatNumber(item.fightCount)} fights</option>`)
    ].join('');
}

function populateOrganizationControls() {
    element('organization-select').innerHTML = organizationOptions();
    element('organization-select').value = dashboardState.selectedOrganization;
    ['matchup-organization-one', 'matchup-organization-two'].forEach(id => {
        element(id).innerHTML = organizationOptions(true);
        element(id).value = 'UFC';
    });
}

function populateLeaderboardFilters() {
    const weightClasses = [...new Set(dashboardState.data.fighters.map(fighter => fighter.weightClass))]
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b));
    element('weight-class-filter').insertAdjacentHTML(
        'beforeend',
        weightClasses.map(weightClass => `<option value="${escapeHtml(weightClass)}">${escapeHtml(weightClass)}</option>`).join('')
    );
}

function filteredLeaderboardRows() {
    const search = element('fighter-search').value.trim().toLowerCase();
    const weightClass = element('weight-class-filter').value;
    const activity = element('activity-filter').value;
    const form = element('form-filter').value;
    const metric = element('rating-metric-filter').value;
    const sort = element('leaderboard-sort').value;
    const minimumFights = Number(element('minimum-fights').value || 0);
    const minimumRating = Number(element('minimum-rating').value || 0);
    const snapshotDate = new Date(`${dashboardState.data.meta.latestFightDate}T00:00:00`);

    const rows = dashboardState.data.fighters.filter(fighter => {
        if (!fighter.organizations?.includes(dashboardState.selectedOrganization)) {
            return false;
        }
        if (search && !fighter.name.toLowerCase().includes(search)) {
            return false;
        }
        if (weightClass !== 'all' && fighter.weightClass !== weightClass) {
            return false;
        }
        if (fighter.fights < minimumFights || fighter[metric] < minimumRating) {
            return false;
        }
        if (activity !== 'all') {
            const cutoff = new Date(snapshotDate);
            cutoff.setFullYear(cutoff.getFullYear() - Number(activity));
            if (new Date(`${fighter.lastFight}T00:00:00`) < cutoff) {
                return false;
            }
        }
        if (form === 'winning' && !fighter.streak.startsWith('W')) {
            return false;
        }
        if (form === 'losing' && !fighter.streak.startsWith('L')) {
            return false;
        }
        if (form === 'positive' && fighter.ratingTrend <= 0) {
            return false;
        }
        return true;
    });

    rows.sort((a, b) => {
        switch (sort) {
        case 'rating-asc': return a[metric] - b[metric];
        case 'fights-desc': return b.fights - a.fights || b[metric] - a[metric];
        case 'win-desc': return b.winPct - a.winPct || b.fights - a.fights;
        case 'trend-desc': return b.ratingTrend - a.ratingTrend;
        case 'recent-desc': return b.lastFight.localeCompare(a.lastFight);
        case 'name-asc': return a.name.localeCompare(b.name);
        default: return b[metric] - a[metric];
        }
    });
    return rows;
}

function renderLeaderboard() {
    const rows = filteredLeaderboardRows();
    dashboardState.leaderboardRows = rows;
    const pageSize = Number(element('leaderboard-page-size').value);
    const pages = Math.max(1, Math.ceil(rows.length / pageSize));
    dashboardState.leaderboardPage = Math.min(dashboardState.leaderboardPage, pages);
    const start = (dashboardState.leaderboardPage - 1) * pageSize;
    const pageRows = rows.slice(start, start + pageSize);
    const body = element('leaderboard-body');

    body.innerHTML = pageRows.length ? pageRows.map((fighter, index) => {
        const trendClass = fighter.ratingTrend > 0 ? 'trend-positive' : fighter.ratingTrend < 0 ? 'trend-negative' : '';
        const trendPrefix = fighter.ratingTrend > 0 ? '+' : '';
        return `
            <tr>
                <td class="rank-number">${start + index + 1}</td>
                <td><button class="fighter-table-button" type="button" data-matchup-fighter="${escapeHtml(fighter.name)}">${escapeHtml(fighter.name)}</button></td>
                <td>${escapeHtml(fighter.lastOrganizer || fighter.organizations?.[0] || '-')}</td>
                <td class="rating-cell">${formatNumber(fighter.currentRating, 0)}</td>
                <td>${formatNumber(fighter.peakRating, 0)}</td>
                <td>${recordText(fighter)}</td>
                <td>${formatPercent(fighter.winPct, 1)}</td>
                <td>${fighter.fights}</td>
                <td class="${trendClass}">${trendPrefix}${formatNumber(fighter.ratingTrend, 0)}</td>
                <td>${formDots(fighter.form)}</td>
                <td>${formatDate(fighter.lastFight)}</td>
            </tr>`;
    }).join('') : '<tr><td class="table-empty" colspan="11">No fighters match the selected filters.</td></tr>';

    element('leaderboard-count').textContent = `${formatNumber(rows.length)} ${rows.length === 1 ? 'fighter' : 'fighters'}`;
    element('leaderboard-page-status').textContent = `Page ${dashboardState.leaderboardPage} of ${pages}`;
    element('leaderboard-previous').disabled = dashboardState.leaderboardPage <= 1;
    element('leaderboard-next').disabled = dashboardState.leaderboardPage >= pages;
    element('minimum-fights-output').textContent = element('minimum-fights').value;
    renderLeaderboardCharts(rows);
}

function renderLeaderboardCharts(rows) {
    const metric = element('rating-metric-filter').value;
    const label = metric === 'currentRating' ? 'Current Elo' : 'Peak Elo';
    const top = [...rows].sort((a, b) => b[metric] - a[metric]).slice(0, 12);
    createChart('leaderboard-top', 'leaderboard-top-chart', {
        type: 'bar',
        data: {
            labels: top.map(fighter => fighter.name),
            datasets: [{ label, data: top.map(fighter => fighter[metric]), backgroundColor: dashboardColors.teal, borderRadius: 3 }]
        },
        options: chartOptions({
            indexAxis: 'y',
            plugins: { legend: { display: false } },
            scales: {
                x: { min: 0, beginAtZero: true, grid: { color: 'rgba(102,113,125,.12)' }, ticks: { color: dashboardColors.muted } },
                y: { grid: { display: false }, ticks: { color: dashboardColors.ink, font: { size: 9 } } }
            }
        })
    });

    const distribution = histogram(rows.map(fighter => fighter[metric]));
    createChart('leaderboard-histogram', 'leaderboard-histogram-chart', {
        type: 'bar',
        data: {
            labels: distribution.labels,
            datasets: [{ label: 'Fighters', data: distribution.counts, backgroundColor: dashboardColors.violet, borderRadius: 3 }]
        },
        options: chartOptions({ plugins: { legend: { display: false } }, scales: { y: { min: 0, beginAtZero: true, grid: { color: 'rgba(102,113,125,.12)' }, ticks: { color: dashboardColors.muted } } } })
    });
}

function populateMatchupSelectors() {
    const fighters = [...fightersForOrganization('UFC')].sort((a, b) => b.currentRating - a.currentRating);
    setMatchupFighter('one', dashboardState.fighterMap.has('Jon Jones') ? 'Jon Jones' : fighters[0].name, false);
    setMatchupFighter('two', dashboardState.fighterMap.has('Tom Aspinall') ? 'Tom Aspinall' : fighters[1].name, false);
    updateCrossPromotionNote();
}

function normalizedFighterSearch(value) {
    return String(value || '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function fighterSearchMatches(query, organization = 'all') {
    const normalized = normalizedFighterSearch(query);
    if (!normalized) return [];
    const tokens = normalized.split(' ').filter(Boolean);
    return dashboardState.data.fighters
        .filter(fighter => {
            const text = normalizedFighterSearch(`${fighter.name} ${fighter.weightClass} ${fighter.organizations?.join(' ')} ${fighter.currentRating} ${recordText(fighter)}`);
            return (organization === 'all' || fighter.organizations?.includes(organization))
                && tokens.every(token => text.includes(token));
        })
        .sort((a, b) => {
            const nameA = normalizedFighterSearch(a.name);
            const nameB = normalizedFighterSearch(b.name);
            const scoreA = nameA === normalized ? 0 : nameA.startsWith(normalized) ? 1 : nameA.includes(normalized) ? 2 : 3;
            const scoreB = nameB === normalized ? 0 : nameB.startsWith(normalized) ? 1 : nameB.includes(normalized) ? 2 : 3;
            return scoreA - scoreB || b.currentRating - a.currentRating || a.name.localeCompare(b.name);
        })
        .slice(0, 12);
}

function setMatchupFighter(side, fighterName, shouldRender = true) {
    if (!dashboardState.fighterMap.has(fighterName)) return;
    const fighter = dashboardState.fighterMap.get(fighterName);
    const input = element(`matchup-fighter-${side}`);
    input.value = fighterName;
    input.dataset.selectedName = fighterName;
    input.setAttribute('aria-invalid', 'false');
    const organizationSelect = element(`matchup-organization-${side}`);
    if (organizationSelect.value !== 'all' && !fighter.organizations?.includes(organizationSelect.value)) {
        organizationSelect.value = fighter.lastOrganizer || fighter.organizations?.[0] || 'all';
    }
    updateCrossPromotionNote();
    if (shouldRender) renderMatchup();
}

function renderFighterSearchResults(input, query = input.value) {
    const side = input.id.endsWith('one') ? 'one' : 'two';
    const results = element(`fighter-results-${side}`);
    const organization = element(`matchup-organization-${side}`).value;
    const matches = fighterSearchMatches(query, organization);
    results.innerHTML = matches.length ? matches.map((fighter, index) => `<button type="button" role="option" aria-selected="${index === 0}" data-fighter-search-result="${escapeHtml(fighter.name)}" data-target-side="${side}">
        <strong>${escapeHtml(fighter.name)}</strong><em>${formatNumber(fighter.currentRating, 0)} Elo</em>
        <span>${escapeHtml(fighter.lastOrganizer || fighter.organizations?.[0] || 'MMA')} | ${recordText(fighter)} | ${formatNumber(fighter.fights)} recorded UFC bouts</span>
    </button>`).join('') : `<div class="fighter-search-empty">${query.trim() ? 'No fighters match this search.' : 'Type a fighter, division, record, or Elo rating.'}</div>`;
    results.hidden = false;
    input.setAttribute('aria-expanded', 'true');
}

function restoreFighterSearch(input) {
    input.value = input.dataset.selectedName || '';
    input.setAttribute('aria-invalid', 'false');
    const side = input.id.endsWith('one') ? 'one' : 'two';
    element(`fighter-results-${side}`).hidden = true;
    input.setAttribute('aria-expanded', 'false');
}

function preferredMatchupOpponent(fighterName) {
    const preferred = ['Jon Jones', 'Tom Aspinall', 'Islam Makhachev', 'Alex Pereira'];
    const match = preferred.find(name => name !== fighterName && dashboardState.fighterMap.has(name));
    return match || dashboardState.data.fighters.find(fighter => fighter.name !== fighterName)?.name;
}

function updateCrossPromotionNote() {
    const organizationOne = element('matchup-organization-one')?.value || 'all';
    const organizationTwo = element('matchup-organization-two')?.value || 'all';
    const crossPromotion = organizationOne !== 'all'
        && organizationTwo !== 'all'
        && organizationOne !== organizationTwo;
    element('cross-promotion-note').textContent = crossPromotion
        ? `The active model covers UFC bouts only. A ${organizationOne} vs ${organizationTwo} matchup outside that scope has no validated forecast.`
        : 'UFC scope only. Detailed forecasts require three complete prior bouts per fighter and complete latest-bout telemetry. Elo is available where history and identities are verified; unresolved matchups receive no forecast.';
}

function selectTopFighterForOrganization(side) {
    const organization = element(`matchup-organization-${side}`).value;
    const selected = dashboardState.fighterMap.get(element(`matchup-fighter-${side}`).dataset.selectedName);
    if (organization === 'all' || selected?.organizations?.includes(organization)) {
        updateCrossPromotionNote();
        renderMatchup();
        return;
    }
    const replacement = [...fightersForOrganization(organization)]
        .sort((a, b) => b.currentRating - a.currentRating)[0];
    if (replacement) setMatchupFighter(side, replacement.name);
}

function matchupReliability(fighterOne, fighterTwo) {
    const sample = Math.min(fighterOne.fights, fighterTwo.fights);
    if (sample >= 7) {
        return ['Established', 'established'];
    }
    if (sample >= 3) {
        return ['Developing', 'developing'];
    }
    return ['Limited', 'limited'];
}

function scenarioLabel(scenario) {
    const labels = {
        chronological: 'Career + last-five history',
        '3to5': 'Archived scenario',
        '5to7': '5-fight scenario',
        '7to10': '7-fight scenario',
        over10: '10-fight scenario'
    };
    return labels[scenario] || 'Elo fallback';
}

function renderMatchup() {
    const fighterOneInput = element('matchup-fighter-one');
    const fighterTwoInput = element('matchup-fighter-two');
    const fighterOne = dashboardState.fighterMap.get(fighterOneInput.dataset.selectedName || fighterOneInput.value);
    let fighterTwo = dashboardState.fighterMap.get(fighterTwoInput.dataset.selectedName || fighterTwoInput.value);
    if (!fighterOne || !fighterTwo) {
        return;
    }
    if (fighterOne.name === fighterTwo.name) {
        fighterTwo = dashboardState.fighterMap.get(preferredMatchupOpponent(fighterOne.name));
        setMatchupFighter('two', fighterTwo.name, false);
    }

    const modelResult = dashboardState.modelEngine?.scoreMatchup(
        fighterOne.name,
        fighterTwo.name,
        fighterOne.lastOrganizer || 'UFC',
        new Date(Date.now() + 86400000).toISOString().slice(0, 10)
    );
    const selectedScore = element('matchup-score-model').value;
    const effectiveScore = selectedScore === 'best_available_score'
        ? modelResult?.primaryScoreKey
        : selectedScore;
    const selectedLabel = selectedScore === 'best_available_score'
        ? UFC_SCORE_LABELS[effectiveScore] || 'Best available'
        : UFC_SCORE_LABELS[selectedScore] || 'Selected model';
    const selectedProbability = modelResult?.probabilities[selectedScore];
    const scoreAvailable = Number.isFinite(selectedProbability);
    const probabilityOne = scoreAvailable ? selectedProbability : 0.5;
    const probabilityTwo = 1 - probabilityOne;
    const interval = null;
    const intervalTwo = interval ? [1 - interval[1], 1 - interval[0]] : null;
    const [reliability, reliabilityClass] = matchupReliability(fighterOne, fighterTwo);
    const availableScoreCount = modelResult
        ? UFC_SCORE_KEYS.filter(key => Number.isFinite(modelResult.probabilities[key])).length
        : 1;

    element('probability-name-one').textContent = fighterOne.name;
    element('probability-name-two').textContent = fighterTwo.name;
    element('probability-one').textContent = scoreAvailable ? formatPercent(probabilityOne * 100, 1) : 'N/A';
    element('probability-two').textContent = scoreAvailable ? formatPercent(probabilityTwo * 100, 1) : 'N/A';
    element('ufc-odds-name-one').textContent = fighterOne.name;
    element('ufc-odds-name-two').textContent = fighterTwo.name;
    element('ufc-odds-one').textContent = scoreAvailable ? fairOddsText(probabilityOne) : '-';
    element('ufc-odds-two').textContent = scoreAvailable ? fairOddsText(probabilityTwo) : '-';
    element('probability-bar-one').style.width = `${probabilityOne * 100}%`;
    element('probability-bar-two').style.width = `${probabilityTwo * 100}%`;
    element('matchup-probability-ranges').innerHTML = scoreAvailable ? [
        probabilityRangeMarkup(fighterOne.name, probabilityOne, interval, 'teal'),
        probabilityRangeMarkup(fighterTwo.name, probabilityTwo, intervalTwo, 'violet')
    ].join('') : '<div class="model-unavailable">This score is unavailable. Forecasts require verified identities and results, suitable source history, and an eligible matchup date.</div>';
    const ratingGap = fighterOne.currentRating - fighterTwo.currentRating;
    element('projection-kicker').textContent = `${selectedLabel} projection`;
    element('projection-heading').textContent = scoreAvailable ? 'Projected win probability' : 'Projection unavailable';
    element('matchup-elo-gap').textContent = `${selectedLabel} | ${ratingGap >= 0 ? '+' : ''}${formatNumber(ratingGap, 0)} Elo difference`;
    element('matchup-confidence').textContent = modelResult?.reason || `Point estimate; observed data through ${formatDate(modelResult?.resultsAsOf)}. No individual-fight confidence interval is claimed.`;
    element('matchup-reliability').textContent = effectiveScore === 'ensemble_score'
        ? scenarioLabel(modelResult?.scenario)
        : 'Elo only';
    element('matchup-reliability').className = `reliability-badge ${reliabilityClass}`;
    element('matchup-scenario').textContent = scenarioLabel(modelResult?.scenario);
    element('matchup-score-count').textContent = `${availableScoreCount} of ${UFC_SCORE_KEYS.length}`;
    element('compare-heading-one').textContent = fighterOne.name;
    element('compare-heading-two').textContent = fighterTwo.name;

    renderMatchupComparison(fighterOne, fighterTwo);
    renderMatchupCharts(fighterOne, fighterTwo, modelResult, effectiveScore);
}

function renderMatchupComparison(fighterOne, fighterTwo) {
    const coreRows = [
        ['Dataset-associated promotion', fighterOne.lastOrganizer || '-', fighterTwo.lastOrganizer || '-'],
        ['Promotions in dataset', fighterOne.organizations?.join(', ') || '-', fighterTwo.organizations?.join(', ') || '-'],
        ['Current Elo', formatNumber(fighterOne.currentRating, 0), formatNumber(fighterTwo.currentRating, 0)],
        ['Peak Elo', formatNumber(fighterOne.peakRating, 0), formatNumber(fighterTwo.peakRating, 0)],
        ['Recorded UFC W-L(-D)', recordText(fighterOne), recordText(fighterTwo)],
        ['Win rate', formatPercent(fighterOne.winPct, 1), formatPercent(fighterTwo.winPct, 1)],
        ['Finish rate', formatPercent(fighterOne.finishPct, 1), formatPercent(fighterTwo.finishPct, 1)],
        ['Current streak', fighterOne.streak, fighterTwo.streak],
        ['Recent win rate', formatPercent((fighterOne.recentWinRate ?? 0.5) * 100, 1), formatPercent((fighterTwo.recentWinRate ?? 0.5) * 100, 1)],
        ['Last fight', formatDate(fighterOne.lastFight), formatDate(fighterTwo.lastFight)]
    ];
    const advancedAvailable = dashboardState.modelEngine?.fighter(fighterOne.name)
        && dashboardState.modelEngine?.fighter(fighterTwo.name);
    const advancedRows = advancedAvailable ? [
        ['Significant strikes / min', formatNumber(fighterOne.strikesLandedPerMin, 2), formatNumber(fighterTwo.strikesLandedPerMin, 2)],
        ['Strikes absorbed / min', formatNumber(fighterOne.strikesAbsorbedPerMin, 2), formatNumber(fighterTwo.strikesAbsorbedPerMin, 2)],
        ['Striking accuracy', formatPercent(fighterOne.strikingAccuracy, 1), formatPercent(fighterTwo.strikingAccuracy, 1)],
        ['Takedowns / 15 min', formatNumber(fighterOne.takedownsPer15, 2), formatNumber(fighterTwo.takedownsPer15, 2)],
        ['Takedown accuracy', formatPercent(fighterOne.takedownAccuracy, 1), formatPercent(fighterTwo.takedownAccuracy, 1)],
        ['Sub attempts / 15 min', formatNumber(fighterOne.submissionAttemptsPer15, 2), formatNumber(fighterTwo.submissionAttemptsPer15, 2)],
        ['Control time share', formatPercent(fighterOne.controlPct, 1), formatPercent(fighterTwo.controlPct, 1)],
        ['Reported stance (descriptive only)', fighterOne.style, fighterTwo.style],
        ['Telemetry through', formatDate(fighterOne.lastTelemetry), formatDate(fighterTwo.lastTelemetry)],
        ['No contests', formatNumber(fighterOne.noContests), formatNumber(fighterTwo.noContests)]
    ] : [];
    const rows = [...coreRows, ...advancedRows];
    element('matchup-comparison-body').innerHTML = rows.map(row => `
        <tr><td>${escapeHtml(row[1])}</td><td>${escapeHtml(row[0])}</td><td>${escapeHtml(row[2])}</td></tr>
    `).join('');
}

function radarValues(fighter) {
    const ratings = dashboardState.data.fighters.map(item => item.currentRating);
    const minRating = Math.min(...ratings);
    const maxRating = Math.max(...ratings);
    const ratingScore = ((fighter.currentRating - minRating) / (maxRating - minRating)) * 100;
    const experience = Math.min(100, Math.log1p(fighter.fights) / Math.log(41) * 100);
    const recentForm = (fighter.recentWinRate ?? 0.5) * 100;
    const activeDays = Math.max(0, (new Date(`${dashboardState.data.meta.latestFightDate}T00:00:00`) - new Date(`${fighter.lastFight}T00:00:00`)) / 86400000);
    const activity = Math.max(0, 100 - Math.min(100, activeDays / 7.3));
    return [ratingScore, fighter.winPct, fighter.finishPct, experience, recentForm, activity];
}

function renderMatchupCharts(fighterOne, fighterTwo, modelResult, selectedScore) {
    const dates = [...new Set([
        ...fighterOne.history.map(point => point[0]),
        ...fighterTwo.history.map(point => point[0])
    ])].sort();
    const historyMapOne = new Map(fighterOne.history);
    const historyMapTwo = new Map(fighterTwo.history);

    createChart('matchup-history', 'matchup-history-chart', {
        type: 'line',
        data: {
            labels: dates.map(date => formatDate(date)),
            datasets: [
                {
                    label: fighterOne.name,
                    data: dates.map(date => historyMapOne.get(date) ?? null),
                    borderColor: dashboardColors.teal,
                    backgroundColor: dashboardColors.tealSoft,
                    pointRadius: 2,
                    pointHoverRadius: 5,
                    borderWidth: 2,
                    spanGaps: true,
                    tension: 0.18
                },
                {
                    label: fighterTwo.name,
                    data: dates.map(date => historyMapTwo.get(date) ?? null),
                    borderColor: dashboardColors.violet,
                    backgroundColor: dashboardColors.violetSoft,
                    pointRadius: 2,
                    pointHoverRadius: 5,
                    borderWidth: 2,
                    spanGaps: true,
                    tension: 0.18
                }
            ]
        },
        options: chartOptions({
            scales: {
                x: { grid: { display: false }, ticks: { color: dashboardColors.muted, maxTicksLimit: 8, maxRotation: 0 } },
                y: { grid: { color: 'rgba(102,113,125,.12)' }, ticks: { color: dashboardColors.muted } }
            }
        })
    });

    createChart('matchup-radar', 'matchup-radar-chart', {
        type: 'radar',
        data: {
            labels: ['Elo', 'Win rate', 'Finishing', 'Experience', 'Recent form', 'Activity'],
            datasets: [
                {
                    label: fighterOne.name,
                    data: radarValues(fighterOne),
                    borderColor: dashboardColors.teal,
                    backgroundColor: dashboardColors.tealSoft,
                    pointBackgroundColor: dashboardColors.teal
                },
                {
                    label: fighterTwo.name,
                    data: radarValues(fighterTwo),
                    borderColor: dashboardColors.violet,
                    backgroundColor: dashboardColors.violetSoft,
                    pointBackgroundColor: dashboardColors.violet
                }
            ]
        },
        options: chartOptions({
            scales: {
                r: {
                    min: 0,
                    max: 100,
                    ticks: { display: false },
                    grid: { color: 'rgba(102,113,125,.18)' },
                    angleLines: { color: 'rgba(102,113,125,.18)' },
                    pointLabels: { color: dashboardColors.muted, font: { size: 10, weight: 650 } }
                }
            }
        })
    });

    const scoreRows = modelResult
        ? UFC_SCORE_KEYS
            .filter(key => Number.isFinite(modelResult.probabilities[key]))
            .map(key => ({ key, label: UFC_SCORE_LABELS[key], value: modelResult.probabilities[key] * 100 }))
            .sort((a, b) => b.value - a.value)
        : [];
    createChart('matchup-models', 'matchup-model-chart', {
        type: 'bar',
        data: {
            labels: scoreRows.map(item => item.label),
            datasets: [{
                label: `${fighterOne.name} win probability`,
                data: scoreRows.map(item => item.value),
                backgroundColor: scoreRows.map(item => item.key === selectedScore ? dashboardColors.coral : item.key === 'ensemble_score' ? dashboardColors.gold : dashboardColors.teal),
                borderRadius: 3
            }]
        },
        options: chartOptions({
            indexAxis: 'y',
            plugins: { legend: { display: false }, tooltip: { callbacks: { label: context => formatPercent(context.raw, 1) } } },
            scales: {
                x: { min: 0, max: 100, ticks: { color: dashboardColors.muted, callback: value => `${value}%` } },
                y: { grid: { display: false }, ticks: { color: dashboardColors.ink, font: { size: 9 } } }
            }
        })
    });
}

function localDateKey(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function cardMatchesTiming(card) {
    return element('fight-timing-filter').value === 'all' || card.date >= localDateKey();
}

function cardFilterEntries(includeSelectedCard = true) {
    const organizer = element('fight-organizer-filter').value;
    const selectedCard = element('fight-card-select').value;
    return dashboardState.data.cards
        .map((card, cardIndex) => ({ card, cardIndex }))
        .filter(({ card, cardIndex }) => (
            cardMatchesTiming(card)
            && (organizer === 'all' || card.organizer === organizer)
            && (!includeSelectedCard || selectedCard === 'all' || Number(selectedCard) === cardIndex)
        ));
}

function populateFightCardOptions() {
    const select = element('fight-card-select');
    const previous = select.value || 'all';
    const entries = cardFilterEntries(false);
    select.innerHTML = [
        '<option value="all">All fight cards</option>',
        ...entries.map(({ card, cardIndex }) => {
            const fightCount = card.predicted.length + card.insufficient.length;
            return `<option value="${cardIndex}">${escapeHtml(card.organizer)} | ${formatDate(card.date)} | ${escapeHtml(card.event)} · ${fightCount} ${fightCount === 1 ? 'fight' : 'fights'}</option>`;
        })
    ].join('');
    select.value = [...select.options].some(option => option.value === previous) ? previous : 'all';
    select.disabled = entries.length === 0;
}

function populateFightOrganizerOptions() {
    const select = element('fight-organizer-filter');
    const previous = select.value || 'all';
    const matchingCards = dashboardState.data.cards.filter(cardMatchesTiming);
    const organizerCounts = new Map();
    matchingCards.forEach(card => {
        const counts = organizerCounts.get(card.organizer) || { cards: 0, fights: 0 };
        counts.cards += 1;
        counts.fights += card.predicted.length + card.insufficient.length;
        organizerCounts.set(card.organizer, counts);
    });
    const organizers = [...organizerCounts].sort(([a], [b]) => a.localeCompare(b));
    const allLabel = element('fight-timing-filter').value === 'upcoming'
        ? 'All organizers with upcoming cards'
        : 'All organizers in generated cards';
    select.innerHTML = [
        `<option value="all">${allLabel}</option>`,
        ...organizers.map(([organizer, counts]) => (
            `<option value="${escapeHtml(organizer)}">${escapeHtml(organizer)} · ${counts.cards} ${counts.cards === 1 ? 'card' : 'cards'} · ${counts.fights} ${counts.fights === 1 ? 'fight' : 'fights'}</option>`
        ))
    ].join('');
    select.value = [...select.options].some(option => option.value === previous) ? previous : 'all';
}

function populateFightCards() {
    populateFightOrganizerOptions();
    populateFightCardOptions();
}

function fightAgreement(fight) {
    return fight.availableSignals ? fight.agreement / fight.availableSignals : 0;
}

function compareFightRows(a, b) {
    const sort = element('fight-sort').value;
    const comparisons = {
        'probability-desc': () => b.fight.favoriteProbability - a.fight.favoriteProbability,
        'probability-asc': () => a.fight.favoriteProbability - b.fight.favoriteProbability,
        'edge-desc': () => b.fight.probabilityGap - a.fight.probabilityGap,
        'edge-asc': () => a.fight.probabilityGap - b.fight.probabilityGap,
        'agreement-desc': () => fightAgreement(b.fight) - fightAgreement(a.fight),
        'date-asc': () => a.card.date.localeCompare(b.card.date),
        'date-desc': () => b.card.date.localeCompare(a.card.date)
    };
    return (comparisons[sort]?.() || 0)
        || a.card.date.localeCompare(b.card.date)
        || a.card.event.localeCompare(b.card.event)
        || a.fightIndex - b.fightIndex;
}

function filteredFightRows() {
    const model = element('fight-model-filter').value;
    const status = element('fight-status-filter').value;
    const search = element('fight-search').value.trim().toLowerCase();
    return cardFilterEntries().flatMap(({ card, cardIndex }) => (
        card.predicted.map((fight, fightIndex) => ({
            key: `${cardIndex}:${fightIndex}`,
            card,
            cardIndex,
            fight,
            fightIndex
        }))
    )).filter(({ card, fight }) => {
        const matchesModel = model === 'all'
            || (model === 'advanced' && fight.modelType === 'Calibrated model')
            || (model === 'elo' && fight.modelType !== 'Calibrated model');
        const isConfirmed = !`${fight.fighterOne} ${fight.fighterTwo}`.toLowerCase().includes('tba');
        const haystack = `${fight.fighterOne} ${fight.fighterTwo} ${fight.favorite} ${card.event} ${card.organizer}`.toLowerCase();
        return matchesModel && (status === 'all' || isConfirmed) && (!search || haystack.includes(search));
    }).sort(compareFightRows);
}

function filteredInsufficientRows() {
    const search = element('fight-search').value.trim().toLowerCase();
    return cardFilterEntries().flatMap(({ card, cardIndex }) => (
        card.insufficient.map((fight, fightIndex) => ({ card, cardIndex, fight, fightIndex }))
    )).filter(({ card, fight }) => (
        !search || `${fight.fighterOne} ${fight.fighterTwo} ${card.event} ${card.organizer}`.toLowerCase().includes(search)
    ));
}

function fightRowMarkup(row, rank) {
    const { card, fight, key } = row;
    const other = fight.favorite === fight.fighterOne ? fight.fighterTwo : fight.fighterOne;
    const consensus = fightAgreement(fight) * 100;
    return `
        <button class="fight-rank-button ${key === dashboardState.selectedFightKey ? 'active' : ''}" type="button" data-fight-key="${key}" aria-pressed="${key === dashboardState.selectedFightKey}">
            <span class="fight-rank">${rank}</span>
            <span class="fight-names">
                <strong>${escapeHtml(fight.favorite)} | ${formatPercent(fight.favoriteProbability * 100, 1)}</strong>
                <span>vs ${escapeHtml(other)}</span>
                <small>${escapeHtml(card.organizer)} · ${formatDate(card.date)} · ${escapeHtml(card.event)}</small>
            </span>
            <span class="consensus-meter"><span><i style="width:${consensus}%"></i></span><small>${fight.agreement}/${fight.availableSignals} signals favor pick</small></span>
            <span class="fight-gap"><strong>${formatNumber(fight.probabilityGap, 1)}</strong><small>pt gap</small></span>
        </button>`;
}

function groupedFightRowsMarkup(rows) {
    const rowsByCard = new Map();
    rows.forEach(row => {
        if (!rowsByCard.has(row.cardIndex)) rowsByCard.set(row.cardIndex, []);
        rowsByCard.get(row.cardIndex).push(row);
    });
    return [...rowsByCard.values()]
        .sort((a, b) => a[0].card.date.localeCompare(b[0].card.date) || a[0].card.event.localeCompare(b[0].card.event))
        .map(cardRows => {
            const { card } = cardRows[0];
            return `
                <section class="fight-card-group">
                    <header>
                        <div><span>${escapeHtml(card.organizer)} · ${formatDate(card.date)}</span><strong>${escapeHtml(card.event)}</strong></div>
                        <small>${cardRows.length} ${cardRows.length === 1 ? 'prediction' : 'predictions'}</small>
                    </header>
                    <div>${cardRows.map((row, index) => fightRowMarkup(row, index + 1)).join('')}</div>
                </section>`;
        }).join('');
}

function clearFightCardResults(message) {
    element('ranked-fights-list').innerHTML = `<div class="empty-fights">${escapeHtml(message)}</div>`;
    element('fight-detail-title').textContent = 'No matching prediction';
    element('fight-detail-probabilities').innerHTML = '';
    element('fight-detail-stats').innerHTML = '';
    ['card-edge', 'fight-signals'].forEach(key => {
        dashboardState.charts.get(key)?.destroy();
        dashboardState.charts.delete(key);
    });
}

function renderFightCard() {
    const cardEntries = cardFilterEntries();
    const rows = filteredFightRows();
    const insufficientRows = filteredInsufficientRows();
    const matchingCardCount = new Set([
        ...rows.map(row => row.cardIndex),
        ...insufficientRows.map(row => row.cardIndex)
    ]).size;
    const layout = element('fight-layout-filter').value;
    const sortLabels = {
        'probability-desc': 'Highest predicted win probability first',
        'probability-asc': 'Lowest predicted win probability first',
        'edge-desc': 'Largest probability gap first',
        'edge-asc': 'Smallest probability gap first',
        'agreement-desc': 'Strongest model agreement first',
        'date-asc': 'Soonest card first',
        'date-desc': 'Latest card first'
    };

    element('selected-card-date').textContent = formatNumber(matchingCardCount);
    element('selected-card-predicted').textContent = formatNumber(rows.length);
    element('selected-card-insufficient').textContent = formatNumber(insufficientRows.length);
    element('fight-results-count').textContent = `${rows.length} ${rows.length === 1 ? 'fight' : 'fights'} · ${matchingCardCount} ${matchingCardCount === 1 ? 'card' : 'cards'}`;
    element('ranked-fights-heading').textContent = layout === 'cards' ? 'Fights by Card' : 'Ranked Fights';
    element('ranked-fights-description').textContent = sortLabels[element('fight-sort').value];
    element('insufficient-count').textContent = `${insufficientRows.length} ${insufficientRows.length === 1 ? 'fight' : 'fights'}`;

    if (!rows.length) {
        dashboardState.selectedFightKey = null;
        clearFightCardResults(cardEntries.length
            ? 'No predictions match the selected filters. Clear one or more filters to see fights.'
            : 'No fight cards match the selected organizer and timing filters.');
    } else {
        if (!rows.some(row => row.key === dashboardState.selectedFightKey)) {
            dashboardState.selectedFightKey = rows[0].key;
        }
        const selectedRow = rows.find(row => row.key === dashboardState.selectedFightKey) || rows[0];
        dashboardState.selectedCardIndex = selectedRow.cardIndex;
        dashboardState.selectedFightIndex = selectedRow.fightIndex;
        element('ranked-fights-list').innerHTML = layout === 'cards'
            ? groupedFightRowsMarkup(rows)
            : rows.map((row, index) => fightRowMarkup(row, index + 1)).join('');
        renderCardEdgeChart(rows);
        renderFightDetail(selectedRow.fight, selectedRow);
    }

    element('insufficient-fights-list').innerHTML = insufficientRows.length ? insufficientRows.map(({ card, fight }) => `
        <article class="insufficient-fight">
            <strong>${escapeHtml(fight.fighterOne)} vs ${escapeHtml(fight.fighterTwo)}</strong>
            <span>${escapeHtml(card.organizer)} · ${formatDate(card.date)} · ${escapeHtml(card.event)} · ${escapeHtml(fight.reason)}</span>
        </article>
    `).join('') : '<div class="empty-fights">Every matching fight has at least an Elo prediction.</div>';
}

function renderCardEdgeChart(rows) {
    const fights = rows.slice(0, 12);
    createChart('card-edge', 'fight-card-edge-chart', {
        type: 'bar',
        data: {
            labels: fights.map(({ fight }) => `${fight.favorite} vs ${fight.favorite === fight.fighterOne ? fight.fighterTwo : fight.fighterOne}`),
            datasets: [{
                label: 'Predicted winner probability',
                data: fights.map(({ fight }) => fight.favoriteProbability * 100),
                backgroundColor: fights.map(({ fight }) => fight.favoriteProbability >= 0.8 ? dashboardColors.coral : fight.favoriteProbability >= 0.65 ? dashboardColors.gold : dashboardColors.teal),
                borderRadius: 3
            }]
        },
        options: chartOptions({
            indexAxis: 'y',
            plugins: {
                legend: { display: false },
                tooltip: { callbacks: { label: context => `${formatPercent(context.raw, 1)} predicted win probability` } }
            },
            scales: {
                x: { min: 50, max: 100, ticks: { color: dashboardColors.muted, callback: value => `${value}%` } },
                y: { grid: { display: false }, ticks: { color: dashboardColors.ink, font: { size: 9 } } }
            }
        })
    });
}

function renderFightDetail(fight, row = null) {
    if (!fight) {
        element('fight-detail-title').textContent = 'No ranked prediction available';
        element('fight-detail-probabilities').innerHTML = '';
        element('fight-detail-stats').innerHTML = '';
        dashboardState.charts.get('fight-signals')?.destroy();
        return;
    }
    const fighterOne = dashboardState.fighterMap.get(fight.fighterOne);
    const fighterTwo = dashboardState.fighterMap.get(fight.fighterTwo);
    const eloProbability = fighterOne && fighterTwo
        ? ratingProbability(fighterOne.currentRating, fighterTwo.currentRating)
        : null;
    const sampleSize = fighterOne && fighterTwo ? Math.min(fighterOne.fights, fighterTwo.fights) : 0;
    const intervalOne = null;
    const intervalTwo = intervalOne ? [1 - intervalOne[1], 1 - intervalOne[0]] : null;

    element('fight-detail-title').textContent = `${fight.fighterOne} vs ${fight.fighterTwo}`;
    element('fight-detail-probabilities').innerHTML = `
        <div class="fight-probability-row">
            <div><span>${escapeHtml(fight.fighterOne)} ${formatPercent(fight.probabilityOne * 100, 1)}</span><span>${escapeHtml(fight.fighterTwo)} ${formatPercent(fight.probabilityTwo * 100, 1)}</span></div>
            <div class="fight-probability-mini"><i style="width:${fight.probabilityOne * 100}%"></i><i style="width:${fight.probabilityTwo * 100}%"></i></div>
        </div>
        <div class="probability-ranges probability-ranges-compact">
            ${probabilityRangeMarkup(fight.fighterOne, fight.probabilityOne, intervalOne, 'teal')}
            ${probabilityRangeMarkup(fight.fighterTwo, fight.probabilityTwo, intervalTwo, 'violet')}
        </div>`;

    const stats = [
        ['Prediction model', fight.modelType || 'Elo only'],
        ['Model favorite', fight.favorite],
        ['Probability gap', `${formatNumber(fight.probabilityGap, 1)} pts`],
        ['Signal agreement', `${fight.agreement}/${fight.availableSignals}`],
        [`Fair odds: ${fight.fighterOne}`, fairOddsText(fight.probabilityOne)],
        [`Fair odds: ${fight.fighterTwo}`, fairOddsText(fight.probabilityTwo)],
        ['Elo projection', eloProbability === null ? '-' : `${formatPercent(eloProbability * 100, 1)} / ${formatPercent((1 - eloProbability) * 100, 1)}`],
        ['Current Elo', fighterOne && fighterTwo ? `${formatNumber(fighterOne.currentRating, 0)} / ${formatNumber(fighterTwo.currentRating, 0)}` : '-'],
        ['Host promotion', row?.card.organizer || dashboardState.data.cards[dashboardState.selectedCardIndex]?.organizer || '-'],
        ['Fight card', row?.card.event || dashboardState.data.cards[dashboardState.selectedCardIndex]?.event || '-'],
        ['Card date', formatDate(row?.card.date || dashboardState.data.cards[dashboardState.selectedCardIndex]?.date)],
        ['UFC bout history', fighterOne && fighterTwo ? `${fighterOne.fights} / ${fighterTwo.fights}` : '-']
    ];
    element('fight-detail-stats').innerHTML = stats.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('');

    const rankedSignals = [...fight.signals].sort((a, b) => {
        if (a.value === null) return 1;
        if (b.value === null) return -1;
        return b.value - a.value;
    });
    createChart('fight-signals', 'fight-signals-chart', {
        type: 'bar',
        data: {
            labels: rankedSignals.map(signal => signal.label),
            datasets: [{
                label: `${fight.favorite} signal`,
                data: rankedSignals.map(signal => signal.value === null ? 0 : signal.value * 100),
                backgroundColor: rankedSignals.map(signal => signal.value === null ? dashboardColors.line : signal.value >= 0.5 ? dashboardColors.teal : dashboardColors.coral),
                borderRadius: 3
            }]
        },
        options: chartOptions({
            indexAxis: 'y',
            plugins: {
                legend: { display: false },
                tooltip: { callbacks: { label: context => rankedSignals[context.dataIndex].value === null ? 'Forecast unavailable' : formatPercent(context.raw, 1) } }
            },
            scales: {
                x: { min: 0, max: 100, ticks: { color: dashboardColors.muted, callback: value => `${value}%` } },
                y: { grid: { display: false }, ticks: { color: dashboardColors.ink, font: { size: 9 } } }
            }
        })
    });
}

function populateModelExplorer() {
    dashboardState.modelMatchups = dashboardState.data.cards.flatMap((card, cardIndex) => (
        card.predicted.map((fight, fightIndex) => ({
            id: `${cardIndex}:${fightIndex}`,
            cardIndex,
            fightIndex,
            date: card.date,
            organizer: card.organizer,
            event: card.event,
            fight
        }))
    ));
    element('model-matchup-select').innerHTML = dashboardState.modelMatchups.map(item => (
        `<option value="${item.id}">${escapeHtml(item.organizer)} | ${formatDate(item.date)} | ${escapeHtml(item.fight.fighterOne)} vs ${escapeHtml(item.fight.fighterTwo)}</option>`
    )).join('');
    renderScenarioCards();
    renderModelCatalog();
}

function renderScenarioCards() {
    const report = dashboardState.modelBundle.evaluation;
    const labels = { train: 'Fit model', selection: 'Select blend', calibration: 'Calibrate', holdout: 'Later evaluation' };
    const cards = Object.entries(report.partitions).map(([key, part]) => `<article class="scenario-card"><span>${labels[key]}</span><strong>${formatNumber(part.games)} bouts</strong><p>${formatDate(part.from)} to ${formatDate(part.through)}</p></article>`).join('');
    const route = report.routing;
    const score = route.allBoutsMetrics;
    element('scenario-cards').innerHTML = cards + `<article class="model-card primary" style="grid-column:1/-1"><h3>Every decided holdout bout</h3>
        <p>${formatNumber(route.detailedEligibleBouts)} of ${formatNumber(route.allDecidedBouts)} decided bouts (${formatPercent(route.detailedCoverage * 100)}) qualified for detailed statistics; ${formatNumber(route.fallbackBouts)} used Elo. Forecasts were withheld for ${formatNumber(route.withheldIdentityOrResultBouts)} bouts with unresolved identities or results.</p>
        <p>Combined routing on ${formatNumber(score.games)} scored bouts: ${formatPercent(score.accuracy * 100)} accuracy · ${formatNumber(score.brier, 4)} Brier · ${formatNumber(score.logLoss, 4)} log loss. Same-bout Elo: ${formatPercent(route.allBoutsEloBaseline.accuracy * 100)} accuracy · ${formatNumber(route.allBoutsEloBaseline.brier, 4)} Brier.</p>
        <p>The component scores below use the identical detailed-eligible subset. Lower Brier and log loss are better. These results do not establish a betting edge.</p>
        <p><a href="data/ufc-evaluation.json">Evaluation and source audit</a> · <a href="data/ufc-routing-holdout.csv">All-bout prediction ledger</a> · <a href="data/ufc-holdout-predictions.csv">Component comparison ledger</a></p></article>`;
}

function modelMetricMarkup(model) {
    const metrics = dashboardState.modelBundle.metrics[model.key];
    if (!metrics) return '<span>No verified evaluation</span>';
    return `<span>${formatNumber(metrics.games)} identical held-out bouts</span><span>Accuracy ${formatPercent(metrics.accuracy * 100, 1)}</span>
        <span>AUC ${formatNumber(metrics.auc, 3)}</span><span>Brier ${formatNumber(metrics.brier, 4)}</span><span>Log loss ${formatNumber(metrics.logLoss, 4)}</span>`;
}

function renderModelCatalog() {
    element('model-catalog').innerHTML = modelCatalog.map(model => `
        <article class="model-card ${model.primary ? 'primary' : ''}" data-model-card="${model.key}">
            <header><h3>${escapeHtml(model.title)}</h3><span>${escapeHtml(model.type)}</span></header>
            <p>${escapeHtml(model.description)}</p>
            <div class="model-equation">${escapeHtml(model.equation)}</div>
            <div class="model-metrics">${modelMetricMarkup(model)}</div>
        </article>
    `).join('');
}

function selectedGeneratedMatchup() {
    return dashboardState.modelMatchups.find(item => item.id === element('model-matchup-select').value)
        || dashboardState.modelMatchups[0];
}

function generatedModelScores(item) {
    if (!item) return null;
    const { fight } = item;
    const result = dashboardState.modelEngine?.scoreMatchup(
        fight.fighterOne,
        fight.fighterTwo,
        item.organizer,
        item.date
    );
    if (!result) return null;
    return result;
}

function renderModelScoreLab() {
    const item = selectedGeneratedMatchup();
    const result = generatedModelScores(item);
    if (!item || !result) return;
    const focus = element('model-focus-filter').value;
    const keys = (focus === 'all' ? UFC_SCORE_KEYS : [focus])
        .filter(key => Number.isFinite(result.probabilities[key]));
    const chartRows = keys.map(key => ({
        key,
        label: UFC_SCORE_LABELS[key],
        value: result.probabilities[key] * 100
    })).sort((a, b) => b.value - a.value);
    const fighterOne = item.fight.fighterOne;
    const fighterTwo = item.fight.fighterTwo;
    element('model-table-fighter-one').textContent = fighterOne;
    element('model-table-fighter-two').textContent = fighterTwo;
    element('model-score-chart-heading').textContent = focus === 'all' ? 'All Available Scores' : UFC_SCORE_LABELS[focus];

    const tableKeys = focus === 'all' ? UFC_SCORE_KEYS : [focus];
    element('model-score-body').innerHTML = tableKeys.map(key => {
        const value = result.probabilities[key];
        const available = Number.isFinite(value);
        return `
            <tr class="${key === 'ensemble_score' ? 'primary-model' : ''}">
                <td>${escapeHtml(UFC_SCORE_LABELS[key])}</td>
                <td>${available ? formatPercent(value * 100, 1) : '-'}</td>
                <td>${available ? formatPercent((1 - value) * 100, 1) : '-'}</td>
                <td>${available ? 'Yes' : 'Unavailable'}</td>
            </tr>`;
    }).join('');

    createChart('model-score', 'model-score-chart', {
        type: 'bar',
        data: {
            labels: chartRows.map(row => row.label),
            datasets: [{
                label: `${fighterOne} win probability`,
                data: chartRows.map(row => row.value),
                backgroundColor: chartRows.map(row => row.key === 'ensemble_score' ? dashboardColors.gold : dashboardColors.teal),
                borderRadius: 3
            }]
        },
        options: chartOptions({
            indexAxis: 'y',
            plugins: { legend: { display: false }, tooltip: { callbacks: { label: context => formatPercent(context.raw, 1) } } },
            scales: {
                x: { min: 0, max: 100, ticks: { color: dashboardColors.muted, callback: value => `${value}%` } },
                y: { grid: { display: false }, ticks: { color: dashboardColors.ink, font: { size: 9 } } }
            }
        })
    });
}

function renderModelExplorer() {
    const focus = element('model-focus-filter').value;
    document.querySelectorAll('[data-model-card]').forEach(card => {
        card.hidden = focus !== 'all' && card.dataset.modelCard !== focus;
    });
    renderModelScoreLab();
}

function renderMethodology() {
    const bins = dashboardState.modelBundle.evaluation.holdout.ensemble_score.calibration;
    const selected = selectedOrganizer()?.name;
    const coverageRows = [...(dashboardState.data.telemetryCoverage || [])]
        .sort((a, b) => Number(b.organizer === selected) - Number(a.organizer === selected)
            || b.eligibleRows - a.eligibleRows
            || a.organizer.localeCompare(b.organizer));
    const coverageLabels = {
        detailed_stats_available: 'Detailed models available',
        partial_stats_only: 'Partial stats only',
        results_and_elo_only: 'Elo only'
    };
    element('telemetry-coverage-body').innerHTML = coverageRows.map(row => `
        <tr>
            <td>${escapeHtml(row.organizer)}</td>
            <td>${formatNumber(row.detailedRows)}</td>
            <td>${formatNumber(row.eligibleRows)}</td>
            <td>${escapeHtml(coverageLabels[row.status] || row.status)}</td>
            <td>${escapeHtml(row.sources || 'Results feeds')}</td>
        </tr>
    `).join('');
    element('elo-calibration-body').innerHTML = bins.map(bin => `
        <tr><td>${formatPercent(bin.lower * 100, 0)}–${formatPercent(bin.upper * 100, 0)}</td><td>${formatNumber(bin.games)}</td><td>${formatPercent(bin.observedRate * 100, 1)}</td><td>${formatPercent(bin.observedRateInterval[0] * 100, 1)}–${formatPercent(bin.observedRateInterval[1] * 100, 1)}</td></tr>
    `).join('');

    createChart('elo-calibration', 'elo-calibration-chart', {
        type: 'line',
        data: {
            labels: bins.map(bin => `${Math.round(bin.lower * 100)}–${Math.round(bin.upper * 100)}%`),
            datasets: [
                {
                    label: 'Observed fighter-A win rate',
                    data: bins.map(bin => bin.observedRate * 100),
                    borderColor: dashboardColors.teal,
                    backgroundColor: dashboardColors.tealSoft,
                    fill: true,
                    pointBackgroundColor: dashboardColors.teal,
                    tension: 0.18
                },
                {
                    label: 'Mean forecast probability',
                    data: bins.map(bin => bin.meanProbability * 100),
                    borderColor: dashboardColors.muted,
                    borderDash: [5, 5],
                    pointRadius: 0
                }
            ]
        },
        options: chartOptions({
            scales: {
                x: { grid: { display: false }, ticks: { color: dashboardColors.muted, maxRotation: 45, minRotation: 45 } },
                y: { min: 0, max: 100, ticks: { color: dashboardColors.muted, callback: value => `${value}%` } }
            }
        })
    });
}

function bindDashboardEvents() {
    document.querySelectorAll('[data-dashboard-view]').forEach(button => {
        button.addEventListener('click', () => setDashboardView(button.dataset.dashboardView));
    });

    element('organization-select').addEventListener('change', event => {
        dashboardState.selectedOrganization = event.target.value;
        dashboardState.leaderboardPage = 1;
        dashboardState.selectedFightIndex = 0;
        renderOverview();
        renderOverviewCharts();
        if (dashboardState.currentView === 'leaderboard') renderLeaderboard();
        if (dashboardState.currentView === 'methodology') renderMethodology();
    });

    const filterIds = [
        'fighter-search', 'weight-class-filter', 'activity-filter', 'form-filter',
        'rating-metric-filter', 'leaderboard-sort', 'minimum-fights',
        'minimum-rating', 'leaderboard-page-size'
    ];
    filterIds.forEach(id => {
        const control = element(id);
        const eventName = control.matches('input') ? 'input' : 'change';
        control.addEventListener(eventName, () => {
            dashboardState.leaderboardPage = 1;
            if (dashboardState.currentView === 'leaderboard') {
                renderLeaderboard();
            }
        });
    });

    element('leaderboard-filters').addEventListener('reset', () => {
        window.setTimeout(() => {
            dashboardState.leaderboardPage = 1;
            renderLeaderboard();
        }, 0);
    });
    element('leaderboard-previous').addEventListener('click', () => {
        dashboardState.leaderboardPage -= 1;
        renderLeaderboard();
    });
    element('leaderboard-next').addEventListener('click', () => {
        dashboardState.leaderboardPage += 1;
        renderLeaderboard();
    });
    element('leaderboard-body').addEventListener('click', event => {
        const button = event.target.closest('[data-matchup-fighter]');
        if (!button) {
            return;
        }
        setMatchupFighter('one', button.dataset.matchupFighter, false);
        if (element('matchup-fighter-two').dataset.selectedName === button.dataset.matchupFighter) {
            setMatchupFighter('two', preferredMatchupOpponent(button.dataset.matchupFighter), false);
        }
        setDashboardView('matchup');
    });

    element('matchup-controls').addEventListener('input', event => {
        const input = event.target.closest('#matchup-fighter-one, #matchup-fighter-two');
        if (!input) return;
        input.setAttribute('aria-invalid', 'false');
        renderFighterSearchResults(input);
    });
    element('matchup-controls').addEventListener('focusin', event => {
        const input = event.target.closest('#matchup-fighter-one, #matchup-fighter-two');
        if (!input) return;
        input.select();
        renderFighterSearchResults(input, input.dataset.selectedName || input.value);
    });
    element('matchup-controls').addEventListener('keydown', event => {
        const input = event.target.closest('#matchup-fighter-one, #matchup-fighter-two');
        if (!input) return;
        const side = input.id.endsWith('one') ? 'one' : 'two';
        const results = element(`fighter-results-${side}`);
        const firstResult = results.querySelector('[data-fighter-search-result]');
        if (event.key === 'Enter') {
            event.preventDefault();
            if (firstResult) {
                setMatchupFighter(side, firstResult.dataset.fighterSearchResult);
                restoreFighterSearch(input);
            } else {
                input.setAttribute('aria-invalid', 'true');
            }
        } else if (event.key === 'ArrowDown' && firstResult) {
            event.preventDefault();
            firstResult.focus();
        } else if (event.key === 'Escape') {
            restoreFighterSearch(input);
        }
    });
    element('matchup-controls').addEventListener('click', event => {
        const result = event.target.closest('[data-fighter-search-result]');
        if (!result) return;
        const input = element(`matchup-fighter-${result.dataset.targetSide}`);
        setMatchupFighter(result.dataset.targetSide, result.dataset.fighterSearchResult);
        restoreFighterSearch(input);
    });
    document.addEventListener('click', event => {
        document.querySelectorAll('.fighter-search-picker').forEach(picker => {
            if (!picker.contains(event.target)) {
                restoreFighterSearch(picker.querySelector('input'));
            }
        });
    });
    element('matchup-score-model').addEventListener('change', renderMatchup);
    ['one', 'two'].forEach(side => {
        element(`matchup-organization-${side}`).addEventListener('change', () => {
            selectTopFighterForOrganization(side);
        });
    });
    element('swap-matchup').addEventListener('click', () => {
        const first = element('matchup-fighter-one').dataset.selectedName;
        const second = element('matchup-fighter-two').dataset.selectedName;
        const firstOrganization = element('matchup-organization-one').value;
        const secondOrganization = element('matchup-organization-two').value;
        element('matchup-organization-one').value = secondOrganization;
        element('matchup-organization-two').value = firstOrganization;
        setMatchupFighter('one', second, false);
        setMatchupFighter('two', first, false);
        updateCrossPromotionNote();
        renderMatchup();
    });

    element('fight-organizer-filter').addEventListener('change', () => {
        populateFightCardOptions();
        dashboardState.selectedFightKey = null;
        renderFightCard();
    });
    element('fight-timing-filter').addEventListener('change', () => {
        populateFightOrganizerOptions();
        populateFightCardOptions();
        dashboardState.selectedFightKey = null;
        renderFightCard();
    });
    ['fight-card-select', 'fight-model-filter', 'fight-status-filter', 'fight-sort', 'fight-layout-filter'].forEach(id => {
        element(id).addEventListener('change', () => {
            if (id !== 'fight-layout-filter') dashboardState.selectedFightKey = null;
            renderFightCard();
        });
    });
    element('fight-search').addEventListener('input', () => {
        dashboardState.selectedFightKey = null;
        renderFightCard();
    });
    element('fight-card-filters').addEventListener('reset', () => {
        window.setTimeout(() => {
            dashboardState.selectedFightKey = null;
            populateFightOrganizerOptions();
            populateFightCardOptions();
            renderFightCard();
        }, 0);
    });
    element('ranked-fights-list').addEventListener('click', event => {
        const button = event.target.closest('[data-fight-key]');
        if (!button) {
            return;
        }
        dashboardState.selectedFightKey = button.dataset.fightKey;
        renderFightCard();
    });

    element('model-focus-filter').addEventListener('change', renderModelExplorer);
    element('model-matchup-select').addEventListener('change', renderModelScoreLab);
}

async function initializeDashboard() {
    try {
        const [dataResponse, modelResponse] = await Promise.all([
            fetch(UFC_DATA_URL),
            fetch(UFC_MODEL_URL)
        ]);
        if (!dataResponse.ok || !modelResponse.ok) {
            throw new Error(`MMA data request failed with ${dataResponse.status}/${modelResponse.status}`);
        }
        const [data, modelBundle] = await Promise.all([dataResponse.json(), modelResponse.json()]);
        if (!data.meta.snapshotSha256 || data.meta.snapshotSha256 !== modelBundle.meta.snapshotSha256 || data.meta.modelSha256 !== modelBundle.meta.modelSha256) throw new Error('MMA data and model snapshots do not match.');
        dashboardState.data = data;
        dashboardState.modelBundle = modelBundle;
        dashboardState.fighterMap = new Map(data.fighters.map(fighter => [fighter.name, fighter]));
        dashboardState.modelEngine = new UfcModelEngine(modelBundle, dashboardState.fighterMap);
        element('model-data-status').textContent = `Completed results through ${formatDate(modelBundle.meta.resultsAsOf)}; latest complete telemetry ${formatDate(modelBundle.meta.featuresAsOf)}. Model ${modelBundle.meta.version}. Per-fighter coverage is checked before scoring.`;
        const options = UFC_SCORE_KEYS.map(key => `<option value="${key}">${UFC_SCORE_LABELS[key]}</option>`).join('');
        element('matchup-score-model').innerHTML = '<option value="best_available_score">Best available</option>' + options;
        element('model-focus-filter').innerHTML = '<option value="all">All models</option>' + options;

        Chart.defaults.font.family = 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';
        Chart.defaults.color = dashboardColors.muted;

        populateOrganizationControls();
        renderOverview();
        populateLeaderboardFilters();
        populateMatchupSelectors();
        populateFightCards();
        populateModelExplorer();
        bindDashboardEvents();
        element('dashboard-loading').hidden = true;

        const requestedView = window.location.hash.replace('#', '');
        setDashboardView(requestedView || 'overview', false);
    } catch (error) {
        console.error(error);
        element('dashboard-loading').textContent = 'The MMA analytics data could not be loaded.';
    }
}

initializeDashboard();
