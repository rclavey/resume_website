/* Local, reversible NHL scenario edits. Nothing mutates historical ratings or the
   source projections. Slot order is the posted order, including 11F / 7D teams. */
'use strict';

const hpLineupPlayerId = p => p.playerId ?? p.nhlId ?? p.id;
const hpLineupFold = text => text.toLowerCase().replace(/ø/g,'o').normalize('NFKD')
    .replace(/[\u0300-\u036f]/g,'');
const hpLineupNameKey = name => hpLineupFold(name).replace(/[^\p{L}\p{N}]/gu,'');

function hpCreateLineupModel(rosters, reserves = {}) {
    const weights = rosters?.meta?.weights || {
        forward: 0.44707138107282746, defense: 0.2755781715972364, goalie: 0.27735044732993613
    };
    const glicko = !!rosters?.meta?.glicko;
    const neutral = glicko ? 0 : 1000;
    let revision = 0;
    const labels = {forward:'forward', defense:'defenseman', goalie:'goalie'};
    const teams = new Map();
    const edits = [];
    let message = '';
    const fail = reason => { message = reason; return false; };
    const rounded = n => Math.sign(n) * Math.round((Math.abs(n) + 1e-10) * 100) / 100 || 0;
    const indexOf = i => Number.isInteger(i) ? i : typeof i === 'string' && /^\d+$/.test(i) ? Number(i) : -1;
    const keys = new Map();
    function nameKey(name) {
        if (!keys.has(name)) keys.set(name,hpLineupNameKey(name));
        return keys.get(name);
    }
    const playerId = hpLineupPlayerId;
    const valid = p => p && typeof p.name === 'string' && nameKey(p.name) &&
        Object.hasOwn(labels,p.position) && (p.rating == null || Number.isFinite(p.rating));
    const entry = (player, sourceTeam, originKind) => ({
        player:{...player,name:player.name.trim(),rating:player.rating ?? null},
        sourceTeam, originKind, key:nameKey(player.name)
    });
    const replacement = slot => slot.originKind === 'replacement';
    const matches = (slot, p) => !replacement(slot) &&
        (playerId(p) != null && playerId(slot.player) != null
            ? String(playerId(slot.player)) === String(playerId(p))
            : slot.key === nameKey(p.name));
    const active = p => {
        for (const club of teams.values()) if (club.current.some(s => matches(s,p))) return true;
        return false;
    };
    for (const [code,players] of Object.entries(rosters?.currentPlayers || {})) {
        if (!Array.isArray(players) || !players.every(valid)) continue;
        const original = players.map(p => entry(p,code,'original'));
        const slots = {forward:0, defense:0, goalie:1};
        const goalies = [];
        players.forEach((p,i) => {
            if (p.position === 'goalie') goalies.push(i);
            else slots[p.position]++;
        });
        const bench = Array.isArray(reserves?.teams?.[code]) ? reserves.teams[code] : [];
        const lookup = Array.isArray(reserves?.searchOnly?.[code]) ? reserves.searchOnly[code] : [];
        teams.set(code, {code, original, current:original.slice(), slots, goalies,
            bench:[...bench, ...lookup.map(p=>({...p,searchOnly:true}))]
                .filter(valid).map(p => entry(p,code,'promotion'))});
    }

    function get(code,index) {
        const team = teams.get(code);
        const i = indexOf(index);
        return team && i >= 0 && i < team.current.length ? {team,i,slot:team.current[i]} : null;
    }
    function impact(team,i,slot) {
        const p = slot.player;
        if (p.rating == null || (p.position === 'goalie' && i !== team.goalies[0])) return 0;
        const count = team.slots[p.position];
        // Only projected originals have the unrounded model's stored impact.
        // Translate a traded player's original share to the destination's formation.
        if (slot.originKind === 'original' && Number.isFinite(p.impact)) {
            return rounded(p.impact * teams.get(slot.sourceTeam).slots[p.position] / count);
        }
        return rounded((p.rating - neutral) * weights[p.position] / count);
    }
    function changed(team,i,slot) {
        return slot !== team.original[i];
    }
    function delta(team,i,slot) {
        return rounded(impact(team,i,slot) - impact(team,i,team.original[i]));
    }
    function cells(code) {
        const team = teams.get(code);
        if (!team) return [];
        return team.current.map((slot,i) => ({
            ...slot.player, index:i, sourceTeam:slot.sourceTeam,
            original:{...team.original[i].player},
            kind:slot.sourceTeam === code ? slot.originKind : 'trade',
            changed:changed(team,i,slot), starter:glicko ? !!slot.forced : i === team.goalies[0],
            effectiveRating:slot.player.rating ?? neutral, impact:impact(team,i,slot),
            delta:delta(team,i,slot)
        }));
    }
    function changedTeams() {
        const result={};
        for(const [code,team] of teams) {
            if(team.current.some((slot,i)=>changed(team,i,slot)))result[code]=cells(code);
        }
        return result;
    }
    function shifts() {
        const result = {};
        for (const [code,team] of teams) {
            if (team.current.some((slot,i) => changed(team,i,slot))) {
                result[code] = rounded(team.current.reduce((sum,slot,i) => sum + delta(team,i,slot),0));
            }
        }
        return result;
    }
    function suggestions(code,index) {
        const at = get(code,index);
        if (!at) return [];
        const eligible = [];
        for (const candidate of at.team.bench) {
            const p = candidate.player;
            if (!p.searchOnly && p.position === at.slot.player.position && !active(p) &&
                !eligible.some(other => matches(other,p))) eligible.push(candidate);
        }
        return eligible.map(s => ({...s.player}));
    }
    // The search directory de-duplicates all clubs in one pass, even when
    // a hypothetical return has already been traded to a different team.
    function depth(code) {
        return teams.get(code)?.bench.map(s=>({...s.player})) || [];
    }

    // Each action is validated before any assignments, and stored as one undo step.
    function commit(...changes) {
        revision++;
        edits.push(changes.map(([at]) => at));
        for (const [at,next] of changes) at.team.current[at.i] = next;
        message = '';
        return true;
    }
    function remove(code,index,transferIndex) {
        const at=get(code,index);
        if (!at) return fail('Select a lineup slot.');
        if (replacement(at.slot)) return fail('This slot already has a replacement.');
        const position=at.slot.player.position;
        if (glicko) {
            if (!at.team.current.some(q=>q!==at.slot && !replacement(q) && q.player.position===position))
                return fail('Keep at least one player in each position group.');
            const to=get(code,transferIndex);
            if (to && (to.i===at.i || replacement(to.slot) || to.slot.player.position!==position || !to.slot.player.id))
                return fail('Select a different projected teammate at the same position.');
            return commit([at,entry({name:to ? 'Share to '+to.slot.player.name : 'Scratched',
                position,rating:null,transferTo:to?.slot.player.id},code,'replacement')]);
        }
        return commit([at,entry({name:'Replacement '+labels[position],position,rating:neutral}, code,'replacement')]);
    }
    function replace(code,index,player) {
        const at=get(code,index);
        if (!at) return fail('Select a lineup slot.');
        if (!valid(player)) return fail('Enter a player name and a valid rating or leave the rating unknown.');
        if (player.position !== at.slot.player.position) return fail('Choose a player at the same position.');
        if (player.kind === 'custom' && (!Number.isFinite(player.rating) || player.rating < (glicko?-500:0) || player.rating > (glicko?500:3500))) {
            return fail(glicko?'Choose a centered Glicko rating between -500 and 500.':'Enter a custom rating from 0 to 3,500.');
        }
        if (active(player)) return fail('This player is already in a lineup. Use a trade to move them.');
        const original = at.team.original.find(slot => matches(slot,player));
        const candidate = at.team.bench.find(slot => matches(slot,player));
        let next = original || candidate;
        if (next && next.player.position !== player.position) return fail('That player has a different position.');
        if (!next) {
            for (const club of teams.values()) {
                if (club !== at.team && [...club.original,...club.bench].some(s => matches(s,player))) {
                    return fail('This player belongs to another club. Use a trade to move them.');
                }
            }
            next = entry(player,code,'promotion');
        }
        if (player.kind === 'custom') next = entry(player,code,'custom');
        return commit([at,next]);
    }
    function trade(code,index,otherCode,otherIndex) {
        const a=get(code,index), b=get(otherCode,otherIndex);
        if (!a || !b || a.team === b.team) return fail('Select players on two different teams.');
        if (replacement(a.slot) || replacement(b.slot)) return fail('Select two named players for a trade.');
        if (a.slot.player.position !== b.slot.player.position) return fail('Trade players at the same position.');
        if (matches(a.slot,b.slot.player)) return fail('Select two different players.');
        if(glicko && a.slot.player.position==='goalie') {
            return commit([a,{...b.slot,forced:a.slot.forced}],[b,{...a.slot,forced:b.slot.forced}]);
        }
        return commit([a,b.slot],[b,a.slot]);
    }
    function swap(code,index,otherIndex) {
        const a=get(code,index), b=get(code,otherIndex);
        if (!a || !b || a.i === b.i) return fail('Choose two different lineup slots.');
        if (replacement(a.slot) || replacement(b.slot)) return fail('Choose two players in the lineup.');
        if (a.slot.player.position !== b.slot.player.position) return fail('Swap players at the same position.');
        return commit([a,b.slot],[b,a.slot]);
    }
    function startGoalie(code,index) {
        const choice=get(code,index);
        if (!choice || choice.slot.player.position !== 'goalie' || replacement(choice.slot)) {
            return fail('Choose a goalie in the lineup.');
        }
        if (glicko) {
            const changes=[];
            for(const j of choice.team.goalies){
                const at=get(code,j);
                if(at.slot.forced || j===choice.i){
                    const next=j===choice.i && !at.slot.forced;
                    const original=at.team.original[j];
                    changes.push([at,!next && at.slot.player===original.player ? original : {...at.slot,forced:next}]);
                }
            }
            return commit(...changes);
        }
        const first=get(code,choice.team.goalies[0]);
        if (choice.i===first.i) return fail('This goalie is already starting.');
        return commit([first,choice.slot],[choice,first.slot]);
    }
    function undo() {
        if (!edits.length) return fail('There are no changes to undo.');
        revision++;
        for (const {team,i,slot} of edits.pop()) team.current[i]=slot;
        message='';
        return true;
    }
    function clear() {
        for (const team of teams.values()) team.current=team.original.slice();
        revision++;
        edits.length=0;
        message='';
        return true;
    }
    return {cells, changedTeams, revision:()=>revision, remove, replace, trade, swap, startGoalie, suggestions, depth, undo, clear, shifts,
        canUndo:()=>edits.length>0, lastError:()=>message};
}

