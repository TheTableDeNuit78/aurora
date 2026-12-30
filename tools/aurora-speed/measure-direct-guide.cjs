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
//   vu : ce sélecteur se voit ; parti : il ne se voit plus ; bascule : cet attribut de l'élément touché change ; compte : ce nombre change ; change : son texte change.
// facultatif : absent à cette taille de fenêtre, il se dit sans compter pour une erreur.
// par « molette » : de vrais crans de souris, les images comptées par la sonde des listes ; son chiffre est « perdu1000 », jamais un temps.
// par « saut » : une liste défilée loin d'un coup, jusqu'à ce que les lignes que ce PC connaît (connuesDuPC) aient toutes ce qui les remplit (« plein »).
// par « arret » : de vrais crans de souris, puis du dernier pas de la liste jusqu'à ce que plus aucune ligne à l'écran n'attende (« plein », ou « dit » qu'elle n'a rien).
//   Aucune n'attendait, ou aucune n'a d'émission : plus loin, « places » fois au plus.
// duPC : en plus, « duPC », le dernier bloc d'émission arrivé ou parti dans une ligne que ce PC connaît ; « complet » attend aussi le fournisseur (37 à 58 ms contre 178 à 790,
//   26 déc. 2026) : aucune limite du Guide TV ne se pose sur lui, sauf la recherche d'une émission, faite dans la base de ce PC.
// retardDuPC : « duPC » moins « contenu » ; 0, ces lignes sont pleines dès la 1re image de la page, rien n'y saute.
// cle : la ligne se nomme elle-même par cet attribut, son id dans la base de ce PC (une tuile) ; sinon, le numéro de chaîne d'un bouton qu'elle porte.
// attendre : ce qui doit se voir avant le geste ; jamais venu en 20 s, le geste ne se joue pas.
// auTour : le geste ne se joue qu'à ce tour-là ; à l'autre, son « va » y va, pas mesuré.
const LIGNES_DU_PC = {
    duPC: true,
    lignes: 'app-epg-guide-row',
    plein: '.epg-guide-row__block',
};
const SUITE = [
    // Direct, its very first opening: with his guide nothing moves once it is there (5-DIRECT-1RE-OUVERTURE-BOUGE-ENCORE-A-2S-F4).
    {
        geste: 'direct-ouvrir-1re',
        ligne: 67,
        auTour: 1,
        sur: '[data-test-id="bar-tab-live"]',
        vu: '[data-test-id="live-view-toggle"]',
        va: '[data-test-id="bar-tab-live"], [data-test-id="rail-more-tab-live"]',
        jusqua: '[data-test-id="live-view-toggle"]',
        duPC: true,
        lignes: 'app-grid-list mat-card',
        plein: '.channel-tile-now-title',
        cle: 'data-catalog-focus-key',
    },
    {
        va: '[data-test-id="context-show-all"]',
        jusqua: '[data-test-id="context-show-all"].is-chosen',
    },
    {
        geste: 'direct-trier',
        ligne: 75,
        sur: '[data-test-id="live-sort-select"]',
        par: 'choisir',
        montre: 'app-grid-list mat-card, app-grid-list [data-test-id="channel-tile-title"]',
    },
    {
        geste: 'direct-trier-retour',
        ligne: 75,
        sur: '[data-test-id="live-sort-select"]',
        par: 'choisir',
        montre: 'app-grid-list mat-card, app-grid-list [data-test-id="channel-tile-title"]',
    },
    {
        geste: 'direct-taille',
        ligne: 75,
        sur: '[data-test-id="live-size-toggle"] button[aria-pressed="false"]',
        bascule: 'aria-pressed',
    },
    {
        geste: 'direct-vue',
        ligne: 75,
        sur: '[data-test-id="live-view-toggle"] button[aria-pressed="false"]',
        bascule: 'aria-pressed',
    },
    {
        geste: 'direct-vue-retour',
        ligne: 75,
        sur: '[data-test-id="live-view-toggle"] button[aria-pressed="false"]',
        bascule: 'aria-pressed',
    },
    {
        geste: 'direct-tuiles-programmes-molette-descente',
        ligne: 74,
        sur: 'app-grid-list',
        attendre: 'app-grid-list .channel-tile-live-dot',
        par: 'molette',
        sens: 1,
        px: 5000,
        glisse: 'mat-card',
        neuf: true,
    },
    {
        geste: 'direct-tuiles-programmes-molette-remontee',
        ligne: 74,
        sur: 'app-grid-list',
        attendre: 'app-grid-list .channel-tile-live-dot',
        par: 'molette',
        sens: -1,
        px: 5000,
        glisse: 'mat-card',
        neuf: true,
    },
    {
        va: '.category-item:not(.category-item--selected)',
        jusqua: '.category-item--selected',
    },
    {
        geste: 'direct-categorie-trier',
        ligne: 75,
        sur: '[data-test-id="live-sort-select"]',
        par: 'choisir',
        montre: 'app-grid-list mat-card, app-grid-list [data-test-id="channel-tile-title"]',
    },
    {
        geste: 'direct-categorie-trier-retour',
        ligne: 75,
        sur: '[data-test-id="live-sort-select"]',
        par: 'choisir',
        montre: 'app-grid-list mat-card, app-grid-list [data-test-id="channel-tile-title"]',
    },
    {
        va: 'app-grid-list [data-test-id="channel-tile-title"]',
        jusqua: '.sidebar-header mat-icon[data-mat-icon-name="chevron_left"]',
    },
    {
        calme: true,
    },
    {
        geste: 'direct-colonne-trier-ouvrir',
        ligne: 75,
        sur: '.sidebar-header mat-icon[data-mat-icon-name="sort_by_alpha"]',
        vu: '.mat-mdc-menu-panel',
    },
    {
        geste: 'direct-colonne-trier',
        ligne: 75,
        sur: '.mat-mdc-menu-panel [role="menuitemradio"][aria-checked="false"]',
        parti: '.mat-mdc-menu-panel',
    },
    {
        geste: 'direct-colonne-trier-rouvrir',
        ligne: 75,
        sur: '.sidebar-header mat-icon[data-mat-icon-name="sort_by_alpha"]',
        vu: '.mat-mdc-menu-panel',
    },
    {
        geste: 'direct-colonne-trier-retour',
        ligne: 75,
        sur: '.mat-mdc-menu-panel [role="menuitemradio"][aria-checked="false"]',
        parti: '.mat-mdc-menu-panel',
    },
    {
        geste: 'direct-plier',
        ligne: 76,
        sur: '.sidebar-header mat-icon[data-mat-icon-name="chevron_left"]',
        vu: '.sidebar-restore',
    },
    {
        geste: 'direct-deplier',
        ligne: 76,
        sur: '.sidebar-restore',
        parti: '.sidebar-restore',
    },
    {
        geste: 'guide-ouvrir',
        ligne: 84,
        sur: '[data-test-id="xtream-epg-guide"]',
        vu: 'app-epg-guide .epg-guide-row__block',
        ...LIGNES_DU_PC,
    },
    {
        geste: 'guide-jour-suivant',
        ligne: 86,
        sur: '.guide-toolbar__day button:last-of-type',
        parti: 'app-epg-guide .epg-guide-row__block.is-now',
    },
    {
        geste: 'guide-maintenant',
        ligne: 86,
        sur: '.guide-toolbar__now',
        vu: 'app-epg-guide .epg-guide-row__block.is-now',
    },
    {
        geste: 'guide-duree',
        ligne: 86,
        sur: '.guide-toolbar__span button[aria-pressed="false"]',
        bascule: 'aria-pressed',
    },
    {
        geste: 'guide-duree-retour',
        ligne: 86,
        sur: '.guide-toolbar__span button[aria-pressed="false"]',
        bascule: 'aria-pressed',
    },
    {
        tas: 'avant la recherche',
    },
    {
        geste: 'guide-lettre',
        ligne: 87,
        sur: '.guide-toolbar__input--search input',
        par: 'ecrire',
        texte: 'z',
        montre: '.epg-guide-row__name',
        ...LIGNES_DU_PC,
    },
    {
        va: '.guide-toolbar__input--search button',
        jusqua: 'app-epg-guide .epg-guide-row__block',
    },
    {
        geste: 'guide-chercher',
        ligne: 87,
        sur: '.guide-toolbar__input--search input',
        par: 'ecrire',
        texte: 'journal',
        vu: '.epg-guide__search-result',
        delai: 25000,
    },
    {
        geste: 'guide-chercher-vider',
        ligne: 87,
        sur: '.guide-toolbar__input--search button',
        parti: '.epg-guide__search-results',
        ...LIGNES_DU_PC,
    },
    {
        geste: 'guide-chercher-autre',
        ligne: 87,
        sur: '.guide-toolbar__input--search input',
        par: 'ecrire',
        texte: 'film',
        vu: '.epg-guide__search-result',
        delai: 25000,
    },
    {
        tas: 'après deux mots cherchés',
    },
    {
        va: '.guide-toolbar__input--search button',
        jusqua: 'app-epg-guide .epg-guide-row__block',
    },
    {
        geste: 'guide-affichage-ouvrir',
        ligne: 88,
        sur: '.guide-toolbar__display',
        vu: '.guide-toolbar__menu-density',
    },
    {
        geste: 'guide-serre',
        ligne: 88,
        sur: '.guide-toolbar__menu-density',
        bascule: 'aria-checked',
    },
    {
        geste: 'guide-serre-retour',
        ligne: 88,
        sur: '.guide-toolbar__menu-density',
        bascule: 'aria-checked',
    },
    {
        geste: 'guide-avec-programme',
        ligne: 88,
        sur: '.guide-toolbar__menu-epg',
        bascule: 'aria-checked',
    },
    {
        geste: 'guide-avec-programme-retour',
        ligne: 88,
        sur: '.guide-toolbar__menu-epg',
        bascule: 'aria-checked',
    },
    {
        geste: 'guide-affichage-fermer',
        ligne: 88,
        sur: '.guide-toolbar__menu-density',
        par: 'Escape',
        parti: '.guide-toolbar__menu-density',
    },
    {
        geste: 'guide-fermer',
        ligne: 84,
        sur: 'app-epg-guide',
        par: 'Escape',
        parti: 'app-epg-guide',
    },
    {
        geste: 'guide-rouvrir',
        ligne: 84,
        sur: '[data-test-id="xtream-epg-guide"]',
        vu: 'app-epg-guide .epg-guide-row__block',
        ...LIGNES_DU_PC,
    },
    {
        geste: 'guide-refermer',
        ligne: 84,
        sur: 'app-epg-guide',
        par: 'Escape',
        parti: 'app-epg-guide',
    },
    {
        va: '[data-test-id="xtream-epg-guide"]',
        jusqua: 'app-epg-guide .epg-guide-row__block',
        neuf: true,
    },
    {
        geste: 'guide-molette-descente',
        ligne: 85,
        sur: 'app-epg-guide .epg-guide__viewport',
        par: 'molette',
        sens: 1,
        px: 6000,
        glisse: 'app-epg-guide-row',
        neuf: true,
    },
    {
        geste: 'guide-molette-remontee',
        ligne: 85,
        sur: 'app-epg-guide .epg-guide__viewport',
        par: 'molette',
        sens: -1,
        px: 6000,
        glisse: 'app-epg-guide-row',
        neuf: true,
    },
    {
        va: '.guide-toolbar__display',
        jusqua: '.guide-toolbar__menu-scope',
        neuf: true,
    },
    {
        geste: 'guide-portee-ouvrir',
        ligne: 88,
        sur: '.guide-toolbar__menu-scope',
        vu: '.guide-toolbar__scope-menu [role="menuitemradio"]',
        neuf: true,
    },
    {
        geste: 'guide-portee-choisir',
        ligne: 88,
        sur: '.guide-toolbar__scope-menu [role="menuitemradio"][aria-checked="false"]',
        montre: '.epg-guide__corner',
        ...LIGNES_DU_PC,
        neuf: true,
    },
    // Every channel is listed only here: each opening goes back to the category of Direct.
    {
        geste: 'guide-saut',
        ligne: 85,
        sur: 'app-epg-guide .epg-guide__viewport',
        par: 'saut',
        lignes: 'app-epg-guide-row',
        plein: '.epg-guide-row__block',
        neuf: true,
    },
    // From where the jump ended, over rows never shown: those the provider alone knows.
    {
        geste: 'guide-arret',
        ligne: 85,
        sur: 'app-epg-guide .epg-guide__viewport',
        par: 'arret',
        crans: 50,
        places: 6,
        lignes: 'app-epg-guide-row',
        plein: '.epg-guide-row__block',
        dit: '.epg-guide-row__empty',
        neuf: true,
    },
    {
        va: '.guide-toolbar__input--search input',
        mot: 'journal',
        jusqua: '.epg-guide__search-result',
        neuf: true,
    },
    {
        geste: 'guide-resultat-ouvrir',
        ligne: 87,
        sur: '.epg-guide__search-result',
        vu: '.now-playing__close-sheet, mat-dialog-container',
        ...LIGNES_DU_PC,
        neuf: true,
    },
    {
        refermer: 'app-epg-guide',
    },
    // The « i » of a channel's row, in the column left open: its programme, then closed.
    {
        geste: 'direct-chaine-programme',
        ligne: 77,
        sur: 'app-portal-channels-list .program-info-button:not([disabled])',
        attendre:
            'app-portal-channels-list .program-info-button:not([disabled])',
        vu: 'mat-dialog-container',
        neuf: true,
    },
    {
        geste: 'direct-chaine-programme-fermer',
        ligne: 77,
        sur: 'mat-dialog-container',
        par: 'Escape',
        parti: 'mat-dialog-container',
        neuf: true,
    },
    {
        revenir: '[data-test-id="live-view-toggle"]',
    },
    // Judged on the way back (« > »), there only while the categories are hidden: the hidden column may keep its own button in the page.
    {
        geste: 'direct-categories-cacher',
        ligne: 76,
        sur: '[data-test-id="context-hide-categories"]',
        vu: '[data-test-id="live-show-categories"]',
        neuf: true,
    },
    {
        geste: 'direct-categories-montrer',
        ligne: 76,
        sur: '[data-test-id="live-show-categories"]',
        parti: '[data-test-id="live-show-categories"]',
        neuf: true,
    },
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
    montre,
    delai,
    lignes,
    plein,
    connues,
    duPC,
    cle,
    rang,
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
    const lu = () =>
        (
            [...document.querySelectorAll(change)].find(vis)?.textContent || ''
        ).trim();
    const avantTexte = change && lu();
    const nombre = () => document.querySelectorAll(compte).length;
    const avantAttribut = bascule && element.getAttribute(bascule);
    const avantNombre = compte && nombre();
    const luListe = () =>
        [...document.querySelectorAll(montre)]
            .filter(vis)
            .slice(0, 6)
            .map((e) => e.textContent.trim())
            .join('|');
    const avantListe = montre && luListe();
    const chaine = (l) =>
        cle
            ? l.getAttribute(cle)
            : l
                  .querySelector('[data-live-channel]')
                  ?.getAttribute('data-live-channel');
    /** Les lignes entières à l'écran, une fois qu'il en est plein. */
    const ecranPlein = () => {
        const cadre = element.getBoundingClientRect();
        const entieres = [...element.querySelectorAll(lignes)].filter((l) => {
            const r = l.getBoundingClientRect();
            return r.top >= cadre.top - 1 && r.bottom <= cadre.bottom + 1;
        });
        const haut = entieres[0]?.getBoundingClientRect().height;
        return haut && entieres.length >= Math.floor(cadre.height / haut) - 1
            ? entieres
            : null;
    };
    let deja = null;
    let sues = null;
    /**
     * Pleines dès leur première image : déjà en mémoire (la molette, une recherche dans toute la liste), leur temps serait faux. Relevées juste
     * après cette image, avant que la base de ce PC ait pu répondre.
     */
    const releve = par === 'saut' && new MessageChannel();
    if (releve)
        releve.port1.onmessage = () => {
            deja ??= ecranPlein()
                ?.filter((l) => l.querySelector(plein))
                .map(chaine);
        };
    /** Celles que ce PC connaît, toutes remplies : les autres attendent le fournisseur. */
    const remplies = () => {
        const la = deja && ecranPlein();
        if (!la) {
            releve.port2.postMessage(0);
            return false;
        }
        sues = la.filter(
            (l) => connues.includes(chaine(l)) && !deja.includes(chaine(l))
        );
        return sues.every((l) => l.querySelector(plein));
    };
    const fait = () => {
        if (par === 'saut') return remplies();
        if (montre) return luListe() !== avantListe;
        if (vu) return voir(vu);
        if (parti) return !voir(parti);
        if (change) return lu() !== avantTexte;
        if (bascule) return element.getAttribute(bascule) !== avantAttribut;
        return nombre() !== avantNombre;
    };
    if (par !== 'saut' && fait())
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
        /**
         * Le dernier bloc d'émission arrivé ou parti dans une ligne que ce PC connaît ; aucun après « contenu », c'est lui ; aucune de ces lignes pleine à l'écran, rien.
         * Un bloc qui part compte aussi : à la 2e ouverture, c'est lui qui finit l'écran (26 déc. 2026). Cherché une fois le geste fini.
         */
        const dernierDuPC = () => {
            const sue = (l) => l && connues.includes(chaine(l));
            const bloc = (n) =>
                n.nodeType === 1 &&
                (n.matches(plein) || n.querySelector(plein));
            const quand = vus
                .filter(([, , noeuds, ou]) =>
                    [...noeuds].some(
                        (n) =>
                            bloc(n) &&
                            sue(n.closest(lignes) ?? ou.closest(lignes))
                    )
                )
                .map(([arrivee]) => arrivee);
            if (quand.length) return Math.round(Math.max(...quand));
            return [...document.querySelectorAll(lignes)].some(
                (l) => vis(l) && sue(l) && l.querySelector(plein)
            )
                ? r.contenu
                : null;
        };
        let t0 = 0;
        const ms = () => performance.now() - t0;
        const noter = (n, ...quoi) => {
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
                // Une cale de la grille, vide : les rangées hors de l'écran ont pris sa place, rien ne bouge à l'œil (la 3 l'a vu, 24 déc. 2026).
                const cale = [...m.removedNodes].some((n) =>
                    n.classList?.contains('grid-list__spacer')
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
                if (sues && !sues.length)
                    return fin({
                        ecran: geste,
                        vide: true,
                        erreur: 'aucune ligne à lire sur ce PC à cette place',
                    });
                r.contenu = Math.round(t);
                if (sues) r.connues = sues.length;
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
                t > (r.contenu === null ? (delai ?? 8000) : 6000 + r.contenu)
            ) {
                guet.disconnect();
                if (calme) r.complet = Math.round(Math.max(dernier, r.contenu));
                if (r.contenu === null)
                    r.erreur = 'l’effet attendu n’est jamais venu';
                else if (duPC) {
                    r.duPC = dernierDuPC();
                    r.retardDuPC = r.duPC === null ? null : r.duPC - r.contenu;
                }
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
            const autre = [...element.options].findIndex(
                (o, i) => i !== element.selectedIndex
            );
            element.selectedIndex = autre;
            element.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (par === 'saut') {
            const { height } = element
                .querySelector(lignes)
                .getBoundingClientRect();
            const avant = element.scrollTop;
            const fond = element.scrollHeight - element.clientHeight;
            if (fond > 0) element.scrollTop = (rang * height) % fond;
            if (element.scrollTop === avant)
                return fin({
                    ecran: geste,
                    erreur: 'la liste n’a pas défilé',
                });
        } else element.click();
        requestAnimationFrame(tour);
    });
}

