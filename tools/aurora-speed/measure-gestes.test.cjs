// node --test tools/aurora-speed/measure-gestes.test.cjs (5-GESTE-SOUS-LE-BORD-F3, window 3, 24 Dec 2026) — what a gesture's probe counts as
// come: its real function, in a stand-in page. The measured window is 681 px high and the grid of Films starts lower: an effect down there
// never came, and four gestures of the fourth series had no time at all.
'use strict';
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const { gesteDansLaPage, jouer } = require('./measure-gestes.cjs');
const { missingSteps } = require('./missing-steps.cjs');

// The probes whose short wait between two gestures is switched on when launched.
const CALM = ['measure-gestes.cjs', 'gestures-f6/measure-suite-4.cjs'];

/** A tab whose click puts, 50 ms later, one card at `top` in a window 681 px high; what the probe says of it. */
async function play(top, { hidden = false, ...gesture } = {}) {
    const { window } = new JSDOM(
        '<body><button id="films">Films</button></body>',
        { runScripts: 'outside-only', pretendToBeVisual: true }
    );
    // Node's own: a port left open keeps the run alive after its last test.
    const channels = [];
    try {
        window.innerHeight = 681;
        window.innerWidth = 1264;
        window.MessageChannel = class extends MessageChannel {
            constructor() {
                super();
                channels.push(this);
            }
        };
        // jsdom has no layout, and says '' of an opacity where Chromium says 1.
        window.Element.prototype.getBoundingClientRect = function () {
            const at = this.className === 'card' ? top : 10;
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
        const style = window.getComputedStyle.bind(window);
        window.getComputedStyle = (element) => {
            const { visibility, display, opacity } = style(element);
            return { visibility, display, opacity: opacity || '1' };
        };
        window.document.getElementById('films').onclick = () =>
            setTimeout(() => {
                const card = window.document.createElement('div');
                card.className = 'card';
                if (hidden) card.style.visibility = 'hidden';
                window.document.body.append(card);
            }, 50);
        const asked = JSON.stringify({
            geste: 'films',
            sur: '#films',
            vu: '.card',
            ...gesture,
        });
        return await window.eval(`(${gesteDansLaPage})(${asked})`);
    } finally {
        for (const { port1 } of channels) port1.close();
        window.close();
    }
}

test('an effect lower than the window is timed when the gesture says so, never a hidden one', async () => {
    const [inside, told, untold, hidden] = await Promise.all([
        play(300),
        play(700, { sousLeBord: true }),
        play(700),
        play(700, { sousLeBord: true, hidden: true }),
    ]);
    for (const [where, said] of Object.entries({ inside, told })) {
        assert.equal(said.erreur, undefined, where);
        assert.ok(said.contenu >= 40, `${where}: ${said.contenu} ms`);
    }
    for (const [where, said] of Object.entries({ untold, hidden }))
        assert.match(said.erreur ?? '', /jamais venu/, where);
});

/** What the probe writes of a series played twice in a page where `lost` never comes and every gesture of `late` fails. */
async function playSeries(suite, { lost = [], late = [] } = {}) {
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

test('launched, a probe rests until the page is calm; SPEED_CALME=0 gives the fixed wait back', () => {
    // No such copy of the profile: refused before anything opens, once the wait is said.
    const said = (probe, asked) => {
        const env = { ...process.env, SPEED_WINDOW: 'no-such-copy', ...asked };
        if (!asked) delete env.SPEED_CALME;
        return spawnSync(
            process.execPath,
            [path.join(__dirname, probe), '1', 'none.json'],
            { encoding: 'utf8', windowsHide: true, env }
        ).stdout;
    };
    for (const probe of CALM) {
        assert.match(said(probe), /attente : calme de \d+ ms/, probe);
        assert.match(
            said(probe, { SPEED_CALME: '0' }),
            /attente : fixe/,
            probe
        );
    }
});

test('no ceiling reads « complet » of a probe whose gestures wait less for silence', () => {
    const at = (name) => path.join(__dirname, name);
    // The app's frame keeps its 800 ms of silence: three of its ceilings read « complet ».
    const shorter = CALM.filter((probe) =>
        fs.readFileSync(at(probe), 'utf8').includes('silenceDuGeste')
    );
    assert.ok(shorter.includes('measure-gestes.cjs'));
    const files = new Set(
        fs
            .readFileSync(at('run-speed-locks.sh'), 'utf8')
            .split('\n')
            .filter(
                (line) =>
                    !line.startsWith('#') &&
                    shorter.some((probe) => line.includes(probe)) &&
                    !line.includes('GARDE_COMPLET=1')
            )
            .flatMap((line) => line.match(/[\w-]+-ceilings-f\d\.json/g) ?? [])
    );
    assert.ok(files.size >= 6, [...files].join(' '));
    // Some are not measured yet: their part says so, and judges nothing.
    const read = [...files]
        .filter((name) => fs.existsSync(at(name)))
        .map((name) => {
            const { temoin, verrous } = JSON.parse(
                fs.readFileSync(at(name), 'utf8')
            );
            return [name, [temoin, ...verrous].map(({ mesure }) => mesure)];
        });
    assert.ok(read.length > 0);
    for (const [name, measures] of read)
        assert.ok(!measures.includes('complet'), name);
});
