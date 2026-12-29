// The ceilings of seven requests of the database worker, judged (window 6, 23 Dec 2026): base-speed.mts times each of them round by round on a
// synthetic base the size of Hugo's, and a witness that runs none of the app's code beside them. The ceilings are on the ms: a loaded machine
// only slows a request, so a median under its ceiling holds whatever the witness says; over it, a witness over its own ceiling says
// « machine chargée » (run again), a calm one « tombé ». Pure.
import { median } from './import-ceiling.mjs';

/** What is timed, in the words of the verdict: the keys of the ceilings file and of the times. */
export const DEMANDS = {
    recherche: 'une recherche par le nom français',
    tele: '« À la télé » de la Recherche',
    pays: 'les pays des titres de l’Accueil',
    lot: 'un lot de 25 noms de TMDB écrit',
    compte: 'le compte a-t-il des films',
    titres: '200 titres de TMDB cherchés dans tes comptes',
    filtre: '« N’afficher que le français » sur 100 lectures',
};

const ms = (value) =>
    value === null ? 'rien mesuré' : `${value.toFixed(1).replace('.', ',')} ms`;

/**
 * @param {Record<keyof typeof DEMANDS | 'temoin', number[]>} times one time per round, in ms
 * @param {Record<keyof typeof DEMANDS | 'temoin', {maxMs: number}>} ceilings
 * @returns {{verdict: 'passe' | 'tombé' | 'machine chargée', code: 0 | 1 | 3, medianes: Record<string, number | null>, ligne: string}}
 */
export function judgeBase(times, ceilings) {
    for (const key of ['temoin', ...Object.keys(DEMANDS)])
        if (!Number.isFinite(ceilings?.[key]?.maxMs))
            throw new Error(`the base's ceilings: ${key} without maxMs`);
    const temoin = median(times.temoin ?? []);
    const demands = Object.keys(DEMANDS).map((key) => {
        const value = median(times[key] ?? []);
        const { maxMs } = ceilings[key];
        return { key, value, maxMs, holds: value !== null && value <= maxMs };
    });
    const fallen = demands.filter(({ holds }) => !holds);
    const loaded = temoin === null || temoin > ceilings.temoin.maxMs;
    const verdict = !fallen.length
        ? 'passe'
        : loaded
          ? 'machine chargée'
          : 'tombé';
    // The ones that fell first: the message Hugo gets keeps the start of the line.
    const told = [...fallen, ...demands.filter(({ holds }) => holds)]
        .map(
            ({ key, value, maxMs }) =>
                `${DEMANDS[key]} ${ms(value)} pour ${maxMs} ms`
        )
        .join(' ; ');
    return {
        verdict,
        code: !fallen.length ? 0 : loaded ? 3 : 1,
        medianes: Object.fromEntries([
            ['temoin', temoin],
            ...demands.map(({ key, value }) => [key, value]),
        ]),
        ligne: `${verdict} : ${told} (témoin ${ms(temoin)} pour ${ceilings.temoin.maxMs} ms)`,
    };
}
