// The series backdrop fill's ceiling, judged (window 4, 27 Nov 2026, C158 a): backdrop-fill-speed.mts runs the app's
// fillSeriesBackdrops on a fresh database the size of Hugo's account and times every block the database worker spends without
// answering anyone — from one checkpoint to the next. Its cause (1 000 rows a transaction held the worker 60 to 90 ms, a sheet
// opened meanwhile waiting behind) is locked by xtream-series-backdrop-fill.sqlite.spec.ts (100 rows at most between two
// checkpoints), and the title index re-indexed for each backdrop written (16 to 21 ms for one row, the trigger fired on every
// UPDATE of content) by content-title-fts-update-trigger.spec.ts; this is its ceiling in ms: the longest block after the first checkpoint (the steps read and the batches
// written), over a witness that runs none of the app's code, round by round — a machine a few % slower slows both (as the
// import's, import-ceiling.mjs). The block before the first checkpoint (the provider's answer decoded and parsed, once per
// account) is printed, not judged: it is V8's JSON.parse of the list, which no batch size changes. A witness over its own
// ceiling says « machine chargée » (run again) whatever the ratio. Pure.
import { median, roundRatios } from './import-ceiling.mjs';

const fr = (value, digits) => value.toFixed(digits).replace('.', ',');
const ms = (value, digits = 1) =>
    value === null ? 'rien mesuré' : `${fr(value, digits)} ms`;

/**
 * @param {{lot: number[], temoin: number[]}} times one time per round, in ms: the round's longest block after the first checkpoint, and the witness of the same round
 * @param {{rapport: {max: number}, temoin: {maxMs: number}}} ceilings
 * @returns {{verdict: 'passe' | 'tombé' | 'machine chargée', code: 0 | 1 | 3, rapport: number | null, mediane: number | null, temoin: number | null, ligne: string}}
 */
export function judgeBackdropFill(times, ceilings) {
    if (!ceilings?.rapport || !Number.isFinite(ceilings.rapport.max))
        throw new Error('backdrop fill ceilings: rapport without max');
    if (!ceilings.temoin || !Number.isFinite(ceilings.temoin.maxMs))
        throw new Error('backdrop fill ceilings: temoin without maxMs');
    if (times.lot.length !== times.temoin.length)
        throw new Error(
            `backdrop fill ceilings: the rounds do not pair (${times.lot.length} fills, ${times.temoin.length} witnesses)`
        );
    const rapport = median(
        roundRatios({ import: times.lot, temoin: times.temoin })
    );
    const mediane = median(times.lot);
    const temoin = median(times.temoin);
    const under = rapport !== null && rapport <= ceilings.rapport.max;
    const loaded = temoin === null || temoin > ceilings.temoin.maxMs;
    const verdict = loaded ? 'machine chargée' : under ? 'passe' : 'tombé';
    const code = loaded ? 3 : under ? 0 : 1;
    return {
        verdict,
        code,
        rapport,
        mediane,
        temoin,
        ligne:
            `${verdict} : plus long bloc du worker / témoin ${rapport === null ? 'rien mesuré' : fr(rapport, 2)} ` +
            `pour un plafond de ${String(ceilings.rapport.max).replace('.', ',')} ` +
            `(bloc ${ms(mediane)}, témoin ${ms(temoin)} pour ${ceilings.temoin.maxMs} ms)`,
    };
}
