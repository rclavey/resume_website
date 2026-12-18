(() => {
    'use strict';

    // December 17, 2026. Each count covers the same 1,312 regular-season games.
    const games = 1312;
    const data = [
        ["Main forecast", "Main blend", "Averages the previous lineup, projected roster, shot locations and repeat chances. The weights favor accurate probabilities on earlier games.", 714],
        ["Main forecast", "Previous lineup · 56.93% weight", "Starts with the last skaters and starting goalie, removes known departures and estimates minutes. Adds chance creation, finishing, assists and saves above expectation to team ratings.", 711],
        ["Main forecast", "Projected roster · 26.12% weight", "Looks across five skater reports and 18 goalie reports to estimate depth, turnover, scoring and goaltending. Includes a win rating that adjusts more for surprises.", 704],
        ["Main forecast", "Shot locations · 8.52% weight", "Checks if the areas where a team attacks are also where this opponent tends to concede chances. Newer games count more.", 717],
        ["Main forecast", "Repeat chances · 8.44% weight", "A rebound depends on the first shot failing. Decision trees use patterns of repeat shots to correct a team forecast.", 710],
        ["Initial comparisons", "Always home", "Picks the designated home team in every game.", 685],
        ["Initial comparisons", "Original Elo", "One rating per team. Beating a strong opponent adds more points than beating a weak one. The season starts with some movement back toward average.", 698],
        ["Initial comparisons", "Mixed team ratings", "Combines slow and fast reactions to wins and goal margins, regulation results, home ice and rest.", 696],
        ["Initial comparisons", "Shot quality", "Learns the probability that a shot scores using its location, angle, manpower and prior event. Updates separate team ratings for chances, finishing, saves and other results.", 709],
        ["Initial comparisons", "First blend", "Combines projected rosters at 49.06% with shot quality at 50.94%.", 715],
        ["Team strength and schedule", "Two scores", "Estimates offense, defense and game pace to forecast both teams’ goals. Converts possible scorelines and ties into win chances.", 710],
        ["Team strength and schedule", "Standings incentives", "Compares what winning and losing would do to playoff entry, home ice and the division race. Adds the difference to a forecast based on scores.", 703],
        ["Team strength and schedule", "Hours of rest", "Measures the time between scheduled starts. Other trials also estimated distance, time zones and altitude.", 699],
        ["Team strength and schedule", "Team skills estimated together", "Updates the entire league together. A strong performance against one opponent can change how the model interprets other results involving that opponent.", 716],
        ["Team strength and schedule", "Neural study · linear control", "The networks tried to learn what to remember from recent games. The winning control in this family used ten team skill differences and rest in a simple linear formula.", 710],
        ["Team strength and schedule", "Sudden changes in form", "Tracks many plausible versions of a team’s strength, allowing gradual change and occasional large jumps. Averages over the possibilities.", 715],
        ["Team strength and schedule", "Newer shot estimates", "Compares older shot values with a three-season estimate that asks whether an attempt reaches the net and then whether it goes in.", 711],
        ["Alternative blends", "Half first, half main", "Gives equal weight to the first blend and the main blend.", 712],
        ["Alternative blends", "New models only", "Refits the blend with only the ten new candidates eligible.", 712],
        ["Alternative blends", "Equal weights", "Gives each of the 14 candidate forecasts one vote of equal size when averaging probabilities.", 704],
        ["Alternative blends", "Moving weights · selected by probability error", "Raises a model’s weight after good past probabilities. Its settings were chosen for low probability error on earlier games.", 711],
        ["Alternative blends", "Moving weights · selected by correct picks", "Also changes weights using past probability errors. Chooses the update speed for the most correct picks on earlier games.", 712],
        ["Alternative blends", "Constrained neural forecast", "Lets a neural network make small adjustments to the shot-based forecast using prior game sequences.", 712],
        ["Alternative blends", "Neural control", "Uses the team forecast as a reference without the learned sequence correction.", 708],
        ["Alternative blends", "Half neural", "Averages the constrained network forecast and the original shot-quality forecast.", 711],
        ["Coaches, turnovers and shots", "Coaching changes", "Uses changes visible in prior reports and checks the coach’s past record against expectations.", 693],
        ["Coaches, turnovers and shots", "Standings control", "Repeats the standings forecast so the coach experiment has a direct reference.", 703],
        ["Coaches, turnovers and shots", "Turnovers", "Uses both teams’ shares of takeaways and giveaways, including defensive-zone losses, to reduce differences in how arenas record events.", 712],
        ["Coaches, turnovers and shots", "Original shot control", "Reuses the frozen shot model to measure what changes when shot values are updated.", 709],
        ["Coaches, turnovers and shots", "Simple shot correction", "Rechecks whether earlier shots went in as often as expected and adjusts the level and spread of the estimates.", 711],
        ["Coaches, turnovers and shots", "Shot location correction · 180 days", "Updates shot danger using distance, position, rebounds and manpower. Evidence loses half its weight in 180 days.", 713],
        ["Coaches, turnovers and shots", "Shot location correction · 60 days", "Updates shot danger using distance, position, rebounds and manpower. Evidence loses half its weight in 60 days.", 713],
        ["Coaches, turnovers and shots", "Shot location correction · 540 days", "Updates shot danger using distance, position, rebounds and manpower. Evidence loses half its weight in 540 days.", 712],
        ["Coaches, turnovers and shots", "Host rink · 180 days", "Updates shot danger using distance, position, rebounds and manpower. Evidence loses half its weight in 180 days. Also accounts for the host rink.", 713],
        ["Matchups", "Team-only shots", "The strength signal combines 25% adjusted attempts, 50% chance quality and 25% capped regulation margin. The same team strength applies against every opponent.", 732],
        ["Matchups", "Shots · optional matchup", "The strength signal combines 25% adjusted attempts, 50% chance quality and 25% capped regulation margin. Averages versions with and without a lasting edge against particular opponents.", 730],
        ["Matchups", "Shots · forced matchup", "The strength signal combines 25% adjusted attempts, 50% chance quality and 25% capped regulation margin. Always allows a separate effect for this pair of opponents.", 730],
        ["Matchups", "Goals · team only", "Estimates strength from regulation goal margins capped at five. The same team strength applies against every opponent.", 709],
        ["Matchups", "Goals · optional matchup", "Estimates strength from regulation goal margins capped at five. Averages versions with and without a lasting edge against particular opponents.", 711],
        ["Matchups", "Goals · forced matchup", "Estimates strength from regulation goal margins capped at five. Always allows a separate effect for this pair of opponents.", 713],
        ["Shot volume, quality and finishing", "Fixed shot values · equal weights", "Tracks shot volume, quality and finishing separately, each with its own memory. Averages 2,048 settings equally.", 725],
        ["Shot volume, quality and finishing", "Fixed shot values · full likelihood", "Tracks shot volume, quality and finishing separately, each with its own memory. Gives the greatest weight to settings that explained earlier seasons best.", 715],
        ["Shot volume, quality and finishing", "Fixed shot values · discounted evidence", "Tracks shot volume, quality and finishing separately, each with its own memory. Reduces the influence of old evidence and extreme weights.", 727],
        ["Shot volume, quality and finishing", "Fixed shot values · uncertainty", "Tracks shot volume, quality and finishing separately, each with its own memory. Also lets uncertainty in each skill change the final odds.", 727],
        ["Shot volume, quality and finishing", "Daily shot values · equal weights", "Tracks shot volume, quality and finishing separately, each with its own memory. Averages 2,048 settings equally.", 726],
        ["Shot volume, quality and finishing", "Daily shot values · full likelihood", "Tracks shot volume, quality and finishing separately, each with its own memory. Gives the greatest weight to settings that explained earlier seasons best.", 711],
        ["Shot volume, quality and finishing", "Daily shot values · discounted evidence", "Tracks shot volume, quality and finishing separately, each with its own memory. Reduces the influence of old evidence and extreme weights.", 727],
        ["Shot volume, quality and finishing", "Daily shot values · uncertainty", "Tracks shot volume, quality and finishing separately, each with its own memory. Also lets uncertainty in each skill change the final odds.", 727],
        ["Moving players", "Chances · club alone", "Weights chance quality most heavily. Attributes performance to clubs only.", 725],
        ["Moving players", "Chances · skaters · six games", "Weights chance quality most heavily. Lets part of a club’s strength follow its skaters when they move. Projects players from the previous six lineups.", 732],
        ["Moving players", "Chances · skaters · last game", "Weights chance quality most heavily. Lets part of a club’s strength follow its skaters when they move. Carries the last observed lineup forward.", 722],
        ["Moving players", "Chances · goalie · six games", "Weights chance quality most heavily. Separates the starter’s estimated contribution from the club’s. Projects players from the previous six lineups.", 722],
        ["Moving players", "Chances · goalie · last game", "Weights chance quality most heavily. Separates the starter’s estimated contribution from the club’s. Carries the last observed lineup forward.", 727],
        ["Moving players", "Chances · both · six games", "Weights chance quality most heavily. Separates the club, skaters and goalie, letting player estimates follow a move. Projects players from the previous six lineups.", 731],
        ["Moving players", "Chances · both · last game", "Weights chance quality most heavily. Separates the club, skaters and goalie, letting player estimates follow a move. Carries the last observed lineup forward.", 720],
        ["Moving players", "Goals · club alone", "Weights regulation margin most heavily. Attributes performance to clubs only.", 705],
        ["Moving players", "Goals · skaters · six games", "Weights regulation margin most heavily. Lets part of a club’s strength follow its skaters when they move. Projects players from the previous six lineups.", 708],
        ["Moving players", "Goals · skaters · last game", "Weights regulation margin most heavily. Lets part of a club’s strength follow its skaters when they move. Carries the last observed lineup forward.", 710],
        ["Moving players", "Goals · goalie · six games", "Weights regulation margin most heavily. Separates the starter’s estimated contribution from the club’s. Projects players from the previous six lineups.", 705],
        ["Moving players", "Goals · goalie · last game", "Weights regulation margin most heavily. Separates the starter’s estimated contribution from the club’s. Carries the last observed lineup forward.", 702],
        ["Moving players", "Goals · both · six games", "Weights regulation margin most heavily. Separates the club, skaters and goalie, letting player estimates follow a move. Projects players from the previous six lineups.", 702],
        ["Moving players", "Goals · both · last game", "Weights regulation margin most heavily. Separates the club, skaters and goalie, letting player estimates follow a move. Carries the last observed lineup forward.", 714]
    ];
    const weights = [0.569268526990169, 0.26118256313721977, 0.08518129598998897, 0.08436761388262225];
    const initial = [54, 48, 61, 53];
    const labels = ['Previous lineup', 'Projected roster', 'Shot locations', 'Repeat chances'];
    const byId = id => document.getElementById(id);
    function element(tag, text, className) {
        const node = document.createElement(tag);
        if (text) node.textContent = text;
        if (className) node.className = className;
        return node;
    }

    const controls = labels.map((name, index) => {
        const row = element('div', null, 'model-slider');
        const input = element('input');
        input.type = 'range';
        input.id = 'estimate-' + index;
        input.min = 0;
        input.max = 100;
        input.value = initial[index];
        const label = element('label', name);
        label.htmlFor = input.id;
        const weight = element('span', (100 * weights[index]).toFixed(2) + '%');
        weight.prepend(element('span', 'Weight ', 'sr-only'));
        label.append(weight);
        const value = element('span');
        value.setAttribute('aria-hidden', 'true');
        row.append(label, input, value);
        byId('models').append(row);
        input.addEventListener('input', calculate);
        return { input, value };
    });

    function calculate() {
        let chance = 0;
        controls.forEach(({ input, value }, index) => {
            value.textContent = input.value + '%';
            input.setAttribute('aria-valuetext', input.value + '% home win chance');
            chance += Number(input.value) * weights[index];
        });
        const result = chance.toFixed(2) + '%';
        byId('answer').value = result;
        byId('away').textContent = 'Away ' + (100 - chance).toFixed(2) + '%';
        byId('fill').style.width = result;
    }
    byId('reset').addEventListener('click', () => {
        controls.forEach(({ input }, index) => { input.value = initial[index]; });
        calculate();
    });
    calculate();

    const search = byId('q');
    const family = byId('filter');
    const results = byId('results');
    const more = byId('all');
    const limit = 8;
    for (const name of new Set(data.map(row => row[0]))) {
        family.add(new Option(name, name));
    }

    function render(expanded = false) {
        const query = search.value.toLowerCase().trim().split(/\s+/);
        const matched = data.filter(([group, title, info, count]) => {
            if (family.value && family.value !== group) return false;
            const text = [group, title, info, count].join(' ').toLowerCase();
            return query.every(word => text.includes(word));
        });
        const visible = expanded ? matched : matched.slice(0, limit);
        byId('summary').textContent = matched.length
            ? 'Showing ' + visible.length + ' of ' + matched.length + (matched.length === 1 ? ' forecast' : ' forecasts') + ' · 2025-26'
            : 'No matching forecasts. Try another term or clear the filters.';
        results.replaceChildren();
        for (const [group, title, info, count] of visible) {
            const item = element('li');
            const line = element('div', null, 'model-row');
            const rate = (count / games * 100).toFixed(2);
            line.append(element('span', group), element('strong', count + ' right · ' + rate + '%'));
            item.append(line, element('h3', title), element('p', info));
            results.append(item);
        }
        more.hidden = matched.length <= limit;
        more.setAttribute('aria-expanded', String(expanded));
        more.textContent = expanded ? 'Show fewer' : 'Show all ' + matched.length + ' forecasts';
    }
    search.addEventListener('input', () => render());
    family.addEventListener('change', () => render());
    byId('clear').addEventListener('click', () => {
        search.value = '';
        family.value = '';
        render();
        search.focus();
    });
    more.addEventListener('click', () => {
        const expanding = more.getAttribute('aria-expanded') !== 'true';
        render(expanding);
        if (expanding) {
            const firstNew = results.children[limit].querySelector('h3');
            firstNew.tabIndex = -1;
            firstNew.focus({ preventScroll: true });
        } else {
            search.focus();
        }
    });
    render();
})();
