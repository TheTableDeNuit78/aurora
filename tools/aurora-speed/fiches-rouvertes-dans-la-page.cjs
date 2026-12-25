// La 2, 24 déc. 2026 (5-FICHE-FILM-JOUE-ICI-REPRENDRE-TARD-F3) — une fiche rouverte et la place où tu en es, DANS la page (la fonction y est envoyée en texte :
// rien d'extérieur). Ce qu'on cherche n'est pas l'ouverture entière : c'est le temps pendant lequel la fiche, déjà à l'écran, montre une AUTRE place que la bonne.
'use strict';

/**
 * sur, n : la carte touchée (la n-ième visible) ; fiche : ce qui dit que la fiche est à l'écran.
 * marques : { nom, sel, lire } — `lire` : 'texte', 'largeur' (le style), ou le nom d'un attribut. La valeur est relevée à chaque image PEINTE
 * (requestAnimationFrame, puis un message : la page vient de se peindre), jamais à chaque changement du DOM, qu'un œil ne verrait pas.
 * Rend, par marque : « valeur » (la dernière), « tard » (ms entre la 1re image de la fiche et la 1re où la valeur est la dernière, pour de bon),
 * « fausses » (les images peintes de la fiche avec une autre valeur), « suite » ([ms, valeur] à chaque changement).
 * Et « figee » : la plus longue attente entre deux images peintes, une fois la fiche à l'écran : une page qui bâtit cent lignes d'un bloc ne répond plus.
 * vraiClic : la sonde clique à la souris (l'app ne tient une carte pour pressée que par elle) ; ici, on l'attend, et tout se compte depuis lui.
 */
function rouvrirDansLaPage({
    geste,
    sur,
    n,
    fiche,
    marques,
    calme,
    delai,
    vraiClic,
}) {
    const vis = (e) => {
        if (!e || !e.isConnected) return false;
        const r = e.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0)) return false;
        for (let x = e; x && x !== document.body; x = x.parentElement) {
            const s = getComputedStyle(x);
            if (
                s.visibility === 'hidden' ||
                s.display === 'none' ||
                Number.parseFloat(s.opacity) < 0.05
            )
                return false;
        }
        return true;
    };
    const premier = (sel) =>
        [...document.querySelectorAll(sel)].find(vis) ?? null;
    const valeurDe = ({ sel, lire }) => {
        const e = premier(sel);
        if (!e) return null;
        if (lire === 'texte') return e.textContent.trim().replace(/\s+/g, ' ');
        if (lire === 'largeur') return e.style.width || null;
        return e.getAttribute(lire);
    };
    const element = [...document.querySelectorAll(sur)].filter(
        (e) => e.getBoundingClientRect().width > 0
    )[n ?? 0];
    if (!element)
        return Promise.resolve({
            ecran: geste,
            erreur: `rien à toucher : ${sur}`,
        });
    if (premier(fiche))
        return Promise.resolve({
            ecran: geste,
            erreur: 'une fiche est déjà à l’écran avant le geste',
        });
    return new Promise((fin) => {
        const suites = marques.map(() => []);
        let images = 0;
        let ouverte = null;
        let bouge = 0;
        let peinte = null;
        let figee = 0;
        let t0 = 0;
        const ms = () => performance.now() - t0;
        const finir = (erreur) => {
            const r = {
                ecran: geste,
                fiche: ouverte === null ? null : Math.round(ouverte),
                images,
                figee: Math.round(figee),
                marques: {},
            };
            marques.forEach((m, i) => {
                const s = suites[i];
                if (!s.length) return;
                const derniere = s[s.length - 1];
                r.marques[m.nom] = {
                    valeur: derniere.valeur,
                    tard: Math.round(derniere.t - ouverte),
                    fausses: derniere.image - 1,
                    suite: s.map((x) => [Math.round(x.t - ouverte), x.valeur]),
                };
            });
            if (erreur) r.erreur = erreur;
            fin(r);
        };
        const relever = () => {
            const t = ms();
            if (ouverte === null && premier(fiche)) ouverte = bouge = t;
            if (ouverte !== null) {
                images++;
                if (peinte !== null) figee = Math.max(figee, t - peinte);
                peinte = t;
                marques.forEach((m, i) => {
                    const valeur = valeurDe(m);
                    const s = suites[i];
                    if (s.length && s[s.length - 1].valeur === valeur) return;
                    s.push({ t, image: images, valeur });
                    bouge = t;
                });
                if (t - bouge > (calme ?? 1500)) return finir();
            }
            if (t > (delai ?? 15000))
                return finir(
                    ouverte === null
                        ? 'la fiche n’est jamais venue'
                        : 'la fiche change encore : jamais calme'
                );
            image();
        };
        const image = () =>
            requestAnimationFrame(() => {
                const canal = new MessageChannel();
                canal.port1.onmessage = () => {
                    canal.port1.close();
                    relever();
                };
                canal.port2.postMessage(0);
            });
        if (vraiClic) {
            setTimeout(
                () => t0 || finir('aucun clic n’est venu'),
                delai ?? 15000
            );
            return document.addEventListener(
                'click',
                (e) => {
                    t0 = e.timeStamp;
                    image();
                },
                { capture: true, once: true }
            );
        }
        t0 = performance.now();
        element.click();
        image();
    });
}

module.exports = { rouvrirDansLaPage };
