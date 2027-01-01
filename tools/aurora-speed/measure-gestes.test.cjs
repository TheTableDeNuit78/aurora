// node --test tools/aurora-speed/measure-gestes.test.cjs (5-GESTE-SOUS-LE-BORD-F3, window 3, 24 Dec 2026) — what a gesture's probe counts as
// come: its real function, in a stand-in page. The measured window is 681 px high and the grid of Films starts lower: an effect down there
// never came, and four gestures of the fourth series had no time at all.
'use strict';
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const { gesteDansLaPage, jouer, SUITE_1 } = require('./measure-gestes.cjs');
const { TOUT, amener, gesteDansLaListe } = require('./measure-listes.cjs');
const { lire } = require('./measure-vitrine.cjs');
const { missingSteps } = require('./missing-steps.cjs');
const { ownClock } = require('./page-clock.cjs');

/** Every probe whose page may hold the grid of the posters or of the channels. */
const GRID_PROBES = {
    gestes: gesteDansLaPage,
    listes: gesteDansLaListe,
    'suite-4': require('./gestures-f6/measure-suite-4.cjs').gesteDansLaPage,
    'direct-guide': require('./measure-direct-guide.cjs').gesteDansLaPage,
    pages: require('./measure-pages.cjs').etapeDansLaPage,
};
/** Those that say what moved last, too. */
const NAMING = ['gestes', 'listes', 'direct-guide'];
/** Every probe that says when the page last moved: the same watch, written in each (a function sent to the page brings nothing with it). */
const PROBES = {
    ...GRID_PROBES,
    chaine: require('./measure-chaine.cjs').gesteDansLaPage,
    fiches: require('./gestures-f4/gestes-fiche/measure-fiches.cjs')
        .gesteDansLaPage,
    m3u: require('./measure-m3u.cjs').gesteDansLaPage,
    'suite-5': require('./gestures-f6/measure-suite-5.cjs').gesteDansLaPage,
};

/**
 * A tab whose click puts, 50 ms later, one card at `top` in a window 681 px high; 250 ms after it, `gone` goes away, `moves` goes from its place into
 * another one and `later` comes; what the probe says of it; `forced`, the places it asked for in the middle of the page's work, each
 * of which makes the page lay itself out once more;
 * `early`, whether it watched the page before the card was there; and `came`, when `gone` went away. The first place asked for after that takes
 * `slow` ms, as the layout of a change does.
 * `rested`: how long the pointer was on the tab when the click came, null if it never came over it.
 * `already` was in the page before the click; `comes` comes with the card; `noted` is the film a suite starred before.
 * A picture of `later` marked `data-loads` is there 20 ms after it comes: asked for 60 ms after the click, received at 290.
 * `hand`: what the mouse did, each with its ms since the first.
 */
async function play(
    top,
    {
        hidden = false,
        gone,
        later = '',
        slow = 0,
        already = '',
        comes = '',
        moves,
        noted,
        probe = gesteDansLaPage,
        ...gesture
    } = {}
) {
    const { window } = new JSDOM(
        '<body><button id="films">Films</button><div class="grid-list__spacer"></div><p>1</p>' +
            `${already}</body>`,
        { runScripts: 'outside-only', pretendToBeVisual: true }
    );
    const clock = ownClock(window);
    try {
        window.innerHeight = 681;
        window.innerWidth = 1264;
        window.__noteSonde = noted;
        let watching = false;
        let forced = 0;
        let early = false;
        let clicked = 0;
        let over = null;
        let came = 0;
        let dirty = false;
        const hand = [];
        for (const type of ['pointerenter', 'pointerdown', 'click'])
            window.document.addEventListener(
                type,
                () => {
                    clicked = window.performance.now();
                    hand.push([type, clicked]);
                },
                true
            );
        window.MutationObserver = class extends window.MutationObserver {
            observe(...asked) {
                early ||= !window.document.querySelector('.card');
                super.observe(...asked);
            }
            constructor(heard) {
                super((...changes) => {
                    watching = true;
                    heard(...changes);
                    watching = false;
                });
            }
        };
        // Nor has jsdom any pointer: the sheets' probe comes over its target first.
        window.PointerEvent ??= window.MouseEvent;
        // jsdom has no layout, and says '' of an opacity where Chromium says 1.
        window.Element.prototype.getBoundingClientRect = function () {
            if (watching) forced++;
            if (dirty) {
                dirty = false;
                clock.works(slow);
            }
            const at = { card: top, below: 5000 }[this.className] ?? 10;
            return {
                width: 100,
                height: 150,
                top: at,
                bottom: at + 150,
                left: 0,
                right: 100,
                x: 0,
                y: at,
            };
        };
        pictures(window);
        // Nor any list of what the network gave.
        window.performance.setResourceTimingBufferSize = () => undefined;
        window.performance.getEntriesByName = () => [
            { startTime: clicked + 60, responseEnd: clicked + 290 },
        ];
        const style = window.getComputedStyle.bind(window);
        window.getComputedStyle = (element) => {
            const { visibility, display, opacity } = style(element);
            return { visibility, display, opacity: opacity || '1' };
        };
        window.document
            .getElementById('films')
            .addEventListener(
                'pointerenter',
                () => (over = window.performance.now())
            );
        window.document.getElementById('films').onclick = () =>
            window.setTimeout(() => {
                const card = window.document.createElement('div');
                card.className = 'card';
                if (hidden) card.style.visibility = 'hidden';
                window.document.body.append(card);
                card.insertAdjacentHTML('afterend', comes);
                window.setTimeout(() => {
                    if (gone) window.document.querySelector(gone).remove();
                    if (moves) {
                        const [what, into] = moves.map((part) =>
                            window.document.querySelector(part)
                        );
                        into.append(what);
                    }
                    window.document.body.insertAdjacentHTML('beforeend', later);
                    for (const picture of window.document.querySelectorAll(
                        '[data-loads]'
                    ))
                        window.setTimeout(
                            () =>
                                picture.dispatchEvent(new window.Event('load')),
                            20
                        );
                    came = window.performance.now() - clicked;
                    dirty = slow > 0;
                }, 250);
            }, 50);
        const asked = JSON.stringify({
            geste: 'films',
            sur: '#films',
            vu: '.card',
            // The same, as measure-pages.cjs names them.
            ecran: 'films',
            cible: '#films',
            contenu: '.card',
            ...gesture,
        });
        const said = await clock.until(window.eval(`(${probe})(${asked})`));
        return {
            ...said,
            early,
            forced,
            came,
            rested: over === null ? null : clicked - over,
            hand: hand.map(([type, at]) => [type, at - hand[0][1]]),
        };
    } finally {
        window.close();
    }
}

