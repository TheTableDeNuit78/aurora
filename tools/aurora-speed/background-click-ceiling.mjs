// The ceilings of what the background work costs a click (window 3, 23 Dec 2026, 5-PLAFONDS-TRAVAUX-DE-FOND-F3), judged:
// background-click-speed.mts times, round by round, the slowest gesture made while each work runs in a process of its own, and ten
// batches of verdicts written in the clicks' process. Each median has its ceiling in ms; the witness is the same gestures with no
// work at all. The judgement is a click's during « Actualiser » (refresh-ceiling.mjs): a witness over its own ceiling says
// « machine chargée ». Pure.
import { median } from './import-ceiling.mjs';

/** What is timed, in its own words: the keys of the ceilings file and of the times. */
export const WORKS = {
    choix: 'un clic pendant le choix des titres à écouter',
    pistes: 'un clic pendant le choix des fichiers à lire',
    noms: 'un clic pendant le choix des titres à nommer',
    relecture: 'un clic pendant la relecture des titres écoutés',
    lot: 'dix lots de 25 titres écoutés',
};

const ms = (value) =>
    value === null ? 'rien mesuré' : `${value.toFixed(1).replace('.', ',')} ms`;

/**
 * @param {Record<keyof typeof WORKS | 'alone', number[]>} times one time per round, in ms
 * @param {Record<keyof typeof WORKS | 'temoin', {maxMs: number}>} ceilings
 * @returns {{verdict: 'passe' | 'tombé' | 'machine chargée', code: 0 | 1 | 3, medianes: Record<string, number | null>, ligne: string}}
 */
export function judgeBackgroundClicks(times, ceilings) {
    for (const key of ['temoin', ...Object.keys(WORKS)])
        if (!Number.isFinite(ceilings[key]?.maxMs))
            throw new Error(`the ceilings: ${key} without maxMs`);
    const temoin = median(times.alone ?? []);
    const works = Object.keys(WORKS).map((key) => {
        const value = median(times[key] ?? []);
        const { maxMs } = ceilings[key];
        return { key, value, maxMs, holds: value !== null && value <= maxMs };
    });
    const loaded = temoin === null || temoin > ceilings.temoin.maxMs;
    const fallen = works.filter(({ holds }) => !holds);
    const verdict = loaded
        ? 'machine chargée'
        : fallen.length
          ? 'tombé'
          : 'passe';
    // The one that fell first: the message Hugo gets keeps the start of the line.
    const told = [...fallen, ...works.filter(({ holds }) => holds)]
        .map(
            ({ key, value, maxMs }) =>
                `${WORKS[key]} ${ms(value)} pour ${maxMs} ms`
        )
        .join(' ; ');
    return {
        verdict,
        code: loaded ? 3 : fallen.length ? 1 : 0,
        medianes: Object.fromEntries([
            ['temoin', temoin],
            ...works.map(({ key, value }) => [key, value]),
        ]),
        ligne: `${verdict} : ${told} (sans travail de fond ${ms(temoin)} pour ${ceilings.temoin.maxMs} ms)`,
    };
}
