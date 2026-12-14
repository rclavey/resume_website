'use strict';

// The editor lives in both the one-game and rest-of-season panels. It never
// mutates a published roster, pregame rating, or a previous game's lineup.
let hpBoardPick;
const hpSlotName = {forward:'Forward', defense:'Defense', goalie:'Goalie'};
const hpPersonal = p => p.rating == null ? '1,000*' : hpFormat(p.rating, 1);
const hpRosterColours = {
    ANA:'#EF7127',BOS:'#EEB12E',BUF:'#1558A3',CAR:'#CE2638',CBJ:'#183969',CGY:'#EB3935',CHI:'#D42D35',
    COL:'#972D55',DAL:'#007F58',DET:'#D0293C',EDM:'#FC6720',FLA:'#C62248',LAK:'#718193',MIN:'#0D684C',
    MTL:'#C12342',NJD:'#CE233A',NSH:'#EDB831',NYI:'#F3762C',NYR:'#2654AA',OTT:'#A8263A',PHI:'#EB592E',
    PIT:'#EAB635',SEA:'#26A6B9',SJS:'#008787',STL:'#3868CC',TBL:'#1D47A3',TOR:'#1552AA',UTA:'#6BB2D6',
    VAN:'#1F649D',VGK:'#BA9C64',WPG:'#376996',WSH:'#CC2840'
};

function hpEditedShifts() {
    const values = {...(hpState.board?.shifts() || {})};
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
    if (!hpLeague().activeModel || !model) return;
    const clubs = hpSelectedTeams();
    const shifts = hpShifts();
    const both = clubs[0].abbrev !== clubs[1].abbrev;
    hp('ll-undo').disabled = !model.canUndo();
    const edited = Object.keys(shifts);
    const changes = edited.map(code => {
        const changed = model.cells(code).filter(cell=>cell.changed);
        const detail = changed.map(p=>hpEscape(p.original.name)+' → '+hpEscape(p.name)).join(' · ');
        const total = hpEditedShifts()[code];
        const limited = shifts[code] !== total ? ' (limited from '+hpSigned(total,2)+')' : '';
        return '<div><strong>'+code+' '+hpSigned(shifts[code],2)+' Elo'+limited+'</strong> '+(detail || 'Manual adjustment')+'</div>';
    });
    hp('ll-summary').innerHTML = changes.join('') || 'Original projected lines · Each number is the player’s Elo.';
    const html = team => {
        const key = team.abbrev;
        const cells = model.cells(key);
        const group = (position,n,title) => {
            const skaters = cells.map((p,i)=>({...p,i})).filter(p=>p.position===position);
            let rows = '';
            for(let j=0;j<skaters.length;j+=n) {
                const pieces=skaters.slice(j,j+n);
                const number = position==='goalie'?'G':1+j/n;
                rows+='<div class="ll-row ll-n'+n+'"><span class="ll-index">'+number+'</span>'+pieces.map(p => {
                    const badge = p.kind==='promotion' ? 'Call-up' : p.kind==='trade' ? 'From '+p.sourceTeam :
                        p.kind==='custom' ? 'Custom' : p.kind==='replacement' ? 'Out' : position==='goalie' ? (p.starter?'Starter':'Backup') : '';
                    const who = hpEscape(p.name);
                    const attr = hpEscape([key,p.name,hpSlotName[position],hpPersonal(p)+' Elo',badge,'Edit player'].filter(Boolean).join(', '));
                    return '<button type="button" class="ll-player'+(p.changed?' ll-changed':'')+'" data-club="'+key+'" data-slot="'+p.i+'" aria-label="'+attr+'" aria-haspopup="dialog">'+
                        '<span>'+who+'</span><strong>'+hpPersonal(p)+'</strong>'+(badge?'<small>'+hpEscape(badge)+'</small>':'')+'</button>';
                }).join('')+'</div>';
            }
            return '<div class="ll-unit"><div class="ll-unit-label">'+title+'</div>'+rows+'</div>';
        };
        return '<article class="ll-team" style="--club:'+hpRosterColours[key]+'"><header><div><span>'+key+'</span> '+hpEscape(team.name)+'</div><strong>'+
            hpSigned(shifts[key] || 0,2)+' Elo</strong></header>'+group('forward',3,'Forwards')+
            group('defense',2,'Defense pairs')+group('goalie',2,'Goaltenders')+'</article>';
    };
    hp('ll-cards').innerHTML = both ? clubs.map(html).join('') : '<p>Choose two different teams to edit their lineups.</p>';
    hp('ll-note').textContent = 'The first goalie starts in this scenario. An asterisk marks an unrated player valued at 1,000. '+
        (hpState.reserves?.method || 'Reserve suggestions are unavailable. You can still enter a replacement by name.');
}

