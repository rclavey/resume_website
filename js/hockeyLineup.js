'use strict';

// The editor lives in both the one-game and rest-of-season panels. It never
// mutates a published roster, pregame rating, or a previous game's lineup.
let hpBoardPick;
const hpSlotName = {forward:'Forward', defense:'Defense', goalie:'Goalie'};
const hpPersonal = p => p.rating == null ? 'Out' : hpSigned(p.rating, 1);
let hpShiftCache;
function hpGlickoEdits() {
    const board=hpState.board;
    if(!board || !hpLeague().glicko)return {changes:{},shifts:{}};
    if(hpShiftCache?.board!==board || hpShiftCache.revision!==board.revision()){
        const changes=board.changedTeams();
        hpShiftCache={board,revision:board.revision(),changes,shifts:hpGlicko.strengths(hpLeague().glicko,changes)};
    }
    return hpShiftCache;
}
const hpRosterColours = {
    ANA:'#EF7127',BOS:'#EEB12E',BUF:'#1558A3',CAR:'#CE2638',CBJ:'#183969',CGY:'#EB3935',CHI:'#D42D35',
    COL:'#972D55',DAL:'#007F58',DET:'#D0293C',EDM:'#FC6720',FLA:'#C62248',LAK:'#718193',MIN:'#0D684C',
    MTL:'#C12342',NJD:'#CE233A',NSH:'#EDB831',NYI:'#F3762C',NYR:'#2654AA',OTT:'#A8263A',PHI:'#EB592E',
    PIT:'#EAB635',SEA:'#26A6B9',SJS:'#008787',STL:'#3868CC',TBL:'#1D47A3',TOR:'#1552AA',UTA:'#6BB2D6',
    VAN:'#1F649D',VGK:'#BA9C64',WPG:'#376996',WSH:'#CC2840'
};

function hpEditedShifts() {
    const values = {...hpGlickoEdits().shifts};
    for (const side of hpSides) {
        const key = hpFindTeam(hpState.league, hp('hp-team-' + side).value)?.abbrev;
        const extra = Number(hp('hp-shift-' + side).value);
        if (key && extra && Number.isFinite(extra)) values[key] = Number(((values[key] || 0) + extra).toFixed(2));
    }
    return values;
}

