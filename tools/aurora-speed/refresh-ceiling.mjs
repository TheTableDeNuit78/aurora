// The in-place update's ceiling, judged (window 5, 30 Nov 2026, R5-mesure): refresh-speed.mts times « Actualiser »'s database work
// since R5 — syncXtreamCatalog, the catalog updated by difference — on fresh in-memory databases the size of Hugo's movie catalog,
// and a witness that runs none of the app's code, side by side in each round. Before R5 the same click emptied the catalog and
// imported it again (1f4054351's message), several times longer: refresh-speed.mts --avant times that path too, and this ceiling
// falls on it. The judgement is the import's (import-ceiling.mjs, window 4's 4-R4b: the ratio round by round, a witness over its
// own ceiling says « machine chargée »), with this lock's words. Pure.
import { judgeImport, median, roundRatios } from './import-ceiling.mjs';

export { median, roundRatios };

/**
 * @param {{enPlace: number[], temoin: number[]}} times one time per round, in ms, the update and the witness of a round at the same index
 * @param {{rapport: {max: number}, temoin: {maxMs: number}}} ceilings
 * @returns {{verdict: 'passe' | 'tombé' | 'machine chargée', code: 0 | 1 | 3, rapport: number | null, mediane: number | null, temoin: number | null, ligne: string}}
 */
export function judgeRefresh(times, ceilings) {
    const judged = judgeImport(
        { import: times.enPlace, temoin: times.temoin },
        ceilings
    );
    const fr = (value, digits) => value.toFixed(digits).replace('.', ',');
    const ms = (value, digits = 0) =>
        value === null ? 'rien mesuré' : `${fr(value, digits)} ms`;
    return {
        ...judged,
        ligne:
            `${judged.verdict} : rapport mise à jour en place/témoin ${judged.rapport === null ? 'rien mesuré' : fr(judged.rapport, 2)} ` +
            `pour un plafond de ${String(ceilings.rapport.max).replace('.', ',')} ` +
            `(mise à jour ${ms(judged.mediane)}, témoin ${ms(judged.temoin, 1)} pour ${ceilings.temoin.maxMs} ms)`,
    };
}

/**
 * A click made while « Actualiser » runs (window 3, 23 Dec 2026, 5-ACTUALISER-CATALOGUE-A-PART-F3): the slowest gesture of each
 * round, its median under a ceiling in ms. The witness: the slowest one of the same gestures with no update at all.
 * @param {{during: number[], alone: number[]}} times one time per round, in ms
 * @param {{clic: {maxMs: number}, temoin: {maxMs: number}}} ceilings
 * @returns {{verdict: 'passe' | 'tombé' | 'machine chargée', code: 0 | 1 | 3, clic: number | null, temoin: number | null, ligne: string}}
 */
export function judgeClickDuringRefresh(times, ceilings) {
    const clic = median(times.during);
    const temoin = median(times.alone);
    const loaded = temoin === null || temoin > ceilings.temoin.maxMs;
    const holds = clic !== null && clic <= ceilings.clic.maxMs;
    const ms = (value) =>
        value === null
            ? 'rien mesuré'
            : `${value.toFixed(1).replace('.', ',')} ms`;
    const verdict = loaded ? 'machine chargée' : holds ? 'passe' : 'tombé';
    return {
        verdict,
        code: loaded ? 3 : holds ? 0 : 1,
        clic,
        temoin,
        ligne:
            `${verdict} : le clic le plus lent pendant « Actualiser » ${ms(clic)} pour un plafond de ${ceilings.clic.maxMs} ms ` +
            `(sans mise à jour ${ms(temoin)} pour ${ceilings.temoin.maxMs} ms)`,
    };
}
