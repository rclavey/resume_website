// Serve the website root and pass its base URL as the first argument.
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const bundled = path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules');
const { chromium } = require(require.resolve('playwright', { paths: [__dirname, bundled] }));
const base = process.argv[2] || 'http://127.0.0.1:8000/';
const directories = ['index.html', 'projects.html', 'lavey_lab.html'];
const sports = [
    ['hockey_predictor.html', 'nhl_cup.html', 'nhl_models.html', 'cup_history.html'],
    ['ufc_research.html', 'elo_project.html'],
    ['march_madness_predictor.html', 'division_1.html', 'nba_predictor.html'],
    ['nfl_predictor.html']
];
const entries = sports.map(group => group[0]);
const tabCounts = { 'hockey_predictor.html': 6, 'elo_project.html': 6, 'march_madness_predictor.html': 5, 'division_1.html': 5, 'nba_predictor.html': 5, 'march_madness_2026.html': 7 };
const targets = links => links.evaluateAll(nodes => nodes.map(a => a.getAttribute('href')));

async function checkBracketNavigation(page) {
    await page.locator('#mm-loading').waitFor({ state: 'hidden' });
    await page.locator('[role="tab"][data-mm-view="players"]').click();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.locator('[role="tab"][data-mm-view="bracket"]').click();
    await page.locator('#bracket-panel').waitFor();
    assert(await page.evaluate(() => {
        const y = document.querySelector('#bracket-panel').getBoundingClientRect().top;
        return y >= document.querySelector('.mm-tabs').getBoundingClientRect().bottom && y < innerHeight;
    }), 'The new section should start below the tabs');
}

async function check(browser, width) {
    const mobile = width <= 1010;
    const page = await browser.newPage({
        viewport: { width, height: 850 }, colorScheme: mobile ? 'dark' : 'light', reducedMotion: 'reduce'
    });
    const menu = page.locator('.lab-nav');
    const toggle = page.locator('.nav-toggle');
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    for (const name of [...directories, ...sports.flat(), 'march_madness_2026.html']) {
        const label = width + 'px ' + name;
        const response = await page.goto(new URL(name, base).href);
        assert.equal(response.status(), 200, label);
        await menu.waitFor({ state: 'attached' });
        if (mobile) await toggle.click();
        else await menu.locator(':scope > a').hover();
        assert.deepEqual(await targets(menu.locator(':scope > ul a:visible')), entries, label + ' dropdown');

        const currentName = name === 'march_madness_2026.html' ? 'march_madness_predictor.html' : name;
        const group = sports.find(pages => pages.includes(currentName));
        if (group || name === 'lavey_lab.html') {
            assert(await menu.evaluate(el => el.classList.contains('in-lab')), label);
            const current = group ? ':scope > ul a[aria-current]' : ':scope > a[aria-current]';
            assert.deepEqual(await targets(menu.locator(current)), [group ? group[0] : name], label + ' active link');
        }
        if (mobile) {
            await page.keyboard.press('Escape');
            assert.equal(await toggle.getAttribute('aria-expanded'), 'false', label);
        } else if (name === 'index.html') {
            const top = menu.locator(':scope > a');
            await top.press('ArrowDown');
            assert.equal(await page.locator(':focus').getAttribute('href'), entries[0]);
            await page.keyboard.press('Escape');
            assert(await menu.locator('ul').isHidden(), 'Escape should close the dropdown');
        }
        if (!group) {
            if (name === 'lavey_lab.html') {
                assert.deepEqual(await targets(page.locator('.basket-records a:visible')), ['nba_predictor.html','division_1.html','march_madness_predictor.html']);
                assert.deepEqual(await targets(page.locator('#nfl a:visible')), ['nfl_predictor.html']);
                assert.match(await page.locator('#nfl .nfl-record').innerText(), /historical replay/i);
            }
            const links = await targets(page.locator('main a[href]:visible:not(.basket-records a, #nfl a)'));
            const sportLinks = links.filter(href => sports.flat().includes(href.split(/[?#]/)[0]));
            assert.deepEqual(sportLinks, entries, label + ' sport links');
        } else if (group.length > 1) {
            const section = page.locator('.sport-path nav');
            assert.deepEqual(await targets(section.locator('a:visible')), group, label + ' section links');
            assert.deepEqual(await targets(section.locator('a[aria-current]')), [currentName], label + ' current section');
        } else if (name === 'nfl_predictor.html') {
            assert(await page.locator('.sport-path a[href="lavey_lab.html"]').isVisible(), label + ' back to Lavey Lab');
        }
        if (mobile && tabCounts[name]) {
            const bar = page.getByRole('tablist');
            assert.equal(await bar.getByRole('tab').count(), tabCounts[name], label + ' visible tabs');
            assert(await bar.evaluate(el => el.scrollWidth <= el.clientWidth + 1), label + ' scrolls sideways');
        }
        if (name === 'march_madness_2026.html') await checkBracketNavigation(page);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), label + ' overflows');
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log(width + 'px. Checked all directories, sport links and section navigation.');
}

async function run() {
    const browser = await chromium.launch({ channel: 'chrome', headless: true });
    try {
        for (const width of [1366, 390]) await check(browser, width);
    } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
