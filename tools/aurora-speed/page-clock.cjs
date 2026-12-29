// The clock of a stand-in page (jsdom), for the tests that play a probe's own function: measure-gestes.test.cjs and calme.test.cjs.
'use strict';
const assert = require('node:assert/strict');

/**
 * The page's own clock: its timers, its frames (one every 16 ms) and its messages come one after the other, in the order of their time, and nothing
 * else makes the time go by. Nine probes played at once on a busy machine: a change due at 300 ms came at 453, and one of them had stopped watching
 * before its calm (GitHub, 25 Dec 2026). The 8 s an effect is waited for cost nothing either.
 */
function ownClock(window) {
    let now = 1000;
    let asked = 0;
    const due = [];
    const at = (time, what) => due.push({ time, rank: asked++, what });
    window.performance.now = () => now;
    window.setTimeout = (what, ms = 0) => at(now + ms, what);
    window.requestAnimationFrame = (what) =>
        at((Math.floor(now / 16) + 1) * 16, () => what(now));
    window.MessageChannel = class {
        port1 = {};
        port2 = {
            postMessage: (data) =>
                at(now, () => this.port1.onmessage({ data })),
        };
    };
    return {
        /** The page works: what was due meanwhile comes late. */
        works: (ms) => (now += ms),
        /** Lets the time go by until the page has answered. */
        async until(answer) {
            let answered = false;
            const end = () => (answered = true);
            answer.then(end, end);
            for (;;) {
                // Its promises first, and what its observers heard.
                await new Promise(setImmediate);
                if (answered) return answer;
                due.sort((a, b) => a.time - b.time || a.rank - b.rank);
                const next = due.shift();
                assert.ok(next && now < 60_000, 'the page never answers');
                now = Math.max(now, next.time);
                next.what();
            }
        },
    };
}

module.exports = { ownClock };
