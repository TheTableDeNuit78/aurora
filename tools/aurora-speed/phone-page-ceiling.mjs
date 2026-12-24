// The phone page's ceilings, judged (window 4, 23 Dec 2026, 5-TELEPHONE-PAGE-COMPRESSEE-GARDEE-F4): phone-page-speed.mts opens the page
// the PC serves, a first time then after Aurora started again, and a witness page that runs none of the app's code beside it in each round.
// What the PC sends (KB, requests) does not depend on the machine: over its ceiling, it falls whatever the witness says. The time does: over
// its ceiling, a witness over its own says « machine chargée » (run again), a calm one « tombé »; under it, it passes. Pure.
import { median } from './import-ceiling.mjs';

/** The two openings: [key, how it is said]. */
export const VISITS = [
    ['ouverture', '1re ouverture'],
    ['redemarrage', 'après un redémarrage d’Aurora'],
];
/** What is measured of each: [key, its ceiling's key, unit, digits]. */
const FIELDS = [
    ['ms', 'maxMs', 'ms', 0],
    ['ko', 'maxKo', 'ko', 1],
    ['demandes', 'maxDemandes', 'demandes', 0],
];

const fr = (value, digits) => value.toFixed(digits).replace('.', ',');

/**
 * @param {{ouverture: {ms: number, ko: number, demandes: number}[], redemarrage: {ms: number, ko: number, demandes: number}[], temoin: number[]}} rounds
 *   one entry per round, the two openings and the witness of a round at the same index
 * @param {{ouverture: {maxMs: number, maxKo: number, maxDemandes: number}, redemarrage: {maxMs: number, maxKo: number, maxDemandes: number}, temoin: {maxMs: number}}} ceilings
 * @returns {{verdict: 'passe' | 'tombé' | 'machine chargée', code: 0 | 1 | 3, medianes: Record<string, Record<string, number | null>>, temoin: number | null, ligne: string}}
 */
export function judgePhonePage(rounds, ceilings) {
    const wanted = [
        ...VISITS.flatMap(([visit]) =>
            FIELDS.map(([, ceiling]) => [visit, ceiling])
        ),
        ['temoin', 'maxMs'],
    ];
    for (const [part, ceiling] of wanted)
        if (!Number.isFinite(ceilings?.[part]?.[ceiling]))
            throw new Error(`phone page ceilings: ${part} without ${ceiling}`);
    const count = rounds.temoin.length;
    for (const [visit] of VISITS)
        if (rounds[visit].length !== count)
            throw new Error(
                `phone page ceilings: the rounds do not pair (${visit}: ${rounds[visit].length}, witness: ${count})`
            );
    const medianes = Object.fromEntries(
        VISITS.map(([visit]) => [
            visit,
            Object.fromEntries(
                FIELDS.map(([field]) => [
                    field,
                    median(rounds[visit].map((one) => one[field])),
                ])
            ),
        ])
    );
    const temoin = median(rounds.temoin);
    const over = (field, ceiling) =>
        VISITS.some(
            ([visit]) => medianes[visit][field] > ceilings[visit][ceiling]
        );
    const heavier = over('ko', 'maxKo') || over('demandes', 'maxDemandes');
    const slower = count === 0 || over('ms', 'maxMs');
    const loaded = temoin === null || temoin > ceilings.temoin.maxMs;
    const [verdict, code] = heavier
        ? ['tombé', 1]
        : !slower
          ? ['passe', 0]
          : loaded
            ? ['machine chargée', 3]
            : ['tombé', 1];
    const said = VISITS.map(([visit, name]) => {
        const parts = FIELDS.map(([field, ceiling, unit, digits]) => {
            const value = medianes[visit][field];
            return value === null
                ? 'rien mesuré'
                : `${fr(value, digits)} ${unit} pour ${fr(ceilings[visit][ceiling], digits)}`;
        });
        return `${name} ${parts.join(', ')}`;
    }).join(' ; ');
    return {
        verdict,
        code,
        medianes,
        temoin,
        ligne:
            `${verdict} : la page servie au téléphone, ${said} ` +
            `(témoin ${temoin === null ? 'rien mesuré' : `${fr(temoin, 0)} ms`} pour ${fr(ceilings.temoin.maxMs, 0)} ms)`,
    };
}