function hpDrawBoards() {
    const model = hpState.board;
    hp('hp-board').hidden = !hpLeague().activeModel;
    hp('ll-finder').hidden = !hpLeague().activeModel || !model;
    hpResetFinder();
    if (!hpLeague().activeModel || !model) return;
    const clubs = hpSelectedTeams();
    const shifts = hpShifts();
    const data=hpLeague().glicko;
    const dated = hpState.view==='matchup' && hpState.fixture ? data.games[hpState.fixture.id] : null;
    const both = clubs[0].abbrev !== clubs[1].abbrev;
    hp('ll-undo').disabled = !model.canUndo();
    const edited = Object.keys(shifts);
    const changes = edited.map(code => {
        const changed = model.cells(code).filter(cell=>cell.changed);
        const detail = changed.map(p=>hpEscape(p.original.name)+' → '+hpEscape(p.starter?'Start '+p.name:p.name)).join(' · ');
        const total = hpEditedShifts()[code];
        const limited = shifts[code] !== total ? ' (limited from '+hpSigned(total,2)+')' : '';
        return '<div><strong>'+code+' '+hpSigned(shifts[code],2)+' season Elo'+limited+'</strong> '+(detail || 'Manual adjustment')+'</div>';
    });
    hp('ll-summary').innerHTML = changes.join('') || 'Projected player pool · Centered Glicko ratings and estimated shares within each position.';
    const html = team => {
        const key = team.abbrev;
        const cells = model.cells(key);
        const shares=hpGlicko.calculateTeam(data,key,cells,dated?.overrides?.[key]).shares;
        const group = (position,n,title) => {
            const skaters = cells.map((p,i)=>({...p,i})).filter(p=>p.position===position);
            let rows = '';
            for(let j=0;j<skaters.length;j+=n) {
                const pieces=skaters.slice(j,j+n);
                const number = position==='goalie'?'G':1+j/n;
                rows+='<div class="ll-row ll-n'+n+'"><span class="ll-index">'+number+'</span>'+pieces.map(p => {
                    const badge = p.kind==='promotion' ? (p.searchOnly?'Return':'Call-up') : p.kind==='trade' ? 'From '+p.sourceTeam :
                        p.kind==='custom' ? 'Custom' : p.kind==='replacement' ? 'Out · '+p.original.name : position==='goalie' && p.starter ? 'Selected starter' : '';
                    const who = hpEscape(p.name);
                    const attr = hpEscape([key,p.name,hpSlotName[position],hpPersonal(p)+' Glicko',badge,'Edit player'].filter(Boolean).join(', '));
                    return '<button type="button" class="ll-player'+(p.changed?' ll-changed':'')+'" data-club="'+key+'" data-slot="'+p.i+'" aria-label="'+attr+'" aria-haspopup="dialog">'+
                        '<span>'+who+'</span><strong>'+hpPersonal(p)+'</strong><small>'+hpPercent(shares[p.i],1)+' share</small>'+(badge?'<small>'+hpEscape(badge)+'</small>':'')+'</button>';
                }).join('')+'</div>';
            }
            return '<div class="ll-unit"><div class="ll-unit-label">'+title+'</div>'+rows+'</div>';
        };
        return '<article class="ll-team" style="--club:'+hpRosterColours[key]+'"><header><div><span>'+key+'</span> '+hpEscape(team.name)+'</div><strong>'+
            hpSigned(shifts[key] || 0,2)+' season Elo</strong></header>'+group('forward',3,'Forwards')+
            group('defense',2,'Defensemen')+group('goalie',2,'Goaltenders')+'</article>';
    };
    hp('ll-cards').innerHTML = both ? clubs.map(html).join('') : '<p>Choose two different teams to edit their lineups.</p>';
    hp('ll-note').textContent = 'Shares describe expected usage within a position. The pool can include more than 20 players. Pick a goalie to lock a starter. Season Elo estimates each edit against all 31 opponents.';
}

function hpBoardOdds(a,b,p,before) {
    if (!hpLeague().activeModel) return;
    hp('ll-running').innerHTML = [[a,p,before],[b,1-p,1-before]].map(([t,now,base])=>
        '<div><strong>'+t.abbrev+' '+hpPercent(now,2)+'</strong><span>'+hpSigned(100*(now-base),1)+' pp</span></div>').join('');
    hp('ll-running').hidden = hpState.view === 'simulation' || a.name===b.name;
}

function hpBoardMove(ok) {
    if (!ok) {
        hp(hp('ll-dialog').open?'ll-error':'ll-count').textContent=hpState.board.lastError() || 'Pick a different player.';
        return;
    }
    const dlg=hp('ll-dialog');
    if (dlg.open) dlg.close();
    const focus=hpBoardPick;
    hpBoardPick=null;
    hpInvalidate();
    if (focus) hp('ll-cards').querySelector('[data-club="'+focus.code+'"][data-slot="'+focus.i+'"]')?.focus?.({preventScroll:true});
}

// Build the directory lazily, only while the user is searching this scenario.
let hpDirectory, hpInsert, hpFindRows = [];
const hpDirectoryRows = () => hpDirectory ??= hpLineupDirectory(hpState.board,hpLeague().teams);
const hpOnIce = p => p.kind !== 'reserve' && p.kind !== 'out';
function hpResetFinder() {
    hpDirectory = hpInsert = null;
    hpFindRows = [];
    hp('ll-find').value = '';
    hp('ll-find').placeholder = 'Player, team or abbreviation';
    hp('ll-find-label').textContent = 'Find a player';
    hp('ll-count').textContent = '';
    hp('ll-results').hidden = hp('ll-cancel').hidden = true;
    hp('ll-results').innerHTML = '';
}

