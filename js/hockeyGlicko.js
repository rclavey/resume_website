/* Frozen NHL Player and Team Glicko projection. No external requests or edits
   to the underlying data. The season simulator consumes a strength estimate,
   while Matchup Lab evaluates the full dated model, including uncertainty. */
'use strict';
const hpGlicko = (() => {
    const q = Math.log(10)/400;
    const roles = {F:'forward', D:'defense', G:'goalie'};
    const logit = p => Math.log(p/(1-p));
    const sigmoid = x => 1/(1+Math.exp(-x));
    const gameFor = (data,home,away,id) => id==null ? data.pairs[home+'/'+away] : data.games[id];

    function editorData(data,history={},reserves={}) {
        const currentPlayers={}, currentSources={}, teams={};
        const fold=name=>name.normalize('NFKD').replace(/[\u0300-\u036f.]/g,'').toLowerCase();
        for (const [code,t] of Object.entries(data.teams)) {
            // Legacy projection supplies display names only, never numeric inputs.
            const old = [history.currentPlayers, history.players, reserves.teams, reserves.searchOnly]
                .flatMap(x=>x?.[code]||[]);
            function expand(name) {
                const choices=new Set(old.filter(p=>{
                    const words=p.name.split(' ');
                    return fold(words[0][0]+' '+words.slice(1).join(' '))===fold(name);
                }).map(p=>p.name));
                return new Set([...choices].map(fold)).size===1 ? [...choices][0] : name;
            }
            currentSources[code]={date:t.last||data.through};
            const visible = t.roster.map(p=>({...p,position:roles[p.position],name:expand(p.name)}));
            currentPlayers[code]=visible;
            teams[code]=Object.keys(t.recent).map(Number).filter(id=>!visible.some(p=>p.id===id))
                .map(id=>({id,p:data.players?.[id]})).filter(({p})=>p?.team===code && roles[p.role])
                .map(({id,p})=>({id,name:expand(p.name),position:roles[p.role],rating:0,deviation:85,
                    recency:1,source:'Recent skater',note:'Neutral player rating with recent event history'}));
        }
        return {rosters:{...history,currentPlayers,currentSources,meta:{...history.meta,lastDate:data.through,glicko:true}},
                reserves:{teams}};
    }

    function calculateTeam(data,code,rows,overrides) {
        const t=data.teams[code], target=overrides?.target||t.target;
        const original=new Set(t.active.map(Number));
        const active=new Set(original);
        const additions=[];
        const forced=rows?.find(p=>p.position==='goalie' && p.starter && p.kind!=='replacement');
        const idOf=p=>p.id!=null ? Number(p.id) : null;
        const cards=t.roster.map((slot,i)=>{
            const row=rows?.[i];
            const p=row||slot;
            const id=idOf(p);
            const pos=slot.position;
            if (row && idOf(row.original)!==idOf(slot)) throw Error('The projected player order has changed.');
            if (row?.changed && pos!=='G' && original.has(idOf(slot))) {
                active.delete(idOf(slot));
                const incoming=row.kind==='replacement' ? row.transferTo : id;
                if(incoming!=null) additions.push(Number(incoming));
            }
            const weight=pos==='G' ? overrides?.goalie_weights?.[slot.id]??slot.weight : slot.weight;
            return {id,pos,slot,weight,player:p};
        });
        // Only introduce a transferred skater who remains in this pool after
        // all edits, even if an earlier scenario sent him to another team.
        for(const id of additions) if(cards.some(c=>c.id===id)) active.add(id);
        const total={F:0,D:0,G:0};
        for(const c of cards) {
            const p=c.player;
            if(p.kind==='replacement') {
                const to=cards.find(z=>z.id!=null && z.id===p.transferTo && z.pos===c.pos);
                if(to) to.weight+=c.weight;
                c.weight=0;
            }
            if(c.pos==='G' && forced) c.weight=Number(p===forced);
        }
        for(const c of cards) total[c.pos]+=c.weight;
        let contribution=0, variance=0;
        const shares=[];
        for(const {player:p,pos,weight} of cards) {
            const share=total[pos] ? weight/total[pos] : 0;
            const mult=share*(p.recency??1)*data.role_coefficients[pos]*q;
            contribution+=mult*(p.rating??0);
            variance+=(mult*(p.deviation??85))**2;
            shares.push(share);
        }
        // Withdraw the surplus for any absent player. A returning skater reclaims
        // his own events. A trade carries the newcomer's recent event history.
        let events=target.slice();
        const changed=rows?.some(r=>r.changed && r.position!=='goalie');
        if(changed){
            const deltas=data.league.map(()=>0);
            function apply(rec,sign) {
                if (!rec) return;
                data.league.forEach((avg,i)=>{deltas[i]+=sign*(rec[i+1]-rec[0]*avg);});
            }
            for(const [id,rec] of Object.entries(t.recent)) if(!active.has(Number(id)))apply(rec,-1);
            for(const id of active) if(!t.recent[id])apply(data.players?.[id]?.events,1);
            data.league.forEach((avg,i)=>{
                const change=Math.min(.5,Math.max(-.5,deltas[i]/(360*avg)));
                events[i]=t.base[i]+Math.log1p(change)/q;
            });
        }
        if(forced)events[5]=Number(!t.goalies.some(g=>g.main && Number(g.id)===idOf(forced)));
        else if(rows?.some(r=>r.changed && r.position==='goalie')){
            const remaining=cards.filter(c=>c.pos==='G' && c.weight>0);
            const hasMain=remaining.some(c=>t.goalies.some(g=>g.main && g.id===c.id));
            if(!hasMain || remaining.length===1) events[5]=Number(!hasMain);
        }
        return {contribution,variance,events,shares};
    }

    function combine(fit,ctx,h,a) {
        const raw=(ctx.context_logit+h.contribution-a.contribution)/Math.sqrt(1+3*(h.variance+a.variance)/Math.PI**2);
        const values=[...h.events,...a.events,raw];
        let logOdds=fit.beta[0];
        for(let i=0;i<15;i++) logOdds+=fit.beta[i+1]*(values[i]-fit.mean[i])/fit.scale[i];
        if(!Number.isFinite(logOdds))throw Error('Missing player or team Glicko inputs.');
        return {logOdds,p:sigmoid(logOdds),player:sigmoid(raw)};
    }
    function forecast(data,home,away,edits={},id=null) {
        const ctx=gameFor(data,home,away,id);
        if(!ctx || (ctx.home && (ctx.home!==home || ctx.away!==away)))throw Error('Missing scheduled game context.');
        const h=calculateTeam(data,home,edits[home],ctx.overrides?.[home]);
        const a=calculateTeam(data,away,edits[away],ctx.overrides?.[away]);
        const result=combine(data.fit,ctx,h,a);
        return {...result,baseline:ctx.p_home,home:h,away:a};
    }
    function matchup(data,a,b,venue,fixture,edits) {
        // A scheduled neutral game retains its supplied home designation. An
        // unscheduled neutral experiment averages mirrored log odds.
        if(!fixture && venue==='neutral'){
            const ha=forecast(data,a,b,edits),hb=forecast(data,b,a,edits);
            return {before:sigmoid((logit(ha.baseline)-logit(hb.baseline))/2),
                p:sigmoid((ha.logOdds-hb.logOdds)/2)};
        }
        const aHome=fixture ? fixture.home===a : venue==='a';
        const r=forecast(data,aHome?a:b,aHome?b:a,edits,fixture?.id);
        return {before:aHome?r.baseline:1-r.baseline,p:aHome?r.p:1-r.p};
    }
    // For season play only, estimate the effect against every opponent in both
    // venues, holding each other club at baseline. Manual shifts are added later.
    function strengths(data,edits) {
        const result={};
        if(!Object.keys(edits).length)return result;
        const base={};
        for(const code of Object.keys(data.teams))base[code]=calculateTeam(data,code);
        for(const [code,rows] of Object.entries(edits)) {
            const after=calculateTeam(data,code,rows);
            let delta=0,count=0;
            for(const [other,t] of Object.entries(base)) if(other!==code) {
                const h=gameFor(data,code,other),a=gameFor(data,other,code);
                delta+=combine(data.fit,h,after,t).logOdds-combine(data.fit,h,base[code],t).logOdds;
                delta-=combine(data.fit,a,t,after).logOdds-combine(data.fit,a,t,base[code]).logOdds;
                count+=2;
            }
            result[code]=Number((delta/(q*count)).toFixed(2));
        }
        return result;
    }
    return {editorData,calculateTeam,forecast,matchup,strengths};
})();
if(typeof module!=='undefined')module.exports=hpGlicko;