test('an effect lower than the window is timed when the gesture says so, never a hidden one; a starred film is told by its words, a search by its new list', async () => {
    const probe = GRID_PROBES['suite-4'];
    // What Films says of the starred card, its hint then its name; then the name Favourites give it.
    const starred = (noted, name) =>
        play(300, {
            probe,
            noted,
            vu: undefined,
            note: '.starred',
            comes: `<a class="starred" aria-label="${name}">x</a>`,
        });
    const ALLEN = ['FR - Allen (2026)', 'FR Allen (2026), NOUVEAU, 6.2'];
    const search = (changed) =>
        play(300, {
            probe,
            vu: '.results[aria-busy="true"]',
            ouMontre: '.result',
            already: '<i class="result">Alien</i>',
            ...changed,
        });
    const NEW_LIST = '<i class="result">Matrix</i>';
    const come = {
        inside: play(300),
        told: play(700, { sousLeBord: true }),
        'the same title': starred(ALLEN, 'FR - Allen (2026)'),
        'no hint, its name alone': starred(['', ALLEN[1]], 'FR - Allen (2026)'),
        'renamed by TMDB': starred(
            [
                "La Bataille d'Oslo (2025) · FR - Battle of Oslo (2025)",
                "FR La Bataille d'Oslo (2025)",
            ],
            'FR - Battle of Oslo (2025)'
        ),
        'a search under way': search({
            comes: '<p class="results" aria-busy="true">…</p>',
        }),
        'an answer already kept': search({ comes: NEW_LIST }),
    };
    const never = {
        untold: play(700),
        hidden: play(700, { sousLeBord: true, hidden: true }),
        'another film': starred(ALLEN, 'FR - Yaga (2025)'),
        'half its first word': starred(
            ['FR - Alien (1979)', 'FR Alien (1979)'],
            'FR - Al'
        ),
        'a list only emptied': search({ gone: '.result' }),
        'a list nobody asked about': search({
            comes: NEW_LIST,
            ouMontre: undefined,
        }),
    };
    await Promise.all([...Object.values(come), ...Object.values(never)]);
    for (const [where, played] of Object.entries(come)) {
        const said = await played;
        assert.equal(said.erreur, undefined, where);
        assert.ok(said.contenu >= 40, `${where}: ${said.contenu} ms`);
    }
    for (const [where, played] of Object.entries(never))
        assert.match((await played).erreur ?? '', /jamais venu/, where);

    // A button the app prepares as soon as the pointer comes: the pointer rests on it first, and only the click starts the time.
    const { contenu: bare, rested: neverOver } = await come.inside;
    const { contenu, rested } = await play(300, { pose: 200 });
    assert.deepEqual([neverOver, rested], [null, 200]);
    assert.ok(Math.abs(contenu - bare) <= 16, `${contenu} ms, ${bare} bare`);
    const start = require('./gestes-suite-3.cjs').find(
        (e) => e.geste === 'serveur-demarrer'
    );
    assert.equal(start.pose, 200);

    // The seeded M3U list, sorted by name either way, shows other channels first: a gesture that changes nothing never comes.
    const names = require('./gestures-f6/semer.cjs')
        .chaines({ tvg: {} })
        .map(({ name }) => name);
    const sorted = [...names].sort((a, b) => a.localeCompare(b, 'fr'));
    const first = (list) => list.slice(0, 6).join();
    assert.equal(new Set(names).size, names.length);
    for (const shown of [sorted, [...sorted].reverse()])
        assert.notEqual(first(names), first(shown));

    // Nor does a search every card answers: the Favourites may hold one alone, the film the showcase's star has just put back, whatever its title.
    for (const [suite, name] of [
        ['./gestes-suite-2.cjs', 'favoris-chercher'],
        ['./gestes-suite-4.cjs', 'sources-chercher'],
    ])
        assert.match(
            require(suite).find((e) => e.geste === name).texte,
            /^[qz]{6}$/,
            `${name}: a word no title holds`
        );
});

test("a sheet's probe rests on the similar series before the creator's is opened, never on one a gesture clicks", async () => {
    const {
        SUITE_CASES,
        aller,
        survolerDansLaPage,
    } = require('./gestures-f4/gestes-fiche/measure-fiches.cjs');
    const opened = SUITE_CASES.findIndex((e) => e.geste === 'createur-ouvrir');
    const step = SUITE_CASES[opened - 1];
    const card = (title) =>
        `<button class="similar-card"><span class="similar-card__title"> ${title} </span></button>`;
    const rest = async (...similar) => {
        const { window } = new JSDOM(
            `<body><div data-test-id="tmdb-creator">${card('Three')}</div>` +
                `<div data-test-id="tmdb-similar">${similar.map(card).join('')}</div></body>`,
            { runScripts: 'outside-only' }
        );
        const heard = [];
        for (const type of ['pointerenter', 'pointerleave', 'pointerdown'])
            window.document.addEventListener(
                type,
                ({ target }) => heard.push([type, target.textContent.trim()]),
                true
            );
        // jsdom has none.
        window.PointerEvent = window.MouseEvent;
        // The time a card is rested on, told instead of waited.
        window.setTimeout = (then, ms) => {
            heard.push(['rests', ms]);
            then();
        };
        const asked = JSON.stringify({ ...step, survole: 3 });
        const count = await window
            .eval(`(${survolerDansLaPage})(${asked})`)
            .catch((error) => error.message);
        window.close();
        return { count, heard };
    };

    const { count, heard } = await rest(
        'One',
        'Two',
        'Three',
        'Four',
        'Five',
        'Six'
    );
    assert.equal(count, 3);
    assert.deepEqual(
        heard.filter(([type]) => type !== 'rests'),
        ['Two', 'Four', 'Five'].flatMap((title) => [
            ['pointerenter', title],
            ['pointerleave', title],
        ])
    );
    // Asked after 150 ms, the user's provider tells a series in 663 at most.
    const rests = heard.filter(([type]) => type === 'rests');
    assert.equal(rests.length, 3);
    for (const [, ms] of rests) assert.ok(ms > 150 + 663, `${ms} ms`);

    // The app waits as before for an account it knows fewer than three of.
    const few = await rest('One', 'Two', 'Three', 'Four');
    assert.match(few.count, /il en faut trois/);
    assert.deepEqual(few.heard, []);

    // On its way in the suite: rested on, never clicked.
    const done = [];
    const page = {
        locator: () => ({
            first: () => ({
                waitFor: async () => undefined,
                evaluate: async (what) => done.push(String(what)),
            }),
        }),
        evaluate: async (what, given) => {
            assert.equal(what, survolerDansLaPage);
            return given.survole;
        },
    };
    assert.deepEqual(await aller(page, { ...step, repos: 0 }), {
        survolees: step.survole,
    });
    assert.ok(step.survole >= 3 && !done.join().includes('click'));
});