function hpLineupChoice(p, index, action, detail, side='') {
    const sub = detail || (p.kind === 'out' ? 'Out in this scenario' : p.kind === 'reserve' ? p.source :
        p.kind === 'trade' ? 'From '+p.sourceTeam : 'In lineup');
    return '<button type="button" class="ll-choice" data-pick="'+index+'" data-side="'+side+'">'+
        '<span><strong>'+hpEscape(p.name)+'</strong><small>'+hpEscape([p.code,hpSlotName[p.position],
            hpPersonal(p)+' Glicko',sub].filter(Boolean).join(' · '))+'</small></span>'+
        '<span class="ll-do">'+hpEscape(action)+'</span></button>';
}

function hpFillResults(id,html) {
    const list=hp(id);
    list.innerHTML=html;
    list.hidden=!html;
    list.scrollTop=0;
}

function hpFindPlayers() {
    const query=hp('ll-find').value.trim();
    const note=hp('ll-count');
    const teams=hpSelectedTeams();
    const codes=teams.map(t=>t.abbrev);
    hp('ll-cancel').hidden=!hpInsert;
    if (hpInsert) {
        // Keep empty slots selectable even though the directory hides placeholders.
        const candidates=hpState.board.cells(hpInsert.code).map((p,i)=>({...p,i,code:hpInsert.code,teamName:hpInsert.teamName}))
            .filter(p=>p.position===hpInsert.position);
        hpFindRows=query ? hpSearchLineup(candidates,query) : candidates.sort((a,b)=>
            Number(b.kind==='replacement')-Number(a.kind==='replacement'));
        note.textContent=hpFindRows.length ? hpInsert.code+' · '+hpPersonal(hpInsert)+' Glicko · '+(hpInsert.source||'Out in this scenario') :
            'No matching '+hpSlotName[hpInsert.position].toLowerCase()+' on this team.';
        hpFillResults('ll-results',hpFindRows.map((p,j)=>hpLineupChoice(p,j,
            p.kind==='replacement'?'Fill slot':'Replace',p.kind==='replacement'?'For '+p.original.name:'In lineup')).join(''));
        return;
    }
    hpFindRows=query ? hpSearchLineup(hpDirectoryRows(),query) : [];
    note.textContent=!query?'':!hpFindRows.length?'No player found. Try a last name or team code.':
        hpFindRows.length+' match'+(hpFindRows.length===1?'':'es')+(codes[0]===codes[1]?' · Pick two different teams first.':'');
    if(codes[0]===codes[1]) { hpFillResults('ll-results',''); return; }
    hpFillResults('ll-results',hpFindRows.map((p,j)=>{
        const action=hpOnIce(p)?'Edit':'Put in';
        if(codes.includes(p.code)) return hpLineupChoice(p,j,action);
        return '<div class="ll-away">'+hpLineupChoice(p,j,'Load '+p.code)+'<div hidden class="ll-sides">'+
            hpSides.map((side,k)=>'<button type="button" data-pick="'+j+'" data-side="'+side+'">Replace '+codes[k]+' with '+p.code+'</button>').join('')+'</div></div>';
    }).join(''));
}

function hpFindPick(index,button) {
    const p=hpFindRows[index];
    if(!p) return;
    if(hpInsert) {
        hpBoardPick={code:p.code,i:p.i};
        hpBoardMove(hpState.board.replace(p.code,p.i,hpInsert));
        return;
    }
    if(!hpSelectedTeams().some(team=>team.abbrev===p.code)) {
        const side=button.dataset.side;
        if(!hpSides.includes(side)) {
            const options=button.nextElementSibling;
            options.hidden=!options.hidden;
            button.setAttribute('aria-expanded',String(!options.hidden));
            if(!options.hidden) options.querySelector('button').focus();
            return;
        }
        hpLeaveFixture();
        hp('hp-team-'+side).value=p.teamName;
        hpFillPlayers(side);
        hpInvalidate(true);
    }
    hpResetFinder();
    if(hpOnIce(p)) {
        hp('ll-find').focus();
        hpEditPlayer(p.code,p.i);
    } else {
        hpInsert=p;
        hp('ll-find-label').textContent='Who comes out for '+p.name+'?';
        hp('ll-find').placeholder='Search '+p.code+' '+(p.position==='defense'?'defense':hpSlotName[p.position].toLowerCase()+'s');
        hpFindPlayers();
        hp('ll-find').focus();
    }
}

