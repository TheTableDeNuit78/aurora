import {
    auroraHomeHiddenAdd,
    auroraHomeHiddenMark,
    auroraHomeHiddenMarksOf,
    isAuroraHomeHiddenSecond,
} from './aurora-home-hidden-sync';
import {
    AURORA_HOME_HIDDEN_VERSION_STEP,
    auroraHomeHiddenRaised,
    auroraHomeHiddenRevoked,
    auroraHomeHiddenSecondOf,
    auroraHomeHiddenValue,
    auroraHomeHiddenVersionOf,
} from './aurora-home-hidden-version';

const STEP = AURORA_HOME_HIDDEN_VERSION_STEP;
const T1 = 1_776_765_600; // 2026-04-21T10:00:00Z, in seconds

// C346 a (Hugo, 4 Dec 2026 at 02:54: « Instantané + Annuler »).
describe('C346 a — a mark carries its version above its second', () => {
    it('a mark of before is version 0: its value is its second', () => {
        expect(auroraHomeHiddenSecondOf(T1)).toBe(T1);
        expect(auroraHomeHiddenVersionOf(T1)).toBe(0);
        expect(auroraHomeHiddenValue(0, T1)).toBe(T1);
        expect(auroraHomeHiddenValue(3, T1)).toBe(3 * STEP + T1);
        expect(auroraHomeHiddenSecondOf(3 * STEP + T1)).toBe(T1);
        expect(auroraHomeHiddenVersionOf(3 * STEP + T1)).toBe(3);
    });

    it('« Retirer » raises a title at its version, or leaves it when it hides that view already', () => {
        expect(auroraHomeHiddenRaised(undefined, T1)).toBe(T1);
        expect(auroraHomeHiddenRaised(T1 - 1, T1)).toBe(T1);
        expect(auroraHomeHiddenRaised(T1, T1)).toBeNull();
        expect(auroraHomeHiddenRaised(T1 + 1, T1)).toBeNull();
        // Over an « Annuler » (version 1, nothing hidden): version 1 again.
        expect(auroraHomeHiddenRaised(STEP, T1)).toBe(STEP + T1);
        expect(auroraHomeHiddenRaised(STEP + T1, T1)).toBeNull();
    });

    it('« Annuler » is always greater than what « Retirer » wrote, and hides only what was hidden before', () => {
        for (const [wrote, before] of [
            [T1, 0],
            [T1, T1 - 60],
            [STEP + T1, STEP],
            [2 * STEP + T1, STEP + T1 - 60],
        ]) {
            const undone = auroraHomeHiddenRevoked(wrote, before);
            expect(undone).toBeGreaterThan(wrote);
            expect(auroraHomeHiddenSecondOf(undone)).toBe(
                auroraHomeHiddenSecondOf(before)
            );
            // Still a value the server, the passes and the lists take.
            expect(isAuroraHomeHiddenSecond(undone)).toBe(true);
        }
    });

    it('the lists, the passes and the server keep the greatest value: « Annuler » wins over its « Retirer »', () => {
        const hidden = [auroraHomeHiddenMark('a', 'movie:1', T1)];
        const undone = auroraHomeHiddenRevoked(T1, 0);
        const { store, added } = auroraHomeHiddenAdd(hidden, {
            a: { 'movie:1': undone },
        });
        expect(added).toBe(1);
        expect(auroraHomeHiddenMarksOf(store)).toEqual({
            a: { 'movie:1': undone },
        });
        // A device still at « Retirer » never brings it back.
        expect(auroraHomeHiddenAdd(store, { a: { 'movie:1': T1 } }).added).toBe(
            0
        );
    });
});