test("a sheet's gestures that follow one another each find their button and their effect: a long biography folded back, an actor's page come back lower than its name, a search emptied that every episode answered", async () => {
    const {
        SUITE,
        gesteDansLaPage: probe,
        preparer,
    } = require('./gestures-f4/gestes-fiche/measure-fiches.cjs');
    /** `data-below` is under the window until it is scrolled to, `data-above` over it. */
    const sheet = async (html, script, ...names) => {
        const { window } = new JSDOM(`<style>* { opacity: 1 }</style>${html}`, {
            runScripts: 'outside-only',
            pretendToBeVisual: true,
        });
        // Node's own: a port left open keeps the run alive after its last test.
        const channels = [];
        window.innerHeight = 681;
        window.innerWidth = 1264;
        window.PointerEvent ??= window.MouseEvent;
        window.MessageChannel = class extends MessageChannel {
            constructor() {
                super();
                channels.push(this);
            }
        };
        window.Element.prototype.getBoundingClientRect = function () {
            const top = this.closest('[data-below]')
                ? 900
                : this.closest('[data-above]')
                  ? -400
                  : 10;
            return {
                width: 100,
                height: 30,
                top,
                bottom: top + 30,
                left: 0,
                right: 100,
            };
        };
        window.Element.prototype.scrollIntoView = function () {
            this.removeAttribute('data-below');
        };
        window.eval(script);
        const page = {
            evaluate: (what, given) =>
                window.eval(`(${what})(${JSON.stringify(given)})`),
        };
        const said = {};
        for (const name of names) {
            const step = SUITE.find(({ geste }) => geste === name);
            await preparer(page, step);
            said[name] = await page.evaluate(probe, step);
        }
        for (const { port1 } of channels) port1.close();
        window.close();
        return said;
    };

    const [biography, back, search, slow] = await Promise.all([
        sheet(
            '<button class="actor-view__bio-toggle" aria-expanded="false">Biography</button>',
            `const toggle = document.querySelector('.actor-view__bio-toggle');
            toggle.onclick = () => {
                const open = toggle.getAttribute('aria-expanded') === 'false';
                toggle.setAttribute('aria-expanded', open);
                if (open) toggle.setAttribute('data-below', '');
            };`,
            'acteur-biographie',
            'acteur-biographie-replier'
        ),
        sheet(
            '<app-content-hero><h1 class="details__title">A film</h1></app-content-hero>',
            `document.body.onkeydown = () => setTimeout(() => {
                document.body.innerHTML = '<app-actor-view><h1 data-above>David Yates</h1><p>His films</p></app-actor-view>';
            }, 50);`,
            'acteur-titre-retour'
        ),
        // Each of the eight has an « e »: emptied after it, the list says the same.
        sheet(
            '<input data-test-id="episode-search"><div class="list"></div>',
            `const show = (text) => {
                document.querySelector('.list').innerHTML = [1, 2, 3, 4, 5, 6, 7, 8]
                    .map((n) => 'S01E0' + n + ' Episode ' + n)
                    .filter((name) => name.toLowerCase().includes(text.toLowerCase()))
                    .map((name) => '<app-episode-item>' + name + '</app-episode-item>')
                    .join('');
            };
            show('');
            document.querySelector('input').oninput = ({ target }) => show(target.value);`,
            'episode-chercher',
            'episode-chercher-large',
            'episode-chercher-vider'
        ),
        // Its title at once, its summary grey until the provider answers, 1.1 s later: 34 to 50 ms were written of such a sheet (29 Dec 2026).
        sheet(
            '<app-content-hero><h1 class="details__title">A series</h1></app-content-hero>' +
                '<div data-test-id="tmdb-creator"><button class="similar-card">Another</button></div>',
            `document.querySelector('.similar-card').onclick = () => {
                const hero = document.querySelector('app-content-hero');
                hero.innerHTML = '<h1 class="details__title">Another</h1><span data-test-id="hero-pending-description">…</span>';
                setTimeout(() => {
                    hero.querySelector('span').outerHTML = '<p>Its summary</p>';
                }, 1100);
            };`,
            'createur-ouvrir'
        ),
    ]);
    for (const [name, step] of Object.entries({
        ...biography,
        ...back,
        ...search,
        ...slow,
    })) {
        assert.equal(step.erreur, undefined, name);
        assert.ok(step.contenu !== null, name);
    }
    const { contenu, auMilieu } = back['acteur-titre-retour'];
    assert.ok(contenu >= 40, `${contenu} ms`);
    assert.equal(auMilieu, true);
    const { complet } = slow['createur-ouvrir'];
    assert.ok(complet >= 1000, `all shown in ${complet} ms`);
});

test('a category under the window, or a title the search found there: the page scrolls just enough and the column follows; one in the window moves nothing', async () => {
    // How far the column rises before it stops under the bar.
    const LIFT = 386;
    const bring = async (
        at,
        { target = '.category-item', held, box = 'app-grid-list' } = {}
    ) => {
        const { window } = new JSDOM(
            `<nav><i class="category-item"></i></nav><${box} class="box" style="overflow-y: auto"><a class="result"></a></${box}>`,
            { runScripts: 'outside-only', pretendToBeVisual: true }
        );
        window.innerHeight = 681;
        const grid = window.document.querySelector('.box');
        const column = window.document.querySelector('nav');
        Object.defineProperties(grid, {
            clientHeight: { value: 681 },
            scrollHeight: { value: 9000 },
        });
        // It follows the page a frame later, then only its own box scrolls.
        let risen = 0;
        const rise = () => {
            risen = held ? 0 : Math.min(grid.scrollTop, LIFT);
            window.requestAnimationFrame(rise);
        };
        rise();
        window.Element.prototype.getBoundingClientRect = () => {
            const top = at - risen - column.scrollTop;
            return { width: 234, height: 32, top, bottom: top + 32 };
        };
        window.Element.prototype.scrollIntoView = () => {
            column.scrollTop = Math.max(0, at + 32 - (681 + LIFT));
        };
        const asked = JSON.stringify([target, 'app-grid-list']);
        const brought = await window.eval(`(${amener})(${asked})`);
        const moved = [brought, grid.scrollTop, column.scrollTop];
        window.close();
        return moved;
    };
    // Its foot comes to the window's: further down, the app itself would put
    // the new list under its header, in the measured time.
    assert.deepEqual(await bring(735), [true, 86, 0]);
    // Far down a long column: its own box first, then all of the rise.
    assert.deepEqual(await bring(2000), [true, LIFT, 965]);
    assert.deepEqual(await bring(680), [false, 0, 0]);
    // Nothing brings it: the page goes back where it was.
    assert.deepEqual(await bring(735, { held: true }), [false, 0, 0]);
    const absent = { target: '.category-group__head' };
    assert.deepEqual(await bring(735, absent), [false, 0, 0]);
    // The search has no grid: twenty channels first, « nothing to touch » (28 Dec 2026).
    const found = { target: '.result', box: 'section' };
    assert.deepEqual(await bring(735, found), [true, 86, 0]);
});

