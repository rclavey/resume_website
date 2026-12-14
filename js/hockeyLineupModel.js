/* Local, reversible NHL scenario edits. Nothing mutates historical ratings or the
   source projections. Slot order is the posted order, including 11F / 7D teams. */
'use strict';

function hpCreateLineupModel(rosters, reserves = {}) {
    const weights = rosters?.meta?.weights || {
        forward: 0.44707138107282746, defense: 0.2755781715972364, goalie: 0.27735044732993613
    };
    const neutral = 1000;
    const labels = {forward:'forward', defense:'defenseman', goalie:'goalie'};
    const teams = new Map();
    const edits = [];
    let message = '';
    const fail = reason => { message = reason; return false; };
    const rounded = n => Math.sign(n) * Math.round((Math.abs(n) + 1e-10) * 100) / 100 || 0;
    const indexOf = i => Number.isInteger(i) ? i : typeof i === 'string' && /^\d+$/.test(i) ? Number(i) : -1;
    const keys = new Map();
    function nameKey(name) {
        if (!keys.has(name)) keys.set(name,name.toLowerCase().replace(/ø/g,'o').normalize('NFKD')
            .replace(/[\u0300-\u036f]/g,'').replace(/[^\p{L}\p{N}]/gu,''));
        return keys.get(name);
    }
    const playerId = p => p.playerId ?? p.nhlId ?? p.id;
    const valid = p => p && typeof p.name === 'string' && nameKey(p.name) &&
        Object.hasOwn(labels,p.position) && (p.rating == null || Number.isFinite(p.rating));
    const entry = (player, sourceTeam, originKind) => ({
        player:{...player,name:player.name.trim(),rating:player.rating ?? null},
        sourceTeam, originKind, key:nameKey(player.name)
    });
    const replacement = slot => slot.originKind === 'replacement';
    const matches = (slot, p) => !replacement(slot) &&
        (slot.key === nameKey(p.name) ||
        (playerId(p) != null && playerId(slot.player) != null && String(playerId(slot.player)) === String(playerId(p))));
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
        teams.set(code, {code, original, current:original.slice(), slots, goalies,
            bench:bench.filter(valid).map(p => entry(p,code,'promotion'))});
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
            changed:changed(team,i,slot), starter:i === team.goalies[0],
            effectiveRating:slot.player.rating ?? neutral, impact:impact(team,i,slot),
            delta:delta(team,i,slot)
        }));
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
            if (p.position === at.slot.player.position && !active(p) &&
                !eligible.some(other => matches(other,p))) eligible.push(candidate);
        }
        return eligible.map(s => ({...s.player}));
    }

    // Each action is validated before any assignments, and stored as one undo step.
    function commit(...changes) {
        edits.push(changes.map(([at]) => at));
        for (const [at,next] of changes) at.team.current[at.i] = next;
        message = '';
        return true;
    }
    function remove(code,index) {
        const at=get(code,index);
        if (!at) return fail('Select a lineup slot.');
        if (replacement(at.slot)) return fail('This slot already has a replacement.');
        const position=at.slot.player.position;
        return commit([at,entry({name:'Replacement '+labels[position],position,rating:neutral}, code,'replacement')]);
    }
    function replace(code,index,player) {
        const at=get(code,index);
        if (!at) return fail('Select a lineup slot.');
        if (!valid(player)) return fail('Enter a player name and a valid rating or leave the rating unknown.');
        if (player.position !== at.slot.player.position) return fail('Choose a player at the same position.');
        if (player.kind === 'custom' && (!Number.isFinite(player.rating) || player.rating < 0 || player.rating > 3500)) {
            return fail('Enter a custom rating from 0 to 3,500.');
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
        return commit([a,b.slot],[b,a.slot]);
    }
    function startGoalie(code,index) {
        const choice=get(code,index);
        if (!choice || choice.slot.player.position !== 'goalie' || replacement(choice.slot)) {
            return fail('Choose a goalie in the lineup.');
        }
        const first=get(code,choice.team.goalies[0]);
        if (choice.i===first.i) return fail('This goalie is already starting.');
        return commit([first,choice.slot],[choice,first.slot]);
    }
    function undo() {
        if (!edits.length) return fail('There are no changes to undo.');
        for (const {team,i,slot} of edits.pop()) team.current[i]=slot;
        message='';
        return true;
    }
    function clear() {
        for (const team of teams.values()) team.current=team.original.slice();
        edits.length=0;
        message='';
        return true;
    }
    return {cells, remove, replace, trade, startGoalie, suggestions, undo, clear, shifts,
        canUndo:()=>edits.length>0, lastError:()=>message};
}

if (typeof module === 'object' && module.exports) module.exports = {hpCreateLineupModel};
