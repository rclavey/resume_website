/* Offline NHL interaction tests. This small DOM adapter exercises the real
 * predictor scripts and simulation worker. It cannot check CSS or layout. */
'use strict';
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file),'utf8');
const html = read('hockey_predictor.html');
const cutoff = Date.parse(JSON.parse(read('data/hockey-predictor.json')).leagues.NHL.sourceLastGame);
class SnapshotDate extends Date { static now() { return cutoff; } }
const attr = (tag,k) => tag.match(new RegExp(k + '="([^"]*)"'))?.[1];
class Element {
    constructor(raw='') {
        this.attrs={role:attr(raw,'role')}; this.dataset={hpView:attr(raw,'data-hp-view'),hpPanel:attr(raw,'data-hp-panel')};
        this.id=attr(raw,'id'); this.hidden=raw.includes(' hidden'); this.style={};this.textContent='';this.listeners={};
        this.value=attr(raw,'value') || ''; this.tag=raw.slice(1).split(' ')[0]; this.disabled=raw.includes(' disabled'); this.clientWidth=960;
    }
    getAttribute(k){return this.attrs[k];} setAttribute(k,v){this.attrs[k]=v;}
    addEventListener(type,cb){this.listeners[type]=cb;}
    fire(type='click',target=this){return this.listeners[type]({target,preventDefault(){}});}
    get value(){return this.val;} set value(val){this.val=String(val);}
    get innerHTML(){return this.markup||'';} set innerHTML(v){this.markup=v;
        if(this.tag==='select'){
            this.options=[...v.matchAll(/<option[^>]*>/g)].map(([o])=>({value:attr(o,'value'),selected:o.includes(' selected')}));
            this.value=(this.options.find(o=>o.selected)||this.options[0])?.value||'';
        }
        if(v.includes('id="hp-tracker"')) nodes['hp-tracker']=new Element('<g id="hp-tracker">');
    }
    append(child){child.parent=this;} scrollIntoView(){} getBoundingClientRect(){return {left:0};}
    querySelector(){return this.span ||= new Element();}
}
const elements = [...html.matchAll(/<(?:[a-z][a-z0-9-]*)\b[^>]*>/g)].map(([tag])=>new Element(tag));
const nodes = Object.fromEntries(elements.filter(el=>el.id).map(el=>[el.id,el]));
const get = id => {assert.ok(nodes[id], 'Unknown element '+id); return nodes[id];};
for(const [,tag,k,v] of html.matchAll(/(<select[^>]*id="([^"]+)"[^>]*>)([\s\S]*?)<\/select>/g)) get(k).innerHTML=v;
let start;
const document = {getElementById:get,addEventListener(k,f){start=f;},querySelectorAll(q){
    if(q==='[data-hp-view]') return elements.filter(e=>e.dataset.hpView);
    if(q==='[data-hp-panel]') return elements.filter(e=>e.dataset.hpPanel);
    return [];
},querySelector(q){return elements.find(e=>e.dataset.hpPanel && q.includes(e.dataset.hpPanel))||new Element();}};
const location = {hash:'#matchup'}, history = {replaceState(a,b,c){location.hash=c;}};
const window = {addEventListener(){}};
class ResizeObserver {observe(){}}
class Worker {
    constructor(src){this.self={postMessage:data=>this.onmessage({data})};vm.runInNewContext(read(src.split('?')[0]),{self:this.self});}
    terminate(){}
    postMessage(data){this.self.onmessage({data});}
}
const fetch = async path => ({ok:true,json:()=>JSON.parse(read(path))});
const context=vm.createContext({Date:SnapshotDate,document,window,history,location,fetch,console,ResizeObserver,Worker});
const run = s=>vm.runInContext(s,context);
for(const f of ['hockeyPredictor','hockeyLab'])run(read('js/'+f+'.js'));
const settle = ()=>new Promise(r=>setImmediate(r));
const choose=(id,value)=>{get(id).value=value;get(id).fire('change');};
(async()=>{
    await start(); await settle();
    assert.equal(get('hp-loading').hidden,true);
    assert.equal(get('hp-team-a').value,'Edmonton Oilers');
    assert.ok(get('hp-chart').innerHTML.includes('<svg'));
    assert.ok(!get('hp-chart').innerHTML.includes('NaN'));
    assert.ok(get('hp-readout').innerHTML.includes('Edmonton Oilers'));
    assert.ok(get('hp-readout').innerHTML.includes('rated'));
    assert.equal(get('hp-plot').hidden,false);
    const firstChance = parseFloat(get('hp-prob-a').style.width);
    get('hp-mcdavid').fire();
    const editedChance = parseFloat(get('hp-prob-a').style.width);
    assert.ok(editedChance<firstChance);
    console.log('EDM-BOS neutral',get('hp-comparison').textContent);
    get('hp-swap').fire();
    assert.equal(get('hp-team-b').value,'Edmonton Oilers');
    assert.ok(Math.abs(parseFloat(get('hp-prob-b').style.width) - editedChance)<.0001);
    get('hp-carry').fire();
    assert.equal(get('hp-scenario').parent,get('hp-season-controls'));
    // Small path count for the UI plumbing. The Monte Carlo suite exercises
    // the entire 20,000-run worker and validates probability parity.
    choose('hp-runs','50');
    await get('hp-run-simulation').fire();
    assert.equal(get('hp-changes').hidden,false);
    assert.ok(get('hp-changes').innerHTML.includes('Edmonton Oilers'));
    assert.ok(!get('hp-changes').innerHTML.includes('NaN'));
    console.log('Season scenario',get('hp-simulation-status').textContent);
    get('hp-reset').fire();
    assert.equal(get('hp-changes').hidden,true);
    assert.equal(get('hp-run-simulation').disabled,true);
    run("hpNavigate('matchup')");
    choose('hp-period','2024');
    get('hp-cursor').value=5;get('hp-cursor').oninput();
    assert.match(get('hp-reading').textContent,/2024/);
    choose('hp-measure','team');await settle();
    assert.ok(get('hp-history-note').textContent.includes('Team Elo'));
    console.log(get('hp-history-note').textContent);
    choose('hp-team-a','Edmonton Oilers');
    assert.equal(get('history').hidden,true);
    choose('hp-team-a','Boston Bruins');
    assert.equal(get('history').hidden,false);
    run("hpNavigate('rosters')");
    assert.equal(get('hp-player-count').textContent,'640 players');
    get('hp-player-search').value='McDavid';get('hp-player-search').fire('input');
    assert.equal(get('hp-player-count').textContent,'1 player');
    run("hpNavigate('model')");await settle();
    assert.ok(get('hp-cup-check').innerHTML.includes('16 playoff teams'));
    run("hpNavigate('dashboard')");
    choose('hp-upcoming-month','');
    const games=run("hpLeague().upcoming");
    assert.ok(games.length > 0);
    const scheduled = games.find(g=>g.home==='EDM'&&!g.neutral);
    if(scheduled) {
        get('hp-upcoming-table').fire('click',{closest(){return {dataset:{game:scheduled.id}};}});
        choose('hp-shift-a',-10);
        get('hp-mcdavid').fire();
        assert.equal(get('hp-team-b').value,'Edmonton Oilers');
        assert.equal(get('hp-team-a').value,scheduled.awayName);
        assert.equal(get('hp-venue').value,'b');
        assert.equal(get('hp-shift-a').value,'-10');
        assert.ok(Number(get('hp-shift-b').value)<0);
    }
    for(const g of games){
        get('hp-upcoming-table').fire('click',{closest(){return {dataset:{game:g.id}};}});
        assert.ok(Math.abs(parseFloat(get('hp-prob-b').style.width)/100-g.homeProbability)<.000001);
    }
    console.log(games.length,'NHL upcoming games linked to matchup parity');
    for(const league of run("hpState.data.leagueOrder")){
        choose('hp-league',league);run("hpNavigate('matchup')");
        assert.ok(!get('hp-matchup-cards').innerHTML.includes('NaN'));
    }
    console.log('All leagues and simulated DOM interactions passed.');
})().catch(e=>{console.error(e);process.exit(1);});
