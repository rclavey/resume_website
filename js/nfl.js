(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const teams = {
        ARI:'Arizona Cardinals',ATL:'Atlanta Falcons',BAL:'Baltimore Ravens',BUF:'Buffalo Bills',
        CAR:'Carolina Panthers',CHI:'Chicago Bears',CIN:'Cincinnati Bengals',CLE:'Cleveland Browns',
        DAL:'Dallas Cowboys',DEN:'Denver Broncos',DET:'Detroit Lions',GB:'Green Bay Packers',
        HOU:'Houston Texans',IND:'Indianapolis Colts',JAX:'Jacksonville Jaguars',KC:'Kansas City Chiefs',
        LA:'Los Angeles Rams',LAC:'Los Angeles Chargers',LV:'Las Vegas Raiders',MIA:'Miami Dolphins',
        MIN:'Minnesota Vikings',NE:'New England Patriots',NO:'New Orleans Saints',NYG:'New York Giants',
        NYJ:'New York Jets',PHI:'Philadelphia Eagles',PIT:'Pittsburgh Steelers',SEA:'Seattle Seahawks',
        SF:'San Francisco 49ers',TB:'Tampa Bay Buccaneers',TEN:'Tennessee Titans',WAS:'Washington Commanders'
    };
    const models = ['CV40','CV23'];
    const pct = (p,k=1) => (100*p).toFixed(k)+'%';
    const pick = (g,m) => g[m]>=0.5 ? g.home : g.away;
    const conf = p => Math.max(p,1-p);
    const labels = ['Ground','Underneath','Vertical','Scramble','Run stops','Short stops','Deep stops','QB contact'];
    const stamp = g => {
        const [h,min] = g.time.split(':');
        return (g.day.endsWith('27')?'Sun':'Mon')+' '+(Number(h)%12 || 12)+':'+min;
    };
    let data, game, page = 0;
    const size = 12;
    function route() {
        const name = ['history','model'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'picks';
        for(const link of document.querySelectorAll('.nfl-tabs a')) {
            const id = link.hash.slice(1);
            $(id).hidden = id!==name;
            if(id===name) link.setAttribute('aria-current','page');
            else link.removeAttribute('aria-current');
        }
        window.scrollTo({top:0,behavior:'instant'});
    }
    function slate() {
        const rows = [...data.games];
        if ($('sort').value==='confidence') rows.sort((a,b)=>conf(b.CV40)-conf(a.CV40));
        $('games').replaceChildren();
        for (const g of rows) {
            const button = document.createElement('button');
            button.dataset.game = g.id;
            button.setAttribute('aria-pressed',String(g===game));
            button.setAttribute('aria-label',`${teams[g.away]} at ${teams[g.home]}, ${stamp(g)} PM, ${pick(g,'CV40')} ${pct(conf(g.CV40))}`);
            button.innerHTML = `<span>${stamp(g)}</span><b>${g.away} <small>@</small> ${g.home}</b><strong>${pick(g,'CV40')} ${pct(conf(g.CV40))}</strong>`;
            button.onclick = () => {
                select(g);
                if (matchMedia('(max-width: 850px)').matches) {
                    $('fixture').focus({preventScroll:true});
                    $('match').scrollIntoView({behavior:'instant',block:'start'});
                }
            };
            $('games').append(button);
        }
    }
    function select(g) {
        game = g;
        $('fixture').value = g.id;
        for (const b of $('games').children) b.setAttribute('aria-pressed',String(b.dataset.game===g.id));
        const [club,pos,name] = g.out;
        $('matchup').textContent = teams[g.away]+' at '+teams[g.home];
        $('scenario').innerHTML = `<label><input type="checkbox" id="out"> Remove ${name} (${club}, ${pos})</label><small>Hypothetical absence only. The saved picks stay fixed.</small>`;
        $('out').onchange = breakdown;
        breakdown();
        const leading = (s,i) => {
            const a = s.slice(i,i+4), val = Math.max(...a);
            return `<b>${labels[i+a.indexOf(val)]}</b> ${pct(val,0)}`;
        };
        $('profiles').innerHTML = `<h3>Leading styles</h3>
            <div class="styleRow"><span>Team</span><span>Offense</span><span>Defense</span></div>`+
            [g.away,g.home].map((t,i)=>`<div class="styleRow"><b>${t}</b><span>${leading(g.styles[i],0)}</span><span>${leading(g.styles[i],4)}</span></div>`).join('')+
            '<small>Each weight shows how closely a team fits a style. A 60% ground weight does not mean the team runs on 60% of plays.</small>';
    }
    function breakdown() {
        const edited = $('out').checked;
        const g = game;
        $('detail').innerHTML = models.map(m=>{
            const p = g[m+(edited?'Out':'')], w = p>=0.5?g.home:g.away;
            const delta = 100*(p-g[m])*(g.out[0]===g.home?1:-1);
            return `<div class="modelBox">
                <div class="row"><b>${m} · ${m==='CV40'?'Featured':'Comparison'}</b><strong>${w} ${pct(conf(p))}</strong></div>
                <div class="bar"><i style="width:${100*(1-p)}%"></i></div>
                <div class="row split"><span>${g.away} ${pct(1-p,2)}</span><span>${g.home} ${pct(p,2)}</span></div>
                ${edited?`<small>${g.out[0]} win chance ${delta>=0?'+':''}${delta.toFixed(2)} percentage points</small>`:''}
            </div>`;
        }).join('');
    }
    function history() {
        const s = $('season').value, t = $('team').value;
        const rows = data.history.filter(g=>(!s || String(g.season)===s) && (!t || [g.away,g.home].includes(t)) &&
            (!$('disagree').checked || pick(g,'CV40')!==pick(g,'CV23')));
        const graded = rows.filter(g=>g.margin!==0);
        const n = graded.length;
        $('summary').innerHTML = n ? models.map(m=>{
            const c = graded.filter(g=>(g[m]>=0.5)===(g.margin>0)).length;
            const b = graded.reduce((v,g)=>v+(g[m]-Number(g.margin>0))**2,0)/n;
            return `<div><b>${m}</b> <strong>${pct(c/n,2)}</strong><span>${c} / ${n} correct</span><span>${b.toFixed(5)} Brier</span></div>`;
        }).join('') : '<p>No decisive games match these filters.</p>';
        const parts = rows.slice(page*size,(page+1)*size);
        $('records').innerHTML = parts.length ? '<div class="gameRow captions"><span>Game</span><span>CV40</span><span>CV23</span><span>Winner</span></div>'+
            parts.map(g=>{
                const win = !g.margin?'Tie':g.margin>0?g.home:g.away;
                return `<div class="gameRow"><span><b>${g.away} @ ${g.home}</b><small>${g.date}</small></span>`+
                    models.map(m=>`<span class="${win===pick(g,m)?'right':''}">${pick(g,m)} <small>${pct(conf(g[m]))}</small></span>`).join('')+
                    `<span>${win}<small>${g.margin?'by '+Math.abs(g.margin):'Unscored'}</small></span></div>`;
            }).join('') : '';
        $('number').textContent = rows.length?`${page*size+1}–${page*size+parts.length} of ${rows.length}`:'0 games';
        $('prev').disabled = !page;
        $('next').disabled = (page+1)*size>=rows.length;
    }
    async function start() {
        const resp = await fetch('data/nfl-20261226.json');
        if(!resp.ok) throw new Error(resp.status);
        data = await resp.json();
        const small = matchMedia('(max-width: 850px)');
        const updateOptions = () => {
            const fixture = $('fixture');
            fixture.replaceChildren();
            data.games.forEach(g=>fixture.add(new Option(small.matches ?
                g.away+' @ '+g.home+' · '+stamp(g)+' p.m.' : teams[g.away]+' at '+teams[g.home],g.id)));
            if(game) fixture.value=game.id;
        };
        small.addEventListener('change', updateOptions);
        updateOptions();
        Object.entries(teams).sort((a,b)=>a[1].localeCompare(b[1])).forEach(([id,name])=>$('team').add(new Option(name,id)));
        $('fixture').onchange = e=>select(data.games.find(g=>g.id===e.target.value));
        $('sort').onchange = slate;
        for(const id of ['season','team','disagree']) $(id).onchange=()=>{page=0;history();};
        for(const id of ['prev','next']) $(id).onclick=()=>{
            page+=id==='next'?1:-1;
            history();
            $('summary').scrollIntoView({block:'start',behavior:'instant'});
        };
        slate();
        select(data.games[0]);
        history();
        $('loading').hidden = true;
        window.addEventListener('hashchange',route);
        route();
    }
    start().catch(err=>{
        $('loading').hidden = false;
        $('loading').textContent='The forecast archive could not load. Refresh the page or download the CSV below.';
        console.error(err);
    });
})();