// A directory is a snapshot of the edited league. Active destinations have
// priority over original slots, which in turn take priority over reserve lists.
function hpLineupDirectory(model,teams) {
    if (!model) return [];
    const rows = [], originals = [], reserves = [];
    const names = new Set(), ids = new Set();
    function add(row) {
        const key = hpLineupNameKey(row.name), id = hpLineupPlayerId(row);
        if (id == null ? names.has(key) : ids.has(String(id))) return;
        names.add(key);
        if (id != null) ids.add(String(id));
        rows.push(row);
    }
    for (const {abbrev:code,name:teamName} of teams) {
        const place = {code,teamName};
        for (const [i,p] of model.cells(code).entries()) {
            if (p.kind !== 'replacement') add({source:'',...p,...place,i});
            if (p.changed) originals.push({source:'',...p.original,...place,i,kind:'out'});
        }
        for (const q of model.depth(code)) {
            reserves.push({source:'',...q,...place,i:null,kind:'reserve'});
        }
    }
    originals.forEach(add);
    reserves.forEach(add);
    return rows;
}

// Keep the search index out of player records that can become model inputs.
const hpLineupIndex = new WeakMap();
// Search aliases only. Roster identity and all model calculations keep the
// official names, even when the user's query is a nickname or misspelling.
const hpLineupAliases = new Map([['davidpastrnak','pasta'], ['seankuraly','kurally']]);
function hpLineupWords(text) {
    return hpLineupFold(text).replace(/['’.]/g,'').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}
function hpSearchLineup(directory,query) {
    const words = hpLineupWords(query || '');
    if (!words.length) return [];
    const compact = words.join('');
    const matches = [];
    for (const row of directory) {
        let terms = hpLineupIndex.get(row);
        if (!terms) {
            // When choosing who comes out, an already empty slot is labelled
            // with its original player. Search that name, not the placeholder.
            const label = row.kind === 'replacement' ? row.original?.name : row.name;
            const parts = hpLineupWords(label || row.name);
            const club = hpLineupWords(row.teamName);
            const surname = parts.slice(1).join(''), name = parts.join('');
            terms = {parts, name, alias:hpLineupAliases.get(name), initials:parts.map(p=>p[0]).join(''),
                surname, abbreviated:parts[0][0]+surname, reversed:surname+parts[0],
                club, code:row.code.toLowerCase(), team:club.join('')};
            hpLineupIndex.set(row,terms);
        }
        const {parts,name,alias,initials,surname,abbreviated,reversed,club,code,team} = terms;
        const byName = w => parts.some(p=>p.startsWith(w)) || alias?.startsWith(w);
        const byTeam = w => code === w || club.some(p=>p.startsWith(w));
        let rank;
        if (compact === name) rank = 0;
        else if (parts.includes(compact) || compact === surname || compact === alias) rank = 1;
        else if (surname.startsWith(compact) || words.every(byName) ||
            (words.length > 1 && (name.startsWith(compact) || reversed.startsWith(compact)))) rank = 2;
        else if (words.some(byName) && words.every(w=>byName(w) || byTeam(w))) rank = 3;
        else if (compact === code || compact === team) rank = 4;
        else if (compact === initials || (compact.length > 2 &&
            (abbreviated.startsWith(compact) || parts.some(p=>p.includes(compact))))) rank = 5;
        else if (words.every(byTeam)) rank = 6;
        else continue;
        const inactive = row.kind === 'reserve' || row.kind === 'out';
        matches.push({row,rank, inactive});
    }
    matches.sort((a,b)=>a.rank-b.rank || a.inactive-b.inactive || a.row.name.localeCompare(b.row.name));
    return matches.map(match=>match.row);
}

if (typeof module === 'object' && module.exports) {
    module.exports = {hpCreateLineupModel,hpLineupDirectory,hpSearchLineup};
}