test('a list changes by its own words, never by the showcase turning above it; its cards come back seen or not; a sheet is rested on and pressed before the click its time starts from', async () => {
    const already =
        '<app-grid-list><div data-test-id="catalog-showcase-lead"><p class="turns">Allen</p></div>' +
        '<p class="goes">Hope</p><p>Dune</p></app-grid-list>';
    const list = { probe: gesteDansLaListe, vu: undefined };
    const changed = { ...list, already, change: 'app-grid-list', egal: true };
    const { compte, vu } = TOUT.find((e) => e.geste === 'films-liste-effacer');
    const [showcase, card, cleared, bare, sheet] = await Promise.all([
        play(10, { ...changed, gone: '.turns' }),
        play(10, { ...changed, gone: '.goes' }),
        play(900, {
            ...list,
            compte,
            vu,
            comes: '<app-grid-list><mat-card class="card"></mat-card></app-grid-list>',
        }),
        play(10, { ...list, vu: '.card' }),
        play(10, { ...list, vu: '.card', survole: true }),
    ]);
    assert.deepEqual([showcase.pareil, showcase.contenu], [true, null]);
    assert.ok(card.contenu >= 290, `${card.contenu} ms`);
    assert.equal(cleared.erreur, undefined);
    assert.ok(cleared.contenu >= 40, `${cleared.contenu} ms`);

    // The app asks for a sheet as soon as its card is rested on. Clicked bare, it waited for the provider, then for TMDB: 832 ms for a series (28 Dec 2026).
    assert.deepEqual(bare.hand, [['click', 0]]);
    assert.deepEqual(sheet.hand, [
        ['pointerenter', 0],
        ['pointerdown', 300],
        ['click', 380],
    ]);
    // The app keeps the list 150 ms for a series, until it knows three of the account's: the copied profile knows none, a user's does (28 Dec 2026, 181 ms).
    const known = { ...list, vu: '.card', survole: true, connues: 4 };
    const others = '<button>Dune</button>'.repeat(3);
    const [series, few] = await Promise.all([
        play(10, { ...known, sur: 'button', already: others }),
        play(10, { ...known, sur: 'button' }),
    ]);
    assert.deepEqual(series.hand, [
        ['pointerenter', 0],
        ['pointerenter', 900],
        ['pointerenter', 1800],
        ['pointerenter', 4200],
        ['pointerdown', 4500],
        ['click', 4580],
    ]);
    assert.match(few.erreur, /il en faut trois/);
    assert.deepEqual(few.hand, []);
    const { connues } = TOUT.find((e) => e.geste === 'series-fiche-ouvrir');
    assert.ok(connues >= 3);
    // Its time starts from the click, the hand's own not in it.
    for (const { contenu } of [bare, sheet, series])
        assert.ok(contenu >= 40 && contenu < 100, `${contenu} ms`);
    const opened = TOUT.filter(
        ({ par, vu }) => !par && vu?.includes('.details__title')
    );
    assert.equal(opened.length, 5);
    assert.deepEqual(
        opened.filter(({ survole }) => !survole).map(({ geste }) => geste),
        []
    );
});

test('a late change counts if it shows, never a spacer the grid gives back for rows off the screen, nor a box nobody sees that leaves the page, nor the words a message gives to the screen readers, nor what comes behind a window; no place is asked for while the page works', async () => {
    // Material's own message: 150 ms after it opens, its words go from one part to the other.
    const comes =
        '<mat-snack-bar-container><div><div aria-hidden="true">Vu</div><div aria-live="polite"></div></div></mat-snack-bar-container>';
    const said = await Promise.all(
        Object.entries(PROBES).map(async ([name, probe]) => [
            name,
            {
                line: await play(300, { gone: 'p', slow: 30, probe }),
                below: await play(300, {
                    later: '<i class="below"></i>',
                    probe,
                }),
                // Drawn, read or laid out ahead, then taken away: Films was told 677 ms, 200 allowed (28 Dec 2026).
                ahead: await Promise.all(
                    [
                        '<div class="ahead" inert></div>',
                        '<i class="ahead" aria-hidden="true" style="left: -9999px">x</i>',
                        // The intro: he sees it go, only a voice does not say it.
                        '<div class="ahead" aria-hidden="true"></div>',
                    ].map((already) =>
                        play(300, { already, gone: '.ahead', probe })
                    )
                ),
            },
            GRID_PROBES[name] && {
                many:
                    NAMING.includes(name) &&
                    (await play(300, {
                        later: Array.from(
                            { length: 14 },
                            (_, i) => `<i class="c${i} n"></i>`
                        ).join(''),
                        probe,
                    })),
                picture:
                    name === 'listes' &&
                    (await play(300, {
                        later: '<img class="poster" src="http://iptv.example/ACCOUNT/SECRET/1.jpg" data-loads>',
                        probe,
                    })),
                spacer: await play(300, { gone: '.grid-list__spacer', probe }),
                words: await play(300, {
                    comes,
                    moves: ['[aria-hidden]', '[aria-live]'],
                    probe,
                }),
                moved: await play(300, {
                    comes,
                    moves: ['p', '.card'],
                    probe,
                }),
            },
        ])
    );
    // The box of the categories « ended » at 864 ms on the programmes of the tiles behind it, then at 358 on the empty room of its rows to
    // come: nothing of it moved after 34 (29 Dec 2026).
    const already =
        '<section class="box"><b class="in">x</b><div class="rows-to-come"></div></section>';
    const [room, behind, inside] = await Promise.all([
        play(300, { already, gone: '.rows-to-come' }),
        play(300, { already, gone: 'p', dans: '.box' }),
        play(300, { already, gone: '.in', dans: '.box' }),
    ]);
    const box = JSON.stringify({ room, behind, inside });
    assert.ok(room.complet < room.cale, box);
    assert.equal(behind.complet, behind.contenu, box);
    assert.ok(inside.complet >= inside.contenu + 200, box);
    // The effect it waits for is in that box, or « complet » would only ever repeat « contenu ».
    const boxed = SUITE_1.filter((e) => e.dans);
    assert.ok(boxed.length > 0);
    for (const { geste, vu, dans } of boxed)
        assert.ok(vu.startsWith(`${dans} `), geste);
    for (const [name, { line, below, ahead }, grid] of said) {
        const heard = `${name}: ${JSON.stringify({ line, below, ahead, grid })}`;
        assert.ok(line.complet >= line.contenu + 200, heard);
        // Its layout with it: Films' first click ended 20 ms too early without (GitHub, 25 Dec 2026).
        assert.ok(line.complet >= line.came + 29, heard);
        assert.equal(line.cale, undefined, heard);
        assert.equal(below.complet, below.contenu, heard);
        const [drawn, font, intro] = ahead;
        assert.equal(drawn.complet, drawn.contenu, heard);
        assert.equal(font.complet, font.contenu, heard);
        assert.ok(intro.complet >= intro.contenu + 200, heard);
        if (NAMING.includes(name)) {
            // Closing the TV guide ended 150 ms later than the day before, and nothing said what moved (25 Dec 2026).
            // Node's own list: the page's, equal word for word, is of another world for a strict comparison.
            const named = ({ derniers }) =>
                Array.from(derniers, (one) => one.replace(/^\d+ ms : /, ''));
            assert.deepEqual(named(line), ['− p dans body'], heard);
            assert.deepEqual(named(below), [], heard);
            assert.deepEqual(
                named(grid.moved),
                ['− p dans body', '+ p dans div.card'],
                heard
            );
            const last = named(grid.many);
            assert.equal(last.length, 12, heard);
            assert.equal(last.at(-1), '+ i.c13.n dans body', heard);
            // Four sheets of films ended late, and nothing told the app from the network (26 Dec 2026). Never the address: a provider's holds the account.
            if (grid.picture) {
                const [came, loaded] = named(grid.picture);
                assert.equal(came, '+ img.poster dans body', heard);
                assert.match(
                    loaded,
                    /^image img\.poster dans body \[autre serveur, demandée à 6\d, reçue à 29\d\]$/,
                    heard
                );
                assert.doesNotMatch(heard, /ACCOUNT|SECRET|iptv\.example/);
            }
        }
        if (grid) {
            // « complet »: the 2nd time of the returns to Films said 277 ms for the spacer, a film marked as watched 185 for the words (25 Dec 2026).
            assert.ok(grid.spacer.complet < grid.spacer.cale, heard);
            // No message opens with a page: that probe knows none.
            if (name !== 'pages')
                assert.ok(grid.words.complet < grid.words.contenu + 200, heard);
            assert.ok(grid.moved.complet >= grid.moved.contenu + 200, heard);
        }
        // 54 of them in one opening of Live TV: 27 ms of the probe's own, told as the app's (GitHub, 25 Dec 2026). And nothing is
        // watched before the page has answered: 4 ms more there.
        for (const { early, forced } of [
            line,
            below,
            ...Object.values(grid ?? {}).filter(Boolean),
        ])
            assert.deepEqual(
                { early, forced },
                { early: false, forced: 0 },
                heard
            );
    }
});

