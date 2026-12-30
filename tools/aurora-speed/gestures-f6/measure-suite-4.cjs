// La 1, 22 déc. 2026 — 5-GESTES-F1 et 5-AUTRES-ECRANS-F1 : le temps d'avant de chaque geste, dans L'EXE, sur le bureau caché, avec la copie
// du profil (remise à chaque passage). Du geste à ce qu'il change à l'écran. À côté de measure-ecrans.cjs de la 2 (les écrans), la même
// façon de compter : dans la page, image par image, depuis le geste.
//   - « contenu » : la 1re image où l'effet attendu est là (l'étoile pleine, le menu ouvert, la fenêtre fermée) ;
//   - « apresImage » : cette image est peinte ;
//   - « complet » : le dernier changement visible, une fois 800 ms sans rien de neuf ; null si ça bouge encore 6 s après.
// L'effet attendu déjà là AVANT le geste : une erreur, jamais un temps (un geste qui ne change rien se lirait « 0 ms »).
// RIEN NE SORT DU PC : ni lecture, ni téléchargement, ni télé ; un favori et un « vu » ne vont que dans la copie. Une copie branchée à la
// sauvegarde en ligne (firebase-backup.json) : refusée, code 4, rien n'est touché.
//   node measure-gestes.cjs <port> <sortie.json> [--sans-animations]      node measure-gestes.cjs --liste
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const T = (id) => `[data-test-id="${id}"]`;

