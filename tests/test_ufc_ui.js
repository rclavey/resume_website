/* Run with Node and Playwright. Set UFC_BASE_URL to check the live site after deployment. */
'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const root = path.resolve(__dirname, '..');
const bundled = path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules');
const {chromium} = require(require.resolve('playwright', {paths: [__dirname,bundled]}));
const mime = {html:'text/html',css:'text/css',js:'text/javascript',json:'application/json',png:'image/png',svg:'image/svg+xml',woff2:'font/woff2'};
async function serve() {
    if (process.env.UFC_BASE_URL) return {url:process.env.UFC_BASE_URL.replace(/\/?$/,'/'),close(){}};
    const server = http.createServer((req,res) => {
        const file = new URL(req.url,'http://localhost').pathname.slice(1);
        const type = mime[file.split('.').at(-1)];
        if (!type || !/^(?:elo_project\.html|ufc_research\.html|header\.html|(?:css|images|js(?:\/vendor)?|data)\/[\w.-]+)$/.test(file)) {
            return res.writeHead(404).end();
        }
        fs.readFile(path.join(root,file), (err,bytes) => {
            if (err) return res.writeHead(404).end();
            res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store'}).end(bytes);
        });
    });
    await new Promise((ok,fail) => server.once('error',fail).listen(0,'127.0.0.1',ok));
    return {url:'http://127.0.0.1:'+server.address().port+'/',close:()=>server.close()};
}

async function check(browser,url,width) {
    const p = await browser.newPage({viewport:{width,height:880}});
    const log = [], assets = [];
    p.on('pageerror',err=>log.push(String(err)));
    p.on('console',m=>{if (m.type()==='error') log.push(m.text())});
    p.on('request',r=>{if(r.url().includes('/data/ufc-'))assets.push(new URL(r.url()).pathname.split('/').at(-1))});
    p.setDefaultTimeout(12000);
    // Keep the replay test independent of the wall clock after the six events.
    await p.clock.setFixedTime(new Date('2026-12-23T12:00:00Z'));
    const fits = async tab => assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),tab+' overflows '+width);
    const text = id=>p.locator('#'+id).innerText();
    const tab = async key=>{
        await p.locator('[role="tab"][data-dashboard-view="'+key+'"]').click();
        await p.locator('#'+key+'-panel').waitFor({state:'visible'});
        await fits(key);
    };
    try {
        await p.goto(url+'elo_project.html?release=20261223#cards');
        await p.locator('#dashboard-loading').waitFor({state:'hidden'});
        await p.locator('#cards-panel').waitFor({state:'visible'});
        assert.equal(await text('snapshot-latest'),'Dec 12, 2026');
        assert.equal(await text('selected-card-predicted'),'40');
        assert.equal(await text('selected-card-insufficient'),'13');
        assert.deepEqual(assets,['ufc-dashboard-20261214.json']);
        await fits('cards');
        await p.fill('#fight-search','Kowalkiewicz');
        assert.equal(await text('selected-card-predicted'),'1');
        await p.click('#compare-card-fight');
        await p.locator('#matchup-panel').waitFor({state:'visible'});
        assert.match(await text('probability-one'),/22\.6%/);
        const [left,right]=await Promise.all([text('probability-one'),text('probability-two')]);
        await p.click('#swap-matchup');
        assert.equal(await text('probability-one'),right);
        assert.equal(await text('probability-two'),left);
        await fits('matchup');
        await tab('leaderboard');
        await p.selectOption('#activity-filter','all');
        await p.fill('#fighter-search','Jon Jones');
        assert.match(await text('leaderboard-body'),/Jon Jones/);
        await tab('overview');
        assert.equal(await text('metric-fighters'),'2,553');
        await tab('models');
        assert.match(await text('scenario-cards'),/563/);
        await tab('methodology');
        assert.match(await text('telemetry-coverage-body'),/UFC/);
        await tab('matchup');
        await p.click('#new-ufc-pair');
        await p.locator('#forecast').waitFor({state:'visible'});
        assert.match(await text('models'),/Earlier card pick/);
        await fits('research matchup');
        for(const key of ['rankings','results','cards']) {
            await p.locator('[data-tab="'+key+'"]').click();
            await p.locator('#panel-'+key).waitFor({state:'visible'});
            await fits('research '+key);
        }
        assert.match(await text('card-total'),/66 picks on 6 cards/);
        await p.locator('#cards-list button').first().click();
        await p.locator('#forecast').waitFor({state:'visible'});
        assert.match(await text('category'),/Recorded card pick/);
        await p.locator('[data-tab="results"]').click();
        assert.equal(await text('count'),'568 correct in 834 fights');
        assert.equal(await text('wilson'),'64.87% to 71.18%');
        assert.deepEqual(log,[]);
        console.log(width+'px. Verified six original tabs, 40 picks, 13 exclusions, transfer to the 66-pick study and all four research tabs.');
    } catch (err) {
        console.error('Browser errors',log);
        throw err;
    } finally {
        await p.close();
    }
}
(async () => {
    const server=await serve();
    const browser=await chromium.launch({headless:true,channel:'chrome'});
    try{
        for(const width of [1366,390])await check(browser,server.url,width);
        // A mixed publication must fail closed, even if the feed is valid JSON.
        const bad=await browser.newPage();
        await bad.route('**/data/ufc-dashboard-20261214.json',route=>route.fulfill({path:path.join(root,'data/ufc-dashboard.json')}));
        await bad.goto(server.url+'elo_project.html#cards');
        await bad.getByText('The UFC snapshot could not be verified. Refresh to retry.').waitFor({timeout:10000});
        assert.equal(await bad.locator('#cards-panel').isVisible(),false);
        console.log('An unrelated weekly data file is rejected.');
    }finally{
        await browser.close();
        server.close();
    }
})().catch(err=>{console.error(err);process.exitCode=1});