function hpReplacementList() {
    const {code,i}=hpBoardPick;
    const player=hpState.board.cells(code)[i];
    const term=hp('ll-replace-search').value.trim();
    const options=hpDirectoryRows().filter(p=>p.code===code && p.position===player.position &&
        (!hpOnIce(p) || (p.i!==i && player.kind!=='replacement')));
    hp('ll-suggestions').hidden=!!term;
    // The original occupant already has a dedicated Restore button.
    const matches=term ? hpSearchLineup(options,term) : options.filter(p=>
        (p.kind==='out' && p.i!==i)||(p.kind==='reserve' && p.searchOnly));
    hpBoardPick.options=matches;
    hp('ll-return-title').hidden=!matches.length || !!term;
    hp('ll-replace-note').textContent=!term?'':!matches.length?'No eligible match. Use Trade for another team.':
        matches.some(hpOnIce)?(player.position==='goalie'?'Select the goalie to start.':'Give this player’s share to another teammate. The outgoing player is scratched.'):'Select a player to put in this slot.';
    const choices=matches.map((p,j)=>hpLineupChoice(p,j,hpOnIce(p)?(p.position==='goalie'?'Start goalie':'Take share'):'Put in')).join('');
    hpFillResults('ll-replace-results',term?choices:'');
    hpFillResults('ll-returns',term?'':choices);
}

function hpReplacePick(j) {
    const {code,i,options}=hpBoardPick;
    const p=options[j];
    if(p) hpBoardMove(hpOnIce(p)?(p.position==='goalie'?hpState.board.startGoalie(code,p.i):hpState.board.remove(code,i,p.i)):hpState.board.replace(code,i,p));
}

function hpTradeSearch() {
    const {code,i}=hpBoardPick;
    const pos=hpState.board.cells(code)[i].position;
    const term=hp('ll-trade-search').value.trim();
    hp('ll-trade-controls').hidden=!!term;
    const matches=term ? hpSearchLineup(hpDirectoryRows().filter(p=>p.code!==code && hpOnIce(p) && pos===p.position),term) : [];
    hpBoardPick.trades=matches;
    hp('ll-trade-note').textContent=!term?'':matches.length?'Choose a player to preview the trade.':
        'No eligible match. Use Replace for a teammate. Trades require the same position group.';
    hpFillResults('ll-trade-results',matches.map((p,j)=>hpLineupChoice(p,j,'Preview',p.teamName)).join(''));
}

function hpPreviewPick(j) {
    const p=hpBoardPick.trades[j];
    if(!p) return;
    hp('ll-trade-search').value='';
    hpTradeSearch();
    hp('ll-partner').value=p.code;
    hpTradeList();
    hp('ll-incoming').value=p.i;
    hpTradePreview();
    hp('ll-exchange').focus();
}

