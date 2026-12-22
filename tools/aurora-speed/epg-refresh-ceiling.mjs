// The guide refresh's ceiling, judged (window 4, 12 Dec 2026, 4-17): epg-refresh-speed.mts times the re-import of a guide whose
// every programme is already held — the upsert each refresh runs on the past days — through the app's own import, on fresh
// database files, and a witness that runs none of the app's code, side by side in each round. Before 4-17 the guide's index
// trigger rewrote each of those programmes in the full-text index (epg-refresh-speed.mts --avant times that too, and this
// ceiling falls on it). The judgement is the import's (import-ceiling.mjs, window 4's 4-R4b: the ratio round by round, a witness
// over its own ceiling says « machine chargée »), with this lock's words. Pure.
import { judgeImport, median, roundRatios } from './import-ceiling.mjs';

export { median, roundRatios };

/**
 * @param {{refresh: number[], temoin: number[]}} times one time per round, in ms, the refresh and the witness of a round at the same index
 * @param {{rapport: {max: number}, temoin: {maxMs: number}}} ceilings
 * @returns {{verdict: 'passe' | 'tombé' | 'machine chargée', code: 0 | 1 | 3, rapport: number | null, mediane: number | null, temoin: number | null, ligne: string}}
 */
export function judgeEpgRefresh(times, ceilings) {
    const judged = judgeImport(
        { import: times.refresh, temoin: times.temoin },
        ceilings
    );
    const fr = (value, digits) => value.toFixed(digits).replace('.', ',');
    const ms = (value, digits = 0) =>
        value === null ? 'rien mesuré' : `${fr(value, digits)} ms`;
    return {
        ...judged,
        ligne:
            `${judged.verdict} : rapport rafraîchissement du guide/témoin ${judged.rapport === null ? 'rien mesuré' : fr(judged.rapport, 2)} ` +
            `pour un plafond de ${String(ceilings.rapport.max).replace('.', ',')} ` +
            `(rafraîchissement ${ms(judged.mediane)}, témoin ${ms(judged.temoin, 1)} pour ${ceilings.temoin.maxMs} ms)`,
    };
}
