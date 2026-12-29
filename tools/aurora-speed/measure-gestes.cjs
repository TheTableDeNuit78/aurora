// La 1, 22 déc. 2026 — 5-GESTES-F1 et 5-AUTRES-ECRANS-F1 : le temps d'avant de chaque geste, dans L'EXE, sur le bureau caché, avec la copie
// du profil (remise à chaque passage). Du geste à ce qu'il change à l'écran. À côté de measure-ecrans.cjs de la 2 (les écrans), la même
// façon de compter : dans la page, image par image, depuis le geste.
//   - « contenu » : la 1re image où l'effet attendu est là (l'étoile pleine, le menu ouvert, la fenêtre fermée) ;
//   - « apresImage » : cette image est peinte ;
//   - « complet » : le dernier changement visible, une fois 800 ms sans rien de neuf ; null si ça bouge encore 6 s après.
// Entre deux gestes, la page se repose le temps d'être calme (calme.cjs), jamais plus que l'attente fixe d'avant : 222 s → 122 s par passage, les
// mêmes temps (112 gestes, 25 déc. 2026). « complet » ne se lit plus alors : un plafond qui le lit veut GARDE_COMPLET=1. SPEED_CALME=0 : l'attente fixe.
// L'effet attendu déjà là AVANT le geste : une erreur, jamais un temps (un geste qui ne change rien se lirait « 0 ms »).
// RIEN NE SORT DU PC : ni lecture, ni téléchargement, ni télé ; un favori et un « vu » ne vont que dans la copie. Une copie branchée à la
// sauvegarde en ligne (firebase-backup.json) : refusée, code 4, rien n'est touché.
//   node measure-gestes.cjs <port> <sortie.json> [--sans-animations]      node measure-gestes.cjs --liste
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const calme = require('./calme.cjs');
const T = (id) => `[data-test-id="${id}"]`;
const onglet = (cle) => `${T(`bar-tab-${cle}`)}, ${T(`rail-more-tab-${cle}`)}`;
const interrupteur = (id) =>
    `${T(id)} [role="switch"], ${T(id)}[role="switch"]`;
const CARTE = 'app-grid-list mat-card:not(.grid-card--tile)';
const MENU = '.catalog-card-menu-panel';