/**
 * Les chaînes du Direct qui ont une émission en ce moment dans la base de ce passage. Un numéro que deux comptes se partagent : chez les deux, le
 * guide n'en montre qu'un et la mesure ne sait pas lequel.
 */
function connuesDuPC(profil, nom = 'xtream_id') {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(
        path.join(profil, 'databases', 'iptvnator.db'),
        { readOnly: true }
    );
    try {
        return db
            .prepare(
                `SELECT c.${nom} AS x FROM content c WHERE c.type = 'live' GROUP BY c.${nom}
         HAVING min(EXISTS (SELECT 1 FROM epg_programs p WHERE p.channel_id = trim(c.epg_channel_id)
             AND datetime(p.start) <= datetime('now') AND datetime(p.stop) > datetime('now', '+1 minute'))) = 1`
            )
            .all()
            .map(({ x }) => String(x));
    } finally {
        db.close();
    }
}

/** La ligne du dernier saut : le suivant va plus loin, là où rien n'a encore été montré. */
let rang = 170;

/** Le premier saut qui arrive sur une ligne à lire sur ce PC ; douze de suite sans aucune, il le dit. */
async function sauter(page, e, profil) {
    const connues = connuesDuPC(profil);
    if (!connues.length)
        throw new Error('ce PC ne connaît aucune émission en ce moment');
    let r;
    for (let fois = 0; fois < 12 && (!r || r.vide); fois++) {
        if (r) await pause(700);
        rang += 130;
        r = await page.evaluate(gesteDansLaPage, { ...e, connues, rang });
    }
    // Ce qui bouge encore après, c'est le fournisseur qui répond pour les autres lignes : jamais une limite « tout affiché ».
    return { ...r, complet: null };
}

