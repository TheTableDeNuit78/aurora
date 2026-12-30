// La 1, 25 déc. 2026 — 5-SONDES-ATTENTE-FIXE-F1 (Hugo #2875 et #2877 : les freins des mesures) : attendre que l'app soit calme, au lieu d'une
// durée fixe. Un passage de la 2e série durait 256 s pour 3,8 s de gestes : 239 s d'attentes écrites en dur (0,7 à 1,2 s après chaque geste).
// SPEED_CALME=1 l'allume : measure-gestes.cjs le fait d'office à son lancement, SPEED_CALME=0 l'éteint. Éteint, chaque attente reste la durée
// fixe d'avant. Prouvé dans l'exe, les deux attentes alternées trois fois : 222 s → 122 s par passage, aucun geste sur 112 hors de sa marge.
//   La page est calme quand, depuis SILENCE ms : rien n'a changé dans la page, le fil principal a répondu à l'heure, aucune animation qui a une
//   fin ne tourne, et chaque image à l'écran est chargée. JAMAIS plus long que l'attente fixe qu'il remplace (`max`).
// Dans le geste même (gesteDansLaPage), « complet » demande 800 ms sans rien de neuf : raccourci, il ne se lit plus. Il est alors écrit à part
// (« completCourt »), et « complet » vaut null : un plafond qui le lit dit « rien mesuré », jamais un temps faux. Une série dont un plafond lit
// « complet » garde donc ses 800 ms (GARDE_COMPLET), ou le seul geste que ce plafond juge (`jusquAuBout`, dans sa suite).
'use strict';

const SILENCE = Number(process.env.SPEED_CALME_MS) || 250;
const allume = () => process.env.SPEED_CALME === '1';
/** L'attente de ce passage, dite dans sa sortie et dans son fichier. */
const dite = () => (allume() ? `calme de ${SILENCE} ms` : 'fixe');
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Dans la page (rien d'extérieur : la fonction y est envoyée en texte) : { ms, calme } dès que c'est calme, ou à `max`. */
function calmeDansLaPage({ max, silence }) {
    return new Promise((fin) => {
        const PAS = 40;
        const debut = performance.now();
        let dernier = debut;
        let prevu = debut + PAS;
        const guet = new MutationObserver(() => {
            dernier = performance.now();
        });
        guet.observe(document.body, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
        });
        const bouge = () =>
            document.getAnimations().some((a) => {
                if (a.playState !== 'running') return false;
                const bout = a.effect?.getComputedTiming().endTime;
                return bout !== Infinity;
            });
        const imageAttendue = () =>
            [...document.images].some((i) => {
                if (i.complete) return false;
                const r = i.getBoundingClientRect();
                return (
                    r.width > 0 &&
                    r.height > 0 &&
                    r.bottom > 0 &&
                    r.top < innerHeight &&
                    r.right > 0 &&
                    r.left < innerWidth
                );
            });
        const regarder = () => {
            const t = performance.now();
            // Le fil principal était pris : ce qui vient de tourner compte comme un changement.
            if (t - prevu > PAS || bouge() || imageAttendue()) dernier = t;
            const calme = t - dernier >= silence;
            if (calme || t - debut >= max) {
                guet.disconnect();
                return fin({ ms: Math.round(t - debut), calme });
            }
            prevu = t + PAS;
            setTimeout(regarder, Math.min(PAS, Math.max(1, max - (t - debut))));
        };
        setTimeout(regarder, PAS);
    });
}

/** Le repos entre deux gestes : la durée fixe d'avant, ou, allumé, le calme de la page (la durée fixe pour plafond). */
async function souffler(page, max) {
    if (!allume()) return pause(max);
    const debut = Date.now();
    const r = await page
        .evaluate(calmeDansLaPage, { max, silence: Math.min(SILENCE, max) })
        .catch(() => null);
    // La page a changé d'adresse ou s'est fermée pendant l'attente : le reste de l'ancienne durée.
    if (!r) await pause(Math.max(0, max - (Date.now() - debut)));
    return r;
}

/**
 * Ce que le geste reçoit en plus : son silence à lui, plus court, ou rien (800 ms). Un geste dont un plafond lit « complet » le dit
 * (`jusquAuBout`) et garde ses 800 ms, lui seul (la 2, 29 déc. 2026, 5-AUTRES-ECRANS-F1).
 */
const silenceDuGeste = (geste) =>
    allume() && process.env.GARDE_COMPLET !== '1' && !geste?.jusquAuBout
        ? { silence: SILENCE }
        : {};

/**
 * Un message d'en bas ou une fenêtre du geste d'avant peut être encore là, puisqu'on va plus vite : « l'effet attendu est déjà là avant le
 * geste » se redemande alors, le temps qu'il parte (6 s au plus). Le geste n'a pas commencé : son temps n'en sait rien.
 */
async function avecPatience(jouerLeGeste) {
    let r = await jouerLeGeste();
    for (let i = 0; allume() && i < 20 && DEJA_LA.test(r?.erreur ?? ''); i++) {
        await pause(300);
        r = await jouerLeGeste();
        r.patience = i + 1;
    }
    return r;
}
const DEJA_LA = /est déjà là avant le geste/;

module.exports = {
    SILENCE,
    allume,
    avecPatience,
    calmeDansLaPage,
    dite,
    silenceDuGeste,
    souffler,
};