// { va, jusqua } : y aller, pas mesuré. Sinon un geste : ses lignes d'INVENTAIRE.md, sur quoi, par quoi, et l'effet attendu —
//   vu : ce sélecteur se voit ; parti : il ne se voit plus ; bascule : cet attribut de l'élément touché change ; compte : ce nombre change ; change : son texte change ;
//   tire : la poignée d'une colonne tirée de tant de px, et le temps est la plus longue image. reseau : l'écran attend une réponse, « complet » ne se lit pas.
// facultatif : absent à cette taille de fenêtre, il se dit sans compter pour une erreur.
const SUITE_1 = [
    {
        va: '[data-test-id="bar-brand"]',
        jusqua: '[data-test-id="dashboard-hero-dot"]',
    },
    {
        geste: 'vitrine-pause',
        ligne: 20,
        sur: '[data-test-id="dashboard-hero-pause"][aria-pressed="false"]',
        bascule: 'aria-pressed',
        facultatif: true,
    },
    {
        geste: 'vitrine-fleche',
        ligne: 20,
        sur: '[data-test-id="dashboard-hero"]',
        par: 'fleche',
        montre: '[data-test-id="dashboard-hero-slide"]',
    },
    {
        geste: 'vitrine-point',
        ligne: 20,
        sur: '[data-test-id="dashboard-hero-dot"]:not([aria-current])',
        montre: '[data-test-id="dashboard-hero-slide"]',
    },
    {
        geste: 'vitrine-reprendre',
        ligne: 20,
        sur: '[data-test-id="dashboard-hero-pause"][aria-pressed="true"]',
        bascule: 'aria-pressed',
        facultatif: true,
    },
    {
        geste: 'rangee-droite',
        ligne: 22,
        sur: '.rail__chev--right.rail__chev--visible',
        defiler: true,
        defile: '.rail__track',
    },
    {
        geste: 'rangee-gauche',
        ligne: 22,
        sur: '.rail__chev--left.rail__chev--visible',
        defile: '.rail__track',
    },
    // La souris arrive sur l’onglet avant le clic, comme une vraie main : la page se prépare là (5-FILMS-1ER-CLIC-PROFIL-NEUF-F7).
    {
        survoler:
            '[data-test-id="bar-tab-movies"], [data-test-id="rail-more-tab-movies"]',
    },
    {
        geste: 'onglet-movies',
        ligne: 8,
        sur: '[data-test-id="bar-tab-movies"], [data-test-id="rail-more-tab-movies"]',
        vu: '.is-active[data-test-id="bar-tab-movies"], .is-active[data-test-id="rail-more-tab-movies"]',
        facultatif: true,
    },
    {
        attendre: 'app-grid-list mat-card:not(.grid-card--tile)',
    },
    {
        survoler:
            '[data-test-id="bar-tab-series"], [data-test-id="rail-more-tab-series"]',
    },
    {
        geste: 'onglet-series',
        ligne: 8,
        sur: '[data-test-id="bar-tab-series"], [data-test-id="rail-more-tab-series"]',
        vu: '.is-active[data-test-id="bar-tab-series"], .is-active[data-test-id="rail-more-tab-series"]',
        facultatif: true,
    },
    {
        attendre: 'app-grid-list mat-card:not(.grid-card--tile)',
    },
    {
        survoler:
            '[data-test-id="bar-tab-live"], [data-test-id="rail-more-tab-live"]',
    },
    {
        geste: 'onglet-live',
        ligne: 8,
        sur: '[data-test-id="bar-tab-live"], [data-test-id="rail-more-tab-live"]',
        vu: '.is-active[data-test-id="bar-tab-live"], .is-active[data-test-id="rail-more-tab-live"]',
        facultatif: true,
    },
    {
        attendre: '[data-test-id="live-view-toggle"]',
    },
    // La souris arrive sur l’onglet avant le clic : la liste est lue là (5-FAVORIS-HISTORIQUE-DES-LE-SURVOL-F3).
    {
        survoler:
            '[data-test-id="bar-tab-favorites"], [data-test-id="rail-more-tab-favorites"]',
    },
    {
        geste: 'onglet-favorites',
        ligne: 8,
        sur: '[data-test-id="bar-tab-favorites"], [data-test-id="rail-more-tab-favorites"]',
        vu: '.is-active[data-test-id="bar-tab-favorites"], .is-active[data-test-id="rail-more-tab-favorites"]',
        facultatif: true,
    },
    {
        attendre: '.fav-pill',
    },
    {
        geste: 'onglet-downloads',
        ligne: 8,
        sur: '[data-test-id="bar-tab-downloads"], [data-test-id="rail-more-tab-downloads"]',
        vu: '.is-active[data-test-id="bar-tab-downloads"], .is-active[data-test-id="rail-more-tab-downloads"]',
        facultatif: true,
    },
    {
        attendre: '[data-test-id="downloads-tabs"]',
    },
    {
        survoler:
            '[data-test-id="bar-tab-history"], [data-test-id="rail-more-tab-history"]',
    },
    {
        geste: 'onglet-history',
        ligne: 8,
        sur: '[data-test-id="bar-tab-history"], [data-test-id="rail-more-tab-history"]',
        vu: '.is-active[data-test-id="bar-tab-history"], .is-active[data-test-id="rail-more-tab-history"]',
        facultatif: true,
    },
    {
        attendre: '.hist-row',
    },
    {
        geste: 'onglet-accounts',
        ligne: 8,
        sur: '[data-test-id="bar-tab-accounts"], [data-test-id="rail-more-tab-accounts"]',
        vu: '.is-active[data-test-id="bar-tab-accounts"], .is-active[data-test-id="rail-more-tab-accounts"]',
        facultatif: true,
    },
    {
        attendre: '[data-test-id="account-add"]',
    },
    {
        va: '[data-test-id="bar-tab-history"], [data-test-id="rail-more-tab-history"]',
        jusqua: '.hist-row',
    },
    {
        survoler:
            '.hist-row:not(.hist-row--unavailable):is([data-kind="movie"], [data-kind="vod"]) .hist-main',
    },
    {
        geste: 'historique-fiche-ouvrir',
        ligne: 119,
        sur: '.hist-row:not(.hist-row--unavailable):is([data-kind="movie"], [data-kind="vod"]) .hist-main',
        vu: 'app-content-hero .details__title',
    },
    {
        va: '[data-test-id="bar-tab-movies"], [data-test-id="rail-more-tab-movies"]',
        jusqua: 'app-grid-list mat-card:not(.grid-card--tile)',
    },
    {
        appuyer: 'aside.context-panel--route .resize-handle',
    },
    {
        geste: 'colonne-elargir',
        ligne: 14,
        sur: 'aside.context-panel--route .resize-handle',
        par: 'tirer',
        px: 40,
        largeur: 'aside.context-panel--route',
    },
    {
        geste: 'colonne-resserrer',
        ligne: 14,
        sur: 'aside.context-panel--route .resize-handle',
        par: 'tirer',
        px: 0,
        largeur: 'aside.context-panel--route',
    },
    {
        lacher: true,
    },
    {
        regler: '[data-test-id="catalog-watch-select"]',
        valeur: 'unwatched',
    },
    {
        attendre: 'app-grid-list mat-card:not(.grid-card--tile)',
    },
    {
        descendre: 1500,
    },
    {
        va: 'app-grid-list mat-card:not(.grid-card--tile)',
        par: 'menu',
        jusqua: '[data-test-id="catalog-card-watched"]',
    },
    {
        geste: 'filtre-vu-carte',
        ligne: 37,
        sur: '[data-test-id="catalog-card-watched"]',
        montre: 'app-grid-list mat-card:not(.grid-card--tile)',
        reste: true,
    },
    {
        descendre: 1500,
    },
    {
        va: 'app-grid-list mat-card:not(.grid-card--tile)',
        jusqua: 'app-content-hero .details__title',
    },
    {
        geste: 'filtre-fiche-retour',
        ligne: 37,
        sur: 'body',
        par: 'Escape',
        vu: 'app-grid-list mat-card:not(.grid-card--tile)',
        reste: true,
    },
    {
        regler: '[data-test-id="catalog-watch-select"]',
        valeur: '',
    },
    {
        attendre: 'app-grid-list mat-card:not(.grid-card--tile)',
    },
    {
        etoile: 'false',
    },
    {
        geste: 'favoris-apres-etoile',
        ligne: 123,
        sur: '[data-test-id="bar-tab-favorites"], [data-test-id="rail-more-tab-favorites"]',
        note: 'app-content-card .content-card__activation',
    },
    {
        va: '[data-test-id="bar-tab-movies"], [data-test-id="rail-more-tab-movies"]',
        jusqua: 'app-grid-list mat-card:not(.grid-card--tile)',
    },
    {
        etoile: 'true',
    },
    {
        va: 'app-grid-list mat-card:not(.grid-card--tile)',
        jusqua: 'app-content-hero .details__title',
    },
    {
        va: 'app-vod-more-menu button',
        jusqua: '.more-menu[role="menu"]',
    },
    {
        geste: 'mauvaise-fiche-ouvrir',
        ligne: 59,
        sur: '[data-test-id="tmdb-match-menu"]',
        vu: '.match-search',
    },
    {
        attendre: '.match-result',
    },
    {
        geste: 'mauvaise-fiche-choisir',
        ligne: 59,
        sur: '.match-result[aria-pressed="false"]',
        bascule: 'aria-pressed',
    },
    {
        geste: 'mauvaise-fiche-chercher',
        ligne: 59,
        sur: '.match-search input',
        par: 'ecrire',
        texte: 'matrix',
        vu: '.match-results[aria-busy="true"]',
        // An answer already kept comes before a frame shows « busy »: the new list counts too (window 2, 24 Dec 2026).
        ouMontre: '.match-result',
    },
    {
        attendre: '.match-result',
    },
    {
        geste: 'mauvaise-fiche-mode',
        ligne: 59,
        sur: '.match-modes button:first-child',
        vu: '.match-explanation',
    },
    {
        geste: 'mauvaise-fiche-enregistrer',
        ligne: 59,
        sur: 'app-tmdb-match-dialog [appDialogFooter] button:last-child',
        parti: 'mat-dialog-container',
    },
    {
        va: '[data-test-id="bar-tab-m3u"], [data-test-id="rail-more-tab-m3u"]',
        jusqua: '.source-row',
    },
    {
        geste: 'sources-trier-ouvrir',
        ligne: 133,
        sur: '.sort-trigger',
        vu: '.mat-mdc-menu-panel',
    },
    {
        geste: 'sources-trier',
        ligne: 133,
        sur: '.mat-mdc-menu-panel [role="menuitemradio"][aria-checked="false"]',
        change: '.sort-trigger__label',
    },
    {
        geste: 'm3u-ouvrir',
        ligne: 80,
        sur: '.source-row',
        vu: 'app-grid-list mat-card, app-grid-list [data-test-id="channel-tile-title"]',
    },
    {
        geste: 'm3u-tout-trier',
        ligne: 80,
        sur: '[data-test-id="live-sort-select"]',
        par: 'choisir',
        montre: 'app-grid-list mat-card, app-grid-list [data-test-id="channel-tile-title"]',
    },
    {
        geste: 'm3u-tout-trier-retour',
        ligne: 80,
        sur: '[data-test-id="live-sort-select"]',
        par: 'choisir',
        montre: 'app-grid-list mat-card, app-grid-list [data-test-id="channel-tile-title"]',
    },
    {
        va: '[data-test-id="rail-more"]',
        jusqua: '[data-test-id="rail-more-panel"]',
    },
    {
        geste: 'm3u-groupes-ouvrir',
        ligne: 80,
        sur: 'a.rail-more-link[href$="/groups"]',
        vu: '.group-nav-item',
    },
    {
        geste: 'm3u-groupe-choisir',
        ligne: 80,
        sur: '.group-nav-item:not(.selected)',
        montre: 'app-grid-list mat-card, app-grid-list [data-test-id="channel-tile-title"]',
    },
    {
        geste: 'm3u-gerer-ouvrir',
        ligne: 81,
        sur: '.groups-nav-action--manage',
        vu: '.group-management .group-item',
    },
    {
        geste: 'm3u-gerer-cocher',
        ligne: 81,
        sur: '.group-management .group-item mat-checkbox input',
        compte: '.group-management .mat-mdc-checkbox-checked',
    },
    {
        geste: 'm3u-gerer-chercher',
        ligne: 81,
        sur: '.group-management .search-inline input',
        par: 'ecrire',
        texte: 'Groupe 09',
        compte: '.group-management .group-item',
    },
    {
        geste: 'm3u-gerer-chercher-vider',
        ligne: 81,
        sur: '.group-management .search-inline input',
        par: 'ecrire',
        texte: '',
        compte: '.group-management .group-item',
    },
    {
        geste: 'm3u-gerer-enregistrer',
        ligne: 81,
        sur: 'app-group-management-dialog [appDialogFooter] button:last-child',
        parti: 'mat-dialog-container',
    },
    {
        va: 'app-grid-list [data-test-id="channel-tile-title"]',
        jusqua: '.groups-sidebar-toggle',
    },
    {
        attendre: '.groups-sidebar-toggle',
        calme: 5000,
    },
    {
        geste: 'm3u-plier',
        ligne: 80,
        sur: '.groups-sidebar-toggle',
        vu: '.sidebar-restore',
    },
    {
        geste: 'm3u-deplier',
        ligne: 80,
        sur: '.sidebar-restore',
        parti: '.sidebar-restore',
    },
    {
        va: '[data-test-id="groups-content-back"]',
        jusqua: 'app-grid-list mat-card, app-grid-list [data-test-id="channel-tile-title"]',
    },
    // Back to the account: an opened M3U source stays the active one, and the next round's bar has neither Films nor Séries. The accounts page makes
    // the account active again (poster-account-activation.ts; window 1, 24 Dec 2026: three waits failed in each second round, so no pass was ever clean).
    {
        va: '[data-test-id="bar-tab-accounts"], [data-test-id="rail-more-tab-accounts"]',
        jusqua: '[data-test-id="account-add"]',
    },
];
// Le témoin, au début de chaque tour de chaque suite : une page des Réglages qu'on ouvre, que la série 5 ne change pas (vu dans git par la 4, 22 déc., 22:52).
// Il dit si la machine est chargée ; un geste de la série pris pour témoin ferait lire « machine chargée » à sa propre lenteur. Le même que le sien (essai.cjs les compare).
const VERS_LE_TEMOIN = {
    va: T('bar-settings'),
    jusqua: T('settings-overview-summary'),
};
const TEMOIN = {
    geste: 'reglages-page',
    ligne: 141,
    sur: T('settings-section-general'),
    vu: T('settings-open-overview'),
};
// La ligne « const SUITE » ne se change pas : les sondes de la 3, de la 6 et de la 8 la cherchent mot pour mot (la 6, 23 déc., 12:35). Ma 4e série passe donc par ici.
if (process.env.GESTES_SUITE === '4-f1')
    SUITE_1.splice(0, SUITE_1.length, ...require('./suite-4.cjs'));
