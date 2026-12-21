'use strict';

// The schedule cutoff is an Eastern calendar date, even for visitors elsewhere.
// Older archived editions have no issue status, so avoid inferring a pregame record.
function nhlEdition(data, now = Date.now()) {
    const through = data.through || data.sourceLastGame;
    const eastern = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'
    });
    const parts = Object.fromEntries(eastern.formatToParts(now).map(part => [part.type, part.value]));
    const today = Date.UTC(+parts.year, +parts.month - 1, +parts.day);
    const stale = today - Date.parse(through) > 2 * 86400000;
    const complete = data.remaining === 0 || data.simulations?.combined?.games === 0;
    const label = complete ? 'Regular season complete'
        : data.forecastStatus === 'pregame' ? 'Pregame forecast'
        : data.forecastStatus === 'reconstruction' ? 'Rebuilt after play began'
        : data.forecastStatus === 'projection' ? 'Off-day projection' : 'Projection';
    return {label, stale};
}
