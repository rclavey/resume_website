'use strict';
(() => {
    const $ = id => document.getElementById(id);
    const task = $('main-content').dataset.league;
    const march = task === 'march', nba = task === 'nba';
    const legacy = ['overview','teams','matchup','bracket','simulation','players','model'];
    if (march && legacy.includes(location.hash.slice(1))) {
        location.replace('march_madness_2026.html' + location.hash);
        return;
    }
    const names = { ATL:'Atlanta Hawks', BOS:'Boston Celtics', BKN:'Brooklyn Nets', CHA:'Charlotte Hornets',
        CHI:'Chicago Bulls', CLE:'Cleveland Cavaliers', DAL:'Dallas Mavericks', DEN:'Denver Nuggets',
        DET:'Detroit Pistons', GSW:'Golden State Warriors', HOU:'Houston Rockets', IND:'Indiana Pacers',
        LAC:'LA Clippers', LAL:'Los Angeles Lakers', MEM:'Memphis Grizzlies', MIA:'Miami Heat',
        MIL:'Milwaukee Bucks', MIN:'Minnesota Timberwolves', NOP:'New Orleans Pelicans', NYK:'New York Knicks',
        OKC:'Oklahoma City Thunder', ORL:'Orlando Magic', PHI:'Philadelphia 76ers', PHX:'Phoenix Suns',
        POR:'Portland Trail Blazers', SAC:'Sacramento Kings', SAS:'San Antonio Spurs', TOR:'Toronto Raptors',
        UTA:'Utah Jazz', WAS:'Washington Wizards' };
    const esc = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
    const full = team => nba ? names[team] || team : team;
    const title = team => esc(full(team));
    const pct = p => (100*p).toFixed(1)+'%';
    const number = n => n.toLocaleString('en-US');
    const shortDay = iso => new Date(iso+'T12:00Z').toLocaleDateString('en-US',{timeZone:'UTC',weekday:'short',month:'short',day:'numeric'});
    const date = iso => new Date(iso+'T12:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric',year:'numeric'});
    const time = iso => new Date(iso).toLocaleTimeString('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit'});
    const htmlTable = (columns,entries) => '<div class="scroll" tabindex="0"><table><thead><tr>'+columns.map(c=>'<th scope="col">'+c+'</th>').join('')+'</tr></thead><tbody>'+entries.map(r=>'<tr>'+r.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
    const source = nba ? 'nba' : 'd1';
    const modelName = nba ? 'Projected margin' : 'Adjusted efficiency';
    const options = (el,items) => el.replaceChildren(...items.map(([v,t])=>new Option(t,v)));
    const state = {};
    const get = async key => {
        const r=await fetch('data/basketball/'+key+'.json?v=20261226',{cache:'no-cache'});
        if (!r.ok) throw new Error(key+' '+r.status);
        return r.json();
    };
    const tabs = [...document.querySelectorAll('[data-tab]')];
    function show(key,scroll=false) {
        if (!tabs.some(tab => tab.dataset.tab===key)) key='season';
        tabs.forEach(tab=>{
            const active=tab.dataset.tab===key;
            tab.setAttribute('aria-selected',String(active));
            $(tab.dataset.tab+'-panel').hidden=!active;
        });
        if (scroll) document.querySelector('.basket-tabs').scrollIntoView({block:'start',behavior:'instant'});
    }
    tabs.forEach(tab=>tab.addEventListener('click',()=>{
        history.replaceState(null,'','#'+tab.dataset.tab);
        show(tab.dataset.tab,true);
    }));
    window.addEventListener('hashchange',()=>show(location.hash.slice(1),true));
    show(location.hash.slice(1));
    function pairOdds(a,b) {
        const n=state.teams.length;
        const u=state.index.get(a),v=state.index.get(b);
        const i=Math.min(u,v),j=Math.max(u,v);
        const at=i*(2*n-i-1)/2+j-i-1;
        return ['model','elo','glicko'].map(key=>{
            const p=state.matrix[key][at]/1e6;
            return u===i ? p : 1-p;
        });
    }
    function ratingBoard(feed, matrix) {
        const teams=feed.teams;
        if (teams.join('|')!==matrix.teams.join('|') || matrix.model.length!==teams.length*(teams.length-1)/2) throw new Error('Different rating editions');
        Object.assign(state,{teams,feed,matrix,index:new Map(teams.map((t,i)=>[t,i]))});
        const records=new Map(teams.map(t=>[t,[0,0,0,0]]));
        for (const game of feed.games.filter(g=>g.final)) {
            for (const [team,pts,against] of [[game.a,game.aPts,game.bPts],[game.b,game.bPts,game.aPts]]) {
                const r=records.get(team);
                r[pts>against ? 0:1]++;
                r[2]+=pts;
                r[3]+=against;
            }
        }
        state.rows=teams.map((name,i)=>{
            const [wins,loss,points,allowed]=records.get(name);
            let avg=0;
            for (const other of teams) if(other!==name) avg+=pairOdds(name,other)[0];
            return {name,wins,loss,points,allowed,played:wins+loss,avg:avg/(teams.length-1),
                elo:feed.ratings.elo[i],glicko:feed.ratings.glicko[i]};
        }).sort((a,b)=>b.avg-a.avg);
        state.lookup=new Map(state.rows.map(r=>[r.name,r]));
        state.teamOptions=teams.map(t=>[t,full(t)]).sort((a,b)=>a[1].localeCompare(b[1]));
    }
    function matchupHtml(a,b,probs,labels) {
        return '<div class="duel"><div><strong>'+title(a)+'</strong><b>'+pct(probs[0])+'</b></div><span>vs</span><div><strong>'+title(b)+'</strong><b>'+pct(1-probs[0])+'</b></div></div>'+
            probs.map((p,i)=>'<div class="model-bar"><div class="bar-text"><span>'+pct(p)+'</span><strong>'+labels[i]+'</strong><span>'+pct(1-p)+'</span></div><div class="split"><i style="width:'+pct(p)+'"></i></div></div>').join('');
    }
    function drawMatch() {
        const a=$('home-team').value,b=$('away-team').value;
        if(a===b){ $('match-detail').textContent='Choose two different teams to compare.'; return; }
        const record=t=>{const r=state.lookup.get(t);return title(t)+' '+r.wins+'–'+r.loss;};
        $('match-detail').innerHTML=matchupHtml(a,b,pairOdds(a,b),[modelName,'Team Elo','Team Glicko'])+
          '<p class="sub center">'+record(a)+' &nbsp; · &nbsp; '+record(b)+'</p>';
    }
    function comparison() {
        $('compare-panel').innerHTML='<div class="card"><div class="eyebrow">Neutral court · Equal rest</div><h2>Compare any two teams</h2><p>Based on results through '+date(state.feed.through)+'. '+(nba?'The margin model uses earlier results, scoring efficiency and projected playing time.':'This uses the March Madness efficiency model for a neutral matchup. Scheduled Division I games use the basketball stack and the listed venue.')+'</p>'+
            '<div class="selectors"><label>First team<select id="home-team"></select></label><button id="swap" aria-label="Swap teams">⇄</button><label>Second team<select id="away-team"></select></label></div><div id="match-detail" aria-live="polite"></div></div>';
        ['home-team','away-team'].forEach((id,i)=>{
            options($(id),state.teamOptions);
            $(id).value=state.rows[i].name;
            $(id).onchange=drawMatch;
        });
        $('swap').onclick=()=>{
            const a=$('home-team'),b=$('away-team');
            [a.value,b.value]=[b.value,a.value];
            drawMatch();
        };
        drawMatch();
    }
    function teamRows(rows) {
        return htmlTable(['Team','W–L','Avg. margin','Elo','Glicko','Neutral win rate'],rows.map((r,i)=>{
            const diff=(r.points-r.allowed)/(r.played||1);
            return ['<span class="rank">'+(i+1)+'</span>'+title(r.name),r.wins+'–'+r.loss,
                (diff>0?'+':'')+diff.toFixed(1),Math.round(r.elo),Math.round(r.glicko),'<b>'+pct(r.avg)+'</b>'];
        }));
    }
    function teams() {
        $('teams-panel').innerHTML='<div class="card"><div class="head"><h2>Team ratings</h2><label>Sort teams by<select id="team-sort"><option value="avg">Neutral win rate</option><option value="record">Win percentage</option><option value="elo">Elo</option><option value="glicko">Glicko</option><option value="margin">Average margin</option></select></label></div><p>Neutral win rate is the average chance of beating each other team once on a neutral court using '+(nba?'projected margin':'the March efficiency model')+'. Elo and Glicko are centered on 1,500.</p><p class="sub">'+(nba?'Regular season only. The NBA Cup final is excluded.':'Records count games against Division I opponents only. Scores are shown as played.')+' Results through '+date(state.feed.through)+'.</p><div id="rating-rows"></div></div>';
        function sort(){
            const mode=$('team-sort').value;
            const val=r=>mode==='record'?r.wins/(r.played||1):mode==='margin'?(r.points-r.allowed)/(r.played||1):r[mode];
            $('rating-rows').innerHTML=teamRows([...state.rows].sort((a,b)=>val(b)-val(a)));
        }
        $('team-sort').onchange=sort;
        sort();
    }
    function schedule(){
        const feed=state.feed;
        const upcoming=feed.games.filter(g=>g.p!=null);
        const finals=feed.games.filter(g=>g.final);
        const pending=feed.games.filter(g=>!g.final && g.p==null);
        const label=nba?'Projected margin':'Basketball stack';
        $('season-panel').innerHTML='<div class="card"><div class="head"><div><div class="eyebrow">'+label+' · '+date(feed.projectionDate)+'</div><h2>Games and scores</h2></div><div class="switch"><button id="upcoming" aria-pressed="true">Upcoming</button><button id="finals" aria-pressed="false">Results</button></div></div>'+
            '<p id="fixture-explanation"></p><div class="controls"><label>Team<select id="fixture-team"></select></label><label>Date · Eastern<select id="fixture-day"></select></label></div>'+
            '<div class="head"><span id="fixture-count" class="sub" role="status"></span><div class="row"><button id="back">Previous</button><button id="forward">Next</button></div></div><div id="fixtures"></div>'+
            '<p class="sub">'+number(finals.length)+' finals through '+date(feed.through)+' · '+number(upcoming.length)+' scheduled through '+date(upcoming.map(g=>g.date).sort().pop())+'. '+(nba?'The standalone NBA Cup final is excluded.':'Only games between two Division I teams are included.')+'</p>'+
            (pending.length?'<p class="note">'+pending.map(g=>title(g.b)+' at '+title(g.a)).join(', ')+' had no final score at the time of this update.</p>':'')+
            '</div><details><summary>How the estimates work</summary><p>'+(nba?'The projected margin model uses opponent strength, scoring, rest and projected rotations. It converts the expected point difference to a win probability.':'The basketball stack combines ten forecasts using team form, opponent strength, box scores and projected playing time. The weights come from earlier seasons.')+' The same model rules were selected before replaying the five completed seasons. No result from the current season is counted as an advance prediction here.</p><p>The slate uses one snapshot with the listed venues. The estimates do not anticipate intervening games or lineup changes. A missing player report leaves the prior rotation in place. '+(nba?'Player reports cover all 457 games. Denver at Golden State uses whole-minute player reports.':'Three team reports were unavailable across the season.')+'</p></details>';
        options($('fixture-team'),[['','All teams'],...state.teamOptions]);
        let past=false,page=0;
        function draw(){
            const team=$('fixture-team').value,day=$('fixture-day').value;
            const selected=(past?finals:upcoming).filter(g=>(!team||[g.a,g.b].includes(team))&&(!day||g.date===day)).sort((a,b)=>(past?-1:1)*a.start.localeCompare(b.start));
            const max=12;
            $('back').disabled=!page;
            $('forward').disabled=(page+1)*max>=selected.length;
            $('fixture-count').textContent=selected.length?(page*max+1)+' to '+Math.min(selected.length,(page+1)*max)+' of '+number(selected.length)+' games':'No games for this selection';
            $('fixtures').innerHTML=selected.slice(page*max,(page+1)*max).map(g=>{
                const side=(t,pts,prob,win)=>'<div class="side'+(win?' favored':'')+'"><span>'+title(t)+'</span><b>'+(past?pts:pct(prob))+'</b></div>';
                const p=g.p/1e6;
                return '<article class="fixture"><div class="game-time"><strong>'+shortDay(g.date)+'</strong><span>'+(past?'Final':time(g.start)+' ET')+(g.site===0?' · Neutral':'')+'</span></div><div class="opponents">'+
                    side(g.b,g.bPts,1-p,past?g.bPts>g.aPts:p<.5)+side(g.a,g.aPts,p,past?g.aPts>g.bPts:p>=.5)+'</div>'+
                    (past?'':'<div class="chance" aria-hidden="true"><i style="width:'+pct(Math.max(p,1-p))+'"></i></div>')+'</article>';
            }).join('');
        }
        function chooseDays(){
            const team=$('fixture-team').value;
            const days=[...new Set((past?finals:upcoming).filter(g=>!team||[g.a,g.b].includes(team)).map(g=>g.date))].sort();
            if (past) days.reverse();
            options($('fixture-day'),[['','All dates'],...days.map(d=>[d,shortDay(d)])]);
            page=0; draw();
        }
        function mode(isPast){
            past=isPast;
            $('upcoming').setAttribute('aria-pressed',String(!past));
            $('finals').setAttribute('aria-pressed',String(past));
            $('fixture-explanation').textContent=(past?'Final scores as played. ':'Win chances use the same Dec 26 snapshot for every game. ')+ 'The home team is listed second unless the site is neutral.'+
                (nba&&!past?' Player reports run through '+date(feed.rotationThrough)+'.':'');
            chooseDays();
        }
        $('fixture-team').onchange=chooseDays;
        $('fixture-day').onchange=()=>{ page=0; draw(); };
        $('back').onclick=()=>{page--;draw();};
        $('forward').onclick=()=>{page++;draw();};
        $('upcoming').onclick=()=>mode(false);
        $('finals').onclick=()=>mode(true);
        mode(false);
    }
    function preview() {
        const official='https://www.ncaa.com/news/basketball-men/article/2026-05-07/2027-march-madness-mens-ncaa-tournament-schedule-dates';
        const fixtures=[['Mar 14','Selection Sunday'],['Mar 16–17','Opening Round · 12 games'],['Mar 18–21','First and second rounds'],['Mar 25–28','Sweet 16 and Elite Eight'],['Apr 3','Final Four · Detroit'],['Apr 5','National championship']];
        $('season-panel').innerHTML='<div class="two-col"><div class="card"><div class="eyebrow">2027 tournament</div><h2>From 76 teams to 64</h2>'+
            '<p>For the first time, 76 teams will make the men’s tournament. Twelve opening games will supply the last 12 teams in the round of 64. Seeds and bracket paths are still undecided.</p>'+
            '<div class="calendar">'+fixtures.map(([d,t])=>'<div><b>'+d+'</b><span>'+t+'</span></div>').join('')+'</div>'+
            '<p><a href="'+official+'">NCAA schedule</a> · <a href="https://www.ncaa.org/championships/march-madness/expansion-what-to-know/">New format</a></p></div>'+
            '<div class="card"><div class="eyebrow">Through '+date(state.feed.through)+'</div><h2>Neutral court leaders</h2><p>Average win chance against all other Division I teams on a neutral court. These rankings do not predict bids or seeds.</p>'+
            '<div class="leaders">'+state.rows.slice(0,6).map((r,i)=>'<div><span class="rank">'+(i+1)+'</span><strong>'+title(r.name)+'</strong><span class="lead-track"><i style="width:'+pct(r.avg)+'"></i></span><b>'+pct(r.avg)+'</b></div>').join('')+'</div>'+
            '<p><a href="#compare">Compare all '+state.teams.length+' teams</a> · <a href="division_1.html">Division I games</a></p></div></div>'+
            '<div class="card"><div class="eyebrow">2026 championship · April 6</div><h2>Michigan 69, Connecticut 63</h2>'+
            '<p>Given the actual matchups, the adjusted efficiency model got 50 of 67 games right. Filling in the bracket before the first game scored 47 of 67 slots and picked Duke to win it all. These are historical replays.</p>'+
            '<p><a href="#field">Explore the last five brackets</a> · <a href="march_madness_2026.html">Original 2026 Elo forecast</a></p></div>';
    }
    function field(archive) {
        $('field-panel').innerHTML='<div class="card"><div class="head"><div><div class="eyebrow">Pre-tournament replay</div><h2>Opening bracket</h2></div>'+
            '<label>Tournament<select id="draw-year"></select></label></div><p id="draw-summary" class="note"></p>'+
            '<p>Over five years, picking the favorite along each projected path got 214 of 335 bracket slots right. Higher seeds got 212 and Elo got 193. The model missed all five champions.</p>'+
            '<div id="advancement"></div><button id="expand-draw"></button><p class="sub">The star marks the actual champion. Each probability accounts for all possible opponents on the way to that round.</p>'+
            '<details><summary>Every bracket pick and actual winner</summary><div id="rounds"></div></details></div>'+
            '<div class="card"><h2>Replay a tournament matchup</h2><p>Choose any two teams in the selected year’s field. Team ratings are frozen before the First Four.</p>'+
            '<div class="selectors"><label>First team<select id="draw-a"></select></label><span>vs</span><label>Second team<select id="draw-b"></select></label></div>'+
            '<div id="draw-match" aria-live="polite"></div></div>'+
            '<div class="card"><h2>Original 2026 forecast</h2><p>The original Elo bracket, simulations and player ratings are preserved separately from the newer adjusted efficiency replay.</p><p><a href="march_madness_2026.html">Explore the 2026 Elo archive</a></p></div>';
        options($('draw-year'),[2026,2025,2024,2023,2022].map(y=>[y,y]));
        let expanded=false;
        function compareOld(){
            const year=+$('draw-year').value,a=$('draw-a').value,b=$('draw-b').value;
            if (a===b) { $('draw-match').textContent='Choose two different teams.'; return; }
            const r=archive.pairs.find(([y,t,u])=>year===y&&((a===t&&b===u)||(a===u&&b===t)));
            $('draw-match').innerHTML=matchupHtml(a,b,r.slice(3).map(p=>r[1]===a?p:1-p),['Adjusted efficiency','Team Elo','Seeds']);
        }
        function drawTable(){
            const year=+$('draw-year').value;
            const entries=archive.field.filter(r=>r.season===year);
            const selected=entries.filter(r=>expanded||r.title_rank<=8||r.actual_champion);
            $('advancement').innerHTML=htmlTable(['Team','Seed','Sweet 16','Elite Eight','Final Four','Final','Title'],selected.map(r=>[
                title(r.team)+(r.actual_champion?' ★':''),Number(r.seed.slice(1,3)),pct(r.sweet16),pct(r.elite8),pct(r.final4),pct(r.final2),'<b>'+pct(r.title)+'</b>']));
            $('expand-draw').textContent=expanded?'Show leaders':'Show all '+entries.length+' teams';
        }
        function yearChange(){
            const year=+$('draw-year').value;
            const entries=archive.field.filter(r=>r.season===year);
            const br=archive.brackets.find(r=>r.season===year);
            const champion=entries.find(r=>r.actual_champion);
            $('draw-summary').textContent=year+' · '+br.hits+' of '+br.games+' slots correct. The bracket picked '+br.pick+'. '+champion.team+' won the title with a starting chance of '+pct(champion.title)+'.';
            expanded=false;
            drawTable();
            $('rounds').innerHTML=htmlTable(['Round','Actual matchup','Bracket pick','Winner','Grade'],archive.slots.filter(r=>r.season===year).map(r=>[
                esc(r.round),title(r.actual_left)+' vs '+title(r.actual_right),title(r.model_favorite),title(r.winner),r.model_favorite===r.winner?'<b class="good">Hit</b>':'<span class="bad">Miss</span>']));
            const teams=entries.map(r=>r.team).sort().map(t=>[t,t]);
            ['draw-a','draw-b'].forEach((id,i)=>{options($(id),teams);$(id).value=entries[i].team;$(id).onchange=compareOld;});
            compareOld();
        }
        $('expand-draw').onclick=()=>{expanded=!expanded;drawTable();};
        $('draw-year').onchange=yearChange;
        yearChange();
    }
    async function init(){
        const data=await Promise.all([get(source+'-season'),get(source+'-matchups'),get(task+'-history'),march?get('march-field'):null]);
        const [feed,matrix,historyData,archive]=data;
        ratingBoard(feed,matrix);
        comparison();
        if (march) {preview(); field(archive);}
        else {schedule(); teams();}
        window.initBasketballHistory(historyData,task);
        $('credit').innerHTML='Snapshot for '+date(feed.projectionDate)+' · <a href="'+esc(feed.sourceUrl)+'">'+esc(feed.source)+'</a> · <a href="https://github.com/sportsdataverse/'+(nba?'hoopR-nba-stats-data':'hoopR-mbb-data')+'">Box scores</a>';
        $('board-status').hidden=true;
        show(location.hash.slice(1),!!location.hash);
    }
    init().catch(err=>{
        console.error(err);
        $('board-status').textContent='Some basketball data could not load. Refresh this page to try again.';
    });
})();