const SUITE = [VERS_LE_TEMOIN, TEMOIN, ...SUITE_1];
const GESTES = SUITE.filter((e) => e.geste);

/** Le geste et sa mesure, dans la page (rien d'extérieur : la fonction y est envoyée en texte). */
function gesteDansLaPage({
    geste,
    sur,
    par,
    texte,
    vu,
    parti,
    bascule,
    compte,
    change,
    montre,
    ouMontre,
    defile,
    largeur,
    note,
    px,
    reste,
    tire,
}) {
    const place = (e) => {
        if (!e || !e.isConnected) return false;
        const r = e.getBoundingClientRect();
        return (
            r.width > 0 &&
            r.height > 0 &&
            r.bottom > 0 &&
            r.top < innerHeight &&
            r.right > 0 &&
            r.left < innerWidth
        );
    };
    const vis = (e) => {
        if (!place(e)) return false;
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
    const voir = (sel) => [...document.querySelectorAll(sel)].some(vis);
    // L'étoile d'une carte ne se montre qu'au survol : à sa place suffit pour la toucher.
    const element = [...document.querySelectorAll(sur)].find(place);
    if (!element)
        return Promise.resolve({
            ecran: geste,
            absent: true,
            erreur: `rien à toucher : ${sur}`,
        });
    if (element.disabled)
        return Promise.resolve({ ecran: geste, erreur: `inerte : ${sur}` });
    // Élargir une colonne (la 1, 23 déc., 12:33) : la poignée tirée de « tire » px puis ramenée, un pas par image, comme la souris de Chromium.
    // « contenu » est alors la plus longue image du trajet, pas un délai ; rien à attendre après : ni « complet ».
    if (tire) {
        const largeur = () =>
            element.parentElement.getBoundingClientRect().width;
        const b = element.getBoundingClientRect();
        const depart = largeur();
        const sens = depart > 400 ? -1 : 1;
        const souris = (type, dx) =>
            new MouseEvent(type, {
                bubbles: true,
                cancelable: true,
                button: 0,
                clientX: b.left + b.width / 2 + dx,
                clientY: b.top + b.height / 2,
            });
        return new Promise((fin) => {
            const PAS = 60;
            const images = [];
            let ecart = 0;
            let pas = 0;
            let avant = 0;
            const suite = () => {
                const t = performance.now();
                if (pas > 0) images.push(t - avant);
                avant = t;
                ecart = Math.max(ecart, Math.abs(largeur() - depart));
                if (pas === PAS) {
                    document.dispatchEvent(souris('mouseup', 0));
                    const triees = [...images].sort((x, y) => x - y);
                    const r = {
                        ecran: geste,
                        contenu: Math.round(triees[PAS - 1]),
                        apresImage: Math.round(triees[PAS - 1]),
                        complet: null,
                        changements: PAS,
                        mediane: Math.round(triees[PAS >> 1]),
                    };
                    if (ecart < tire / 2)
                        Object.assign(r, {
                            contenu: null,
                            erreur: `la colonne n’a pas suivi : ${Math.round(ecart)} px sur ${tire}`,
                        });
                    return fin(r);
                }
                pas++;
                document.dispatchEvent(
                    souris(
                        'mousemove',
                        sens * tire * (1 - Math.abs((2 * pas) / PAS - 1))
                    )
                );
                requestAnimationFrame(suite);
            };
            element.dispatchEvent(souris('mousedown', 0));
            requestAnimationFrame(suite);
        });
    }
    const lu = () =>
        (
            [...document.querySelectorAll(change)].find(vis)?.textContent || ''
        ).trim();
    const avantTexte = change && lu();
    const nombre = () => document.querySelectorAll(compte).length;
    const avantAttribut = bascule && element.getAttribute(bascule);
    const avantNombre = compte && nombre();
    const luListe = (sel = montre) =>
        [...document.querySelectorAll(sel)]
            .filter(vis)
            .slice(0, 6)
            .map((e) => e.textContent.trim())
            .join('|');
    const avantListe = montre && luListe();
    const avantAutre = ouMontre && luListe(ouMontre);
    const autreListe = () => {
        const l = ouMontre ? luListe(ouMontre) : '';
        return l.replaceAll('|', '') !== '' && l !== avantAutre;
    };
    const piste = defile && element.parentElement.querySelector(defile);
    const suivi = defile
        ? () => piste.scrollLeft
        : largeur
          ? () =>
                Math.round(
                    document.querySelector(largeur).getBoundingClientRect()
                        .width
                )
          : null;
    const avantSuivi = suivi && suivi();
    let dernierSuivi = avantSuivi;
    // Films names a card « FR Alien (1979), 8.1 » and hints « Alien · FR - Alien (1979) », Favourites « FR - Alien (1979) »: word by word, without
    // punctuation (window 2, 24 Dec 2026: compared letter by letter, the starred film was never found, and the part « cadre » never judged).
    const mots = (s) =>
        (s || '')
            .toLowerCase()
            .replace(/[^\p{L}\p{N}]+/gu, ' ')
            .trim();
    const notee = () =>
        [...document.querySelectorAll(note)].some((e) => {
            const nom = mots(e.getAttribute('aria-label'));
            return (
                nom.length > 1 &&
                [].concat(window.__noteSonde).some((s) => {
                    const cherche = mots(s);
                    return (
                        cherche === nom ||
                        cherche.startsWith(nom + ' ') ||
                        cherche.endsWith(' ' + nom)
                    );
                })
            );
        });
    const fait = () => {
        if (montre) {
            const l = luListe();
            return l.replaceAll('|', '') !== '' && l !== avantListe;
        }
        if (suivi) return suivi() !== avantSuivi;
        if (note) return notee();
        if (vu) return voir(vu) || autreListe();
        if (parti) return !voir(parti);
        if (change) return lu() !== avantTexte;
        if (bascule) return element.getAttribute(bascule) !== avantAttribut;
        return nombre() !== avantNombre;
    };
    if (fait())
        return Promise.resolve({
            ecran: geste,
            erreur: 'l’effet attendu est déjà là avant le geste',
        });
    return new Promise((fin) => {
        const r = {
            ecran: geste,
            contenu: null,
            apresImage: null,
            complet: null,
            changements: 0,
        };
        let dernier = 0;
        const bouges = [];
        let t0 = 0;
        const ms = () => performance.now() - t0;
        const noter = (n) => {
            const e = n.nodeType === 1 ? n : n.parentElement;
            // Dans un message déjà ouvert, 150 ms après : son texte déplacé pour les lecteurs d'écran (snack-bar.mjs:456-480), rien ne bouge à l'œil.
            if (
                e &&
                e.closest('mat-snack-bar-container') &&
                !e.matches('mat-snack-bar-container')
            )
                return;
            // Sa place se demande à l'image d'après (« tour ») : ici, la page se remettait en place à chaque élément, au milieu de son travail.
            // Avant « contenu », rien à juger : « complet » prend le plus tardif des deux.
            if (e && r.contenu !== null) bouges.push([e, ms()]);
        };
        const guet = new MutationObserver((liste) => {
            for (const m of liste) {
                // Une boîte que personne ne voit (un dessin, une police, un lecteur préparés d'avance) quitte la page : rien ne bouge à l'œil.
                if (
                    m.target === document.body &&
                    !m.addedNodes.length &&
                    m.removedNodes.length &&
                    [...m.removedNodes].every(
                        (n) =>
                            n.hasAttribute?.('inert') ||
                            (n.getAttribute?.('aria-hidden') === 'true' &&
                                n.style.left === '-9999px')
                    )
                )
                    continue;
                if (m.type !== 'childList') noter(m.target);
                for (const n of m.addedNodes)
                    if (n.nodeType === 1 || (n.nodeType === 3 && n.data.trim()))
                        noter(n);
                // Une cale de la grille, vide : les rangées hors de l'écran ont pris sa place, rien ne bouge à l'œil (la 3 l'a vu, 24 déc. 2026).
                const cale = [...m.removedNodes].some((n) =>
                    n.classList?.contains('grid-list__spacer')
                );
                if (cale) r.cale = Math.round(ms());
                else if (m.removedNodes.length && !m.addedNodes.length)
                    noter(m.target);
            }
        });
        const tour = () => {
            const t = ms();
            for (const [e, quand] of bouges.splice(0))
                if (vis(e)) {
                    // Son arrivée, plus la mise en page qu'il demande, faite ici.
                    dernier = quand + ms() - t;
                    r.changements++;
                }
            if (suivi && suivi() !== dernierSuivi) {
                dernierSuivi = suivi();
                dernier = t;
            }
            if (r.contenu === null && fait()) {
                r.contenu = Math.round(t);
                suivre();
                const canal = new MessageChannel();
                canal.port1.onmessage = () => (r.apresImage = Math.round(ms()));
                canal.port2.postMessage(0);
            }
            if (r.contenu === null && bascule && !element.isConnected) {
                guet.disconnect();
                r.erreur =
                    'l’élément touché a quitté la page : son état ne se lira plus';
                return fin(r);
            }
            const calme =
                r.contenu !== null && t - Math.max(dernier, r.contenu) > 800;
            if (
                (calme && r.apresImage !== null) ||
                t > (r.contenu === null ? 8000 : 6000 + r.contenu)
            ) {
                guet.disconnect();
                if (calme) r.complet = Math.round(Math.max(dernier, r.contenu));
                if (reste) {
                    const b = window.__boiteSonde();
                    r.ecart = b
                        ? Math.round(b.scrollTop - window.__hautSonde)
                        : null;
                }
                if (r.contenu === null)
                    r.erreur = 'l’effet attendu n’est jamais venu (8 s)';
                fin(r);
            } else requestAnimationFrame(tour);
        };
        // Branché à « contenu » : avant, rien n'est à juger, et le guet pèserait sur la page qui travaille.
        const suivre = () =>
            guet.observe(document.body, {
                subtree: true,
                childList: true,
                characterData: true,
                attributes: true,
                attributeFilter: [
                    'aria-pressed',
                    'aria-checked',
                    'aria-expanded',
                    'aria-selected',
                ],
            });
        t0 = performance.now();
        if (par === 'menu') {
            const b = element.getBoundingClientRect();
            element.dispatchEvent(
                new MouseEvent('contextmenu', {
                    bubbles: true,
                    cancelable: true,
                    button: 2,
                    clientX: b.left + b.width / 2,
                    clientY: b.top + Math.min(b.height / 2, 80),
                })
            );
        } else if (par === 'Escape') {
            const la =
                document.activeElement &&
                document.activeElement !== document.body
                    ? document.activeElement
                    : element;
            la.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'Escape',
                    code: 'Escape',
                    keyCode: 27,
                    bubbles: true,
                    cancelable: true,
                })
            );
        } else if (par === 'Ctrl+F') {
            element.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'f',
                    code: 'KeyF',
                    keyCode: 70,
                    ctrlKey: true,
                    bubbles: true,
                    cancelable: true,
                })
            );
        } else if (par === 'ecrire') {
            element.focus();
            element.value = texte;
            element.dispatchEvent(new Event('input', { bubbles: true }));
        } else if (par === 'choisir') {
            element.selectedIndex = [...element.options].findIndex(
                (o, i) => i !== element.selectedIndex
            );
            element.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (par === 'fleche') {
            element.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'ArrowRight',
                    code: 'ArrowRight',
                    keyCode: 39,
                    bubbles: true,
                    cancelable: true,
                })
            );
        } else if (par === 'tirer') {
            document.dispatchEvent(
                new MouseEvent('mousemove', {
                    bubbles: true,
                    clientX: window.__xSonde + px,
                    clientY: 300,
                })
            );
        } else element.click();
        requestAnimationFrame(tour);
    });
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Les 100 films et les 100 séries FRANÇAIS les plus récents de la copie (« Français seul » cache les autres) : sa plus grosse journée de la semaine (nouveautes/compter.cjs). */
function listeNouveautes(profil) {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(
        path.join(profil, 'databases', 'iptvnator.db'),
        { readOnly: true }
    );
    const lire = (type, compte) =>
        db
            .prepare(
                `SELECT content.xtream_id AS x, categories.playlist_id AS p FROM content JOIN categories ON content.category_id = categories.id
         WHERE content.type = ? AND categories.hidden = 0 AND content.title LIKE 'FR%' AND (? IS NULL OR categories.playlist_id = ?) ORDER BY CAST(content.added AS INTEGER) DESC LIMIT 100`
            )
            .all(type, compte, compte);
    const films = lire('movie', null);
    const playlistId = films[0]?.p;
    if (!playlistId) throw new Error('aucun film dans la copie');
    const liste = {
        at: Date.now(),
        accounts: [
            {
                playlistId,
                movies: films.filter((f) => f.p === playlistId).map((f) => f.x),
                series: lire('series', playlistId).map((s) => s.x),
            },
        ],
    };
    db.close();
    return liste;
}

