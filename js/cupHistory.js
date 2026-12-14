'use strict';
(() => {
    const ui = name => document.getElementById('cup-' + name);
    const byDate = value => new Date(value + 'T12:00:00Z').toLocaleDateString('en-US', {month:'short', day:'numeric', year:'numeric',timeZone:'UTC'});
    const pct = (number, digits=1) => (100 * number).toFixed(digits) + '%';
    const spans = {original:[1943,1967],expansion:[1968,1979],merger:[1980,2026],modern:[2006,2026],ten:[2017,2026]};
    const interval = (r, era) => spans[era] ? r.year >= spans[era][0] && r.year <= spans[era][1] : r.era === era;
    const txt = (el, value) => { el.textContent = value; };
    const tag = (name, value) => { const t=document.createElement(name); txt(t,value); return t; };
    let all, rolls, names, sample, selected;
    const team = code => names[code] || code;
    const tie = r => r.ties?.length > 1;
    const picked = r => tie(r) ? r.ties.map(team).join(' / ') : team(r.pick);
    const verdict = r => tie(r) ? 'Shared lead' : r.hit ? 'Correct' : 'Miss';
    const value = r => r.probability == null ? r.elo.toFixed(1) : pct(r.probability,2);
    const rank = r => tie(r) && r.ties.includes(r.actual) ? 'Joint 1st' : r.rank + ' of ' + r.field;
    function rows(method,era) {
        return all.filter(r=>interval(r,era)).flatMap(r => {
            if(method === 'roll'){
                const f=rolls.get(r.year);
                if(!f || f.year === 2020) return [];
                return [{year:r.year,actual:r.actual,field:f.clubs,date:f.cutoff,pick:f.leader,hit:f.hit,
                    rank:f.actualRank,probability:f.titleShare,championProbability:f.actualShare,ties:f.tiedLeaders}];
            }
            if(!r[method]) return [];
            return [{year:r.year,actual:r.actual,date:method==='mid'?r.midDate:r.endDate,...r[method]}];
        });
    }
    function focusYear(row){
        if(!row) return;
        selected=row.year;
        for(const b of ui('grid').children) b.setAttribute('aria-pressed',String(b.dataset.year===String(selected)));
        const winOdds = row.championProbability == null ? row.championElo.toFixed(1)+' Elo' : pct(row.championProbability,2);
        const champ = team(row.actual);
        const prediction = picked(row) + ' ' + (tie(row) ? 'shared first at ' : 'led with ') + value(row) + (row.elo == null ? '' : ' Elo');
        const headline = tag('strong',row.year+'  ·  '+byDate(row.date)+'   ');
        ui('detail').replaceChildren(headline, document.createTextNode(prediction+'. '+(row.hit?'The favorite won.':champ+' won and ranked '+rank(row)+' ('+winOdds+').')));
    }
    function showTable(){
        const filter=ui('filter').value;
        const shown=sample.filter(r=>filter==='all'||(filter==='wins'?r.hit:!r.hit&&!tie(r)));
        const table=ui('table');
        table.replaceChildren();
        for(const r of shown.slice().reverse()){
            const tr=document.createElement('tr');
            const yr=tag('th',r.year);yr.scope='row';
            const result=tag('td',verdict(r));if(r.hit)result.className='yes';
            tr.append(yr,tag('td',picked(r)),tag('td',value(r)),tag('td',team(r.actual)),tag('td',rank(r)),result);
            table.append(tr);
        }
        if(!shown.length){
            const tr=document.createElement('tr'),td=tag('td','No '+(filter==='wins'?'correct picks':'misses')+' in this sample.');
            td.colSpan=6;tr.append(td);table.append(tr);
        }
    }
    function render(){
        const method=ui('method').value;
        const sim=method==='roll',early=method==='mid'||sim;
        for(const opt of ui('era').options) opt.disabled=sim && !['modern','ten'].includes(opt.value);
        if(sim && !['modern','ten'].includes(ui('era').value)) ui('era').value='modern';
        const era=ui('era').value;
        sample=rows(method,era);
        const wins=sample.filter(r=>r.hit).length;
        const expected=sample.reduce((a,r)=>a+1/r.field,0);
        const hasTie=sample.some(tie);
        const mode={mid:'The early Elo leader',end:'Top Elo in the playoff field',bracket:'The bracket favorite',roll:'The simulated Cup favorite'}[method];
        txt(ui('heading'),mode+' · '+sample[0].year+' to '+sample.at(-1).year);
        txt(ui('score'),wins+' of '+sample.length);
        txt(ui('rate'),pct(wins/sample.length));
        txt(ui('chance'),expected.toFixed(2)+' wins');
        const detail=sim?'The favorite won the most Cups across 5,000 simulated seasons.':method==='bracket'?'The favorite had the highest title probability after accounting for opponents and seeding.':early?'Pick the highest-rated active team when 40% of games have been played.':'Take the top-rated team among that year’s playoff qualifiers.';
        txt(ui('summary'),detail+' A random choice among '+(early?'all active teams':'the playoff entrants')+' averaged '+pct(expected/sample.length)+' per season.');
        let note='The rank shows where the eventual champion stood when the pick was made.';
        if(era==='NHL')note+=' These are NHL titles. The Cup was open to other leagues.'+(early?'':' Ottawa won without a playoff in 1920.');
        if(sim){
            const bubble=rolls.get(2020);
            note+=' In 2020 the restart format was unknown at the cutoff, so we exclude it here. Replaying it with hindsight picked '+team(bubble.leader)+' and '+team(bubble.champion)+' won.';
            if(hasTie)note+=' In 2017 Pittsburgh and Columbus tied for first with 573 titles each. Only outright winners count as correct.';
        }
        if(method==='bracket' && era==='modern')note+=' The 21 favorites’ own odds added up to 5.72 expected wins. All 21 missed.';
        if(method==='mid' && era==='Cup')note+=' Smaller leagues helped. In the Original Six era the leader won 14 of 25.';
        txt(ui('note'),note);
        txt(ui('value'),method==='bracket'||sim?'Title odds':'Elo');
        ui('filter').value='all';ui('tied').hidden=!hasTie;
        const grid=ui('grid');grid.replaceChildren();
        for(const r of sample) {
            const b=tag('button',(r.hit?'✓ ':tie(r)?'≈ ':'× ')+r.year);
            b.type='button'; b.className=r.hit?'yes':tie(r)?'tie':'';
            b.dataset.year=String(r.year);
            const label=r.year+' · '+picked(r)+' · '+verdict(r)+' · Champion '+team(r.actual);
            b.title=label;b.setAttribute('aria-label',label);b.addEventListener('click',()=>focusYear(r));
            grid.append(b);
        }
        focusYear(sample.find(r=>r.year===selected)||sample.at(-1));showTable();
    }
    function download(){
        const fields=['Ending year','Title','Method','As of','Favorite','Elo','Title odds','Champion','Champion rank','Result','Field size','Random chance'];
        const values=sample.map(r=>[r.year,r.year<1927?'NHL':'Stanley Cup',ui('method').selectedOptions[0].textContent,r.date,picked(r),r.elo??'',r.probability??'',team(r.actual),rank(r),verdict(r),r.field,1/r.field]);
        const csv=[fields,...values].map(row=>row.map(x=>'"'+String(x).replaceAll('"','""')+'"').join(',')).join('\r\n');
        const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}));
        a.download='Lavey-Lab-'+ui('method').value+'-'+sample[0].year+'-'+sample.at(-1).year+'.csv';a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),2500);
    }
    const get=async n=>{
        const r=await fetch('data/nhl-'+n+'.json',{cache:'no-cache'});
        if(!r.ok)throw new Error('Unavailable results');
        return r.json();
    };
    Promise.all([get('era-replay'),get('rolling-history')]).then(([results,sim])=>{
        names=results.teamNames; all=results.years; rolls=new Map(sim.seasons.map(r=>[r.year,r]));
        if(all.length!==108 || rolls.size!==21 || all.some(r=>rolls.has(r.year)&&rolls.get(r.year).champion!==r.actual))throw new Error('Season coverage mismatch');
        ui('method').addEventListener('change',render);ui('era').addEventListener('change',render);
        ui('filter').addEventListener('change',showTable);ui('export').addEventListener('click',download);
        render();ui('loading').hidden=true;ui('body').hidden=false;
    }).catch(()=>txt(ui('loading'),'Season results could not load. Reload the page or open the data files under Data and sources.'));
})();