/**
 * La liste s'arrête : du dernier pas à la première image où plus aucune ligne entière à l'écran n'attend. Un pas de plus, et tout repart de lui.
 * Le fournisseur répond pour elles : c'est l'ordre où l'app les demande qui se mesure (5-GUIDE-ARRET-LIGNES-CACHEES-D-ABORD-F5). Dans la page.
 */
function arretDansLaPage({ geste, sur, lignes, plein, dit, depart, delai }) {
    const boite = document.querySelector(sur);
    let pas = performance.now();
    let r = {};
    const noter = () => {
        pas = performance.now();
        r = {};
    };
    boite.addEventListener('scroll', noter, { passive: true });
    return new Promise((fin) => {
        const finir = (erreur, ailleurs) => {
            boite.removeEventListener('scroll', noter);
            const parcouru = Math.round(Math.abs(boite.scrollTop - depart));
            // Ce qui se remplit encore après est caché : jamais une limite « tout affiché ».
            fin({
                ecran: geste,
                contenu: null,
                ...r,
                complet: null,
                parcouru,
                // Raté, il n'a aucun temps : un plafond le lirait.
                ...(erreur && { contenu: null, erreur, ailleurs }),
            });
        };
        const tour = () => {
            const depuis = Math.round(performance.now() - pas);
            const cadre = boite.getBoundingClientRect();
            const la = [...boite.querySelectorAll(lignes)].filter((l) => {
                const { top, bottom } = l.getBoundingClientRect();
                return top >= cadre.top - 1 && bottom <= cadre.bottom + 1;
            });
            const haut = la[0]?.getBoundingClientRect().height;
            // Pas encore toutes dessinées : rien à compter.
            if (haut && la.length >= Math.floor(cadre.height / haut) - 1) {
                const pleines = la.filter((l) => l.querySelector(plein)).length;
                const vides = la.filter(
                    (l) => !l.querySelector(plein) && !l.querySelector(dit)
                ).length;
                r.attendues ??= vides;
                if (vides < r.attendues) r.premiere ??= depuis;
                if (!vides && r.contenu === undefined)
                    Object.assign(r, { contenu: depuis, pleines });
            }
            if (boite.scrollTop === depart)
                return finir('la liste n’a pas défilé');
            if (r.contenu !== undefined && depuis > 1000)
                return finir(
                    !r.attendues
                        ? 'aucune ligne n’attendait à l’arrêt'
                        : !r.pleines && 'aucune ligne n’a eu d’émissions',
                    true
                );
            if (depuis > (delai ?? 15000))
                return finir('des lignes à l’écran attendent toujours');
            requestAnimationFrame(tour);
        };
        requestAnimationFrame(tour);
    });
}

