// node --test tools/aurora-speed/calme.test.cjs (5-SONDES-ATTENTE-FIXE-F1, window 1, 25 Dec 2026) — the probes' rest between two gestures: its
// real function, in a stand-in page. Off, the fixed wait of before; on, as soon as the page is calm, never longer than that fixed wait.
'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const calme = require('./calme.cjs');
const { ownClock } = require('./page-clock.cjs');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The page's own function, played in a stand-in page prepared by `prepare`, at the page's own clock: it looks every 40 ms, so each time below is
 * exact. At the real clock, a machine a little slow gave 429 ms for 430 at least, or reset the silence (GitHub, 28 Dec 2026).
 */
async function rest({ max = 900, silence = 150, prepare = () => undefined }) {
    const { window } = new JSDOM('<body><p id="p">0</p></body>', {
        runScripts: 'outside-only',
        pretendToBeVisual: true,
    });
    const clock = ownClock(window);
    window.document.getAnimations = () => [];
    prepare(window);
    try {
        const play = window.eval(`(${calme.calmeDansLaPage.toString()})`);
        // Its answer, made in the page, is another realm’s object: copied, to be compared.
        return { ...(await clock.until(play({ max, silence }))) };
    } finally {
        window.close();
    }
}
const running = (endTime) => ({
    playState: 'running',
    effect: { getComputedTiming: () => ({ endTime }) },
});

test('nothing moves: over after the silence, long before the fixed wait', async () => {
    assert.deepEqual(await rest({}), { ms: 160, calme: true });
});

test('the page still changes: the silence starts again at the last change', async () => {
    const r = await rest({
        prepare: (w) => {
            const p = w.document.getElementById('p');
            for (const ms of [60, 120, 180, 240, 300])
                w.setTimeout(() => (p.textContent = String(ms)), ms);
        },
    });
    assert.deepEqual(r, { ms: 480, calme: true });
});

test('a page that never stops: the fixed wait of before, not more', async () => {
    const r = await rest({
        max: 500,
        prepare: (w) => {
            const p = w.document.getElementById('p');
            const change = () => {
                p.textContent += '.';
                w.setTimeout(change, 30);
            };
            w.setTimeout(change, 30);
        },
    });
    assert.deepEqual(r, { ms: 500, calme: false });
});

test('an animation that ends holds the calm back, an endless one does not', async () => {
    const ending = await rest({
        prepare: (w) => {
            const list = [running(200)];
            w.document.getAnimations = () => list;
            w.setTimeout(() => list.pop(), 300);
        },
    });
    assert.deepEqual(ending, { ms: 440, calme: true });
    const endless = await rest({
        prepare: (w) => {
            w.document.getAnimations = () => [running(Infinity)];
        },
    });
    assert.deepEqual(endless, { ms: 160, calme: true });
});

test('a picture on the screen not loaded yet holds the calm back', async () => {
    const r = await rest({
        prepare: (w) => {
            const picture = {
                complete: false,
                getBoundingClientRect: () => ({
                    width: 10,
                    height: 10,
                    top: 0,
                    bottom: 10,
                    left: 0,
                    right: 10,
                }),
            };
            Object.defineProperty(w.document, 'images', {
                get: () => [picture],
            });
            w.setTimeout(() => (picture.complete = true), 300);
        },
    });
    assert.deepEqual(r, { ms: 440, calme: true });
});

test('off: the fixed wait, and the gesture keeps its 800 ms', async () => {
    delete process.env.SPEED_CALME;
    const at = Date.now();
    await calme.souffler(
        { evaluate: () => assert.fail('the page is not asked') },
        120
    );
    assert.ok(Date.now() - at >= 118);
    assert.deepEqual(calme.silenceDuGeste(), {});
});

test('on: a gesture whose effect is still there from the last one is asked again', async () => {
    process.env.SPEED_CALME = '1';
    try {
        assert.deepEqual(calme.silenceDuGeste({}), { silence: calme.SILENCE });
        // A ceiling reads its last change: this one waits its 800 ms out.
        assert.deepEqual(calme.silenceDuGeste({ jusquAuBout: true }), {});
        const said = [
            { erreur: 'l’effet attendu est déjà là avant le geste' },
            { contenu: 30 },
        ];
        const r = await calme.avecPatience(async () => said.shift());
        assert.deepEqual(r, { contenu: 30, patience: 1 });
        const other = await calme.avecPatience(async () => ({
            erreur: 'rien à toucher',
        }));
        assert.deepEqual(other, { erreur: 'rien à toucher' });
        // A page that left during the wait: what is left of the fixed wait.
        const at = Date.now();
        await calme.souffler(
            {
                evaluate: () =>
                    wait(20).then(() => Promise.reject(new Error('gone'))),
            },
            150
        );
        assert.ok(Date.now() - at >= 145);
    } finally {
        delete process.env.SPEED_CALME;
    }
});