/** jsdom loads no picture: here they all have come, but those marked `data-late`. */
function pictures({ HTMLImageElement }) {
    const come = (yes, no) =>
        function () {
            return 'late' in this.dataset ? no : yes;
        };
    Object.defineProperties(HTMLImageElement.prototype, {
        complete: { get: come(true, false) },
        naturalWidth: { get: come(300, 0) },
    });
}

test("the showcase's first image counts loaded, or drawn by the last visit; never a frame with no drawing, nor its second image's; its thumbnails, those drawn over every place", async () => {
    const IMAGE = 'class="hero__backdrop-image"';
    // The second image's frame (C261) has the first one's class.
    const showcase = (first, row = '') =>
        '<div class="catalog-showcase-lead" data-test-id="catalog-showcase-lead"><div class="hero" style="opacity: 1">' +
        `<div class="hero__backdrop hero__backdrop--active">${first}<div class="hero__second">` +
        `<div ${IMAGE}><img class="hero__second-image"></div></div></div>` +
        `<div class="hero__vignette"><img></div>${row}</div></div>`;
    const drawn = showcase(`<div ${IMAGE}><canvas></canvas></div>`);
    const seen = { loaded: showcase(`<img ${IMAGE}>`), drawn };
    const unseen = {
        loading: showcase(`<img ${IMAGE} data-late>`),
        undrawn: showcase(`<div ${IMAGE}></div>`),
        flat: showcase(`<div ${IMAGE}><canvas width="0"></canvas></div>`),
        absent: showcase(''),
    };

    const look = (html) => {
        const { window } = new JSDOM(html, { runScripts: 'outside-only' });
        pictures(window);
        const now = window.eval(`(${lire})()`);
        window.close();
        return now;
    };
    for (const [name, html] of Object.entries(seen))
        assert.equal(look(html).image, true, name);
    for (const [name, html] of Object.entries(unseen))
        assert.equal(look(html).image, false, name);

    // A place that waits for its title counts, a picture on its way does not (Movies' 5th, 25 Dec 2026).
    const place = (inside) =>
        `<span class="hero__dot"><span class="hero__vignette">${inside}</span></span>`;
    const thumbnails = (...inside) =>
        look(showcase('', inside.map(place).join(''))).petites;
    assert.equal(thumbnails('<img>', '<img>', '<img data-late>', ''), '2/4');
    assert.equal(thumbnails('<img>', '<img>'), '2/2');
    assert.equal(thumbnails(), null);

    const named = (steps, name) => steps.find(({ geste }) => geste === name);
    const { vu } = named(
        require('./gestes-rouvrir.cjs'),
        'series-retour-vitrine-image'
    );
    const { images } = named(TOUT, 'films-vitrine-images');
    const list = { probe: gesteDansLaListe, vu: undefined, images };
    const said = async (gestures) =>
        Object.entries(
            Object.fromEntries(
                await Promise.all(
                    Object.entries(gestures).map(async ([name, gesture]) => [
                        name,
                        await play(10, gesture),
                    ])
                )
            )
        );
    const [come, never] = await Promise.all([
        said({
            'opened again, loaded': { vu, comes: seen.loaded },
            'opened again, drawn': { vu, comes: drawn },
            'list, loaded': { ...list, comes: seen.loaded },
            // The page it leaves has its own drawing, still there: it is not the new one's.
            'list, drawn': { ...list, already: drawn, comes: drawn },
        }),
        said({
            'opened again, undrawn': { vu, comes: unseen.undrawn },
            'list, loading': { ...list, comes: unseen.loading },
            'list, undrawn': { ...list, comes: unseen.undrawn },
            'list, flat': { ...list, comes: unseen.flat },
            // New thumbnails, no first image yet: the one it leaves stands for nothing.
            'list, the one it leaves': {
                ...list,
                already: drawn,
                comes: unseen.absent,
            },
        }),
    ]);
    for (const [name, { erreur, contenu }] of come) {
        assert.equal(erreur, undefined, name);
        assert.ok(contenu >= 40, `${name}: ${contenu} ms`);
    }
    for (const [name, { erreur }] of never)
        assert.match(erreur ?? '', /jamais venu/, name);
});

/** What the probe writes of a series played twice in a page where `lost` never comes and every gesture of `late` fails; `rounds`: SPEED_ROUNDS. */
async function playSeries(suite, { lost = [], late = [], rounds } = {}) {
    const place = (selector) => ({
        all: async () => [{ isVisible: async () => true }],
        isVisible: async () => false,
        first: () => ({
            waitFor: async () => {
                if (lost.includes(selector)) throw new Error('Timeout 20000ms');
            },
        }),
    });
    const played = [];
    const steps = [];
    if (rounds === undefined) delete process.env.SPEED_ROUNDS;
    else process.env.SPEED_ROUNDS = rounds;
    await jouer(
        {
            locator: place,
            screenshot: async () => undefined,
            evaluate: async (_, { geste }) => {
                if (!geste) return undefined;
                played.push(geste);
                return late.includes(geste)
                    ? {
                          ecran: geste,
                          contenu: null,
                          erreur: 'jamais venu (8 s)',
                      }
                    : { ecran: geste, contenu: 30 };
            },
        },
        suite,
        steps,
        'passage-1.json',
        'profil'
    );
    return { steps, played };
}

test('a pass plays two rounds, or as many as SPEED_ROUNDS says, and refuses what is no number of rounds', async () => {
    const suite = [{ geste: 'films', sur: '#films', vu: '.card' }];
    const played = async (rounds) =>
        (await playSeries(suite, { rounds })).steps.map(({ tour }) => tour);
    assert.deepEqual(await played(undefined), [1, 2]);
    assert.deepEqual(await played(''), [1, 2]);
    assert.deepEqual(await played('4'), [1, 2, 3, 4]);
    for (const wrong of ['1', '7', '2.5', 'quatre'])
        await assert.rejects(played(wrong), /SPEED_ROUNDS/, wrong);
});

test('a new gesture that fails is told apart: no time of its own, and the pass of the others stays good', async () => {
    const { stat } = await import('./check-speed-locks.mjs');
    const old = { geste: 'films', sur: '#films', vu: '.card' };
    const suite = [
        { va: '#search', jusqua: '#tonight', neuf: true },
        { geste: 'tonight', sur: '#search', vu: '#tonight', neuf: true },
        old,
    ];
    const timeOf = (ecran, etapes) =>
        stat([{ etapes }], { ecran, tour: 2, mesure: 'contenu' });
    const [fine, late, lost, others] = await Promise.all([
        playSeries(suite),
        playSeries(suite, { late: ['tonight'] }),
        playSeries(suite, { lost: ['#tonight'] }),
        playSeries([{ va: '#home', jusqua: '.rails' }, old], {
            lost: ['.rails'],
            late: ['films'],
        }),
    ]);
    assert.equal(timeOf('tonight', fine.steps).med, 30);
    for (const [why, { steps }] of Object.entries({ late, lost })) {
        assert.deepEqual(missingSteps({ etapes: steps }), [], why);
        assert.equal(timeOf('tonight', steps), null, why);
        assert.match(steps[0].passe, /pas joué/, why);
        assert.equal(timeOf('films', steps).med, 30, why);
    }
    // Its way there lost, its time would be another thing's: not played, and the next round tries again.
    assert.deepEqual(lost.played, ['films', 'films']);
    assert.equal(missingSteps({ etapes: others.steps }).length, 4);
});