// { va, jusqua } : y aller, pas mesuré. Sinon un geste : ses lignes d'INVENTAIRE.md, sur quoi, par quoi, et l'effet attendu —
//   vu : ce sélecteur se voit ; parti : il ne se voit plus ; bascule : cet attribut de l'élément touché change ; compte : ce nombre change ; change : son texte change ;
//   tire : la poignée d'une colonne tirée de tant de px, et le temps est la plus longue image. reseau : l'écran attend une réponse, « complet » ne se lit pas.
//   ranger : la poignée d'une ligne descendue sur la suivante, puis lâchée ; le temps est la plus longue image, « change » les noms dans leur ordre.
// facultatif : absent à cette taille de fenêtre, il se dit sans compter pour une erreur. defiler : amené au milieu de l'écran d'abord (y aller aussi).
// pose : la souris arrive dessus et y reste ce temps-là avant le clic, d'où part le temps : un bouton que l'app prépare dès qu'elle y est
//   (« Démarrer le serveur ») ne se clique jamais autrement à la main.
// dans : « complet » ne compte que ce qui bouge dans cette boîte, une fenêtre ouverte par-dessus un écran qui se remplit encore ; « vu » commence par
//   elle. jusquAuBout : il attend ses 800 ms de calme à chaque passage, pour un plafond qui lit « complet » (calme.cjs).
// sousLeBord : « vu » compte aussi plus bas que la fenêtre, à 681 px de haut ici : la grille de Films commence sous le bord (la 3, 24 déc.).
const SUITE_1 = [
    { va: T('bar-brand'), jusqua: '.rails-page img' },
    // Une étoile éteinte : ôtée dans « Mes favoris », la carte quitte la rangée, et l'étoile touchée avec elle (essai de 18:03).
    {
        geste: 'accueil-etoile-carte',
        ligne: 24,
        sur: `${T('rail-card-fav')}[aria-pressed="false"]`,
        defiler: true,
        bascule: 'aria-pressed',
    },
    // La page n'a ni mesure ni plafond : ceux du 27 nov. étaient à l'ancienne, retirée le 30. Sa liste (localStorage) est posée dans la copie.
    { prepare: 'nouveautes' },
    {
        geste: 'nouveautes-ouvrir',
        ligne: 44,
        sur: '[data-test-id$="-new-titles"]',
        defiler: true,
        vu: '.new-titles__grid mat-card',
    },
    {
        geste: 'nouveautes-series',
        ligne: 44,
        sur: T('new-titles-chip-series'),
        parti: T('new-titles-movies'),
    },
    {
        geste: 'nouveautes-tout',
        ligne: 44,
        sur: T('new-titles-chip-all'),
        vu: T('new-titles-movies'),
    },
    { va: onglet('movies'), jusqua: CARTE },
    {
        geste: 'films-etoile-mettre',
        ligne: 41,
        sur: `${CARTE} [data-test-id="grid-card-fav"][aria-pressed="false"], app-grid-list [data-test-id="grid-card-fav"][aria-pressed="false"]`,
        defiler: true,
        bascule: 'aria-pressed',
    },
    {
        geste: 'films-etoile-oter',
        ligne: 41,
        sur: 'app-grid-list [data-test-id="grid-card-fav"][aria-pressed="true"]',
        bascule: 'aria-pressed',
    },
    {
        geste: 'films-menu-ouvrir',
        ligne: 42,
        sur: CARTE,
        par: 'menu',
        vu: MENU,
    },
    {
        geste: 'films-menu-vu',
        ligne: 42,
        sur: T('catalog-card-watched'),
        compte: T('grid-card-seen'),
    },
    { va: CARTE, par: 'menu', jusqua: MENU },
    {
        geste: 'films-menu-fermer',
        ligne: 42,
        sur: MENU,
        par: 'Escape',
        parti: MENU,
    },
    {
        geste: 'plus-ouvrir',
        ligne: 9,
        sur: T('rail-more'),
        vu: T('rail-more-panel'),
        facultatif: true,
    },
    {
        geste: 'plus-fermer',
        ligne: 9,
        sur: T('rail-more'),
        parti: T('rail-more-panel'),
        facultatif: true,
    },
    { va: CARTE, jusqua: 'app-content-hero .details__title' },
    {
        geste: 'fiche-etoile',
        ligne: 56,
        sur: '[data-testid="vod-favorite-toggle"]',
        bascule: 'aria-pressed',
    },
    {
        geste: 'fiche-vu',
        ligne: 56,
        sur: '[data-testid="vod-watched-toggle"]',
        bascule: 'aria-pressed',
    },
    {
        geste: 'fiche-menu-ouvrir',
        ligne: 58,
        sur: 'app-vod-more-menu button',
        vu: '.more-menu[role="menu"]',
    },
    {
        geste: 'fiche-menu-fermer',
        ligne: 58,
        sur: '.more-menu[role="menu"]',
        par: 'Escape',
        parti: '.more-menu[role="menu"]',
    },
    {
        geste: 'fiche-retour',
        ligne: 10,
        sur: 'body',
        par: 'Escape',
        parti: 'app-content-hero .details__title',
    },
    // 369 catégories au Direct sur son compte (categories/compter.cjs), toutes dessinées d'un coup : la liste la plus longue. Jamais « Enregistrer ».
    {
        va: onglet('live'),
        jusqua: `${T('live-manage-categories')}:not([disabled])`,
    },
    {
        geste: 'categories-ouvrir',
        ligne: 34,
        sur: T('live-manage-categories'),
        vu: 'mat-dialog-container .category-management .category-item',
        dans: 'mat-dialog-container',
        jusquAuBout: true,
    },
    {
        geste: 'categories-cocher',
        ligne: 34,
        sur: '.category-management .category-item mat-checkbox input',
        compte: '.category-management .category-item .mat-mdc-checkbox-checked',
    },
    {
        geste: 'categories-chercher',
        ligne: 34,
        sur: '.category-management .search-inline input',
        par: 'ecrire',
        texte: 'sport',
        compte: '.category-management .category-item',
    },
    {
        geste: 'categories-fermer',
        ligne: 34,
        sur: 'mat-dialog-container',
        par: 'Escape',
        parti: 'mat-dialog-container',
    },
    { va: onglet('favorites'), jusqua: '.fav-pill' },
    {
        geste: 'favoris-filtre',
        ligne: 121,
        sur: '.fav-pill[aria-pressed="false"]',
        bascule: 'aria-pressed',
    },
    { va: onglet('downloads'), jusqua: T('downloads-tabs') },
    {
        geste: 'telechargements-disque',
        ligne: 124,
        sur: T('downloads-tab-disk'),
        vu: T('downloads-disk'),
    },
    {
        geste: 'telechargements-en-cours',
        ligne: 124,
        sur: T('downloads-tab-active'),
        vu: T('downloads-panel-active'),
    },
    { va: onglet('accounts'), jusqua: T('account-add') },
    {
        geste: 'comptes-ajouter-ouvrir',
        ligne: 135,
        sur: T('account-add'),
        vu: 'mat-dialog-container',
    },
    {
        geste: 'comptes-ajouter-fermer',
        ligne: 135,
        sur: 'mat-dialog-container',
        par: 'Escape',
        parti: 'mat-dialog-container',
    },
    { va: T('bar-settings'), jusqua: T('settings-page-header') },
    {
        geste: 'reglages-apparence',
        ligne: 141,
        sur: T('settings-section-appearance'),
        vu: T('cover-titles-toggle'),
    },
    {
        geste: 'reglages-titres-basculer',
        ligne: 144,
        sur: interrupteur('cover-titles-toggle'),
        bascule: 'aria-checked',
    },
    {
        geste: 'reglages-annuler',
        ligne: 142,
        sur: T('discard-settings'),
        defiler: true,
        parti: T('discard-settings'),
    },
    {
        geste: 'reglages-accueil',
        ligne: 141,
        sur: T('settings-section-dashboard'),
        defiler: true,
        vu: T('toggle-dashboard-hero'),
    },
    {
        geste: 'reglages-rangee-basculer',
        ligne: 145,
        sur: interrupteur('toggle-dashboard-hero'),
        bascule: 'aria-checked',
    },
    {
        geste: 'reglages-enregistrer',
        ligne: 142,
        sur: T('save-settings'),
        parti: T('save-settings'),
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
if (process.env.GESTES_SUITE === '4-f1')
    SUITE_1.splice(0, SUITE_1.length, ...require('./gestes-suite-4.cjs'));
if (process.env.GESTES_SUITE === '5-f1')
    SUITE_1.splice(0, SUITE_1.length, ...require('./gestes-suite-5.cjs'));
const SUITE = [
    VERS_LE_TEMOIN,
    TEMOIN,
    ...({
        2: () => require('./gestes-suite-2.cjs'),
        3: () => require('./gestes-suite-3.cjs'),
        rouvrir: () => require('./gestes-rouvrir.cjs'),
    }[process.env.GESTES_SUITE]?.() ?? SUITE_1),
];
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
    tire,
    ranger,
    sousLeBord,
    pose,
    dans,
    silence = 800,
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
    const montre = (e) => {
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
    const vis = (e) => place(e) && montre(e);
    const rendu = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && montre(e);
    };
    const voir = (sel, juge = vis) =>
        [...document.querySelectorAll(sel)].some(juge);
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
    // « contenu » est alors la plus longue image, pas un délai ; rien à attendre après : ni « complet ». Lâchée au bout de chaque trajet, puis suivie
    // 300 ms (5-MESURE-COLONNE-TIREE-ARRETEE-AU-LACHER-F6, 25 déc.) : ce que la page ne refait qu'une fois le geste fini se sent aussi, et une
    // colonne ramenée sans être lâchée n'avait rien à refaire. « apresLacher » le dit à part ; « mediane », les trajets seuls.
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
            const PAS = 30;
            const SUITE = 300;
            const images = [];
            const suites = [];
            let ecart = 0;
            let pas = 0;
            let avant = 0;
            let lachee = 0;
            let retour = false;
            const ou = () => sens * tire * (retour ? 1 - pas / PAS : pas / PAS);
            const suite = () => {
                const t = performance.now();
                if (avant) (lachee ? suites : images).push(t - avant);
                avant = t;
                ecart = Math.max(ecart, Math.abs(largeur() - depart));
                if (lachee && t - lachee < SUITE)
                    return requestAnimationFrame(suite);
                if (lachee && !retour) {
                    retour = true;
                    lachee = 0;
                    pas = 0;
                    element.dispatchEvent(souris('mousedown', ou()));
                } else if (pas === PAS && !lachee) {
                    document.dispatchEvent(souris('mouseup', ou()));
                    lachee = t;
                    return requestAnimationFrame(suite);
                }
                if (lachee) {
                    const triees = [...images].sort((x, y) => x - y);
                    const apres = Math.max(...suites);
                    const pire = Math.round(Math.max(apres, ...images));
                    const r = {
                        ecran: geste,
                        contenu: pire,
                        apresImage: pire,
                        complet: null,
                        changements: images.length,
                        mediane: Math.round(triees[PAS]),
                        apresLacher: Math.round(apres),
                    };
                    if (ecart < tire / 2)
                        Object.assign(r, {
                            contenu: null,
                            erreur: `la colonne n’a pas suivi : ${Math.round(ecart)} px sur ${tire}`,
                        });
                    return fin(r);
                }
                pas++;
                document.dispatchEvent(souris('mousemove', ou()));
                requestAnimationFrame(suite);
            };
            // L'appui compte aussi (5-FILMS-COLONNE-TIREE-A-COUP-F6) : ce que la page fait dès la poignée prise retient sa première image.
            avant = performance.now();
            element.dispatchEvent(souris('mousedown', 0));
            requestAnimationFrame(suite);
        });
    }
    // Ranger à la souris (la 1, 24 déc., 04:27) : le glisser d'Angular ignore un appui sans bouton ni « detail » (celui d'un lecteur d'écran).
    if (ranger) {
        const b = element.getBoundingClientRect();
        const chemin =
            element.closest('.cdk-drag').getBoundingClientRect().height * 1.2;
        const ordre = () =>
            [...document.querySelectorAll(change)]
                .map((e) => e.textContent.trim())
                .join(' | ');
        // Tirée, puis pendant qu'elle se pose, la ligne est hors de la liste : son ordre ne se lit qu'une fois sa doublure partie.
        const posee = () =>
            !document.querySelector('.cdk-drag-preview, .cdk-drag-placeholder');
        const avant = ordre();
        const souris = (type, dy) =>
            new MouseEvent(type, {
                bubbles: true,
                cancelable: true,
                button: 0,
                buttons: type === 'mouseup' ? 0 : 1,
                detail: 1,
                clientX: b.left + b.width / 2,
                clientY: b.top + b.height / 2 + dy,
            });
        return new Promise((fin) => {
            const PAS = 45;
            const images = [];
            let pas = 0;
            let dernier = 0;
            let lache = 0;
            const suite = () => {
                const t = performance.now();
                if (pas > 0 && !lache) images.push(t - dernier);
                dernier = t;
                if (pas < PAS) {
                    pas++;
                    document.dispatchEvent(
                        souris('mousemove', (chemin * pas) / PAS)
                    );
                    return requestAnimationFrame(suite);
                }
                if (!lache) {
                    lache = t;
                    document.dispatchEvent(souris('mouseup', chemin));
                }
                const range = posee() && ordre() !== avant;
                if (!range && t - lache < 3000)
                    return requestAnimationFrame(suite);
                const triees = [...images].sort((x, y) => x - y);
                const r = {
                    ecran: geste,
                    contenu: Math.round(triees.at(-1)),
                    apresImage: Math.round(triees.at(-1)),
                    complet: null,
                    changements: PAS,
                    mediane: Math.round(triees[PAS >> 1]),
                    pose: Math.round(t - lache),
                };
                if (!range)
                    Object.assign(r, {
                        contenu: null,
                        erreur: 'la ligne est revenue à sa place (3 s)',
                    });
                fin(r);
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
    const fait = () => {
        if (vu) return voir(vu, sousLeBord ? rendu : vis);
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
        const vus = [];
        /**
         * Ce qui a bougé en dernier à l'œil, nommé une fois le geste fini (rien de plus pendant) : « complet » disait quand, jamais quoi
         * (5-GUIDE-FINI-PLUS-TARD-F5, 25 déc. 2026). Des balises et des classes, jamais un texte de l'écran.
         */
        const derniers = () => {
            const nom = (n) =>
                n.nodeType === 1
                    ? [n.localName, ...n.classList].join('.')
                    : n.nodeName;
            const lignes = new Map();
            for (const [quand, signe, noeuds, ou] of vus) {
                const ligne = [
                    `${Math.round(quand)} ms :`,
                    signe,
                    ...[...noeuds].map(nom),
                    'dans',
                    nom(ou),
                ]
                    .join(' ')
                    .slice(0, 200);
                lignes.set(ligne, (lignes.get(ligne) ?? 0) + 1);
            }
            return [...lignes]
                .slice(-12)
                .map(([ligne, fois]) =>
                    fois > 1 ? `${ligne} (${fois} fois)` : ligne
                );
        };
        let t0 = 0;
        const ms = () => performance.now() - t0;
        const noter = (n, ...quoi) => {
            const e = n.nodeType === 1 ? n : n.parentElement;
            // Derrière une fenêtre, l'écran d'avant finit de se remplir : ce n'est pas elle (la 2, 29 déc. 2026 : 864 ms pour 34).
            if (dans && !e?.closest(dans)) return;
            // Dans un message déjà ouvert, 150 ms après : son texte déplacé pour les lecteurs d'écran (snack-bar.mjs:456-480), rien ne bouge à l'œil.
            if (
                e &&
                e.closest('mat-snack-bar-container') &&
                !e.matches('mat-snack-bar-container')
            )
                return;
            // Sa place se demande à l'image d'après (« tour ») : ici, la page se remettait en place à chaque élément, au milieu de son travail.
            // Avant « contenu », rien à juger : « complet » prend le plus tardif des deux.
            if (e && r.contenu !== null) bouges.push([e, ms(), quoi]);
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
                if (m.type !== 'childList')
                    noter(m.target, m.attributeName ?? 'texte', [], m.target);
                for (const n of m.addedNodes)
                    if (n.nodeType === 1 || (n.nodeType === 3 && n.data.trim()))
                        noter(n, '+', [n], m.target);
                // Une cale vide, de la grille ou d'une liste à cocher : ce qui est hors de l'écran a pris sa place, rien ne bouge à l'œil (la 3 l'a vu,
                // 24 déc. 2026).
                const cale = [...m.removedNodes].some((n) =>
                    n.matches?.('.grid-list__spacer, .rows-to-come')
                );
                if (cale) r.cale = Math.round(ms());
                else if (m.removedNodes.length && !m.addedNodes.length)
                    noter(m.target, '−', m.removedNodes, m.target);
            }
        });
        const tour = () => {
            const t = ms();
            for (const [e, quand, quoi] of bouges.splice(0))
                if (vis(e)) {
                    // Son arrivée, plus la mise en page qu'il demande, faite ici.
                    dernier = quand + ms() - t;
                    r.changements++;
                    vus.push([quand, ...quoi]);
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
                r.contenu !== null &&
                t - Math.max(dernier, r.contenu) > silence;
            if (
                (calme && r.apresImage !== null) ||
                t > (r.contenu === null ? 8000 : 6000 + r.contenu)
            ) {
                guet.disconnect();
                // Un silence plus court (calme.cjs) ne dit pas « plus rien ne bouge » : écrit à part, jamais lu par un plafond.
                if (calme)
                    r[silence < 800 ? 'completCourt' : 'complet'] = Math.round(
                        Math.max(dernier, r.contenu)
                    );
                if (r.contenu === null)
                    r.erreur = 'l’effet attendu n’est jamais venu (8 s)';
                r.derniers = derniers();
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
        if (pose) {
            const b = element.getBoundingClientRect();
            for (const nom of ['pointerover', 'pointerenter'])
                element.dispatchEvent(
                    new PointerEvent(nom, {
                        bubbles: nom === 'pointerover',
                        pointerType: 'mouse',
                        clientX: b.left + b.width / 2,
                        clientY: b.top + b.height / 2,
                    })
                );
            setTimeout(() => {
                t0 = performance.now();
                element.click();
                requestAnimationFrame(tour);
            }, pose);
            return;
        }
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
        } else if (par === 'Entree') {
            element.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'Enter',
                    code: 'Enter',
                    keyCode: 13,
                    bubbles: true,
                    cancelable: true,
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
async function aller(page, { va, par, jusqua, mot, defiler }) {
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
        await calme.souffler(page, 700);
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
        await calme.souffler(page, 1200);
        return;
    }
    if (defiler) {
        await page.evaluate(
            (s) =>
                document.querySelector(s)?.scrollIntoView({ block: 'center' }),
            va
        );
        await calme.souffler(page, 1200);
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
    await calme.souffler(page, 1200);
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
        attente: calme.dite(),
        vue: await page.evaluate(() => ({
            largeur: innerWidth,
            hauteur: innerHeight,
            dpr: devicePixelRatio,
        })),
        etapes: [],
    };
    await jouer(page, SUITE, resultat.etapes, sortie, profil);
    resultat.fin = new Date().toISOString();
    fs.writeFileSync(sortie, JSON.stringify(resultat, null, 1));
    return fermer(resultat.etapes.some((e) => e.erreur) ? 1 : 0);
}

/**
 * Combien de tours joue un passage : deux, ou SPEED_ROUNDS, de 2 à 6 (la 7, 25 déc. 2026, 5-MESURE-TOURS-DE-PLUS-F7 ; Hugo à 00:33 : « pour les
 * freins actuel et ceux que vous trouvez si vous avez des solutions ect code les »). Une préparation coûte presque un tour : un lancement de quatre
 * tours donne autant de temps à chaud que trois lancements de deux. Un nombre qui n'en est pas un ne se devine pas : refus.
 */
function toursDemandes(dit = process.env.SPEED_ROUNDS) {
    const tours = Number(dit || 2);
    if (!Number.isInteger(tours) || tours < 2 || tours > 6)
        throw new Error(
            `SPEED_ROUNDS : un nombre entier de 2 à 6, pas « ${dit} »`
        );
    return tours;
}

/**
 * La série, deux fois ou plus (toursDemandes) ; ce que dit chaque étape va dans « etapes ». Un geste « neuf », et ses étapes marquées pareil, rate à part : dit (« passe »),
 * sans « erreur » ni temps — le passage des autres reste bon (pass.sh), et son plafond dit « rien mesuré ». Une de ses étapes ratée, il ne se joue
 * pas : son temps serait celui d'autre chose.
 */
async function jouer(page, suite, etapes, sortie, profil) {
    const court = (x) => String(x.message).split('\n')[0].slice(0, 200);
    let perdu = null;
    const tours = toursDemandes();
    for (let tour = 1; tour <= tours; tour++)
        for (const e of suite) {
            if (e.neuf && perdu && !e.geste) continue;
            if (e.va) {
                const rate = await aller(page, e).catch(court);
                if (rate) {
                    console.log(
                        `tour ${tour}, y aller a raté : ${e.va} — ${rate}`
                    );
                    if (e.neuf) perdu = `y aller a raté : ${e.va} — ${rate}`;
                    else
                        etapes.push({
                            ecran: `aller ${e.va.slice(0, 50)}`,
                            tour,
                            erreur: rate,
                        });
                }
                continue;
            }
            // Une préparation écrite dans la série même (gestes-rouvrir.cjs) : l'heure avancée, une rangée amenée à l'écran.
            if (typeof e.prepare === 'function') {
                await e.prepare(page, profil).catch((x) => {
                    if (!e.neuf) throw x;
                    perdu = court(x);
                });
                continue;
            }
            if (e.prepare && e.prepare !== 'nouveautes') {
                await require('./gestes-semer.cjs').preparer(
                    page,
                    profil,
                    e.prepare
                );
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
                await calme.souffler(page, 700);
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
                await calme.souffler(page, 1200);
            }
            let r =
                e.neuf && perdu
                    ? { erreur: perdu }
                    : await calme.avecPatience(() =>
                          page
                              .evaluate(gesteDansLaPage, {
                                  ...e,
                                  ...calme.silenceDuGeste(e),
                              })
                              .catch((x) => ({
                                  ecran: e.geste,
                                  erreur: court(x),
                              }))
                      );
            if (r.absent && e.facultatif) {
                delete r.erreur;
                r.passe = 'absent à cette taille de fenêtre';
            }
            if (e.neuf) {
                if (r.erreur)
                    r = {
                        ecran: e.geste,
                        passe: `geste neuf, pas joué : ${r.erreur}`,
                    };
                perdu = null;
            }
            // Une fenêtre qui attend une réponse du réseau : ce qui s'affiche ensuite n'est pas à nous.
            if (e.reseau) r.complet = null;
            Object.assign(r, { tour, ligne: e.ligne });
            etapes.push(r);
            console.log(JSON.stringify(r));
            if (tour === 1)
                await page
                    .screenshot({
                        path: sortie.replace(/\.json$/, `-${e.geste}.png`),
                    })
                    .catch(() => undefined);
            await calme.souffler(page, 700);
        }
}

module.exports = {
    SUITE,
    SUITE_1,
    GESTES,
    TEMOIN,
    VERS_LE_TEMOIN,
    gesteDansLaPage,
    jouer,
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
        process.env.SPEED_CALME ??= '1';
        console.log(`attente : ${calme.dite()}`);
        const racine = require('./main-folder.cjs').mainFolder(
            path.resolve(__dirname, '../..')
        );
        const profil = path.join(
            racine,
            '.aurora',
            `profil-mesure-speed-${process.env.SPEED_WINDOW || 'f2'}`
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
