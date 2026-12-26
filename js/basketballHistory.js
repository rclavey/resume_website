(() => {
  'use strict';

  const titles = {march: 'Men’s NCAA tournament', d1: 'Men’s Division I', nba: 'NBA regular season', postseason: 'NBA play-ins and playoffs'};
  const scope = {
    march: 'Ratings were frozen before the First Four. Each pick uses the two teams that actually met.',
    d1: 'Includes conference tournaments. The national tournament, exhibitions and games against teams outside Division I are excluded.',
    nba: 'The model converts a projected scoring margin into a win probability using team strength, rest, earlier box scores and projected rotations.',
    postseason: 'The regular-season choice carries over to play-ins and playoffs. Each game uses results available before that date.'
  };
  const names = {
    elo:'Team Elo', glicko:'Team Glicko', seed:'Seed only', seed_curve:'Seed curve', seed_blend:'Seed blend',
    seed_plus:'Seed and efficiency', seed_equal:'Equal seed blend', march_stack:'Tournament stack',
    margin:'Simple margin', venue:'Home court', points:'Projected margin', court_stack:'Basketball stack',
    court_mean:'Basketball mean', stack9:'Nine-model stack', mean9:'Nine-model mean', player_team:'Player and team',
    player_blend:'Player blend', efficiency:'Adjusted efficiency', full:'Full logistic', boost:'Gradient boosting',
    forest:'Random forest', calibrated:'Calibrated ratings', gaussian:'Gaussian margin', form:'Team form',
    quality:'Shot and box quality', player:'Player ratings', logistic:'Logistic regression',
    parsimonious:'Compact logistic', adjusted:'Adjusted box model', recent:'Recent seasons'
  };
  const nbaNames = {
    ATL:'Atlanta Hawks', BKN:'Brooklyn Nets', BOS:'Boston Celtics', CHA:'Charlotte Hornets', CHI:'Chicago Bulls',
    CLE:'Cleveland Cavaliers', DAL:'Dallas Mavericks', DEN:'Denver Nuggets', DET:'Detroit Pistons', GSW:'Golden State Warriors',
    HOU:'Houston Rockets', IND:'Indiana Pacers', LAC:'Los Angeles Clippers', LAL:'Los Angeles Lakers', MEM:'Memphis Grizzlies',
    MIA:'Miami Heat', MIL:'Milwaukee Bucks', MIN:'Minnesota Timberwolves', NOP:'New Orleans Pelicans', NYK:'New York Knicks',
    OKC:'Oklahoma City Thunder', ORL:'Orlando Magic', PHI:'Philadelphia 76ers', PHX:'Phoenix Suns', POR:'Portland Trail Blazers',
    SAC:'Sacramento Kings', SAS:'San Antonio Spurs', TOR:'Toronto Raptors', UTA:'Utah Jazz', WAS:'Washington Wizards'
  };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  const name = key => names[key] || key;
  const num = n => Number(n).toFixed(4);
  const count = n => Number(n).toLocaleString('en-US');
  const pct = (n, digits = 2) => (n * 100).toFixed(digits) + '%';
  const signed = (n, digits = 4) => (n < 0 ? '−' : '+') + Math.abs(n).toFixed(digits);
  const pp = n => signed(n * 100, 2) + ' pp';
  const interval = x => pct(x.low95) + ' to ' + pct(x.high95);
  const season = date => Number(date.slice(0,4)) + Number(Number(date.slice(5,7)) > 8);
  const picked = (p, a, b) => p >= 5e6 ? a : b;
  const correct = (g, i = 5) => (g[i] >= 5e6) === (g[3] > g[4]);
  const options = entries => entries.map(([k,v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('');

  function table(headers, rows, active = -1) {
    return `<div class="scroll" tabindex="0"><table><thead><tr>${headers.map(h => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((row,i) => `<tr${i === active ? ' class="sel"' : ''}>${row.map(v => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  function seasonChart(annual, label) {
    const low = Math.max(0, Math.floor(20 * Math.min(...annual.map(([m,b]) => Math.min(m.low95,b.accuracy)))) / 20 - .025);
    const high = Math.min(1, Math.ceil(20 * Math.max(...annual.map(([m,b]) => Math.max(m.high95,b.accuracy)))) / 20 + .025);
    const pos = n => pct((n-low)/(high-low));
    const bands = annual.map(([m,b]) => {
      const text = `${m.period}, ${m.correct} of ${m.n} correct, 95% interval ${interval(m)}, ${label} ${pct(b.accuracy)}`;
      return `<div class="band" role="img" title="${esc(text)}" aria-label="${esc(text)}">
        <span>${esc(m.period)}</span><div class="track">
          <div class="range" style="left:${pos(m.low95)};width:${pct((m.high95-m.low95)/(high-low))}"></div>
          <span class="tick" style="left:${pos(b.accuracy)}"></span><span class="dot" style="left:${pos(m.accuracy)}"></span>
        </div><b>${pct(m.accuracy,1)}</b></div>`;
    }).join('');
    return `<div class="head"><h3>Accuracy by season</h3><div class="row">
        <span class="legend"><b></b>Selected model</span><span class="legend"><i></i>${esc(label)}</span></div></div>
      <div class="chart">${bands}<div class="band" aria-hidden="true"><span></span><div class="axis">
        ${[low,(low+high)/2,high].map(x => `<span>${pct(x,1)}</span>`).join('')}</div></div></div>
      <p class="sub">Bands show 95% Wilson intervals, which assume independent games. Seasons are labeled by ending year.</p>
      <details><summary>Season scores</summary>${table(['Season','Correct / games','Accuracy','Wilson 95%',label + ' accuracy','Brier','Log loss','AUC'],
        annual.map(([m,b]) => [m.period, count(m.correct)+' / '+count(m.n), pct(m.accuracy), interval(m), pct(b.accuracy), num(m.brier),num(m.logloss),num(m.auc)]))}</details>`;
  }

  function compare(data, task, key) {
    const a = data[task];
    const pooled = a.rows.filter(r => r.period === 'pooled');
    const m = pooled.find(r => r.locked);
    const b = pooled.find(r => r.model === key);
    const pair = a.paired.find(r => r.reference === key);
    const annual = a.rows.filter(r => r.locked && r.period !== 'pooled').sort((x,y) => x.period-y.period)
      .map(r => [r, a.rows.find(v => v.period === r.period && v.model === key)]);
    const metrics = [['accuracy','Accuracy',1],['brier','Brier',-1],['logloss','Log loss',-1],['auc','ROC AUC',1]]
      .map(([field,title,dir]) => {
        const d = m[field]-b[field];
        const isPct = field === 'accuracy';
        return `<div><span class="sub">${title} ${dir === 1 ? '↑' : '↓'}</span>
          <strong class="value">${isPct ? pct(m[field]) : num(m[field])}</strong>
          <span class="sub ${d === 0 ? '' : d*dir > 0 ? 'good' : 'bad'}">${isPct ? pp(d) : signed(d)} vs ${esc(name(key))}</span></div>`;
      }).join('');
    const rows = [[name(m.model)+' · selected',m],[name(key),b]];
    const extra = {march:['Rankings blend',data.ranking],postseason:['Series specialist',data.playoff],
      nba:['Prior-day status',data.status?.find(r => r.model.startsWith('fixed_'))]}[task];
    if (extra?.[1]) rows.push([extra[0]+' · exploratory',extra[1]]);
    for (const r of data.nhl || []) {
      if (r.window === 'five' && ['sides','primary'].includes(r.model))
        rows.push([r.model === 'sides' ? 'NHL · Player and team Glicko' : 'NHL · Lineup and shots',r]);
    }
    return `<div class="card"><div class="metrics">${metrics}</div>
      <p>${count(m.correct)} of ${count(m.n)} picks correct from ${esc(m.start)} to ${esc(m.end)}. The 95% Wilson interval is ${interval(m)}. ${scope[task]}</p>
      <p class="note">When the picks differed, ${esc(name(m.model))} won ${count(pair.model_only)} and ${esc(name(key))} won ${count(pair.reference_only)}.
        The paired 95% interval for the accuracy difference is ${pp(pair.accuracy_low)} to ${pp(pair.accuracy_high)}.
        We resampled ${task === 'march' ? 'whole tournaments. Five tournaments leave considerable uncertainty.' : 'calendar weeks within seasons.'}</p>
      <p class="sub">Accuracy differences are in percentage points (pp). Higher accuracy and AUC are better. Lower Brier and log loss are better.</p>
      </div><div class="card">${seasonChart(annual,name(key))}</div>
      <div class="card"><h3>Five seasons side by side</h3>
      ${table(['Model','Correct / games','Accuracy','Wilson 95%','Brier','Log loss','AUC'],rows.map(([label,r]) =>
        [label,count(r.correct)+' / '+count(r.n),pct(r.accuracy),interval(r),num(r.brier),num(r.logloss),num(r.auc)]),0)}
      <p class="sub">AUC measures how well probabilities rank first-listed teams that won versus those that lost.
        ${data.nhl?.length ? 'Hockey provides context across sports. Four seasons helped develop the NHL Glicko model.' : ''}
        ${extra?.[1] ? 'Exploratory scores reuse the test period.' : ''}</p></div>`;
  }

  function studies(a, task) {
    const full = a.dev.map(r => {
      const t = a.rows.find(x => x.period === 'pooled' && x.model === r.model);
      return [name(r.model)+(t.locked ? ' · selected' : ''),pct(r.accuracy),pct(t.accuracy),num(t.brier),num(t.logloss),num(t.auc)];
    });
    return `<div class="card"><details><summary>Calibration by confidence</summary>
      <p>How often did the selected model’s favorite win at each confidence level?</p>
      ${table(['Confidence','Games','Average forecast','Win rate','Wilson 95%'],a.cal.map(c =>
        [pct(c.bin_low,0)+' to '+pct(c.bin_high,0),count(c.n),pct(c.confidence),pct(c.accuracy),interval(c)]))}
      </details><details><summary>All ${full.length} models in the primary study</summary>
      <p>The order comes from development scores for seasons ending in 2015 to 2021. Testing covers 2022 to 2026.
       ${task === 'postseason' ? 'The selection came from regular-season development.' : 'Selection used all four measures before testing.'}</p>
      ${table(['Model','Development accuracy','Test accuracy','Test Brier','Test log loss','Test AUC'],full,a.dev.findIndex(r => r.model === a.pick))}
      </details></div>`;
  }

  function download(games,task,model) {
    const rows = [['date','season','team_a','team_b','site','score_a','score_b','model','probability_a','pick','correct','elo_probability_a','elo_pick','elo_correct']];
    for (const g of games) {
      const [date,a,b,u,v,p,e,h] = g;
      rows.push([date,season(date),a,b,h ? 'home_a' : 'neutral',u,v,model,(p/1e7).toFixed(7),
        picked(p,a,b),Number(correct(g)),(e/1e7).toFixed(7),picked(e,a,b),Number(correct(g,6))]);
    }
    const cell = value => {
      const text = String(value).replace(/"/g,'""');
      return '"' + (/^\s*[=+@-]/.test(text) ? "'" : '') + text + '"';
    };
    const csv = rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
    const url = URL.createObjectURL(new Blob([csv], {type:'text/csv;charset=utf-8'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'lavey-lab-' + task + '-games.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  function logPanel(panel,a,task) {
    const size = 15;
    let page = 0, filtered = [];
    const years = [...new Set(a.games.map(g => season(g[0])))].sort((x,y) => y-x);
    const nba = task === 'nba' || task === 'postseason';
    panel.innerHTML = `<div class="head"><h3>${esc(name(a.pick))}</h3>
      <button type="button" data-export>Download filtered CSV</button></div>
      <p>Historical replay. Scores follow team order. ${task === 'march' ? 'All games were on neutral courts.' : 'The home team appears first unless the court is neutral.'}
      A 50% tie goes to the first team. The game log always compares against Elo.</p>
      <div class="controls"><label>Team<input type="search" data-team placeholder="${nba ? 'Team or abbreviation' : 'All teams'}"></label>
      <label>Season<select data-season><option value="">All seasons</option>${options(years.map(y => [y,y]))}</select></label>
      <label>Result<select data-grade>${options([['all','All games'],['hit','Correct picks'],['miss','Missed picks'],['split','Different from Elo'],['gain','Only the model correct'],['loss','Only Elo correct']])}</select></label></div>
      <div class="head"><span class="sub" data-count aria-live="polite"></span><div class="row">
        <button type="button" data-prev>Previous</button><button type="button" data-next>Next</button></div></div><div data-games></div>`;
    const el = k => panel.querySelector('[data-'+k+']');
    const lookup = team => (team + (nba ? ' ' + (nbaNames[team] || '') : '')).toLowerCase();
    const indexed = a.games.map(g => [g,lookup(g[1]),lookup(g[2]),String(season(g[0]))]);

    function showPage() {
      const start = page*size, n = filtered.length;
      el('prev').disabled = !page;
      el('next').disabled = start+size >= n;
      el('export').disabled = !n;
      el('count').textContent = n ? `${count(start+1)} to ${count(Math.min(start+size,n))} of ${count(n)} games` : 'No matching games';
      el('games').innerHTML = n ? table(['Date','Matchup','Pick','Confidence','Elo pick','Final','Grade'],
        filtered.slice(start,start+size).map(g => {
          const [date,a,b,u,v,p,e,h] = g;
          return [date,a+' vs '+b+(!h && task !== 'march' ? ' (neutral)' : ''),picked(p,a,b),
            pct(Math.max(p,1e7-p)/1e7,1),picked(e,a,b),u+' to '+v,correct(g) ? 'Hit' : 'Miss'];
        })) : '';
    }
    function filter() {
      const q = el('team').value.trim().toLowerCase();
      const year = el('season').value, grade = el('grade').value;
      filtered = [];
      for (const [g,left,right,y] of indexed) {
        if ((year && year !== y) || (q && !left.includes(q) && !right.includes(q))) continue;
        const win = correct(g), elo = correct(g,6);
        if ({all:true, hit:win, miss:!win, split:win !== elo, gain:win && !elo, loss:!win && elo}[grade]) filtered.push(g);
      }
      page = 0;
      showPage();
    }
    el('team').oninput = el('season').onchange = el('grade').onchange = filter;
    el('next').onclick = () => {page++; showPage();};
    el('prev').onclick = () => {page--; showPage();};
    el('export').onclick = () => download(filtered,task,a.pick);
    filter();
  }

  window.initBasketballHistory = (data, initialTask) => {
    const history = document.getElementById('history-panel');
    const log = document.getElementById('log-panel');
    const tasks = Object.keys(titles).filter(k => data[k]?.games);
    if (!history || !log || !tasks.length) return;
    const nbaSwitch = tasks.includes('nba') && tasks.includes('postseason');
    const switches = nbaSwitch ? `<div class="row" role="group" aria-label="NBA games">
      <button type="button" data-season-type="nba">Regular season</button>
      <button type="button" data-season-type="postseason">Play-ins and playoffs</button></div>` : '';
    function frame(panel, label) {
      panel.innerHTML = `<div class="card"><div class="head"><h2>${esc(label)}</h2>${switches}</div><div data-settings></div></div><div data-results></div>`;
      for (const btn of panel.querySelectorAll('[data-season-type]')) {
        btn.onclick = () => select(btn.dataset.seasonType);
      }
    }
    function select(task) {
      const a = data[task];
      for (const panel of [history,log]) {
        for (const btn of panel.querySelectorAll('[data-season-type]')) {
          btn.setAttribute('aria-pressed', String(task === btn.dataset.seasonType));
        }
      }
      const refs = a.paired.filter(r => r.reference !== 'absolute');
      const settings = history.querySelector('[data-settings]');
      settings.innerHTML = `<div class="head"><div><p class="sub">${esc(titles[task])} · Historical replay</p>
        <h3>${esc(name(a.pick))}</h3></div><label>Compare with<select>${options(refs.map(r => [r.reference,name(r.reference)]))}</select></label></div>
        <p class="sub">These games were reconstructed from past results. The picks were never issued in advance.</p>`;
      const selector = settings.querySelector('select');
      selector.value = task === 'march' ? 'seed' : 'elo';
      const results = history.querySelector('[data-results]');
      results.innerHTML = `<div data-comparison></div>${studies(a,task)}`;
      selector.onchange = () => {results.querySelector('[data-comparison]').innerHTML = compare(data,task,selector.value);};
      selector.onchange();
      log.querySelector('[data-settings]').innerHTML = `<p class="sub">${esc(titles[task])} · Seasons ending 2022 to 2026</p>`;
      const logResults = log.querySelector('[data-results]');
      logResults.innerHTML = '<div class="card"></div>';
      logPanel(logResults.firstElementChild,a,task);
    }
    frame(history,'Historical model comparison');
    frame(log,'Historical game log');
    select(tasks.includes(initialTask) ? initialTask : tasks[0]);
  };
})();