test('launched, the probe rests until the page is calm; SPEED_CALME=0 gives the fixed wait back', () => {
    // No such copy of the profile: refused before anything opens, once the wait is said.
    const said = (asked) => {
        const env = { ...process.env, SPEED_WINDOW: 'no-such-copy', ...asked };
        if (!asked) delete env.SPEED_CALME;
        return spawnSync(
            process.execPath,
            [path.join(__dirname, 'measure-gestes.cjs'), '1', 'none.json'],
            { encoding: 'utf8', windowsHide: true, env }
        ).stdout;
    };
    assert.match(said(), /attente : calme de \d+ ms/);
    assert.match(said({ SPEED_CALME: '0' }), /attente : fixe/);
});

test('the night replay of the fifth suite plays only the scenes its ceilings judge, each whole with its way in and out; none known, the whole suite', () => {
    const told = process.env.SPEED_CEILINGS;
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'suite-5-'));
    // The probe as in tools/, its ceilings one folder up; only loaded, it opens nothing.
    const played = (name, judged) => {
        const probe = path.join(folder, name, 'gestures-f6', 'suite.cjs');
        fs.mkdirSync(path.dirname(probe), { recursive: true });
        fs.copyFileSync(
            path.join(__dirname, 'gestures-f6', 'measure-suite-5.cjs'),
            probe
        );
        if (judged)
            fs.writeFileSync(
                path.join(folder, name, 'ceilings.json'),
                JSON.stringify({ verrous: [{ ecran: judged }] })
            );
        return require(probe).SUITE.map((e) => e.geste ?? Object.keys(e)[0]);
    };
    try {
        process.env.SPEED_CEILINGS = 'ceilings.json';
        const whole = played('none');
        const without = (first, last) => {
            const from = whole.indexOf(first);
            assert.ok(from > 0, first);
            return whole.toSpliced(from, whole.lastIndexOf(last) - from + 1);
        };
        assert.deepEqual(played('column', 'colonne-chercher-vider'), [
            'va',
            'reglages-page',
            'va',
            'va',
            'va',
            'calme',
            'colonne-chercher',
            'colonne-chercher-vider',
            'revenir',
        ]);
        assert.deepEqual(
            played('guide', 'guide-gauche'),
            without('pleinEcran', 'pleinEcran')
        );
        // The way into the guide is the step just before its first gesture.
        const screen = without('guide-bas', 'fermer');
        screen.splice(screen.lastIndexOf('va'), 1);
        assert.deepEqual(played('screen', 'plein-chaines-fermer'), screen);
        assert.deepEqual(played('other', 'films'), whole);
    } finally {
        if (told === undefined) delete process.env.SPEED_CEILINGS;
        else process.env.SPEED_CEILINGS = told;
        fs.rmSync(folder, { recursive: true, force: true });
    }
});

/**
 * A column dragged by its handle. The page works `prepares` ms the first time the handle is taken; let go at another width, `redoes` ms, 150 ms
 * later, as the grid of Films did.
 */
async function dragged({ prepares = 0, redoes = 0 }) {
    const { window } = new JSDOM(
        '<body><aside><div class="handle"></div></aside></body>',
        { runScripts: 'outside-only', pretendToBeVisual: true }
    );
    const works = (ms) => {
        const done = performance.now() + ms;
        while (performance.now() < done);
    };
    try {
        const { document } = window;
        const seen = { downs: 0, width: 260 };
        let read = 260;
        let from = null;
        document.querySelector('.handle').onmousedown = ({ clientX }) => {
            if (!seen.downs++) works(prepares);
            from = { clientX, width: seen.width };
        };
        document.onmousemove = ({ clientX }) => {
            if (from) seen.width = from.width + clientX - from.clientX;
        };
        document.onmouseup = () => {
            from = null;
            setTimeout(() => {
                if (seen.width === read) return;
                read = seen.width;
                works(redoes);
            }, 150);
        };
        window.Element.prototype.getBoundingClientRect = function () {
            const left = this.className === 'handle' ? seen.width - 4 : 0;
            const width = this.className === 'handle' ? 8 : seen.width;
            const box = { top: 0, bottom: 600, height: 600, y: 0 };
            return { ...box, left, x: left, width, right: left + width };
        };
        const style = window.getComputedStyle.bind(window);
        window.getComputedStyle = (element) => {
            const { visibility, display, opacity } = style(element);
            return { visibility, display, opacity: opacity || '1' };
        };
        const asked = JSON.stringify({
            geste: 'column',
            sur: '.handle',
            tire: 160,
        });
        const said = await window.eval(`(${gesteDansLaPage})(${asked})`);
        return { ...said, ...seen };
    } finally {
        window.close();
    }
}

test('a column dragged is let go at both ends and watched a while more: what the page redoes once it is over counts in its longest frame', async () => {
    const said = await dragged({ redoes: 200 });
    assert.equal(said.erreur, undefined);
    assert.ok(said.contenu >= 200, `the longest frame: ${said.contenu}`);
    assert.equal(said.apresLacher, said.contenu);
    assert.ok(said.mediane < 100, `the drag itself: ${said.mediane}`);
    // Dragged out, then back where it was: nothing kept for the next pass.
    assert.deepEqual(
        { downs: said.downs, frames: said.changements, width: said.width },
        { downs: 2, frames: 61, width: 260 }
    );
});

test('what the page does as soon as the handle is taken counts too: its first frame waits for it', async () => {
    const said = await dragged({ prepares: 200 });
    assert.equal(said.erreur, undefined);
    assert.ok(said.contenu >= 200, `the longest frame: ${said.contenu}`);
    assert.ok(said.apresLacher < 100, `once let go: ${said.apresLacher}`);
    assert.ok(said.mediane < 100, `the drag itself: ${said.mediane}`);
});

