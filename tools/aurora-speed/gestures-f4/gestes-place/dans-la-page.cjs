// La 4, 22 déc. 2026 — un clic, puis chaque image peinte regardée, DANS la page (la fonction y est envoyée en texte : rien d'extérieur).
// Pour chaque place attendue : le temps du clic à la bonne place, et le nombre d'images peintes AVANT elle, le contenu déjà là (0 : juste dès la 1re).
// Regardé après la peinture (un message envoyé par l'image) : une place prise après la mise en page compte pour l'image qui la montre.
'use strict';

/**
 * sur, n : le n-ième élément visible, touché une fois.
 * places : { geste, contenu, cadre, cible, axe } — `contenu` se voit : la chose est née ; le milieu de `cible` est dans `cadre` : elle est à sa place.
 *          { geste, cadre, premiere } — née quand la première `premiere` du cadre n'est plus celle d'avant ; à sa place quand le cadre est à son début.
 * Rend un relevé par place : contenu (ms), images, ou jamais : true (née, ou pas, sans jamais venir à sa place avant `delai`).
 */
function placesDansLaPage({ sur, n = 0, places, delai = 6000 }) {
    const taille = (e) =>
        !!e &&
        e.getBoundingClientRect().width > 0 &&
        e.getBoundingClientRect().height > 0;
    const un = (s, d = document) =>
        [...d.querySelectorAll(s)].find(taille) ?? null;
    const element =
        [...document.querySelectorAll(sur)].filter(taille)[n] ?? null;
    if (!element)
        return Promise.resolve(
            places.map((p) => ({
                ecran: p.geste,
                erreur: `rien à toucher : ${sur} (n° ${n + 1})`,
            }))
        );
    const cle = (p) =>
        (un(p.cadre) &&
            un(p.premiere, un(p.cadre))?.getAttribute('data-card-id')) ??
        '';
    const suivies = places.map((p) => ({
        p,
        avant: p.premiere ? cle(p) : '',
        nee: null,
        contenu: null,
        images: 0,
        repartie: false,
    }));
    for (const s of suivies) {
        if (s.p.premiere && !s.avant)
            return Promise.resolve(
                places.map((p) => ({
                    ecran: p.geste,
                    erreur: `rien au début avant le geste : ${s.p.cadre}`,
                }))
            );
        if (s.p.premiere && un(s.p.cadre).scrollLeft < 50)
            return Promise.resolve(
                places.map((p) => ({
                    ecran: p.geste,
                    erreur: `déjà à son début avant le geste : ${s.p.cadre}`,
                }))
            );
        if (s.p.contenu && un(s.p.contenu))
            return Promise.resolve(
                places.map((p) => ({
                    ecran: p.geste,
                    erreur: `déjà là avant le geste : ${s.p.contenu}`,
                }))
            );
    }
    const nee = ({ p, avant }) =>
        p.premiere ? !!cle(p) && cle(p) !== avant : !!un(p.contenu);
    const placee = ({ p }) => {
        const cadre = un(p.cadre);
        if (!cadre) return false;
        if (p.premiere) return Math.abs(cadre.scrollLeft) <= 1;
        const cible = un(p.cible, cadre);
        if (!cible) return false;
        const [c, k] = [
            cible.getBoundingClientRect(),
            cadre.getBoundingClientRect(),
        ];
        return p.axe === 'x'
            ? c.left + c.width / 2 >= k.left && c.left + c.width / 2 <= k.right
            : c.top + c.height / 2 >= k.top && c.top + c.height / 2 <= k.bottom;
    };
    return new Promise((fin) => {
        const longues = [];
        let t0 = 0;
        const blocages = new PerformanceObserver((l) => {
            for (const e of l.getEntries())
                if (e.startTime + e.duration > t0)
                    longues.push(Math.round(e.duration));
        });
        blocages.observe({ entryTypes: ['longtask'] });
        const finir = () => {
            blocages.disconnect();
            fin(
                suivies.map((s) => {
                    const r = {
                        ecran: s.p.geste,
                        contenu: s.contenu,
                        images: s.contenu === null ? null : s.images,
                        longues,
                    };
                    if (s.nee === null)
                        return {
                            ...r,
                            erreur: `jamais venu (${delai / 1000} s) : ${s.p.contenu ?? 'une carte neuve'}`,
                        };
                    if (s.contenu === null) return { ...r, jamais: true };
                    if (s.repartie)
                        return { ...r, erreur: 'repartie de sa place' };
                    // Sans chemin à faire, « juste dès la 1re image » ne prouverait rien.
                    const cadre = un(s.p.cadre);
                    if (
                        !s.p.premiere &&
                        cadre &&
                        (s.p.axe === 'x'
                            ? cadre.scrollLeft
                            : cadre.scrollTop) <= 0
                    )
                        return {
                            ...r,
                            erreur: `rien à faire défiler : ${s.p.cadre}`,
                        };
                    return r;
                })
            );
        };
        const canal = new MessageChannel();
        canal.port1.onmessage = () => {
            const t = performance.now() - t0;
            for (const s of suivies) {
                if (s.nee === null && nee(s)) s.nee = Math.round(t);
                if (s.nee === null) continue;
                const la = placee(s);
                if (s.contenu !== null) s.repartie ||= !la;
                else if (la) s.contenu = Math.round(t);
                else s.images++;
            }
            const dernier = Math.max(
                ...suivies.map((s) => s.contenu ?? Infinity)
            );
            if (t > delai || t > dernier + 500) return finir();
            requestAnimationFrame(tour);
        };
        const tour = () => canal.port2.postMessage(0);
        t0 = performance.now();
        element.click();
        requestAnimationFrame(tour);
    });
}

module.exports = { placesDansLaPage };