/** Y aller, hors du temps mesuré ; un onglet passé sous « ⋯ » : l'ouvrir d'abord. */
async function aller(page, { va, par, jusqua, mot }) {
    const cible = page.locator(va);
    let visible = false;
    for (let i = 0; i < 40 && !visible; i++) {
        for (const l of await cible.all())
            visible ||= await l.isVisible().catch(() => false);
        if (!visible) await pause(100);
    }
    if (
        !visible &&
        (await page
            .locator(T('rail-more'))
            .isVisible()
            .catch(() => false))
    ) {
        await page.locator(T('rail-more')).click();
        await pause(700);
    }
    // Un mot à chercher : tapé, puis Entrée ; vide, le champ se vide seulement.
    if (mot !== undefined) {
        const champ = page.locator(va).first();
        await champ.fill(mot);
        if (mot) await champ.press('Enter');
        await page
            .locator(jusqua)
            .first()
            .waitFor({ state: 'visible', timeout: 20000 });
        return pause(1200);
    }
    await page.evaluate(
        ({ va, par }) => {
            const e = [...document.querySelectorAll(va)].find((x) => {
                const r = x.getBoundingClientRect();
                return (
                    r.width > 0 &&
                    r.height > 0 &&
                    r.bottom > 0 &&
                    r.top < innerHeight
                );
            });
            if (!e) throw new Error(`rien à toucher : ${va}`);
            const b = e.getBoundingClientRect();
            if (par === 'menu')
                e.dispatchEvent(
                    new MouseEvent('contextmenu', {
                        bubbles: true,
                        cancelable: true,
                        button: 2,
                        clientX: b.left + b.width / 2,
                        clientY: b.top + 60,
                    })
                );
            else e.click();
        },
        { va, par }
    );
    await page
        .locator(jusqua)
        .first()
        .waitFor({ state: 'visible', timeout: 20000 });
    await pause(1200);
}

