'use strict';

// The historical replays live outside the forecasting pipeline. Load a series
// only when selected and share the in-flight request across chart redraws.
const hpArchiveRequests = new Map();
function hpReadArchive(name) {
    if (!hpArchiveRequests.has(name)) {
        hpArchiveRequests.set(name, (async () => {
            const response = await fetch('data/' + name + '.json.gz', {cache:'no-cache'});
            if (!response.ok) throw new Error('Historical data unavailable');
            const bytes = new Uint8Array(await response.arrayBuffer());
            // Some hosts set Content-Encoding and the browser decodes automatically.
            let body = new Blob([bytes]).stream();
            if (bytes[0] === 31 && bytes[1] === 139) {
                body = body.pipeThrough(new DecompressionStream('gzip'));
            }
            const data = await new Response(body).json();
            if (!data.meta?.firstDate || !data.teams || Object.keys(data.teams).length < 32) {
                throw new Error('Incomplete historical data');
            }
            return data;
        })().catch(error => {
            hpArchiveRequests.delete(name);
            throw error;
        }));
    }
    return hpArchiveRequests.get(name);
}
async function hpLongHistory() {
    return (await hpReadArchive('nhl-franchise-history')).teams;
}
async function hpLifetimeRosters() {
    return hpReadArchive('nhl-lifetime-rosters');
}
