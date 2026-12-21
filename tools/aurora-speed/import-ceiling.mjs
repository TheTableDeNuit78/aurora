// The import's ceiling, judged (window 4, 27 Nov 2026, 4-R4 ; the ratio since 4-R4b): import-speed.mts times the import of a big
// series list on fresh in-memory databases, and a witness that runs none of the app's code (the same rows written straight into a
// plain SQLite table), the two side by side in each round. The ceiling is on their ratio, round by round, not on the import's ms:
// at 11:20 a machine 2 to 6 % slower than at 10:45 (window 1, the same commit) took the import over an absolute ceiling with a
// 3.7 % margin while its witness, 20 % under its own, said calm — the ratio moves half as much between sessions (11 calm
// measures: 13.37 to 13.75, against 620 to 660 ms; notes/fenetre-4-travail/h26/r4/rapports.cjs). A witness over its own ceiling
// says « machine chargée » (run again) whatever the ratio: a loaded machine slows the witness more unevenly than the import (at
// 11:34 the same day, witness rounds of 48 to 82 ms, a ratio of 12.83 under its calm 13.4), so a ratio measured there proves
// nothing, neither a fall nor a pass. Pure.

/** The median of a list of times (the upper middle one for an even count, as check-speed-locks.mjs). */
export function median(values) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
}

/** Each round's import over the witness timed beside it in the same round. */
export function roundRatios(times) {
    if (times.import.length !== times.temoin.length)
        throw new Error(
            `import ceilings: the rounds do not pair (${times.import.length} imports, ${times.temoin.length} witnesses)`
        );
    return times.import.map((took, at) => took / times.temoin[at]);
}

const fr = (value, digits) => value.toFixed(digits).replace('.', ',');
const ms = (value, digits = 0) =>
    value === null ? 'rien mesuré' : `${fr(value, digits)} ms`;

/**
 * @param {{import: number[], temoin: number[]}} times one time per round, in ms, the import and the witness of a round at the same index
 * @param {{rapport: {max: number}, temoin: {maxMs: number}}} ceilings
 * @returns {{verdict: 'passe' | 'tombé' | 'machine chargée', code: 0 | 1 | 3, rapport: number | null, mediane: number | null, temoin: number | null, ligne: string}}
 */
export function judgeImport(times, ceilings) {
    if (!ceilings?.rapport || !Number.isFinite(ceilings.rapport.max))
        throw new Error('import ceilings: rapport without max');
    if (!ceilings.temoin || !Number.isFinite(ceilings.temoin.maxMs))
        throw new Error('import ceilings: temoin without maxMs');
    const rapport = median(roundRatios(times));
    const mediane = median(times.import);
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
            `${verdict} : rapport import/témoin ${rapport === null ? 'rien mesuré' : fr(rapport, 2)} ` +
            `pour un plafond de ${String(ceilings.rapport.max).replace('.', ',')} ` +
            `(import ${ms(mediane)}, témoin ${ms(temoin, 1)} pour ${ceilings.temoin.maxMs} ms)`,
    };
}
