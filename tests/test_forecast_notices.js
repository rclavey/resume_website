// Start a local server in the website root, then run this file with its base URL.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const bundled = path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules');
const {chromium} = require(require.resolve('playwright', {paths: [__dirname, bundled]}));
const base = process.argv[2] || 'http://127.0.0.1:8000/';
const message = 'This is not betting advice.';
const cases = [
    'lavey_lab.html#nhl', 'hockey_predictor.html#upcoming', 'hockey_predictor.html#matchup/2026020869',
    'nhl_cup.html#standings', 'nhl_cup.html?date=20261217#team-path', 'nhl_models.html#drop',
    'cup_history.html', 'ufc_research.html#scenario', 'ufc_research.html#cards',
    'elo_project.html#cards', 'march_madness_predictor.html', 'march_madness_2026.html#bracket',
    'division_1.html#compare', 'nba_predictor.html#history', 'nfl_predictor.html'
];
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const pages = new Set(cases.map(c => c.split(/[?#]/)[0]));
for (const [,name] of read('header.html').split('class="lab-nav"')[1].split('</ul>')[0].matchAll(/href="([^"]+\.html)"/g)) {
    assert(pages.has(name), 'Check for forecast data and add a test for '+name);
}
for(const name of pages) {
    const html = read(name);
    assert(html.includes('<aside class="forecast-notice" role="note">'+message+'</aside>'),name);
}
async function run() {
    const browser = await chromium.launch({channel:'chrome',headless:true});
    try {
        for (const width of [1366,390]) {
            const page = await browser.newPage({viewport:{width,height:850},colorScheme:width<600?'dark':'light',reducedMotion:'reduce'});
            page.setDefaultTimeout(15000);
            const errors = [];
            page.on('pageerror',e=>errors.push(e.message));
            for (const pageName of [...cases,'projects.html','performiq.html']) {
                const url = new URL(pageName,base);
                url.searchParams.set('check','notice-20261223-'+cases.indexOf(pageName));
                const res = await page.goto(url.href);
                assert.equal(res.status(),200,pageName);
                await page.waitForSelector('nav.site-nav');
                const note = page.getByText(message,{exact:true});
                assert.equal(await note.count(),1,pageName);
                assert(await note.isVisible(),pageName);
                if(!cases.includes(pageName)) continue;
                for(const scroll of [false,true]) {
                    const check = await page.evaluate(async scroll => {
                        const el = document.querySelector('body > .forecast-notice');
                        if(scroll) window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'});
                        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
                        const rect=el.getBoundingClientRect();
                        const bar=document.querySelector('body > header').getBoundingClientRect();
                        const tabs=document.querySelector('.hp-tabs, .dashboard-tabs, .mm-tabs, .basket-tabs, .nfl-tabs');
                        return [rect.top===0, rect.height>=24, rect.bottom<=bar.top+1,
                            document.elementFromPoint(innerWidth/2,rect.height/2)===el,
                            !tabs || !tabs.offsetHeight || tabs.getBoundingClientRect().top>=bar.bottom-1,
                            document.documentElement.scrollWidth<=innerWidth+1];
                    },scroll);
                    assert.deepEqual(check,Array(6).fill(true),width+' '+pageName+' after scroll='+scroll+' '+JSON.stringify(check));
                }
            }
            assert.deepEqual(errors,[]);
            console.log(width+'px. Notices passed on all '+pages.size+' sports pages, including direct links, plus both summary pages.');
            await page.close();
        }
    } finally { await browser.close(); }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