test('no ceiling of this probe reads « complet », which the short wait no longer says, but for a gesture that keeps its long one; one alone of the TV guide waits for the provider', () => {
    const at = (name) => path.join(__dirname, name);
    const files = new Set(
        fs
            .readFileSync(at('run-speed-locks.sh'), 'utf8')
            .split('\n')
            .filter(
                (line) =>
                    !line.startsWith('#') &&
                    line.includes('measure-gestes.cjs') &&
                    !line.includes('GARDE_COMPLET=1')
            )
            .flatMap((line) => line.match(/[\w-]+-ceilings-f\d\.json/g) ?? [])
    );
    assert.ok(files.size >= 6, [...files].join(' '));
    const long = SUITE_1.filter((e) => e.jusquAuBout).map((e) => e.geste);
    // Some are not measured yet: their part says so, and judges nothing.
    const read = [...files]
        .filter((name) => fs.existsSync(at(name)))
        .map((name) => {
            const { temoin, verrous } = JSON.parse(
                fs.readFileSync(at(name), 'utf8')
            );
            return [
                name,
                [temoin, ...verrous]
                    .filter(({ ecran }) => !long.includes(ecran))
                    .map(({ mesure }) => mesure),
            ];
        });
    assert.ok(read.length > 0);
    for (const [name, measures] of read)
        assert.ok(!measures.includes('complet'), name);

    // The TV guide: wherever the provider may answer, the time judged is that of the rows this PC knows, and the probe takes it. Looking for a
    // programme reads this PC's own. « guide-arret » alone waits for the provider: the rows it stops on are known to nobody else. Its ceiling
    // leaves room above the worst pass, far under the 2.4 s of the hidden rows asked for first.
    const { SUITE } = require('./measure-direct-guide.cjs');
    const { verrous } = JSON.parse(
        fs.readFileSync(at('direct-guide-ceilings-f5.json'), 'utf8')
    );
    const judged = (measure, from = '') =>
        [
            ...new Set(
                verrous
                    .filter(
                        ({ ecran, mesure }) =>
                            ecran.startsWith(from) && mesure === measure
                    )
                    .map(({ ecran }) => ecran)
            ),
        ].sort();
    assert.deepEqual(judged('complet', 'guide-'), [
        'guide-chercher',
        'guide-chercher-autre',
    ]);
    assert.deepEqual(
        judged('duPC', 'guide-'),
        SUITE.filter((e) => e.duPC && !e.cle)
            .map((e) => e.geste)
            .sort()
    );
    // Direct's very first opening has its own ceiling elsewhere: here, how long after the page the last thing this PC knows may come.
    assert.deepEqual(
        verrous
            .filter(({ mesure }) => mesure === 'retardDuPC')
            .map(({ ecran, normalMax }) => [ecran, normalMax]),
        [['direct-ouvrir-1re', 48]]
    );
});

