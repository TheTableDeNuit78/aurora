// The card names' ceiling, judged (window 8, 22 Dec 2026, 5-NOMS-DES-CARTES-PLAFOND-25): card-titles-speed.mts times the first read
// of every start, and a witness that runs none of the app's code beside it in each round. Hugo gave the ceiling in ms (« faudrait
// pas monter au-dessus de 25 »), so it is on the ms: a loaded machine only slows the read, so a median under the ceiling passes
// whatever the witness says; over it, a witness over its own ceiling says « machine chargée » (run again), a calm one « tombé ».
// Pure.
import { median } from './import-ceiling.mjs';

const ms = (value) =>
    value === null ? 'rien mesuré' : `${value.toFixed(1).replace('.', ',')} ms`;

/**
 * @param {{noms: number[], temoin: number[]}} times one time per round, in ms, the read and the witness of a round at the same index
 * @param {{noms: {maxMs: number}, temoin: {maxMs: number}}} ceilings
 * @returns {{verdict: 'passe' | 'tombé' | 'machine chargée', code: 0 | 1 | 3, mediane: number | null, temoin: number | null, ligne: string}}
 */
export function judgeCardTitles(times, ceilings) {
    for (const part of ['noms', 'temoin'])
        if (!Number.isFinite(ceilings?.[part]?.maxMs))
            throw new Error(`card titles ceilings: ${part} without maxMs`);
    if (times.noms.length !== times.temoin.length)
        throw new Error(
            `card titles ceilings: the rounds do not pair (${times.noms.length} reads, ${times.temoin.length} witnesses)`
        );
    const mediane = median(times.noms);
    const temoin = median(times.temoin);
    const under = mediane !== null && mediane <= ceilings.noms.maxMs;
    const loaded = temoin === null || temoin > ceilings.temoin.maxMs;
    const verdict = under ? 'passe' : loaded ? 'machine chargée' : 'tombé';
    const code = under ? 0 : loaded ? 3 : 1;
    return {
        verdict,
        code,
        mediane,
        temoin,
        ligne:
            `${verdict} : les noms des cartes au lancement ${ms(mediane)} pour un plafond de ${ceilings.noms.maxMs} ms ` +
            `(témoin ${ms(temoin)} pour ${ceilings.temoin.maxMs} ms)`,
    };
}
