'use strict';
(() => {
    const ui = name => document.getElementById('cup-' + name);
    const byDate = value => new Date(value + 'T12:00:00Z').toLocaleDateString('en-US', {month:'short', day:'numeric', year:'numeric',timeZone:'UTC'});
    const pct = (number, digits=1) => (100 * number).toFixed(digits) + '%';
    const spans = {original:[1943,1967],expansion:[1968,1979],merger:[1980,2026],modern:[2006,2026],ten:[2017,2026]};
    const interval = (r, era) => era==='sixteen' ? r.bracket?.field===16 : spans[era] ? r.year >= spans[era][0] && r.year <= spans[era][1] : r.era === era;
    const txt = (el, value) => { el.textContent = value; };
    const tag = (name, value) => { const t=document.createElement(name); txt(t,value); return t; };
    let all, rolls, names, sample, selected;
    const team = code => names[code] || code;
    const tie = r => r.ties?.length > 1;
    const picked = r => tie(r) ? r.ties.map(team).join(' / ') : team(r.pick);
    const verdict = r => tie(r) ? 'Shared lead' : r.hit ? 'Correct' : 'Miss';
    const value = r => r.probability == null ? r.elo.toFixed(1) : pct(r.probability,2);
    const championValue = r => r.championProbability == null ? r.championElo.toFixed(1) : pct(r.championProbability,2);
    const rank = r => tie(r) && r.ties.includes(r.actual) ? 'Joint 1st' : r.rank + ' of ' + r.field;
    function rows(method,era) {
        return all.filter(r=>interval(r,era)).flatMap(r => {
            if(method === 'roll'){
                const f=rolls.get(r.year);
                if(!f || f.year === 2020) return [];
                return [{year:r.year,actual:r.actual,field:f.clubs,date:f.cutoff,pick:f.leader,hit:f.hit,
                    rank:f.tiedLeaders?.includes(r.actual) ? 1 : f.actualRank,probability:f.titleShare,championProbability:f.actualShare,ties:f.tiedLeaders}];
            }
            if(!r[method]) return [];
            return [{year:r.year,actual:r.actual,date:method==='mid'?r.midDate:r.endDate,...r[method]}];
        });
    }
    function focusYear(row){
        if(!row) return;
        selected=row.year;
        for(const b of ui('grid').children) b.setAttribute('aria-pressed',String(b.dataset.year===String(selected)));
        const winOdds = championValue(row)+(row.championProbability == null ? ' Elo' : ' title chance');
        const champ = team(row.actual);
        const prediction = picked(row) + ' ' + (tie(row) ? 'shared first at ' : 'led with ') + value(row) + (row.elo == null ? '' : ' Elo');
        const headline = tag('strong',row.year+'  ·  '+byDate(row.date)+'   ');
        ui('detail').replaceChildren(headline, document.createTextNode(prediction+'. '+(row.hit?'The favorite won, ranked '+rank(row)+'.':champ+' won and ranked '+rank(row)+' ('+winOdds+').')));
    }
    function showTable(){
        const filter=ui('filter').value;
        const matches={all:()=>true,top:r=>r.rank<=3,outside:r=>r.rank>3,wins:r=>r.hit,losses:r=>!r.hit&&!tie(r),shared:tie};
        const shown=sample.filter(matches[filter]);
        const table=ui('table');
        table.replaceChildren();
        for(const r of shown.slice().reverse()){
            const tr=document.createElement('tr');
            const yr=tag('th',r.year);yr.scope='row';
            const result=tag('td',verdict(r));if(r.hit)result.className='yes';
            const place=tag('td',rank(r)); if(r.rank<=3)place.className='top-rank';
            tr.append(yr,tag('td',team(r.actual)),place,tag('td',championValue(r)),tag('td',picked(r)),tag('td',value(r)),result);
            table.append(tr);
        }
        if(!shown.length){
            const tr=document.createElement('tr'),td=tag('td','No seasons match this filter.');
            td.colSpan=7;tr.append(td);table.append(tr);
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
        const total = fn => sample.reduce((sum,r)=>sum+fn(r),0);
        const count = sample.length;
        const top = total(r=>Number(r.rank<=3));
        const blindTop = total(r=>Math.min(3,r.field)/r.field);
        const probabilities = method==='bracket'||sim;
        txt(ui('average'), (total(r=>r.rank)/count).toFixed(2));
        txt(ui('average-chance'), 'Random rank · '+(total(r=>(r.field+1)/2)/count).toFixed(2));
        txt(ui('top'), top+' of '+count);
        txt(ui('top-chance'), 'By chance · '+blindTop.toFixed(2)+' of '+count);
        txt(ui('top-rate'),pct(top/count));
        txt(ui('top-rate-chance'),'By chance · '+pct(blindTop/count));
        const summary={
            mid:'Rank every active team by Elo at 40% of the regular season. These are ratings only.',
            end:'Rank playoff entrants by Elo before postseason play. These are ratings only.',
            bracket:'Rank playoff entrants by their chance of winning the '+(era==='NHL'?'NHL title':'Stanley Cup')+', accounting for seeding, opponents and series lengths.',
            roll:'Rank teams by their share of 5,000 simulated Cups, starting at 40% of each season.'
        };
        txt(ui('summary'),summary[method]+' Rank 1 is best.');
        let context='';
        if(method==='bracket' && sample.some(r=>r.year===2001)){
            const colorado=sample.find(r=>r.year===2001);
            context='Colorado won in 2001 with a '+championValue(colorado)+' chance. It was the last bracket favorite to win through 2026.';
        } else if (method==='bracket' && era==='modern'){
            context='The 21 favorites’ own odds added up to 5.72 expected wins. All 21 missed.';
        } else if(method==='mid' && era==='Cup'){
            context='Smaller leagues helped. In the Original Six era the early leader won 14 of 25.';
        }
        if(era==='NHL')context='These are NHL titles. Other leagues also competed for the Cup.'+(early?'':' Ottawa qualified automatically in 1920, so there are eight playoff tests. Every playoff field held three or fewer teams.');
        if(hasTie)context='Pittsburgh and Columbus shared first in 2017 with 573 titles each. Pittsburgh counts as rank 1 and a top-three hit. Only outright favorites count as winning picks.';
        txt(ui('context'),context);ui('context').hidden=!context;
        let note='The '+(probabilities?'title chances':'Elo values')+' and ranks reflect the selected forecast date. Table filters leave the full sample above unchanged.';
        if(sim){
            const bubble=rolls.get(2020);
            note+=' The 2020 restart rules were unknown at the cutoff. In a separate replay with those rules, '+team(bubble.leader)+' led and champion '+team(bubble.champion)+' ranked '+bubble.actualRank+' of '+bubble.clubs+' at '+pct(bubble.actualShare,2)+'. This replay is excluded from the totals.';
        }else if(!early&&sample.some(r=>r.year===2020)){
            note+=' The 2020 field includes all 24 teams in the restart.';
        }
        txt(ui('note'),note);
        txt(ui('rank'),probabilities?'Rank by title chance':'Rank by Elo');
        txt(ui('value'),probabilities?'Favorite chance':'Favorite Elo');
        txt(ui('champ-value'),probabilities?'Champion chance':'Champion Elo');
        ui('filter').value='all';ui('tied').hidden=!hasTie;ui('shared').hidden=!hasTie;
        const grid=ui('grid');grid.replaceChildren();
        for(const r of sample) {
            const b=tag('button',(r.hit?'✓ ':tie(r)?'≈ ':r.rank<=3?'● ':'× ')+r.year);
            b.type='button'; b.className=r.hit?'yes':tie(r)?'tie':r.rank<=3?'podium':'';
            b.dataset.year=String(r.year);
            const label=r.year+' · '+picked(r)+' · '+verdict(r)+' · Champion '+team(r.actual)+' ranked '+rank(r);
            b.title=label;b.setAttribute('aria-label',label);b.addEventListener('click',()=>focusYear(r));
            grid.append(b);
        }
        focusYear(sample.find(r=>r.year===selected)||sample.at(-1));showTable();
    }
    function download(){
        const fields=['Ending year','Title','Method','As of','Favorite','Favorite Elo','Favorite title probability','Champion','Champion Elo','Champion title probability','Champion rank','Top three','Result','Field size','Random favorite chance','Random top three chance','Random expected rank'];
        const values=sample.map(r=>[r.year,r.year<1927?'NHL':'Stanley Cup',ui('method').selectedOptions[0].textContent,r.date,picked(r),r.elo??'',r.probability??'',team(r.actual),r.championElo??'',r.championProbability??'',r.rank,r.rank<=3?'Yes':'No',verdict(r),r.field,1/r.field,Math.min(3,r.field)/r.field,(r.field+1)/2]);
        const csv=[fields,...values].map(row=>row.map(x=>'"'+String(x).replaceAll('"','""')+'"').join(',')).join('\r\n');
        const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}));
        a.download='Lavey-Lab-'+ui('method').value+'-'+ui('era').value+'-'+sample[0].year+'-'+sample.at(-1).year+'.csv';a.click();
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
