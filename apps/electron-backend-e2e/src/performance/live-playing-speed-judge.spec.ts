import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    judge,
    timesOf,
    type MeasuredGesture,
    type PlayingCeilings,
} from '../aurora-live-playing-speed.support';

// Series 5, lines 74, 85, 110 and 111: what the speed locks of Direct while a
// channel plays say of a run, without a browser.
const run = (normal: number[], reduit: number[]): MeasuredGesture[] =>
    [
        ...normal.map((painted) => ({ painted, mode: 'normal' as const })),
        ...reduit.map((painted) => ({ painted, mode: 'reduit' as const })),
    ].map((time, round) => ({ name: 'a', ms: time.painted, round, ...time }));

const ceilings: PlayingCeilings = {
    temoin: { nom: 'the witness', max: 50 },
    verrous: [{ nom: 'A', geste: 'a', reduitMax: 70, ecartMax: 20 }],
};

describe('The speed locks of Direct while a channel plays, judged (aurora-live-playing-speed.e2e.ts)', () => {
    it('keeps the median of each mode', () => {
        assert.deepEqual(timesOf(run([90, 10, 60], [50, 55, 300]), 'a'), {
            normal: 60,
            reduit: 55,
        });
    });

    it('holds under both ceilings, falls over either, and on a gesture never measured', () => {
        const fallen = (measured: MeasuredGesture[]) =>
            judge(measured, 20, ceilings, false).fallen;
        assert.deepEqual(fallen(run([90], [70])), []);
        assert.deepEqual(fallen(run([71], [71])), ['A: 71 ms, 70 at most']);
        assert.deepEqual(fallen(run([81], [60])), [
            'A: 21 ms more with animations',
        ]);
        assert.deepEqual(fallen([]), ['A: not measured']);
    });

    it('judges no time on a loaded machine, in his game, or before its ceilings', () => {
        const slow = run([900], [900]);
        assert.deepEqual(judge(slow, 51, ceilings, false), {
            verdict: 'machine chargée',
            fallen: [],
        });
        // Nor are ceilings drawn from his game, before there are any.
        for (const none of [ceilings, null])
            assert.deepEqual(judge(slow, 20, none, true), {
                verdict: 'Hugo joue',
                fallen: [],
            });
        assert.deepEqual(judge(slow, 20, null, false), {
            verdict: 'mesure seule',
            fallen: [],
        });
    });

    it("judges no time on another machine than Hugo's, yet falls on a gesture never measured", () => {
        const elsewhere = (measured: MeasuredGesture[], witness: number) =>
            judge(measured, witness, ceilings, false, true);
        // Calm or not: its witness says nothing of his PC.
        for (const witness of [20, 51]) {
            assert.deepEqual(elsewhere(run([900], [900]), witness), {
                verdict: 'mesure seule',
                fallen: [],
            });
            assert.deepEqual(elsewhere([], witness), {
                verdict: 'mesure seule',
                fallen: ['A: not measured'],
            });
        }
    });
});
