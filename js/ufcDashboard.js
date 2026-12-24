// This page compares the original UFC picks with the December 18 study.
// Weekly multi-promotion jobs replace ufc-dashboard.json and ufc-model.json.
// The dated, self-contained file must stay independent of both mutable feeds.
const UFC_CARD_RELEASE = {
    url: 'data/ufc-dashboard-20261214.json',
    integrity: 'sha256-yuKS1t/KyC/PW843atbeqrK7zSr21NI74TeCVG/gzLc='
};
const UFC_DATA_URL = UFC_CARD_RELEASE.url;
const UFC_MODEL_URL = 'data/ufc-model.json';

const dashboardState = {
    cardsOnly: false,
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

const dashboardPalettes = {
    light: {
        ink: '#102744', muted: '#384b62', line: '#c6d4e5', grid: '#dce4ee', paper: '#ffffff',
        teal: '#1656c7', coral: '#0c3371', violet: '#b3274b', gold: '#ac6505',
        tealSoft: 'rgba(22,86,199,.14)', violetSoft: 'rgba(179,39,75,.14)'
    },
    dark: {
        ink: '#f4f8ff', muted: '#d4e1f1', line: '#566982', grid: '#38495d', paper: '#132036',
        teal: '#80baff', coral: '#56dfcb', violet: '#ff98ab', gold: '#fac467',
        tealSoft: 'rgba(128,186,255,.18)', violetSoft: 'rgba(255,152,171,.15)'
    }
};
let dashboardColors = dashboardPalettes.light;

// Canvas cannot respond to CSS variables after drawing. Rebuild only the
// visible view on a theme change. Inactive views refresh on their next visit.
function bindChartTheme() {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    const root = document.documentElement;
    function readTheme() {
        const theme = root?.dataset?.theme;
        return dashboardPalettes[theme] || (media?.matches ? dashboardPalettes.dark : dashboardPalettes.light);
    }
    function refresh() {
        const palette = readTheme();
        if (dashboardColors === palette) return;
        dashboardColors = palette;
        Chart.defaults.color = palette.muted;
        Chart.defaults.borderColor = palette.grid;
        dashboardState.renderedViews.clear();
        renderView(dashboardState.currentView);
    }
    dashboardColors = readTheme();
    Chart.defaults.color = dashboardColors.muted;
    Chart.defaults.borderColor = dashboardColors.grid;
    Chart.defaults.font.size = 14;
    media?.addEventListener?.('change', refresh);
    if (root && typeof MutationObserver !== 'undefined') {
        new MutationObserver(refresh).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    }
}

const modelCatalog = [
    { key: 'ensemble_score', title: 'Calibrated model', type: 'Published forecast', primary: true,
      description: 'A blend weight is selected on January–June 2024 bouts. A separate July–December 2024 sample calibrates its probabilities. The 2025-onward results are excluded from model selection and calibration. A 100% logistic weight means the trees contribute no weight to the published probability.',
      equation: 'P = logistic(slope × logit(weight × P_logistic + (1 − weight) × P_tree))' },
    { key: 'elo_score', title: 'Elo Baseline', type: 'Transparent comparison and fallback',
      description: 'UFC fighters start at 1,000; completed wins and losses update a fixed K = 32 rating. Draws and no contests do not create wins or losses. Cross-promotion archived ratings have separate coverage and no validated cross-promotion accuracy claim.',
      equation: 'P(A) = 1 / (1 + 10 ^ ((R_B − R_A) / 400))' },
    { key: 'base_logistic_score', title: 'Regularized Logistic', type: 'Statistical component',
      description: 'Uses 42 differences in prior Elo, observed history, career and last-five striking/grappling rates and target shares. Historical profile age, stance, height and reach are excluded because their pre-bout timestamps are unverified. The backtest fits its scaling and coefficients on pre-2024 bouts. The forecast version uses all eligible history through the displayed refit date.',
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

// Keep the full label for tooltips. Shorten just the axis on a narrow canvas.
function fighterAxisLabel(value) {
    const label = this.getLabelForValue(value);
    const width = Math.max(84, this.chart.width * .49);
    const short = text => {
        if (this.ctx.measureText(text).width <= width) return text;
        let n = text.length;
        while (n > 1 && this.ctx.measureText(text.slice(0, n) + '…').width > width) n--;
        return text.slice(0, n) + '…';
    };
    if (label.includes(' vs ') && this.ctx.measureText(label).width > width) {
        const [name, opponent] = label.split(' vs ');
        return [short(name), short('vs ' + opponent)];
    }
    return short(label);
}

function chartOptions(overrides = {}) {
    const { legend, tooltip } = overrides.plugins || {};
    return {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { intersect: false, mode: 'nearest' },
        ...overrides,
        plugins: {
            ...overrides.plugins,
            legend: {
                ...legend,
                labels: {
                    color: dashboardColors.ink,
                    usePointStyle: true,
                    boxWidth: 10,
                    padding: 16,
                    font: { size: 14, weight: 600 },
                    ...legend?.labels
                }
            },
            tooltip: {
                backgroundColor: dashboardColors.ink,
                titleColor: dashboardColors.paper,
                bodyColor: dashboardColors.paper,
                titleFont: { size: 14, weight: 700 },
                bodyFont: { size: 14 },
                padding: 12,
                cornerRadius: 7,
                ...tooltip
            }
        }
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
    const upper = (Math.floor(Math.max(...values) / size) + 1) * size;
    const labels = [];
    const counts = [];
    for (let start = lower; start < upper; start += size) {
        labels.push(`${start} to <${start + size}`);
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
    document.querySelectorAll('[role="tab"][data-dashboard-view]').forEach(button => {
        button.setAttribute('aria-selected', String(button.dataset.dashboardView === nextView));
    });
    const selectedTab = document.querySelector(`[role="tab"][data-dashboard-view="${nextView}"]`);
    if (selectedTab) {
        const list = selectedTab.parentElement;
        list.scrollLeft = selectedTab.offsetLeft - (list.clientWidth - selectedTab.offsetWidth) / 2;
        if (updateHash) {
            const panel = element(`${nextView}-panel`);
            if (panel.getBoundingClientRect().top < 140) panel.scrollIntoView({ block: 'start' });
        }
    }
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

// This exact dashboard release contains its own published picks. A future
// paired release still follows the normal snapshot and model checks below.
function isCardRelease(data) {
    return data.meta.generatedAt === '2026-12-14T04:54:08.783806+00:00' &&
        data.meta.latestFightDate === '2026-12-12' && data.meta.fightCount === 8639 &&
        data.meta.predictedFightCount === 40 && data.meta.fighterCount === data.fighters.length;
}

// Fixed public scorecard for the dated release, from the episode's tables.
// These totals compare picks from the same 563 eligible bouts.
const publishedScores = {
    elo_score: {right: 314, brier: 0.24565},
    base_logistic_score: {right: 346, brier: 0.22907},
    gradient_boost_score: {right: 330, brier: 0.23783},
    ensemble_score: {right: 346, brier: 0.23096}
};

class CardForecasts {
    constructor(data, fighterMap) {
        this.fighters = fighterMap;
        this.through = data.meta.latestFightDate;
        this.cards = data.cards;
        if (fighterMap.size !== data.fighters.length ||
            this.cards.reduce((n, card) => n + card.predicted.length, 0) !== data.meta.predictedFightCount)
            throw Error('Incomplete UFC forecast snapshot.');
        for (const card of this.cards) {
            for (const pick of card.predicted) {
                const valid = x => Number.isFinite(x) && x >= 0 && x <= 1;
                if (pick.dataAsOf !== this.through || pick.date <= this.through || !valid(pick.probabilityOne) ||
                    !valid(pick.probabilityTwo) || Math.abs(pick.probabilityOne + pick.probabilityTwo - 1) > 1e-8 ||
                    !valid(pick.eloProbabilityOne) || pick.modelSha256 !== data.meta.modelSha256 ||
                    ![pick.fighterOne, pick.fighterTwo].includes(pick.favorite) || card.organizer !== 'UFC' ||
                    !pick.signals.every(s => valid(s.value)) ||
                    [pick.fighterOne, pick.fighterTwo].some(name => !this.verified(this.fighter(name)))) {
                    throw Error('Inconsistent scheduled UFC forecast.');
                }
            }
        }
    }
    fighter(name) { return this.fighters.get(name); }
    verified(f) {
        return f && f.fights > 0 && !f.identityUnresolved && !f.unresolvedResults &&
            Number.isFinite(f.currentRating) && Number.isFinite(Date.parse(f.lastFight)) && f.lastFight <= this.through;
    }
    scoreMatchup(one, two, organizer, date) {
        if (one === two) return null;
        const a = this.fighter(one), b = this.fighter(two);
        const probabilities = Object.fromEntries(UFC_SCORE_KEYS.map(key => [key, null]));
        probabilities.best_available_score = null;
        const result = { fighterOne: one, fighterTwo: two, organizer, resultsAsOf: this.through,
            probabilities, primaryScoreKey: 'elo_score', advancedAvailable: false };
        if (organizer !== 'UFC' || !this.verified(a) || !this.verified(b)) {
            return { ...result, reason: 'Both fighters need verified UFC records and results.' };
        }
        if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
            !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date ||
            date <= this.through || date <= a.lastFight || date <= b.lastFight) {
            return { ...result, reason: 'Choose a date after the last recorded result.' };
        }
        const matches = p => (p.fighterOne === one && p.fighterTwo === two) ||
            (p.fighterOne === two && p.fighterTwo === one);
        for (const card of this.cards) {
            if (card.insufficient.some(p => matches(p) && isUpcoming(p, card))) {
                return { ...result, reason: 'No published pick for this pairing. Coverage is incomplete.' };
            }
            const pick = card.predicted.find(p => matches(p) && isUpcoming(p, card));
            if (!pick) continue;
            // Card signals are relative to the favorite. Stored head-to-head
            // probabilities are relative to the fighter listed first.
            const orient = p => pick.fighterOne === one ? p : 1 - p;
            probabilities.elo_score = orient(pick.eloProbabilityOne);
            probabilities.best_available_score = orient(pick.probabilityOne);
            result.cardDate = card.date;
            if (Number.isFinite(pick.advancedEnsembleProbabilityOne)) {
                probabilities.ensemble_score = orient(pick.advancedEnsembleProbabilityOne);
                result.advancedAvailable = true;
                result.primaryScoreKey = 'ensemble_score';
                result.scenario = 'chronological';
                for (const key of ['base_logistic_score','gradient_boost_score']) {
                    const signal = pick.signals.find(s => s.label === UFC_SCORE_LABELS[key]);
                    if (signal) probabilities[key] = pick.favorite === one ? signal.value : 1 - signal.value;
                }
            }
            result.reason = result.advancedAvailable ? 'Published card forecast. The component scores use the same fight history.'
                : 'Only Elo was published for this fight. One or both fighters lack sufficient detailed statistics.';
            return result;
        }
        probabilities.best_available_score = probabilities.elo_score = 1 / (1 + 10 ** ((b.currentRating - a.currentRating) / 400));
        result.reason = 'Hypothetical matchup based on current Elo. Detailed forecasts are available on eligible upcoming cards.';
        return result;
    }
}

function renderPublishedStudy() {
    element('scenario-cards').innerHTML = [
        ['Fit the models', '3,011 bouts', 'Through 2023'],
        ['Choose the model', '156 bouts', 'January to June 2024'],
        ['Adjust confidence', '150 bouts', 'July to December 2024'],
        ['Test on later fights', '563 bouts', 'January 2025 to December 12, 2026']
    ].map(([label,value,period]) => `<article class="scenario-card"><span>${label}</span><strong>${value}</strong><p>${period}</p></article>`).join('') +
        `<article class="model-card primary" style="grid-column:1/-1"><h3>How often did it pick the winner?</h3>
        <p>The detailed model got 346 of 563 fights right (61.5%). Elo covered another 271 fights and got 140 right. Across both groups, that’s 486 of 834 (58.3%). Elo alone got 454 of those same 834 (54.4%).</p>
        <p>The test included 1,051 decided bouts. The model passed on 209 without prior UFC history and eight with identity or result questions.</p>
        <p>After the test, the model trained on all 3,880 eligible fights through December 12. The forecast uses calibrated logistic regression. Boosting is shown for comparison.</p>
        <p>The scores below compare the same 563 fights. Brier measures the average squared gap between a prediction and the result. Lower is better.</p></article>`;
}

function renderPublishedChart() {
    element('study-chart-kicker').textContent = 'January 2025 to December 12, 2026';
    element('study-chart-title').textContent = 'Correct picks in 563 fights';
    element('elo-calibration-chart').setAttribute('aria-label', 'Correct picks on the same 563 fights');
    element('study-table').setAttribute('aria-label', 'UFC model comparison');
    element('study-head').innerHTML = '<tr><th>Model</th><th>Right</th><th>Accuracy</th><th>Brier</th></tr>';
    const rows = modelCatalog.map(({title,key}) => ({title, ...publishedScores[key]}));
    element('elo-calibration-body').innerHTML = rows.map(row => `<tr><td>${row.title}</td><td>${row.right}</td><td>${formatPercent(row.right/563*100)}</td><td>${formatNumber(row.brier,5)}</td></tr>`).join('');
    createChart('elo-calibration', 'elo-calibration-chart', {
        type: 'bar', data: {
            labels: rows.map(r => r.title),
            datasets: [{label: 'Correct picks', data: rows.map(r => r.right),
                backgroundColor: [dashboardColors.teal, dashboardColors.muted, dashboardColors.coral, dashboardColors.violet]}]
        },
        options: chartOptions({indexAxis: 'y', plugins: {legend: {display: false}}, scales: {x: {min: 0, max: 563}}})
    });
}

function renderOverview() {
    const { meta } = dashboardState.data;
    const organizer = selectedOrganizer();
    const fighters = fightersForOrganization(organizer?.name);
    element('snapshot-generated').textContent = formatTimestamp(meta.generatedAt);
    element('snapshot-latest').textContent = formatDate(meta.latestFightDate);
    element('metric-fighters').textContent = formatNumber(fighters.length);
    element('metric-established').textContent = formatNumber(organizer?.fightCount ?? meta.fightCount);
    const route = dashboardState.cardsOnly
        ? { allBoutsMetrics: {correct: 486, games: 834, accuracy: 486/834}, allDecidedBouts: 1051 }
        : dashboardState.modelBundle.evaluation.routing;
    const score = route.allBoutsMetrics;
    element('metric-accuracy').textContent = formatPercent(score.accuracy * 100, 1);
    element('metric-sample').textContent = `${formatNumber(score.correct)} correct in ${formatNumber(score.games)} scored bouts out of ${formatNumber(route.allDecidedBouts)} decided fights since 2025`;
    const cards = cardsForOrganization(organizer?.name).map(card => upcomingOnly(card)).filter(hasFights);
    element('metric-cards').textContent = cards.length
        ? `${cards.length} scheduled ${cards.length === 1 ? 'card' : 'cards'} through ${formatDate(cards.at(-1).date)}`
        : 'No future fights in this snapshot';
    element('metric-predictions').textContent = formatNumber(cards.reduce((n, card) => n + card.predicted.length, 0));
    element('organization-fights').textContent = formatNumber(organizer?.fightCount ?? meta.fightCount);
    element('organization-fighters').textContent = formatNumber(fighters.length);
    element('organization-latest').textContent = formatDate(organizer?.latestFightDate ?? meta.latestFightDate);
    const badge = element('organization-primary-badge');
    badge.textContent = organizer?.name === 'UFC' ? 'Primary focus' : 'Cross-promotion coverage';
    badge.classList.toggle('is-secondary', organizer?.name !== 'UFC');
}

function recentFighter(fighter, day, days = 730) {
    const gap = Date.parse(day) - Date.parse(fighter.lastFight);
    return gap >= 0 && gap <= days * 86400000;
}

function renderOverviewCharts() {
    const fighters = fightersForOrganization();
    const topFighters = fighters.filter(f => recentFighter(f, dashboardState.data.meta.latestFightDate)).sort((a, b) => b.currentRating - a.currentRating).slice(0, 15);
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
                x: { min: 0, beginAtZero: true, grid: { color: dashboardColors.grid }, ticks: { color: dashboardColors.muted } },
                y: { grid: { display: false }, ticks: { color: dashboardColors.ink, font: { size: 13, weight: 600 }, callback: fighterAxisLabel, autoSkip: false } }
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
        options: chartOptions({ plugins: { legend: { display: false } }, scales: { y: { min: 0, beginAtZero: true, grid: { color: dashboardColors.grid }, ticks: { color: dashboardColors.muted } } } })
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
                borderColor: dashboardColors.paper,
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
    const multiple = dashboardState.data.organizers.length > 1;
    document.querySelector('.promotion-command').hidden = !multiple;
    element('organization-select').innerHTML = organizationOptions();
    element('organization-select').value = dashboardState.selectedOrganization;
    ['matchup-organization-one', 'matchup-organization-two'].forEach(id => {
        element(id).closest('label').hidden = !multiple;
        element(id).innerHTML = organizationOptions(true);
        element(id).value = 'UFC';
    });
}

// UFCStats sometimes names the belt or tournament instead of the division.
function lastRecordedDivision(fighter) {
    return String(fighter.weightClass || '')
        .replace(/^(?:UFC (?:Interim )?|(?:Road to UFC|Ultimate Fighter) \S+ )/, '')
        .replace(/ (?:Tournament )?Title$/, '')
        .replace(/^W /, "Women's ");
}

function populateLeaderboardFilters() {
    const weightClasses = [...new Set(dashboardState.data.fighters.map(lastRecordedDivision))]
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b));
    element('weight-class-filter').insertAdjacentHTML(
        'beforeend',
        weightClasses.map(weightClass => `<option value="${escapeHtml(weightClass)}">${escapeHtml(weightClass)}</option>`).join('')
    );
}

function filteredLeaderboardRows() {
    const search = normalizedFighterSearch(element('fighter-search').value);
    const weightClass = element('weight-class-filter').value;
    const activity = element('activity-filter').value;
    const form = element('form-filter').value;
    const metric = element('rating-metric-filter').value;
    const sort = element('leaderboard-sort').value;
    const minimumFights = Number(element('minimum-fights').value || 0);
    const minimumRating = Number(element('minimum-rating').value || 0);
    const snapshotDate = dashboardState.data.meta.latestFightDate;

    const rows = dashboardState.data.fighters.filter(fighter => {
        if (!fighter.organizations?.includes(dashboardState.selectedOrganization)) {
            return false;
        }
        if (search && !normalizedFighterSearch(fighter.name).includes(search)) {
            return false;
        }
        if (weightClass !== 'all' && lastRecordedDivision(fighter) !== weightClass) {
            return false;
        }
        if (fighter.fights < minimumFights || fighter[metric] < minimumRating) {
            return false;
        }
        if (activity !== 'all' && !recentFighter(fighter, snapshotDate, Number(activity) * 365)) {
            return false;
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
                x: { min: 0, beginAtZero: true, grid: { color: dashboardColors.grid }, ticks: { color: dashboardColors.muted } },
                y: { grid: { display: false }, ticks: { color: dashboardColors.ink, font: { size: 13, weight: 550 }, callback: fighterAxisLabel, autoSkip: false } }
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
        options: chartOptions({ plugins: { legend: { display: false } }, scales: { y: { min: 0, beginAtZero: true, grid: { color: dashboardColors.grid }, ticks: { color: dashboardColors.muted } } } })
    });
}

function populateMatchupSelectors() {
    if (dashboardState.cardsOnly) {
        const first = dashboardState.data.cards.flatMap(card => upcomingOnly(card).predicted)
            .find(fight => Number.isFinite(fight.advancedEnsembleProbabilityOne));
        if (first) {
            setMatchupFighter('one', first.fighterOne, false);
            setMatchupFighter('two', first.fighterTwo, false);
            updateCrossPromotionNote();
            return;
        }
    }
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
            const text = normalizedFighterSearch(`${fighter.name} ${lastRecordedDivision(fighter)} ${fighter.organizations?.join(' ')} ${fighter.currentRating} ${recordText(fighter)}`);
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
    if (dashboardState.cardsOnly) {
        element('cross-promotion-note').textContent = 'Listed fights show their published scores. Other pairings use the Elo gap between fighters with verified UFC histories.';
        return;
    }
    const organizationOne = element('matchup-organization-one')?.value || 'all';
    const organizationTwo = element('matchup-organization-two')?.value || 'all';
    const crossPromotion = organizationOne !== 'all'
        && organizationTwo !== 'all'
        && organizationOne !== organizationTwo;
    element('cross-promotion-note').textContent = crossPromotion
        ? `The active model covers UFC bouts only. A ${organizationOne} vs ${organizationTwo} matchup outside that scope has no validated forecast.`
        : 'UFC scope only. The detailed model needs stats for the latest fight and at least three complete bouts per fighter. Results outside the UFC, retirement and weight changes can affect real matchups.';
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

    // Carry only the pair into the separate study. Never rewrite the original card probability.
    const studyLink = element('new-ufc-pair');
    if (studyLink) {
        const pair = new URLSearchParams({ a: fighterOne.name, b: fighterTwo.name });
        studyLink.href = 'ufc_research.html?' + pair.toString() + '#matchup';
    }
    const modelResult = dashboardState.modelEngine?.scoreMatchup(
        fighterOne.name,
        fighterTwo.name,
        fighterOne.lastOrganizer || 'UFC',
        new Date(Date.now() + 86400000).toISOString().slice(0, 10)
    );
    const select = element('matchup-score-model');
    if (dashboardState.cardsOnly) {
        for (const option of select.options) {
            option.disabled = option.value !== 'best_available_score' && !Number.isFinite(modelResult?.probabilities[option.value]);
        }
        if (Array.from(select.options).find(o => o.value === select.value)?.disabled) select.value = 'best_available_score';
    }
    const selectedScore = select.value;
    const effectiveScore = selectedScore === 'best_available_score'
        ? modelResult?.primaryScoreKey
        : selectedScore;
    const selectedLabel = selectedScore === 'best_available_score'
        ? UFC_SCORE_LABELS[effectiveScore] || 'Best available'
        : UFC_SCORE_LABELS[selectedScore] || 'Selected model';
    const selectedProbability = modelResult?.probabilities[selectedScore];
    const scoreAvailable = Number.isFinite(selectedProbability);
    const probabilityOne = scoreAvailable ? selectedProbability : 0;
    const probabilityTwo = 1 - probabilityOne;
    const [, reliabilityClass] = matchupReliability(fighterOne, fighterTwo);
    const availableScoreCount = modelResult
        ? UFC_SCORE_KEYS.filter(key => Number.isFinite(modelResult.probabilities[key])).length
        : 0;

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
    document.querySelector('.probability-track').hidden = !scoreAvailable;
    element('matchup-prices').hidden = !scoreAvailable;
    element('matchup-unavailable').hidden = scoreAvailable;
    element('matchup-unavailable').textContent = scoreAvailable ? '' : availableScoreCount
        ? 'This model is unavailable. Choose Best available to see the eligible estimate.'
        : 'No forecast. Review the fighter histories and coverage below.';
    const ratingGap = fighterOne.currentRating - fighterTwo.currentRating;
    element('projection-kicker').textContent = modelResult?.cardDate
        ? 'Scheduled fight · ' + formatDate(modelResult.cardDate) : 'Hypothetical fight';
    element('projection-heading').textContent = scoreAvailable ? 'Projected win probability' : 'Projection unavailable';
    element('matchup-elo-gap').textContent = `${fighterOne.name} · ${ratingGap >= 0 ? '+' : ''}${formatNumber(ratingGap, 1)} Elo difference`;
    element('matchup-confidence').textContent = modelResult?.reason || `Point estimate using results through ${formatDate(modelResult?.resultsAsOf)}. No individual-fight confidence interval is claimed.`;
    const inputs = !scoreAvailable ? 'Unavailable' : effectiveScore === 'elo_score' ? 'Elo only' : scenarioLabel(modelResult?.scenario);
    element('matchup-reliability').textContent = !scoreAvailable ? 'Withheld' : selectedLabel;
    element('matchup-reliability').className = `reliability-badge ${scoreAvailable ? reliabilityClass : 'limited'}`;
    element('matchup-scenario').textContent = inputs;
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
        ['Recent win rate', ...[fighterOne, fighterTwo].map(f => Number.isFinite(f.recentWinRate) ? formatPercent(f.recentWinRate * 100, 1) : 'N/A')],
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
    const recentForm = Number.isFinite(fighter.recentWinRate) ? fighter.recentWinRate * 100 : null;
    const activeDays = Math.max(0, (new Date(`${dashboardState.data.meta.latestFightDate}T00:00:00`) - new Date(`${fighter.lastFight}T00:00:00`)) / 86400000);
    const activity = Math.max(0, 100 - Math.min(100, activeDays / 7.3));
    return [ratingScore, fighter.winPct, fighter.finishPct, experience, recentForm, activity];
}

// Use calendar boundaries on the time axis. The precise day is available
// on each point, including very short spans and single-date careers.
function careerTicks(scale) {
    const first = new Date(scale.min);
    const last = new Date(scale.max);
    const years = last.getUTCFullYear() - first.getUTCFullYear();
    const start = first.getUTCFullYear() * 12 + first.getUTCMonth();
    const months = years * 12 + last.getUTCMonth() - first.getUTCMonth();
    const unit = months >= 36 ? 12 : 1;
    const capacity = Math.max(2, Math.min(10, Math.floor(scale.width / (unit === 12 ? 72 : 104))));
    const step = Math.max(1, Math.ceil(months / (unit * capacity))) * unit;
    const ticks = [];
    for (let i = Math.ceil(start / unit) * unit; i <= start + months; i += step) {
        const value = Date.UTC(Math.floor(i / 12), i % 12, 1);
        if (value >= scale.min && value <= scale.max) ticks.push({ value });
    }
    scale.ticks = ticks.length >= 2 ? ticks : [{ value: scale.min }, { value: scale.max }];
}

function renderMatchupCharts(fighterOne, fighterTwo, modelResult, selectedScore) {
    // The curve only joins observed end-of-day values. Monotone interpolation
    // prevents a decorative bend from creating a new high or low between bouts.
    const historyData = fighter => [...new Map(fighter.history)]
        .map(([day, rating]) => ({ x: Date.parse(day), y: rating }))
        .sort((a, b) => a.x - b.x);
    const series = [fighterOne, fighterTwo].map(historyData);
    const times = series.flat().map(p => p.x);
    const start = Math.min(...times), end = Math.max(...times);
    const years = (end - start) / (365.25 * 86400000);
    const dateLabel = x => formatDate(new Date(x).toISOString().slice(0, 10));
    const axisLabel = new Intl.DateTimeFormat('en-US', {
        timeZone: 'UTC', year: years >= 3 ? 'numeric' : '2-digit',
        month: years < 3 ? 'short' : undefined, day: years < .2 ? 'numeric' : undefined
    });
    createChart('matchup-history', 'matchup-history-chart', {
        type: 'line',
        data: {
            datasets: [fighterOne, fighterTwo].map((fighter, i) => ({
                label: fighter.name,
                data: series[i],
                borderColor: i ? dashboardColors.violet : dashboardColors.teal,
                backgroundColor: i ? dashboardColors.violet : dashboardColors.teal,
                pointStyle: i ? 'rectRot' : 'circle',
                pointRadius: ctx => ctx.chart.width < 470 ? 2 : 3.2,
                pointBorderWidth: 1.2,
                pointBorderColor: dashboardColors.paper,
                pointHoverRadius: 6,
                pointHoverBorderWidth: 2,
                pointHoverBorderColor: dashboardColors.paper,
                pointHitRadius: 8,
                borderWidth: 3,
                borderCapStyle: 'round',
                borderJoinStyle: 'round',
                cubicInterpolationMode: 'monotone'
            }))
        },
        options: chartOptions({
            layout: { padding: { right: 8, top: 3 } },
            plugins: { tooltip: { callbacks: {
                title: rows => dateLabel(rows[0].parsed.x),
                label: row => `${row.dataset.label} · ${formatNumber(row.parsed.y, 1)} Elo`
            }}},
            scales: {
                x: {
                    type: 'linear', bounds: 'data', grid: { display: false },
                    ...(start === end ? {
                        min: start - 86400000, max: start + 86400000,
                        afterBuildTicks: scale => { scale.ticks = [{ value: start }]; }
                    } : { afterBuildTicks: careerTicks }),
                    ticks: { color: dashboardColors.muted, maxRotation: 0, padding: 9,
                        callback: value => axisLabel.format(value) }
                },
                y: {
                    grace: '8%', border: { display: false },
                    grid: { color: dashboardColors.grid, drawTicks: false },
                    ticks: { color: dashboardColors.muted, maxTicksLimit: 6, padding: 10 }
                }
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
                    grid: { color: dashboardColors.grid },
                    angleLines: { color: dashboardColors.grid },
                    pointLabels: { color: dashboardColors.muted, font: { size: 13, weight: 600 } }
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
                y: { grid: { display: false }, ticks: { color: dashboardColors.ink, font: { size: 13, weight: 550 }, callback: fighterAxisLabel, autoSkip: false } }
            }
        })
    });
}

// Remaining bouts need an unexpired scheduled time. Date-only listings drop
// from the upcoming view at the start of the listed day in US Eastern time.
function isUpcoming(fight, card, now = Date.now()) {
    const stamp = fight.scheduledAt || fight.date || card.date;
    if (!stamp) return false;
    if (stamp.includes('T')) return Date.parse(stamp) > now;
    const day = new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(now);
    return stamp > day;
}

function upcomingOnly(card, now = Date.now()) {
    const keep = fight => isUpcoming(fight, card, now);
    return { ...card, predicted: card.predicted.filter(keep), insufficient: card.insufficient.filter(keep) };
}

function hasFights(card) {
    return card.predicted.length + card.insufficient.length > 0;
}

function visibleCard(card) {
    return element('fight-timing-filter').value === 'all' ? card : upcomingOnly(card);
}

function cardFilterEntries(includeSelectedCard = true) {
    const organizer = element('fight-organizer-filter').value;
    const selectedCard = element('fight-card-select').value;
    return dashboardState.data.cards
        .map((card, cardIndex) => ({ card: visibleCard(card), cardIndex }))
        .filter(({ card, cardIndex }) => (
            hasFights(card)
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
    const matchingCards = dashboardState.data.cards.map(visibleCard).filter(hasFights);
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
    const search = normalizedFighterSearch(element('fight-search').value);
    return cardFilterEntries().flatMap(({ card, cardIndex }) => (
        card.predicted.map((fight, fightIndex) => ({
            key: `${cardIndex}:${fight.boutId || fightIndex}`,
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
        const haystack = normalizedFighterSearch(`${fight.fighterOne} ${fight.fighterTwo} ${fight.favorite} ${card.event} ${card.organizer}`);
        return matchesModel && (status === 'all' || isConfirmed) && (!search || haystack.includes(search));
    }).sort(compareFightRows);
}

function filteredInsufficientRows() {
    const search = normalizedFighterSearch(element('fight-search').value);
    return cardFilterEntries().flatMap(({ card, cardIndex }) => (
        card.insufficient.map((fight, fightIndex) => ({ card, cardIndex, fight, fightIndex }))
    )).filter(({ card, fight }) => (
        !search || normalizedFighterSearch(`${fight.fighterOne} ${fight.fighterTwo} ${card.event} ${card.organizer}`).includes(search)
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
    const empty = !dashboardState.data.cards.length;
    element('fight-empty').hidden = !empty;
    element('fight-card-filters').hidden = empty;
    document.querySelector('.card-summary-bar').hidden = empty;
    document.querySelector('.fight-analysis-grid').hidden = empty;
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

    document.querySelector('.card-edge-chart').hidden = !rows.length;
    element('fight-detail').hidden = !rows.length;
    document.querySelector('.insufficient-section').hidden = !insufficientRows.length;
    if (!rows.length) {
        dashboardState.selectedFightKey = null;
        clearFightCardResults(cardEntries.length
            ? 'No predictions match the selected filters. Clear one or more filters to see fights.'
            : 'No fights match this schedule. To see earlier dates, select All published cards.');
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
                y: { grid: { display: false }, ticks: { color: dashboardColors.ink, font: { size: 13, weight: 550 }, callback: fighterAxisLabel, autoSkip: false } }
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
    const eloProbability = Number.isFinite(fight.eloProbabilityOne) ? fight.eloProbabilityOne : null;
    const sampleSize = fighterOne && fighterTwo ? Math.min(fighterOne.fights, fighterTwo.fights) : 0;
    const intervalOne = null;
    const intervalTwo = intervalOne ? [1 - intervalOne[1], 1 - intervalOne[0]] : null;

    element('fight-detail-title').textContent = `${fight.fighterOne} vs ${fight.fighterTwo}`;
    element('compare-card-fight').hidden = !(fighterOne && fighterTwo) || !isUpcoming(fight, {});
    element('compare-card-fight').onclick = () => {
        setMatchupFighter('one', fight.fighterOne, false);
        setMatchupFighter('two', fight.fighterTwo, false);
        element('matchup-score-model').value = 'best_available_score';
        setDashboardView('matchup');
        element('matchup-score-model').focus({ preventScroll: true });
    };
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
        ['Results through', formatDate(fight.dataAsOf)],
        ['Schedule', fight.scheduledAt?.includes('T') ? 'Scheduled time supplied' : 'Date only, time unconfirmed'],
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
                y: { grid: { display: false }, ticks: { color: dashboardColors.ink, font: { size: 13, weight: 550 }, callback: fighterAxisLabel, autoSkip: false } }
            }
        })
    });
}

function populateModelExplorer() {
    dashboardState.modelMatchups = dashboardState.data.cards.flatMap((card, cardIndex) => (
        upcomingOnly(card).predicted.map((fight, fightIndex) => ({
            id: `${cardIndex}:${fightIndex}`,
            cardIndex,
            fightIndex,
            date: card.date,
            organizer: card.organizer,
            event: card.event,
            fight
        }))
    ));
    document.querySelector('.model-score-lab').hidden = !dashboardState.modelMatchups.length;
    element('model-matchup-select').innerHTML = dashboardState.modelMatchups.map(item => (
        `<option value="${item.id}">${escapeHtml(item.organizer)} | ${formatDate(item.date)} | ${escapeHtml(item.fight.fighterOne)} vs ${escapeHtml(item.fight.fighterTwo)}</option>`
    )).join('');
    renderScenarioCards();
    renderModelCatalog();
}

function renderScenarioCards() {
    if (dashboardState.cardsOnly) return renderPublishedStudy();
    const report = dashboardState.modelBundle.evaluation;
    const labels = { train: 'Fit model', selection: 'Select blend', calibration: 'Calibrate', holdout: 'Later evaluation' };
    const cards = Object.entries(report.partitions).map(([key, part]) => `<article class="scenario-card"><span>${labels[key]}</span><strong>${formatNumber(part.games)} bouts</strong><p>${formatDate(part.from)} to ${formatDate(part.through)}</p></article>`).join('');
    const meta = dashboardState.modelBundle.meta;
    const refit = meta.refitThrough ? `<p><strong>Forward model.</strong> After the test, the model relearned its coefficients and trees from ${formatNumber(meta.refitBouts)} eligible bouts through ${formatDate(meta.refitThrough)}. The blend kept a ${formatPercent(dashboardState.modelBundle.models.ensemble.logisticWeight * 100, 0)} logistic weight and the original calibration slope. The historical results below belong to the frozen model.</p>` : '';
    const route = report.routing;
    const score = route.allBoutsMetrics;
    element('scenario-cards').innerHTML = cards + `<article class="model-card primary" style="grid-column:1/-1"><h3>How many winners did the model pick?</h3>
        <p>${formatNumber(route.detailedEligibleBouts)} of ${formatNumber(route.allDecidedBouts)} decided bouts (${formatPercent(route.detailedCoverage * 100)}) qualified for detailed statistics. Another ${formatNumber(route.fallbackBouts)} used Elo. The model skipped ${formatNumber(route.withheldNoHistoryBouts || 0)} bouts with missing UFC histories and ${formatNumber(route.withheldIdentityOrResultBouts)} with unresolved identities or results.</p>
        <p>On ${formatNumber(score.games)} scored bouts, the model recorded ${formatPercent(score.accuracy * 100)} accuracy · ${formatNumber(score.brier, 4)} Brier · ${formatNumber(score.logLoss, 4)} log loss. Same-bout Elo: ${formatPercent(route.allBoutsEloBaseline.accuracy * 100)} accuracy · ${formatNumber(route.allBoutsEloBaseline.brier, 4)} Brier.</p>
        ${refit}
        <p>The component scores below use the identical detailed-eligible subset. Lower Brier and log loss are better. These results do not establish a betting edge.</p>
        </article>`;
}

function modelMetricMarkup(model) {
    if (dashboardState.cardsOnly) {
        const score = publishedScores[model.key];
        return `<span>${score.right} correct in 563 fights</span><span>Accuracy ${formatPercent(score.right/563*100)}</span><span>Brier ${formatNumber(score.brier,5)}</span>`;
    }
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
        fight.date || item.date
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
                y: { grid: { display: false }, ticks: { color: dashboardColors.ink, font: { size: 13, weight: 550 }, callback: fighterAxisLabel, autoSkip: false } }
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
    const repair = dashboardState.cardsOnly ? {rowsApplied:312} : dashboardState.modelBundle.evaluation.sourceProvenance?.find(row => row.role === 'historical_repairs');
    if (repair?.rowsApplied) {
        const coverage = element('archive-recovery');
        coverage.hidden = false;
        coverage.innerHTML = `A second UFCStats export restored ${formatNumber(repair.rowsApplied)} missing bouts. The rankings cover recorded UFC appearances only. Other fights may still be missing.`;
    }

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
    if (dashboardState.cardsOnly) return renderPublishedChart();
    const bins = dashboardState.modelBundle.evaluation.holdout.ensemble_score.calibration;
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
        const dataResponse = await fetch(UFC_DATA_URL, {
            cache: 'no-cache', integrity: UFC_CARD_RELEASE.integrity
        });
        if (!dataResponse.ok) throw Error('UFC results unavailable.');
        const data = await dataResponse.json();
        dashboardState.cardsOnly = isCardRelease(data);
        let modelBundle;
        if (dashboardState.cardsOnly) {
            modelBundle = {meta: {resultsAsOf: data.meta.latestFightDate, featuresAsOf: data.meta.featuresAsOf}};
        } else {
            const response = await fetch(UFC_MODEL_URL, { cache: 'no-cache' });
            if (!response.ok) throw Error('Paired model unavailable.');
            modelBundle = await response.json();
            if (!data.meta.snapshotSha256 || data.meta.snapshotSha256 !== modelBundle.meta.snapshotSha256 ||
                !data.meta.modelSha256 || data.meta.modelSha256 !== modelBundle.meta.modelSha256) throw Error('MMA data and model snapshots do not match.');
        }
        dashboardState.data = data;
        dashboardState.modelBundle = modelBundle;
        dashboardState.fighterMap = new Map(data.fighters.map(fighter => [fighter.name, fighter]));
        dashboardState.modelEngine = dashboardState.cardsOnly
            ? new CardForecasts(data, dashboardState.fighterMap)
            : new UfcModelEngine(modelBundle, dashboardState.fighterMap);
        const stale = Math.floor(Date.now() / 86400000) - Date.parse(modelBundle.meta.resultsAsOf) / 86400000 > 8;
        element('snapshot-status').textContent = stale ? 'Older snapshot' : 'Data coverage';
        element('snapshot-status').parentElement.classList.toggle('is-stale', stale);
        element('model-data-status').textContent = `Detailed stats through ${formatDate(modelBundle.meta.featuresAsOf)}. ${stale ? 'Later results and schedule changes may be missing. ' : ''}The model uses Elo when detailed stats are incomplete and skips unverified matchups.`;
        if (dashboardState.cardsOnly) {
            element('snapshot-status').textContent = stale ? 'Older card snapshot' : 'Original picks';
            element('model-data-status').textContent = `Results through ${formatDate(data.meta.latestFightDate)}. Eligible upcoming fights show saved model forecasts. Other matchups use Elo only.${stale ? ' Recent results or card changes may be missing.' : ''}`;
        }
        const options = UFC_SCORE_KEYS.map(key => `<option value="${key}">${UFC_SCORE_LABELS[key]}</option>`).join('');
        element('matchup-score-model').innerHTML = '<option value="best_available_score">Best available</option>' + options;
        element('model-focus-filter').innerHTML = '<option value="all">All models</option>' + options;

        Chart.defaults.font.family = 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';
        bindChartTheme();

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
        window.addEventListener('hashchange', () => {
            const view = window.location.hash.slice(1);
            if (view !== 'main-content') setDashboardView(view, false);
        });
    } catch (error) {
        console.error(error);
        element('snapshot-generated').textContent = 'Unavailable';
        element('snapshot-latest').textContent = 'Unavailable';
        element('dashboard-loading').hidden = false;
        element('dashboard-loading').textContent = 'The UFC snapshot could not be verified. Refresh to retry.';
        element('model-data-status').textContent = 'Forecasts are unavailable until the data passes validation.';
    }
}

initializeDashboard();
