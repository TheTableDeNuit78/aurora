// The engine's ceilings, judged (window 5, 23 Dec 2026, 5-PLAFONDS-DU-MOTEUR-F5): engine-speed.mts times fifteen gestures of the app's
// own code, and a witness that runs none of it beside them in each round. A loaded machine only slows a gesture, so a median under its
// ceiling passes whatever the witness says; over it, a witness over its own ceiling says « machine chargée » (run again), a calm one
// « tombé ». A gesture that fell wins over a loaded one. Pure.
import { median } from './import-ceiling.mjs';

const ms = (value) =>
    value === null ? 'rien mesuré' : `${value.toFixed(1).replace('.', ',')} ms`;

/**
 * @param {{temoin: number[], gestes: Record<string, number[]>}} times one time per round, in ms
 * @param {{temoin: {max: number}, verrous: {nom: string, geste: string, max: number}[]}} ceilings
 * @param {string} [quoi] what its last line counts (film-picture-speed.cjs judges with it too)
 * @returns {{code: 0 | 1 | 3, verrous: {nom: string, verdict: 'passe' | 'tombé' | 'machine chargée', mediane: number | null}[], lignes: string[]}}
 */
export function judgeEngine(times, ceilings, quoi = 'geste(s) du moteur') {
    if (!Number.isFinite(ceilings?.temoin?.max))
        throw new Error('engine ceilings: temoin without max');
    if (!Array.isArray(ceilings.verrous) || ceilings.verrous.length === 0)
        throw new Error('engine ceilings: no verrous');
    const temoin = median(times.temoin);
    const loaded = temoin === null || temoin > ceilings.temoin.max;
    const verrous = ceilings.verrous.map(({ nom, geste, max }) => {
        if (!nom || !geste || !Number.isFinite(max))
            throw new Error(`engine ceilings: ${nom || geste} without max`);
        const mediane = median(times.gestes[geste] ?? []);
        const verdict =
            mediane !== null && mediane <= max
                ? 'passe'
                : loaded
                  ? 'machine chargée'
                  : 'tombé';
        return { nom, geste, max, verdict, mediane };
    });
    const said = new Set(ceilings.verrous.map(({ geste }) => geste));
    const time = ({ nom, max, mediane }) =>
        `${nom} ${ms(mediane)} pour un plafond de ${max} ms`;
    const lignes = verrous.map((lock) => `${lock.verdict} : ${time(lock)}`);
    lignes.push(`témoin ${ms(temoin)} pour ${ceilings.temoin.max} ms`);
    for (const geste of Object.keys(times.gestes))
        if (!said.has(geste)) lignes.push(`sans plafond : ${geste}`);
    const those = (verdict) => verrous.filter((v) => v.verdict === verdict);
    const code = those('tombé').length
        ? 1
        : those('machine chargée').length
          ? 3
          : 0;
    // One verdict for all, said last: the alert after a new exe reads a bench's last line alone (notes/a-deux-outils/verrous-ecran.cjs, lireBanc).
    const verdict = { 0: 'passe', 1: 'tombé', 3: 'machine chargée' }[code];
    lignes.push(
        code === 0
            ? `passe : ${verrous.length} ${quoi}, chacun sous son plafond`
            : `${verdict} : ${those(verdict).map(time).join(' ; ')}`
    );
    return { code, verrous, lignes };
}