// Native result buttons support Tab, Space and Enter. Arrow keys let users
// continue from the search box without moving through the surrounding controls.
function hpBindFinder(inputId,listId,render,pick) {
    const input=hp(inputId), list=hp(listId);
    input.addEventListener('input',render);
    input.addEventListener('keydown',event=>{
        if(event.isComposing) return;
        if(event.key==='Escape' && (input.value || (inputId==='ll-find' && hpInsert))) {
            event.preventDefault();
            if (inputId==='ll-find') hpResetFinder();
            else { input.value=''; render(); }
        } else if((event.key==='ArrowDown'||event.key==='Enter') && !list.hidden) {
            event.preventDefault();
            const first=list.querySelector('[data-pick]');
            if(event.key==='Enter' && !hpInsert && inputId!=='ll-replace-search') first?.click();
            else first?.focus();
        }
    });
    list.addEventListener('click',event=>{
        const b=event.target.closest('[data-pick]');
        if(b) pick(Number(b.dataset.pick),b);
    });
    list.addEventListener('keydown',event=>{
        if(!['ArrowUp','ArrowDown','Escape'].includes(event.key))return;
        event.preventDefault();
        const buttons=[...list.querySelectorAll('[data-pick]')].filter(b=>!b.closest('[hidden]'));
        const j=buttons.indexOf(event.target)+(event.key==='ArrowDown'?1:-1);
        if(event.key==='Escape'||j<0) input.focus();
        else buttons[Math.min(j,buttons.length-1)]?.focus();
    });
}

function hpTradePreview() {
    const {code,i}=hpBoardPick, other=hp('ll-partner').value;
    const from=hpState.board.cells(code)[i];
    const isValid = hp('ll-incoming').value !== '';
    const to=isValid && hpState.board.cells(other)[Number(hp('ll-incoming').value)];
    hp('ll-exchange').disabled=!to;
    hp('ll-preview').textContent=to ? code+' gets '+to.name+' ('+hpPersonal(to)+' Glicko). '+other+' gets '+from.name+' ('+hpPersonal(from)+' Glicko).' : 'No eligible players in this position group.';
}
function hpTradeList() {
    const {code,i}=hpBoardPick;
    const from=hpState.board.cells(code)[i];
    const candidates=hpState.board.cells(hp('ll-partner').value);
    hp('ll-incoming').innerHTML=candidates.map((p,j)=>p.position===from.position && p.kind!=='replacement'
        ? '<option value="'+j+'">'+hpEscape(p.name)+' · '+hpPersonal(p)+' Glicko</option>' : '').join('');
    hpTradePreview();
}
function hpBoardTab(mode) {
    for (const pane of ['call','trade','custom']) hp('ll-'+pane).hidden=mode!==pane;
    hp('ll-dialog').querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===mode)));
    hp('ll-error').textContent='';
}
function hpEditPlayer(code,i) {
    const model=hpState.board;
    const p=model.cells(code)[i];
    const suggestions=model.suggestions(code,i);
    hpBoardPick={code,i,suggestions};
    hp('ll-slot').textContent=code+' · '+hpSlotName[p.position]+(p.position==='goalie'?(p.starter?' · Selected starter':' · Projected'):'');
    hp('ll-title').textContent=p.name;
    hp('ll-stats').textContent=hpPersonal(p)+(p.kind==='replacement'?'':' Glicko · Deviation '+hpFormat(p.deviation??85,1))+(p.changed?' · Original slot held by '+p.original.name:'');
    hp('ll-out').disabled=p.kind==='replacement';
    hp('ll-exchange').hidden=p.kind==='replacement';
    hp('ll-restore').hidden=!p.changed || hpLeague().teams.some(t=>model.cells(t.abbrev).some(q=>q.name===p.original.name));
    hp('ll-restore').textContent='Restore '+p.original.name;
    hp('ll-start').hidden=p.position!=='goalie'||p.kind==='replacement';
    hp('ll-start').textContent=p.starter?'Use projected goalies':'Start this goalie';
    hp('ll-out-note').textContent=p.kind==='replacement'?'This slot is open. Pick a teammate below.':'Take this player out to redistribute their share, or choose a replacement.';
    hp('ll-replace-label').textContent='Search '+code+' · '+hpSlotName[p.position];
    hp('ll-replace-search').value=hp('ll-trade-search').value='';
    hpReplacementList();
    hpTradeSearch();
    hp('ll-reserves').innerHTML=suggestions.map((q,j)=>'<button type="button" data-reserve="'+j+'"><span>'+
        (j===0?'Suggested · ':'')+hpEscape(q.name)+' · '+hpPersonal(q)+' Glicko</span><small>'+hpEscape([q.source,q.note].filter(Boolean).join(' · '))+'</small></button>').join('') ||
        '<p>Search the projected pool, add a custom player or take this player out.</p>';
    const clubs=hpSelectedTeams();
    const other=clubs.find(t=>t.abbrev!==code);
    hp('ll-partner').innerHTML=hpLeague().teams.filter(t=>t.abbrev!==code).sort((a,b)=>a.name.localeCompare(b.name))
        .map(t=>'<option value="'+t.abbrev+'"'+(t.abbrev===other?.abbrev?' selected':'')+'>'+hpEscape(t.name)+'</option>').join('');
    hp('ll-name').value=''; hp('ll-rating').value=0;
    hp('ll-dialog').querySelector('[data-mode="trade"]').disabled=p.kind==='replacement';
    hpTradeList(); hpBoardTab('call');
    hp('ll-dialog').showModal();
    hp('ll-dialog').scrollTop=0;
}