async function mesurer(port, sortie, sansAnimations, profil) {
    const { chromium } = require('@playwright/test');
    let nav = null;
    for (let i = 0; i < 240 && !nav; i++)
        nav = await chromium
            .connectOverCDP(`http://127.0.0.1:${port}`)
            .catch(() => pause(250));
    if (!nav) throw new Error(`CDP ${port} jamais prêt (60 s)`);
    let page = null;
    for (let i = 0; i < 240 && !page; i++) {
        page = nav
            .contexts()[0]
            ?.pages()
            .find((p) => p.url().startsWith('file://'));
        if (!page) await pause(250);
    }
    const fermer = async (code) => {
        // Le code AVANT de fermer : la connexion coupée laisse la promesse sans réponse, et node rendrait 0 (la 2, 10:25).
        process.exitCode = code;
        const cdp = await nav.newBrowserCDPSession();
        await cdp.send('Browser.close').catch(() => undefined);
        process.exit();
    };
    if (!page) {
        console.error('aucune page file:// de l’app');
        return fermer(1);
    }
    await page.waitForLoadState('domcontentloaded');
    if (sansAnimations) await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(
        (s) =>
            document.querySelector(s) &&
            !document.querySelector('.aurora-intro'),
        T('bar-brand'),
        { timeout: 60000 }
    );
    await pause(4000);
    // Sans souris annoncée, « hover: none » retire l'étoile de l'Accueil (dashboard-rail-star.scss:77). Sa zone remise, rien d'autre ne change.
    const souris = await page.evaluate(
        () => matchMedia('(hover: hover)').matches
    );
    if (!souris)
        await page.addStyleTag({
            content: '.rail__fav-zone { display: block !important }',
        });
    console.log(`souris annoncée : ${souris}`);
    const resultat = {
        port,
        debut: new Date().toISOString(),
        vue: await page.evaluate(() => ({
            largeur: innerWidth,
            hauteur: innerHeight,
            dpr: devicePixelRatio,
        })),
        etapes: [],
    };
    for (const tour of [1, 2])
        for (const e of SUITE) {
            if (e.va) {
                const rate = await aller(page, e).catch((x) =>
                    String(x.message).split('\n')[0].slice(0, 200)
                );
                if (rate) {
                    console.log(
                        `tour ${tour}, y aller a raté : ${e.va} — ${rate}`
                    );
                    resultat.etapes.push({
                        ecran: `aller ${e.va.slice(0, 50)}`,
                        tour,
                        erreur: rate,
                    });
                }
                continue;
            }
            if (
                e.attendre ||
                e.appuyer ||
                e.lacher ||
                e.etoile ||
                e.regler ||
                e.descendre ||
                e.survoler
            ) {
                const rate = await (async () => {
                    if (e.attendre) {
                        await page
                            .locator(e.attendre)
                            .first()
                            .waitFor({ state: 'visible', timeout: 20000 });
                        return pause(e.calme ?? 1200);
                    }
                    if (e.regler) {
                        await page.evaluate(({ regler, valeur }) => {
                            const el = document.querySelector(regler);
                            if (
                                ![...(el?.options ?? [])].some(
                                    (o) => o.value === valeur
                                )
                            )
                                throw new Error(
                                    'pas de choix « ' +
                                        valeur +
                                        ' » dans ' +
                                        regler
                                );
                            el.value = valeur;
                            el.dispatchEvent(
                                new Event('change', { bubbles: true })
                            );
                        }, e);
                        await pause(700);
                        // Le filtre voulu est-il bien allumé, ou éteint ? Sinon les gestes d'après mesureraient une autre liste.
                        const allume = await page.evaluate(
                            (s) =>
                                document
                                    .querySelector(s)
                                    ?.classList.contains('is-on'),
                            e.regler
                        );
                        if (allume !== (e.valeur !== ''))
                            throw new Error(
                                'le filtre n’a pas pris « ' + e.valeur + ' »'
                            );
                        return;
                    }
                    if (e.survoler) {
                        await page.evaluate(
                            (s) =>
                                document
                                    .querySelector(s)
                                    ?.scrollIntoView({ block: 'center' }),
                            e.survoler
                        );
                        await pause(1200);
                        // Le même élément que le geste touchera : le 1er à l'écran. Posée 0,3 s, enfoncée 80 ms, comme la sonde des fiches de la 4
                        return page.evaluate(async (s) => {
                            const el = [...document.querySelectorAll(s)].find(
                                (x) => {
                                    const r = x.getBoundingClientRect();
                                    return (
                                        r.width > 0 &&
                                        r.height > 0 &&
                                        r.bottom > 0 &&
                                        r.top < innerHeight
                                    );
                                }
                            );
                            if (!el) throw new Error('rien à survoler : ' + s);
                            const souris = (type, bubbles, button) =>
                                el.dispatchEvent(
                                    new PointerEvent(type, {
                                        bubbles,
                                        cancelable: bubbles,
                                        button,
                                        isPrimary: true,
                                        pointerType: 'mouse',
                                    })
                                );
                            souris('pointerover', true, -1);
                            souris('pointerenter', false, -1);
                            await new Promise((r) => setTimeout(r, 300));
                            souris('pointerdown', true, 0);
                            await new Promise((r) => setTimeout(r, 80));
                        }, e.survoler);
                    }
                    if (e.descendre) {
                        await page.evaluate((px) => {
                            window.__boiteSonde = () => {
                                let b = document.querySelector('app-grid-list');
                                while (
                                    b &&
                                    !(
                                        b.scrollHeight > b.clientHeight + 4 &&
                                        /auto|scroll/.test(
                                            getComputedStyle(b).overflowY
                                        )
                                    )
                                )
                                    b = b.parentElement;
                                return b;
                            };
                            const b = window.__boiteSonde();
                            if (!b)
                                throw new Error(
                                    'rien ne défile autour de la grille'
                                );
                            b.scrollTop = px;
                        }, e.descendre);
                        await pause(1500);
                        return page.evaluate(
                            () =>
                                void (window.__hautSonde =
                                    window.__boiteSonde().scrollTop)
                        );
                    }
                    await page.evaluate(({ appuyer, lacher, etoile }) => {
                        if (lacher)
                            return void document.dispatchEvent(
                                new MouseEvent('mouseup', { bubbles: true })
                            );
                        const s =
                            appuyer ||
                            'app-grid-list [data-test-id="grid-card-fav"][aria-pressed="' +
                                etoile +
                                '"]';
                        const el = [...document.querySelectorAll(s)].find(
                            (x) => {
                                const r = x.getBoundingClientRect();
                                return (
                                    r.width > 0 &&
                                    r.height > 0 &&
                                    r.bottom > 0 &&
                                    r.top < innerHeight
                                );
                            }
                        );
                        if (!el) throw new Error('rien à toucher : ' + s);
                        if (appuyer) {
                            const r = el.getBoundingClientRect();
                            window.__xSonde = r.left + r.width / 2;
                            return void el.dispatchEvent(
                                new MouseEvent('mousedown', {
                                    bubbles: true,
                                    cancelable: true,
                                    clientX: window.__xSonde,
                                    clientY: 300,
                                })
                            );
                        }
                        if (etoile === 'false') {
                            const carte = el.closest('mat-card');
                            window.__noteSonde = ['title', 'aria-label'].map(
                                (a) => carte.getAttribute(a) || ''
                            );
                        }
                        el.click();
                    }, e);
                    await pause(700);
                })().then(
                    () => null,
                    (x) => String(x.message).split('\n')[0].slice(0, 200)
                );
                if (rate) {
                    console.log(
                        `tour ${tour}, étape ratée : ${JSON.stringify(e)} — ${rate}`
                    );
                    resultat.etapes.push({
                        ecran: `étape ${Object.keys(e)[0]}`,
                        tour,
                        erreur: rate,
                    });
                }
                continue;
            }
            if (e.prepare && e.prepare !== 'nouveautes') {
                await require('./semer.cjs').preparer(page, profil, e.prepare);
                continue;
            }
            if (e.prepare) {
                await page.evaluate((liste) => {
                    localStorage.setItem(
                        'xtream-new-titles-list',
                        JSON.stringify(liste)
                    );
                    dispatchEvent(new Event('xtream-new-titles-list'));
                }, listeNouveautes(profil));
                await pause(700);
                continue;
            }
            if (e.defiler) {
                await page.evaluate(
                    (s) =>
                        document
                            .querySelector(s)
                            ?.scrollIntoView({ block: 'center' }),
                    e.sur
                );
                await pause(1200);
            }
            const r = await page.evaluate(gesteDansLaPage, e).catch((x) => ({
                ecran: e.geste,
                erreur: String(x.message).split('\n')[0].slice(0, 200),
            }));
            if (r.absent && e.facultatif) {
                delete r.erreur;
                r.passe = 'absent à cette taille de fenêtre';
            }
            // Une fenêtre qui attend une réponse du réseau : ce qui s'affiche ensuite n'est pas à nous.
            if (e.reseau) r.complet = null;
            Object.assign(r, { tour, ligne: e.ligne });
            resultat.etapes.push(r);
            console.log(JSON.stringify(r));
            if (tour === 1)
                await page
                    .screenshot({
                        path: sortie.replace(/\.json$/, `-${e.geste}.png`),
                    })
                    .catch(() => undefined);
            await pause(700);
        }
    resultat.fin = new Date().toISOString();
    fs.writeFileSync(sortie, JSON.stringify(resultat, null, 1));
    return fermer(resultat.etapes.some((e) => e.erreur) ? 1 : 0);
}