/** Jusqu'à une place où des lignes attendaient et ont eu des émissions : au 1er tour, les six passages tombaient au même endroit vide (26 déc. 2026). */
async function arreter(page, e) {
    let r;
    for (let fois = 0; fois < e.places && (!r || r.ailleurs); fois++) {
        if (r) await pause(700);
        r = await unArret(page, e);
    }
    delete r.ailleurs;
    return r;
}

/** Les crans, tous au même rythme, puis l'arrêt. */
async function unArret(page, e) {
    const ou = await page.evaluate(({ sur }) => {
        const boite = document.querySelector(sur);
        const { left, top, width, height } = boite.getBoundingClientRect();
        return {
            x: left + width / 2,
            y: top + height / 2,
            depart: boite.scrollTop,
        };
    }, e);
    await page.mouse.move(ou.x, ou.y);
    const envois = [];
    for (let i = 0; i < e.crans; i++) {
        envois.push(page.mouse.wheel(0, 100));
        await pause(25);
    }
    await Promise.all(envois);
    const r = await page.evaluate(arretDansLaPage, { ...e, depart: ou.depart });
    await page.mouse.move(1, 1);
    // Le saut d'après part plus loin que ces lignes-là.
    rang += 130;
    return r;
}

/** La molette se tourne pour de vrai, depuis ici ; tout autre geste se joue dans la page. */
async function jouer(page, e, profil) {
    if (e.attendre)
        await page
            .locator(e.attendre)
            .first()
            .waitFor({ state: 'visible', timeout: 20000 });
    if (e.par === 'saut') return sauter(page, e, profil);
    if (e.par === 'arret') return arreter(page, e);
    return e.par === 'molette'
        ? require('./measure-listes.cjs').glisser(page, e)
        : page.evaluate(
              gesteDansLaPage,
              e.duPC
                  ? {
                        ...e,
                        connues: connuesDuPC(profil, e.cle ? 'id' : undefined),
                    }
                  : e
          );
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
    const {
        arreterLesFlux,
        attendreLeCalme,
        revenir,
    } = require('./direct-guide-flux.cjs');
    const flux = await arreterLesFlux(page);
    const voulu = process.env.GUIDE_IMPORTE === '1';
    if (voulu) {
        await require('./guide-importe.cjs').allumerGuideImporte(page);
        // Ce réglage enregistré vide les programmes gardés, que l'app relit au repos : cliquer aussitôt jugerait cette course-là, jamais la sienne.
        await pause(4000);
    }
    const guideImporte = await page
        .evaluate(
            () =>
                new Promise((fin) => {
                    const base = indexedDB.open('ngStorage');
                    base.onerror = () => fin('illisible');
                    base.onsuccess = () => {
                        const db = base.result;
                        const dire = (v) => {
                            db.close();
                            fin(v);
                        };
                        try {
                            const lu = db
                                .transaction('localStorage')
                                .objectStore('localStorage')
                                .get('settings');
                            lu.onsuccess = () =>
                                dire(
                                    lu.result
                                        ? lu.result
                                              .preferUploadedEpgOverXtream ===
                                              true
                                        : 'aucun réglage enregistré'
                                );
                            lu.onerror = () => dire('illisible');
                        } catch {
                            dire('illisible');
                        }
                    };
                })
        )
        .catch(() => 'illisible');
    console.log('le guide importé avant le fournisseur : ' + guideImporte);
    if (voulu && guideImporte !== true)
        throw new Error(
            'REFUS : « guide importé avant le fournisseur » ne s’est pas allumé (' +
                guideImporte +
                ')'
        );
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
        guideImporte,
        flux,
        tas: [],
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
            if (e.va && e.auTour !== tour) {
                const rate = await aller(page, e).catch((x) =>
                    String(x.message).split('\n')[0].slice(0, 200)
                );
                if (rate && e.neuf)
                    console.log(
                        `tour ${tour}, un geste neuf, y aller a raté : ${e.va} — ${rate}`
                    );
                else if (rate) {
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
            if (e.prepare && e.prepare !== 'nouveautes') {
                await require('./semer.cjs').preparer(page, profil, e.prepare);
                continue;
            }
            if (flux.partis)
                throw new Error(
                    'REFUS : un flux est parti chez le fournisseur ; la mesure s’arrête'
                );
            if (e.refermer) {
                // Ce que les gestes neufs ont laissé ouvert : une fiche, un menu, le Guide lui-même.
                for (
                    let i = 0;
                    i < 8 && (await page.locator(e.refermer).count());
                    i++
                ) {
                    await page.keyboard.press('Escape');
                    await pause(500);
                }
                const reste = await page.locator(e.refermer).count();
                console.log(`tour ${tour}, refermé : ${reste ? 'NON' : 'oui'}`);
                if (reste)
                    resultat.etapes.push({
                        ecran: `refermer ${e.refermer}`,
                        tour,
                        erreur: 'toujours là après huit Échap',
                    });
                continue;
            }
            if (e.tas) {
                // La mémoire de la page, ce qui ne sert plus jeté d'abord ; hors de tout geste mesuré.
                const mo = await (async () => {
                    const cdp = await page.context().newCDPSession(page);
                    await cdp.send('HeapProfiler.collectGarbage');
                    const { usedSize } = await cdp.send('Runtime.getHeapUsage');
                    await cdp.detach();
                    return Math.round(usedSize / 104857.6) / 10;
                })().catch(() => 'illisible');
                resultat.tas.push({ quand: e.tas, tour, mo });
                console.log(
                    `tour ${tour}, mémoire de la page ${e.tas} : ${mo} Mo`
                );
                continue;
            }
            if (e.calme || e.revenir) {
                const rate = await (
                    e.calme
                        ? attendreLeCalme(page, flux)
                        : revenir(page, e.revenir)
                ).then(
                    () => null,
                    (x) => String(x.message).split('\n')[0].slice(0, 200)
                );
                console.log(
                    `tour ${tour}, ${e.calme ? 'une chaîne choisie' : 'la chaîne refermée'} : ${rate ?? 'oui'} ; flux arrêtés ${flux.arretes}, partis ${flux.partis}`
                );
                if (rate)
                    resultat.etapes.push({
                        ecran: e.calme
                            ? 'choisir une chaîne'
                            : 'refermer la chaîne',
                        tour,
                        erreur: rate,
                    });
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
            const r = await jouer(page, e, profil).catch((x) => ({
                ecran: e.geste,
                erreur: String(x.message).split('\n')[0].slice(0, 200),
            }));
            if (r.absent && e.facultatif) {
                delete r.erreur;
                r.passe = 'absent à cette taille de fenêtre';
            }
            if (r.erreur && e.neuf) {
                r.passe = `geste neuf, pas joué : ${r.erreur}`;
                delete r.erreur;
            }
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

module.exports = { SUITE, GESTES, gesteDansLaPage, jouer, listeNouveautes };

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
