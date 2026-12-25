'use strict';
function etapeDansLaPage({ ecran, cible }) {
    // Visible à l'œil : dans la fenêtre, et ni lui ni un de ses parents transparent ou caché (essai de 20:33 : les affiches de
    // Films comptées à 449 ms alors que leur carte, encore à l'opacité 0, ne paraissait qu'à 569 ms).
    // 5-SONDE-FILMS-AFFICHES-SOUS-LE-BORD-F5 (la 5, 23 déc. 2026) : la vitrine (450 px) et la rangée des plateformes poussent les
    // cartes de Films sous le bord d'une fenêtre de 681 px ; la sonde les attendait 15 s, puis ne trouvait aucune carte à cliquer. Une
    // carte de Films ou de Séries compte donc dessinée, dans la fenêtre ou dessous (`dessinee`) ; rien d'autre ne change, et la page
    // ne défile pas : les plafonds mesurés quand les cartes tenaient dans la fenêtre restent comparables.
    const voir = (e, sousLeBord) => {
        if (!e || !e.isConnected) return false;
        const r = e.getBoundingClientRect();
        if (
            r.width <= 0 ||
            r.height <= 0 ||
            r.bottom <= 0 ||
            (!sousLeBord && r.top >= innerHeight) ||
            r.right <= 0 ||
            r.left >= innerWidth
        )
            return false;
        for (let n = e; n && n !== document.body; n = n.parentElement) {
            const s = getComputedStyle(n);
            if (
                s.visibility === 'hidden' ||
                s.display === 'none' ||
                Number(s.opacity) < 0.05
            )
                return false;
        }
        return true;
    };
    const vis = (e) => voir(e, false);
    const dessinee = (e) => voir(e, true);
    // Compte au plus `assez` images (le reste n'est pas regardé : la sonde ne doit pas ralentir la page qu'elle mesure).
    const images = (sel, min, assez = 5, compte = vis) => {
        let n = 0;
        for (const i of document.querySelectorAll(sel)) {
            if (
                i.complete &&
                i.naturalWidth > 0 &&
                i.getBoundingClientRect().width >= min &&
                compte(i) &&
                ++n >= assez
            )
                break;
        }
        return n;
    };
    const regles = {
        accueil: () => ({
            ici: /\/workspace\/dashboard/.test(location.href),
            contenu: images('.rails-page img', 60) >= 1,
            complet: images('.rails-page img', 60) >= 5,
        }),
        films: () => ({
            ici:
                /\/vod(?:[/?#]|$)/.test(location.href) &&
                !document.querySelector('app-portal-detail-shell'),
            contenu: [
                ...document.querySelectorAll('app-grid-list mat-card'),
            ].some(dessinee),
            complet: images('app-grid-list img', 60, 5, dessinee) >= 5,
        }),
        series: () => ({
            ici:
                /\/series(?:[/?#]|$)/.test(location.href) &&
                !document.querySelector('app-portal-detail-shell'),
            contenu: [
                ...document.querySelectorAll('app-grid-list mat-card'),
            ].some(dessinee),
            complet: images('app-grid-list img', 60, 5, dessinee) >= 5,
        }),
        direct: () => ({
            ici: /\/live(?:[/?#]|$)/.test(location.href),
            contenu: [...document.querySelectorAll('.channel-tile-name')].some(
                vis
            ),
            complet:
                images('.channel-tile-logo img', 1) +
                    [
                        ...document.querySelectorAll(
                            '[data-test-id="channel-tile-initials"]'
                        ),
                    ].filter(vis).length >=
                5,
        }),
        fiche: () => {
            const shell = document.querySelector('app-portal-detail-shell');
            const titre =
                shell &&
                [...shell.querySelectorAll('h1, h2')].find(
                    (h) => vis(h) && h.textContent.trim()
                );
            return {
                ici: !!shell,
                contenu: !!titre,
                // La 1re image vue : une image de la fiche — l'affiche que la carte lui a remise, à sa place dès sa 1re image
                // (C150 c, H26 4-11 : plus de copie qui vole). Avant, la règle lisait aussi `[data-test-id="poster-flight"] img`,
                // la copie qui volait par-dessus la page : elle comptait l'affiche comme vue pendant que celle de la fiche restait
                // cachée jusqu'à l'atterrissage (≈ 400 ms, le vol de 380 ms), si bien que le vol ne se voyait pas dans la mesure.
                complet: images('app-portal-detail-shell img', 60) >= 1,
            };
        },
    };
    const regle = regles[ecran];
    let element = null;
    if (cible === 'carte') {
        element = [...document.querySelectorAll('app-grid-list mat-card')].find(
            dessinee
        );
    } else {
        element = [...document.querySelectorAll('nav a')].find(
            (a) =>
                vis(a) && new RegExp(cible).test(a.getAttribute('href') || '')
        );
    }
    if (!element)
        return Promise.resolve({
            ecran,
            erreur: `rien à cliquer pour « ${cible} »`,
        });
    const nomCarte =
        cible === 'carte'
            ? element.getAttribute('title') ||
              element.textContent.trim().replace(/\s+/g, ' ').slice(0, 60)
            : undefined;
    return new Promise((fin) => {
        const t0 = performance.now();
        // H26 4-7 (la 4, 27 nov. 2026) : « adresse », le clic → l'adresse de la fiche, à l'heure exacte du pushState du routeur (comme
        // la sonde de la 1, sonde-c145-2.cjs). Rien d'autre ne change : « contenu » et « complet » se lisent comme avant.
        let adresse = null;
        // Le code que la fiche attend ne se lit pas ici : dans l'exe (file://), un morceau .js ne laisse aucune entrée Resource
        // Timing (0 dans les 24 passages du 27 nov., 06:00-06:12, quand la trace montre celui de la fiche demandé à 2,7 ms et reçu
        // à 6,8-8,0 ms : notes/fenetre-4-travail/h26/4-6/js-apres-clic.cjs). 4-R5 (la 4, 27 nov. 2026) : avec MESURE_CODE=1, il se
        // lit hors de la page, dans le domaine Network de CDP (code-du-clic.cjs) ; la page ne donne que l'heure du clic.
        const pousser = history.pushState;
        if (ecran === 'fiche')
            history.pushState = function (...a) {
                const rendu = pousser.apply(this, a);
                if (
                    adresse === null &&
                    /\/(vod|series)\/[^/]+\/[^/]+\/?$/.test(location.pathname)
                )
                    adresse = Math.round(performance.now() - t0);
                return rendu;
            };
        element.click();
        const r = { ecran, carte: nomCarte, contenu: null, complet: null };
        if (ecran === 'fiche') r.clicEpoch = performance.timeOrigin + t0;
        const tour = () => {
            const t = performance.now() - t0;
            const e = regle();
            if (e.ici && e.contenu && r.contenu === null) {
                r.contenu = Math.round(t);
                const canal = new MessageChannel();
                canal.port1.onmessage = () => {
                    r.apresImage = Math.round(performance.now() - t0);
                };
                canal.port2.postMessage(0);
                // La fiche de cette image : la tête seule (sa pastille grise), ou entière. Une image plus tard, elle a pu changer.
                if (ecran === 'fiche')
                    r.pending = !!document.querySelector(
                        '[data-test-id="hero-pending-chip"]'
                    );
            }
            if (e.ici && e.complet && r.contenu !== null && r.complet === null)
                r.complet = Math.round(t);
            if (
                (r.contenu !== null &&
                    r.complet !== null &&
                    r.apresImage !== undefined) ||
                t > 15000
            ) {
                r.url = location.href.replace(/^.*?#/, '#');
                if (ecran === 'fiche') {
                    history.pushState = pousser;
                    r.adresse = adresse;
                }
                fin(r);
            } else requestAnimationFrame(tour);
        };
        requestAnimationFrame(tour);
    });
}
module.exports = { etapeDansLaPage };
