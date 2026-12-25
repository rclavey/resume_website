/* node tests/test_hockey_glicko.js [alternate-glicko.json ...]
   Independent model snapshots can supply .expected entries with Python projections. */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const model=require('../js/hockeyGlicko');
const {hpCreateLineupModel}=require('../js/hockeyLineupModel');
const files=process.argv.slice(2);
const inputs=files.length ? files.map(f=>JSON.parse(fs.readFileSync(f))) :
    [require('../data/hockey-predictor.json').leagues.NHL.glicko];
for(const data of inputs) {
    let max=0;
    const check=(a,b)=>{
        max=Math.max(max,Math.abs(a-b));
        assert.ok(Math.abs(a-b)<1e-10,a+' differs from '+b);
    };
    const {rosters,reserves}=model.editorData(data);
    const board=hpCreateLineupModel(rosters,reserves);
    const codes=Object.keys(data.teams);
    for(const [pair,row] of Object.entries(data.pairs)){
        const [h,a]=pair.split('/');
        const r=model.forecast(data,h,a);
        check(r.p,row.p_home);
        check(r.player,row.player);
        if(data.pairs[a+'/'+h]){
            const n=model.matchup(data,h,a,'neutral',null,{});
            check(n.p,1-model.matchup(data,a,h,'neutral',null,{}).p);
        }
    }
    for(const [id,row] of Object.entries(data.games||{})){
        const {home:h,away:a,neutral}=row;
        const r=model.forecast(data,h,a,{},id);
        check(r.p,row.p_home);
        check(r.player,row.player);
        const fixture={home:h,away:a,id};
        check(model.matchup(data,h,a,neutral?'neutral':'a',fixture,{}).p,row.p_home);
        check(model.matchup(data,a,h,neutral?'neutral':'b',fixture,{}).p,1-row.p_home);
        const goalie=board.cells(h).find(p=>p.position==='goalie');
        assert.ok(board.startGoalie(h,goalie.index));
        const edited=model.forecast(data,h,a,board.changedTeams(),id);
        check(edited.home.shares[goalie.index],1);
        check(edited.home.events[6],row.overrides[h].target[6]);
        assert.ok(board.undo());
    }
    for(const {options,p} of data.expected||[]){
        const find=id=>codes.flatMap(c=>board.cells(c)).find(p=>p.id===Number(id));
        for(const id of options.scratch||[]){
            const p=find(id);assert.ok(board.remove(p.team,p.index));
        }
        for(const [id,dest] of Object.entries(options.replace||{})){
            const p=find(id);assert.ok(board.remove(p.team,p.index,find(dest).index));
        }
        for(const [code,id] of Object.entries(options.goalie||{})){
            assert.ok(board.startGoalie(code,find(id).index));
        }
        const [h,a]=Object.keys(data.pairs)[0].split('/');
        check(model.forecast(data,h,a,board.changedTeams()).p,p);
        board.clear();
    }
    if(codes.length===32) {
        assert.equal(Object.keys(data.pairs).length,992);
        for(const code of codes){
            const rows=board.cells(code);
            for(const [k,v] of data.teams[code].target.entries())check(model.calculateTeam(data,code,rows).events[k],v);
            const candidate=rows.find(p=>board.suggestions(code,p.index).length);
            if(candidate){
                const depth=board.suggestions(code,candidate.index)[0];
                assert.ok(board.replace(code,candidate.index,depth));
                assert.ok(model.calculateTeam(data,code,board.cells(code)).events.every(Number.isFinite));
                board.clear();
            }
            const f=rows.find(p=>p.position==='forward');
            assert.ok(board.remove(code,f.index));
            const r=model.calculateTeam(data,code,board.cells(code));
            check(r.shares[f.index],0);
            check(r.shares.reduce((a,b)=>a+b),3);
            assert.ok(Number.isFinite(model.strengths(data,board.changedTeams())[code]));
            board.clear();
            assert.deepEqual(board.changedTeams(),{});
        }
    }
    console.log(data.through,{pairs:Object.keys(data.pairs).length,dated:Object.keys(data.games||{}).length,
        neutral:Object.values(data.games||{}).filter(g=>g.neutral).length,scenarios:data.expected?.length||0,max});
}