test('the TV guide scrolled far at once: timed when the rows read on this PC have their programmes, never on those already in memory; by the wheel, from its last step until no row on screen waits', async () => {
    const { SUITE, jouer: jump } = require('./measure-direct-guide.cjs');
    const step = SUITE.find((e) => e.par === 'saut');
    // Every channel is listed by the gesture before it, and by no other.
    assert.equal(SUITE[SUITE.indexOf(step) - 1].geste, 'guide-portee-choisir');
    // Renamed in the app, it would only be told « pas joué », night after night.
    const row = fs.readFileSync(
        path.join(
            __dirname,
            '../../libs/ui/epg/src/lib/epg-guide/epg-guide-row.component.html'
        ),
        'utf8'
    );
    // Right after the jump, over rows that nothing has shown yet.
    const wheel = SUITE[SUITE.indexOf(step) + 1];
    assert.equal(wheel.par, 'arret');
    assert.equal(wheel.plein, step.plein);
    for (const name of [
        step.plein.slice(1),
        wheel.dit.slice(1),
        'data-live-channel',
    ])
        assert.ok(row.includes(name), name);

    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'guide-jump-'));
    const profile = (name, programmes) => {
        const { DatabaseSync } = require('node:sqlite');
        fs.mkdirSync(path.join(folder, name, 'databases'), {
            recursive: true,
        });
        const db = new DatabaseSync(
            path.join(folder, name, 'databases/iptvnator.db')
        );
        db.exec(`CREATE TABLE content (id INTEGER PRIMARY KEY, type TEXT, xtream_id INTEGER, epg_channel_id TEXT);
            CREATE TABLE epg_programs (channel_id TEXT, start TEXT, stop TEXT);
            BEGIN`);
        // The id of a channel is its number plus one.
        const channel = db.prepare(
            "INSERT INTO content (type, xtream_id, epg_channel_id) VALUES ('live', ?, ?)"
        );
        for (let id = 0; id < 1000; id++) channel.run(id, ` tv.${id} `);
        // Another account gives that number to a channel without a guide.
        channel.run(434, null);
        const programme = db.prepare(
            'INSERT INTO epg_programs VALUES (?, ?, ?)'
        );
        for (const [id, ...hours] of programmes)
            programme.run(
                `tv.${id}`,
                ...hours.map((h) =>
                    new Date(Date.now() + h * 3_600_000).toISOString()
                )
            );
        db.exec('COMMIT');
        db.close();
        return path.join(folder, name);
    };
    const { window } = new JSDOM(
        `<style>* { opacity: 1 }</style>
        <div class="guide-toolbar__scope-menu"><button role="menuitemradio" aria-checked="false"></button></div>
        <app-epg-guide><div class="epg-guide__corner">One</div><div class="epg-guide__viewport"></div></app-epg-guide>`,
        { runScripts: 'outside-only', pretendToBeVisual: true }
    );
    const channels = [];
    try {
        window.MessageChannel = class extends MessageChannel {
            constructor() {
                super();
                channels.push(this);
            }
        };
        const box = window.document.querySelector(step.sur);
        // Rows 50 px high in a list 400 px high, that ends at `end`.
        let end = 50_000;
        Object.defineProperties(box, {
            clientHeight: { value: 400 },
            scrollHeight: { get: () => end },
        });
        window.Element.prototype.getBoundingClientRect = function () {
            const isRow = this.localName === step.lignes;
            const top = isRow ? this.dataset.at * 50 - box.scrollTop : 0;
            const height = isRow ? 50 : 400;
            return {
                width: 900,
                height,
                top,
                bottom: top + height,
                left: 0,
                right: 900,
            };
        };
        // As the app: the rows, full at once when in memory, then 120 ms later the programmes of those known here. The provider never
        // answers: the others stay empty.
        const fill = (ids, name = 'block') => {
            for (const id of ids)
                box.querySelector(
                    `[data-live-channel="${id}"]`
                )?.insertAdjacentHTML(
                    'afterend',
                    `<b class="epg-guide-row__${name}"></b>`
                );
        };
        let provider = () => undefined;
        let late = 0;
        let first = -1;
        const draw = () => {
            window.requestAnimationFrame(draw);
            if (first === box.scrollTop / 50) return;
            first = box.scrollTop / 50;
            box.innerHTML = Array.from(
                { length: 9 },
                (_, n) =>
                    `<app-epg-guide-row data-at="${first + n}"><i data-live-channel="${first + n}"></i></app-epg-guide-row>`
            ).join('');
            fill([302, 435]);
            window.setTimeout(() => fill([431, 433]), 120);
            provider(first);
        };
        draw();
        const asked = [];
        const page = {
            evaluate: (probe, given) => {
                if (given.rang) asked.push([given.rang, given.connues.join()]);
                return window.eval(`(${probe})(${JSON.stringify(given)})`);
            },
            mouse: {
                move: async () => undefined,
                wheel: async (_, y) => {
                    if (end <= 400) return;
                    window.setTimeout(() => {
                        box.scrollTop += y;
                        box.dispatchEvent(new window.Event('scroll'));
                    }, late);
                },
            },
        };
        const known = profile('known', [
            [302, -1, 1],
            [431, -1, 1],
            [432, -2, -1],
            [433, -5, 0.5],
            [434, -1, 1],
            [435, -1, 1],
        ]);
        const read = '302,431,433,435';

        const said = await jump(page, step, known);
        assert.equal(said.erreur, undefined);
        // The first place has no row but one in memory: the next is timed, on
        // the two that were read.
        assert.deepEqual(asked, [
            [300, read],
            [430, read],
        ]);
        assert.equal(said.connues, 2);
        assert.ok(said.contenu >= 100, `${said.contenu} ms`);
        // What moves afterwards is the provider: no ceiling is made from it.
        assert.equal(said.complet, null);

        // The wheel, two rows a notch, half a second behind the hand. The provider answers for one row on screen, then for the others: the
        // last has nothing to show and says so; the ninth, half hidden, is never waited for.
        const roll = (top, provided, given) => {
            box.scrollTop = top * 50;
            provider = provided;
            return jump(page, { ...wheel, crans: 4, ...given });
        };
        late = 500;
        const stopped = await roll(
            600,
            (top) => {
                window.setTimeout(() => fill([top]), 150);
                window.setTimeout(() => {
                    fill([1, 2, 3, 4, 5, 6].map((n) => top + n));
                    fill([top + 7], 'empty');
                }, 400);
            },
            { crans: 40 }
        );
        assert.equal(stopped.erreur, undefined);
        assert.deepEqual(
            [stopped.attendues, stopped.pleines, stopped.parcouru],
            [8, 7, 4000]
        );
        // From the last step, that came after the hand had stopped.
        assert.ok(
            stopped.contenu >= 350 && stopped.contenu < 800,
            `${stopped.contenu} ms`
        );
        assert.ok(
            stopped.premiere >= 100 &&
                stopped.premiere <= stopped.contenu - 100,
            `${stopped.premiere} ms`
        );
        assert.equal(stopped.complet, null);
        late = 0;
        const rows = (top) => Array.from({ length: 9 }, (_, n) => top + n);
        const never = await roll(700, () => undefined, { delai: 300 });
        assert.match(never.erreur, /attendent toujours/);
        const full = await roll(720, (top) => fill(rows(top)), { places: 1 });
        assert.match(full.erreur, /n’attendait/);
        assert.equal(full.contenu, null);
        const none = (top) =>
            window.setTimeout(() => fill(rows(top), 'empty'), 100);
        const bare = await roll(740, none, { places: 1 });
        assert.match(bare.erreur, /n’a eu d’émissions/);
        // The first place has nothing to show, the next one, eight rows farther, has: that one is timed.
        const farther = await roll(
            760,
            (top) =>
                top <= 768
                    ? none(top)
                    : window.setTimeout(() => fill(rows(top)), 200),
            { places: 2 }
        );
        assert.equal(farther.erreur, undefined);
        assert.equal(farther.pleines, 8);
        assert.ok(farther.contenu >= 150, `${farther.contenu} ms`);

        // « Toutes les chaînes »: the provider answers last, for a row this PC does not know; the time kept beside is that of the known ones.
        const choose = SUITE[SUITE.indexOf(step) - 1];
        const corner = window.document.querySelector(choose.montre);
        let top = 430;
        window.document.querySelector(choose.sur).onclick = () => {
            corner.textContent += '.';
            box.scrollTop = top * 50;
        };
        provider = (at) => window.setTimeout(() => fill([at]), 400);
        const all = await jump(page, choose, known);
        assert.ok(all.duPC >= 100 && all.duPC < 350, `${all.duPC} ms`);
        assert.ok(all.complet >= 380, `${all.complet} ms`);
        // Not one known row on screen: no time at all, never the provider's.
        top = 800;
        assert.equal((await jump(page, choose, known)).duPC, null);
        // A known row that loses a programme later still moves: the time is that one, still not the provider's.
        top = 430;
        provider = (at) => {
            window.setTimeout(
                () =>
                    box
                        .querySelector('[data-live-channel="433"]')
                        .nextElementSibling.remove(),
                250
            );
            window.setTimeout(() => fill([at]), 400);
        };
        const less = await jump(page, choose, known);
        assert.ok(
            less.duPC >= 230 && less.duPC <= less.complet - 50,
            `${less.duPC} ms, the provider at ${less.complet}`
        );

        // Direct's very first opening: a tile says its id in this PC's base, never its number at the provider, whose answer comes last, for a
        // channel this PC does not know (id 433, number 432; number 433 is known).
        const opening = SUITE.find((e) => e.cle);
        const tiles = fs.readFileSync(
            path.join(
                __dirname,
                '../../libs/portal/shared/ui/src/lib/components/grid-list/grid-list.component.html'
            ),
            'utf8'
        );
        for (const name of [`[attr.${opening.cle}]`, opening.plein.slice(1)])
            assert.ok(tiles.includes(name), name);
        window.document.body.insertAdjacentHTML(
            'beforeend',
            '<b data-test-id="bar-tab-live"></b><app-grid-list></app-grid-list>'
        );
        const grid = window.document.querySelector('app-grid-list');
        const name = (id) =>
            grid
                .querySelector(`[${opening.cle}="${id}"]`)
                .insertAdjacentHTML(
                    'beforeend',
                    `<b class="${opening.plein.slice(1)}"></b>`
                );
        window.document.querySelector(opening.sur).onclick = () => {
            grid.innerHTML = `<b data-test-id="live-view-toggle"></b>${[
                434, 433,
            ]
                .map((id) => `<mat-card ${opening.cle}="${id}"></mat-card>`)
                .join('')}`;
            window.setTimeout(() => {
                if (!grid.querySelector(opening.plein)) name(434);
            }, 120);
            window.setTimeout(() => name(433), 400);
        };
        const opened = await jump(page, opening, known);
        assert.ok(opened.duPC >= 100 && opened.duPC < 350, `${opened.duPC} ms`);
        assert.ok(opened.complet >= 380, `${opened.complet} ms`);
        assert.ok(opened.retardDuPC >= 80, `${opened.retardDuPC} ms late`);
        assert.equal(opened.retardDuPC, opened.duPC - opened.contenu);
        // There in the page's first picture: nothing is late, whatever the provider says after it, for a channel this PC does not know.
        const click = window.document.querySelector(opening.sur).onclick;
        window.document.querySelector(opening.sur).onclick = () => {
            click();
            name(434);
        };
        grid.replaceChildren();
        const ready = await jump(page, opening, known);
        assert.equal(ready.retardDuPC, 0);
        assert.ok(ready.complet >= 380, `${ready.complet} ms`);
        // No tile this PC knows: no zero that would say all is well.
        grid.replaceChildren();
        const unknown = await jump(
            page,
            opening,
            profile('others', [[1, -1, 1]])
        );
        assert.equal(unknown.retardDuPC, null);

        // A list that cannot scroll shows its first rows, ready before.
        end = 400;
        const stuck = await roll(0, () => undefined);
        assert.match(stuck.erreur, /pas défilé/);
        const still = await jump(page, step, known);
        assert.match(still.erreur, /pas défilé/);
        await assert.rejects(
            jump(page, step, profile('none', [])),
            /aucune émission/
        );
        // Never twice at one place: its rows would be known already, those the
        // wheel went through too.
        assert.deepEqual(asked.slice(2), [[560 + 7 * 130, read]]);
    } finally {
        for (const { port1 } of channels) port1.close();
        window.close();
        fs.rmSync(folder, { recursive: true, force: true });
    }
});