function hpBindBoard() {
    hpBindFinder('ll-find','ll-results',hpFindPlayers,hpFindPick);
    hpBindFinder('ll-replace-search','ll-replace-results',hpReplacementList,hpReplacePick);
    hpBindFinder('ll-trade-search','ll-trade-results',hpTradeSearch,hpPreviewPick);
    hp('ll-returns').addEventListener('click',event=>{
        const b=event.target.closest('[data-pick]');
        if(b)hpReplacePick(Number(b.dataset.pick));
    });
    hp('ll-cancel').addEventListener('click',()=>{hpResetFinder();hp('ll-find').focus();});
    hp('ll-cards').addEventListener('click',e=>{
        const b=e.target.closest('[data-slot]');
        if (b) hpEditPlayer(b.dataset.club,Number(b.dataset.slot));
    });
    hp('ll-undo').addEventListener('click',()=>{
        hpBoardPick=null;
        if(hpState.board?.undo()) hpInvalidate();
    });
    hp('ll-close').addEventListener('click',()=>hp('ll-dialog').close());
    hp('ll-dialog').addEventListener('click',e=>{
        const button=e.target.closest('[data-mode]');
        if(button)hpBoardTab(button.dataset.mode);
    });
    hp('ll-restore').addEventListener('click',()=>{
        const {code,i}=hpBoardPick;
        const cell=hpState.board.cells(code)[i];
        hpBoardMove(hpState.board.replace(code,i,cell.original));
    });
    hp('ll-out').addEventListener('click',()=>hpBoardMove(hpState.board.remove(hpBoardPick.code,hpBoardPick.i)));
    hp('ll-start').addEventListener('click',()=>hpBoardMove(hpState.board.startGoalie(hpBoardPick.code,hpBoardPick.i)));
    hp('ll-reserves').addEventListener('click',e=>{
        const b=e.target.closest('[data-reserve]');
        const {code,i,suggestions}=hpBoardPick;
        if(b)hpBoardMove(hpState.board.replace(code,i,suggestions[Number(b.dataset.reserve)]));
    });
    hp('ll-partner').addEventListener('change',hpTradeList);
    hp('ll-incoming').addEventListener('change',hpTradePreview);
    hp('ll-exchange').addEventListener('click',()=>{
        const {code,i}=hpBoardPick;
        if(hp('ll-incoming').value!=='')hpBoardMove(hpState.board.trade(code,i,hp('ll-partner').value,Number(hp('ll-incoming').value)));
    });
    hp('ll-add').addEventListener('click',()=>{
        const {code,i}=hpBoardPick, name=hp('ll-name').value.trim();
        const rating=Number(hp('ll-rating').value);
        if (!name || !hp('ll-rating').value || !hp('ll-rating').checkValidity()) {
            hp('ll-error').textContent='Enter a name and a centered Glicko rating from -500 to 500.';
            return;
        }
        hpBoardMove(hpState.board.replace(code,i,{name,rating,position:hpState.board.cells(code)[i].position,kind:'custom'}));
    });
}