module.exports = {
    SUITE,
    SUITE_1,
    GESTES,
    TEMOIN,
    VERS_LE_TEMOIN,
    gesteDansLaPage,
    listeNouveautes,
};

if (require.main === module) {
    const [port, sortie, option] = process.argv.slice(2);
    if (port === '--liste') {
        for (const g of GESTES)
            console.log(`${String(g.ligne).padStart(3)}  ${g.geste}`);
    } else if (!port || !sortie) {
        console.error(
            'usage : node measure-gestes.cjs <port> <sortie.json> [--sans-animations]'
        );
        process.exit(2);
    } else {
        const racine = require('../main-folder.cjs').mainFolder(
            path.resolve(__dirname, '../../..')
        );
        const profil = path.join(
            racine,
            '.aurora',
            `profil-mesure-speed-${process.env.SPEED_WINDOW || /^nouvelle-aurora-(.+)$/.exec(path.basename(path.resolve(__dirname, '../../..')))?.[1] || 'main'}`
        );
        if (
            !fs.existsSync(profil) ||
            fs.existsSync(path.join(profil, 'firebase-backup.json'))
        ) {
            console.error(
                `REFUS : ${profil} absent, ou branché à la sauvegarde en ligne : un favori de la mesure partirait dans la sienne`
            );
            process.exit(4);
        }
        mesurer(port, sortie, option === '--sans-animations', profil).catch(
            async (e) => {
                console.error('ERREUR', e.message);
                process.exitCode = 1;
                // L'exe resté ouvert ferait attendre pass.sh 60 s, puis refuser le passage d'après.
                const nav = await require('@playwright/test')
                    .chromium.connectOverCDP(`http://127.0.0.1:${port}`)
                    .catch(() => null);
                if (nav)
                    await (
                        await nav.newBrowserCDPSession()
                    )
                        .send('Browser.close')
                        .catch(() => undefined);
                process.exit(1);
            }
        );
    }
}
