// node --test tools/aurora-speed/measure-gestes.test.cjs (5-GESTE-SOUS-LE-BORD-F3, window 3, 24 Dec 2026) — what a gesture's probe counts as
// come: its real function, in a stand-in page. The measured window is 681 px high and the grid of Films starts lower: an effect down there
// never came, and four gestures of the fourth series had no time at all.
'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const { gesteDansLaPage } = require('./measure-gestes.cjs');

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