function hpBoardOdds(a,b,p,before) {
    if (!hpLeague().activeModel) return;
    hp('ll-running').innerHTML = [[a,p,before],[b,1-p,1-before]].map(([t,now,base])=>
        '<div><strong>'+t.abbrev+' '+hpPercent(now)+'</strong><span>'+hpSigned(100*(now-base),1)+' pp</span></div>').join('');
    hp('ll-running').hidden = hpState.view === 'simulation' || a.name===b.name;
}

function hpBoardMove(ok) {
    if (!ok) {
        hp('ll-error').textContent=hpState.board.lastError() || 'Pick a different player.';
        return;
    }
    const dlg=hp('ll-dialog');
    if (dlg.open) dlg.close();
    const focus=hpBoardPick;
    hpBoardPick=null;
    hpInvalidate();
    if (focus) hp('ll-cards').querySelector('[data-club="'+focus.code+'"][data-slot="'+focus.i+'"]')?.focus?.({preventScroll:true});
}

function hpTradePreview() {
    const {code,i}=hpBoardPick, other=hp('ll-partner').value;
    const from=hpState.board.cells(code)[i];
    const isValid = hp('ll-incoming').value !== '';
    const to=isValid && hpState.board.cells(other)[Number(hp('ll-incoming').value)];
    hp('ll-exchange').disabled=!to;
    hp('ll-preview').textContent=to ? code+' gets '+to.name+' ('+hpPersonal(to)+' Elo). '+other+' gets '+from.name+' ('+hpPersonal(from)+' Elo).' : 'No eligible players in this position group.';
}
function hpTradeList() {
    const {code,i}=hpBoardPick;
    const from=hpState.board.cells(code)[i];
    const candidates=hpState.board.cells(hp('ll-partner').value);
    hp('ll-incoming').innerHTML=candidates.map((p,j)=>p.position===from.position && p.kind!=='replacement'
        ? '<option value="'+j+'">'+hpEscape(p.name)+' · '+hpPersonal(p)+' Elo</option>' : '').join('');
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
    hp('ll-slot').textContent=code+' · '+hpSlotName[p.position]+(p.position==='goalie'?(p.starter?' · Starter':' · Backup'):'');
    hp('ll-title').textContent=p.name;
    hp('ll-stats').textContent=hpPersonal(p)+' Elo'+(p.changed?' · Original slot held by '+p.original.name:'');
    hp('ll-out').disabled=p.kind==='replacement';
    hp('ll-exchange').hidden=p.kind==='replacement';
    hp('ll-restore').hidden=!p.changed || hpLeague().teams.some(t=>model.cells(t.abbrev).some(q=>q.name===p.original.name));
    hp('ll-restore').textContent='Restore '+p.original.name;
    hp('ll-start').hidden=p.position!=='goalie'||p.starter||p.kind==='replacement';
    hp('ll-out-note').textContent=p.kind==='replacement'?'This slot is open. Bring in a player below.':'Taking a player out fills the slot at 1,000 Elo. You can choose a specific replacement below instead.';
    hp('ll-reserves').innerHTML=suggestions.map((q,j)=>'<button type="button" data-reserve="'+j+'"><span>'+
        (j===0?'Suggested · ':'')+hpEscape(q.name)+' · '+hpPersonal(q)+' Elo</span><small>'+hpEscape([q.source,q.note].filter(Boolean).join(' · '))+'</small></button>').join('') ||
        '<p>No verified candidates in this position. Use a custom player, or take the player out at the replacement estimate.</p>';
    const clubs=hpSelectedTeams();
    const other=clubs.find(t=>t.abbrev!==code);
    hp('ll-partner').innerHTML=hpLeague().teams.filter(t=>t.abbrev!==code).sort((a,b)=>a.name.localeCompare(b.name))
        .map(t=>'<option value="'+t.abbrev+'"'+(t.abbrev===other?.abbrev?' selected':'')+'>'+hpEscape(t.name)+'</option>').join('');
    hp('ll-name').value=''; hp('ll-rating').value=1000;
    hp('ll-dialog').querySelector('[data-mode="trade"]').disabled=p.kind==='replacement';
    hpTradeList(); hpBoardTab('call');
    hp('ll-dialog').showModal();
    hp('ll-dialog').scrollTop=0;
}

function hpBindBoard() {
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
            hp('ll-error').textContent='Enter a player name and a rating from 0 to 3,500.';
            return;
        }
        hpBoardMove(hpState.board.replace(code,i,{name,rating,position:hpState.board.cells(code)[i].position,kind:'custom'}));
    });
}
