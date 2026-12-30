// La 3, 22 déc. 2026 — 5-FILMS-F3, 5-SERIES-F3 et 5-RECHERCHE-FILTRES-F3 : le temps d'avant de chaque geste sur une LISTE (lignes 32, 33, 35 à
// 39, 54 et 62 à 65 d'INVENTAIRE.md), dans L'EXE, sur le bureau caché, avec la copie du profil (remise à chaque passage). À côté de
// measure-ecrans.cjs (la 2 : ouvrir un écran) et de measure-gestes.cjs (la 1 : une carte, un réglage) ; la même façon de compter : dans la
// page, image par image, depuis le geste.
//   - « contenu » : la 1re image où l'effet attendu est là (la liste a changé, le menu est ouvert) ;
//   - « apresImage » : cette image est peinte ;
//   - « place » (fiche-quitter) : la carte quittée est revenue à la hauteur qu'elle avait, à 2 px près, ET y reste jusqu'au calme ;
//   - « complet » : le dernier changement visible, affiches arrivées comprises, une fois 1 s sans rien de neuf ; null si ça bouge encore 8 s après ;
//   - « derniers » : les derniers changements, nommés, l'origine d'une image avec eux.
// L'effet attendu déjà là AVANT le geste : une erreur, jamais un temps.
// PAS ICI : « Actualiser la source » (ligne 40) — il relit tout chez le fournisseur ; les images de la vitrine venues du réseau (43) ont la leur ; déjà sur le PC, elles sont ici. Une lettre tapée (38, 63) : ici
// une seule, pour son plafond ; toute une frappe, de vraies touches, la liste vide et le gel compris : measure-frappe.cjs.
// LES FICHES (5-LISTES-FICHE-DERNIERE-IMAGE-F3, 28 déc. 2026) : l'app en demande une dès que la souris s'y pose (sheet-prefetch.directive.ts). Le clic
// seul comptait deux attentes d'internet qu'aucune main n'a, le fournisseur puis TMDB : un « complet » d'avant ne se compare pas à un d'après.
// RIEN NE SORT DU PC. Une copie branchée à la sauvegarde en ligne : refusée, code 4 (la taille des affiches y partirait).
//   node measure-listes.cjs <port> <sortie.json> [--sans-animations]      node measure-listes.cjs --liste
// Trois réglages d'environnement, pour comparer deux façons dans le même exe (depart-fenetre.sh) :
//   FENETRE=1 : la grille ne rend que les rangées proches, comme sur la télé (grid-window.ts) ; seul ce que lit la grille change, aucun style ;
//   FENETRE=pc : celles du PC (grid-near-rows.ts), telles quelles dans l'exe ;  FENETRE=0 : aucune, par l'interrupteur de l'app (grid-list:windowing) ;
//     absent : l'exe comme il est, sans rien vérifier ;
//   GESTES='<motif>' : ces gestes seulement, avec leurs « aller » (la molette et la barre tirée, « glisse », ne se jouent que demandées ainsi) ;  DESCENTES=<n> : n descentes au lieu de 2 (une longue liste).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const compteurs = require('./f4-compteurs.cjs');
const T = (id) => `[data-test-id="${id}"]`;
const onglet = (cle) => `${T(`bar-tab-${cle}`)}, ${T(`rail-more-tab-${cle}`)}`;
const GRILLE = 'app-grid-list';
const CARTE = 'app-grid-list mat-card:not(.grid-card--tile)';
// La grille, ou ce qui la remplace quand rien ne correspond
const LISTE = `${GRILLE}, ${T('catalog-empty')}`;
const CATEGORIE = '.nav-list .category-item:not(.selected)';
const COLONNE = '.nav-list, .category-empty-state';
const CHAMP = '#workspace-shell-search-input';
const RESULTATS = 'app-search-layout .results-container';
// La Recherche a ses propres cartes (app-content-card), pas les mat-card de Films. Une chaîne ouvrirait le Direct chez le fournisseur : un titre, jamais elle.
const RESULTAT = `${RESULTATS} .content-card__activation`;
const RESULTAT_TITRE = `${RESULTATS} app-content-card:not(:has(.type-badge.live)) .content-card__activation`;
// Un titre du catalogue, jamais une carte des groupes (favoris, téléchargements) : eux seuls partent avec « Sans ce que tu as caché »
const TITRE_TROUVE = `${RESULTATS} [data-search-titles] app-content-card:not(:has(.type-badge.live)) .content-card__activation`;
const MENU = '.mat-mdc-menu-panel';
const RECENTE = T('recent-search');
const CLE = 'data-catalog-focus-key';
const DEPART = 'app-search-before-typing .rang';
const VITRINE = T('dashboard-hero-title-link');
const MASQUES = T('catalog-hidden-titles');
const FICHE = 'app-content-hero .details__title';
// Le grand fond de la vitrine, chargé ou gardé de la dernière visite, son dessin dans son cadre (jamais sa 2e image : son cadre à elle n'a pas de
// canvas), puis ses vignettes
const IMAGES_VITRINE = [
    '.hero__backdrop--active .hero__backdrop-image:is(img, :has(canvas))',
    '.hero__vignette img',
];
// « Non vus » vraiment choisi : sans lui, ces gestes mesureraient la liste entière
const FILTRE_ALLUME = `body:has(${T('catalog-watch-select')}.is-on)`;
const MENU_VU = T('catalog-card-watched');

// { va, jusqua } : y aller, pas mesuré ({ semer } : la liste du jour de Nouveautés semée, puis cette adresse ; { mot } : l'écrire dans le champ, puis Entrée ; haut : remonter la page, jusqu'à voir cet élément ; masquer : masquer la 1re carte, jusqu'à voir cet élément ;
//   regler : choisir ce filtre, puis descendre ; marquer : sans aller nulle part, le menu d'une carte, sa clé retenue). Sinon un geste :
//   sur ; par : rien (un clic), 'Escape', 'Enter' (dans le champ, sans rien taper), 'choisir' (la valeur d'un select), 'ecrire' (la valeur d'un champ), 'defiler' (tout en bas) ;
//   l'effet : change (le texte de ces éléments), vu, parti, bascule (un attribut de l'élément touché), compte (un nombre qui monte ou descend),
//     images (dans l'écran qui s'ouvre, une image au moins de chaque sorte se voit, et toutes celles qui se voient sont arrivées), partie (la carte retenue n'est plus dans la liste).
// facultatif : absent de ce compte ou à cette taille de fenêtre, il se dit sans compter pour une erreur.
// survole : la main d'abord, hors du temps mesuré : la souris posée 300 ms sur l'élément, puis le bouton enfoncé 80 ms ; le temps part du clic.
// connues : avant elle, la souris posée 0,9 s sur tant d'autres cartes qu'on voit, sans cliquer. L'app juge un compte sur ses dernières séries demandées
//   au survol, dès trois (xtream-sheets-ahead-habits.ts) ; la copie du profil n'en sait aucune, et la fiche attendait 150 ms que l'app n'attend plus chez Hugo.
// titreMasque : ce titre masqué juste avant le geste, puis rendu juste après, hors du temps mesuré.
// egal : l'effet peut ne rien changer dans ses données (un tri qui rend la même liste) : « pareil », sans temps et sans erreur.
const tri = (nom, valeur) => ({
    nom,
    ligne: 36,
    sur: T('catalog-sort-select'),
    par: 'choisir',
    valeur,
    change: LISTE,
    egal: true,
});
const vus = (nom, valeur) => ({
    nom,
    ligne: 37,
    sur: T('catalog-watch-select'),
    par: 'choisir',
    valeur,
    change: LISTE,
    egal: true,
    facultatif: true,
});
const DES_DEUX = [
    {
        nom: 'categorie-ouvrir',
        ligne: 32,
        sur: CATEGORIE,
        change: LISTE,
        deplie: true,
    },
    {
        nom: 'categorie-tout',
        ligne: 32,
        sur: T('context-show-all'),
        change: LISTE,
    },
    tri('tri-nom', 'name-asc'),
    tri('tri-mieux-notes', 'rating-desc'),
    tri('tri-recents', 'date-desc'),
    // La partie « molette » (molette-ceilings-f8.json) : une liste jamais vue, qui s'allonge en route, puis les mêmes cartes en remontant
    {
        nom: 'molette-descente',
        ligne: 35,
        sur: GRILLE,
        par: 'molette',
        sens: 1,
        cartes: 200,
        suit: true,
        glisse: CARTE,
    },
    {
        nom: 'molette-remontee',
        ligne: 35,
        sur: GRILLE,
        par: 'molette',
        sens: -1,
        cartes: 200,
        glisse: CARTE,
    },
    // La liste s'allonge ET une carte se voit (avec la fenêtre de rangées, le nombre de cartes dans la page ne monte pas)
    ...Array.from({ length: Number(process.env.DESCENTES || 2) }, (_, n) => ({
        nom: `defiler-${n + 1}`,
        ligne: 35,
        sur: GRILLE,
        par: 'defiler',
        grandit: CARTE,
    })),
    // 5-FICHE-QUITTEE-LISTE-REVIENT-F3 : après deux descentes, la liste est longue ; le retour doit la rendre à sa place
    {
        nom: 'fiche-ouvrir',
        ligne: 45,
        sur: CARTE,
        survole: true,
        vu: 'app-content-hero .details__title',
        retient: CLE,
    },
    {
        nom: 'fiche-quitter',
        ligne: 54,
        sur: 'body',
        par: 'Escape',
        vu: CARTE,
        retrouve: CLE,
    },
    // Dans la liste déjà chargée, de vrais événements de souris : la fenêtre de rangées y crée des cartes pendant qu'on défile, la liste entière non.
    // Vers le bas, moins de cartes que vers le haut : la fin de la liste en chargerait d'autres.
    {
        nom: 'molette-haut',
        ligne: 35,
        sur: GRILLE,
        par: 'molette',
        sens: -1,
        cartes: 200,
        glisse: CARTE,
    },
    {
        nom: 'molette-bas',
        ligne: 35,
        sur: GRILLE,
        par: 'molette',
        sens: 1,
        cartes: 150,
        glisse: CARTE,
    },
    { nom: 'barre-tirer', ligne: 35, sur: GRILLE, par: 'barre', glisse: CARTE },
];
const FILMS_SEULS = [
    {
        nom: 'groupe-plier',
        ligne: 33,
        sur: '.category-group__head[aria-expanded="true"]',
        bascule: 'aria-expanded',
        facultatif: true,
    },
    {
        nom: 'groupe-deplier',
        ligne: 33,
        sur: '.category-group__head[aria-expanded="false"]',
        bascule: 'aria-expanded',
        facultatif: true,
    },
    {
        nom: 'categories-chercher',
        ligne: 33,
        sur: T('context-showcase-filter'),
        par: 'ecrire',
        valeur: 'ac',
        change: COLONNE,
    },
    {
        nom: 'categories-chercher-effacer',
        ligne: 33,
        sur: T('context-showcase-filter'),
        par: 'ecrire',
        valeur: '',
        change: COLONNE,
    },
    {
        nom: 'categories-tri-ouvrir',
        ligne: 33,
        sur: '.context-header__action[aria-haspopup="menu"]',
        vu: MENU,
    },
    {
        nom: 'categories-tri-choisir',
        ligne: 33,
        sur: `${MENU} [role="menuitemradio"][aria-checked="false"]`,
        change: COLONNE,
        egal: true,
    },
    vus('vus-pas-vus', 'unwatched'),
    vus('vus-en-cours', 'in-progress'),
    vus('vus-tous', ''),
    {
        nom: 'liste-lettre',
        ligne: 38,
        sur: T('catalog-list-search'),
        par: 'ecrire',
        valeur: 's',
        change: LISTE,
    },
    {
        nom: 'liste-rien-trouve',
        ligne: 38,
        sur: T('catalog-list-search'),
        par: 'ecrire',
        valeur: 'zzqxzzqx',
        vu: T('catalog-empty'),
    },
    {
        nom: 'liste-effacer',
        ligne: 38,
        sur: T('catalog-list-search'),
        par: 'ecrire',
        valeur: '',
        // Des cartes de nouveau là, vues ou non : la page revient en haut, et la grille y commence sous le bord d'une petite fenêtre
        compte: CARTE,
    },
    {
        nom: 'vue-en-liste',
        ligne: 39,
        sur: T('catalog-view-list'),
        bascule: 'aria-pressed',
    },
    {
        nom: 'vue-en-grille',
        ligne: 39,
        sur: T('catalog-view-grid'),
        bascule: 'aria-pressed',
    },
    {
        nom: 'taille-des-affiches',
        ligne: 39,
        sur: `${T('catalog-size-toggle')} button[aria-pressed="false"]`,
        bascule: 'aria-pressed',
    },
    {
        nom: 'doublons-1',
        ligne: 39,
        sur: T('catalog-merge-duplicates'),
        bascule: 'aria-pressed',
        facultatif: true,
    },
    {
        nom: 'doublons-2',
        ligne: 39,
        sur: T('catalog-merge-duplicates'),
        bascule: 'aria-pressed',
        facultatif: true,
    },
];
const dans = (ecran, gestes) =>
    gestes.map(({ nom, ...g }) => ({ ...g, geste: `${ecran}-${nom}` }));
const FILTRE = `${RESULTATS.split(' ')[0]} .type-filters mat-checkbox input`;
const LIGNE_CATEGORIE = '.category-management .category-item';
/** La molette ailleurs que dans une grille d'affiches : une distance, sans compter de cartes. */
const roue = (ecran, ligne, sur, glisse) =>
    dans(
        ecran,
        [1, -1].map((sens) => ({
            nom: sens > 0 ? 'molette-descente' : 'molette-remontee',
            ligne,
            sur,
            par: 'molette',
            sens,
            px: 5000,
            glisse,
        }))
    );
const TOUT = [
    { va: onglet('movies'), jusqua: CARTE },
    ...dans('films', [
        ...DES_DEUX.slice(0, 2),
        ...FILMS_SEULS,
        ...DES_DEUX.slice(2),
    ]),
    { va: onglet('series'), jusqua: CARTE },
    ...dans(
        'series',
        DES_DEUX.map((e) =>
            e.nom === 'fiche-ouvrir' ? { ...e, connues: 4 } : e
        )
    ),
    // Nouveautés, ses deux grilles dans une seule page qui défile, jusqu'à sa fin (5-MOLETTE-NOUVEAUTES-GRILLE-ENTIERE-F3). « glisse » dès l'aller :
    // sans molette demandée, on n'y va pas
    {
        semer: 'workspace/new-titles',
        jusqua: `${T('new-titles-page')} mat-card`,
        glisse: CARTE,
    },
    ...dans(
        'nouveautes',
        DES_DEUX.filter(({ nom }) =>
            /^molette-(descente|remontee)$/.test(nom)
        ).map((e) => ({ ...e, suit: false }))
    ),
    // L'Accueil, les tuiles du Direct et sa fenêtre des catégories (5-MOLETTE-ACCUEIL-F3, 5-MOLETTE-TUILES-DU-DIRECT-F3, 5-MOLETTE-CATEGORIES-F8) : 5 000 px,
    // ou jusqu'à la fin. Aucune chaîne touchée. La fenêtre en dernier : elle reste ouverte
    { va: T('bar-brand'), jusqua: '.rails-page img', glisse: 'mat-card' },
    ...roue('accueil', 22, '.rails-page', 'mat-card'),
    { va: onglet('live'), jusqua: '.channel-tile-name', glisse: 'mat-card' },
    ...roue('direct-tuiles', 74, GRILLE, 'mat-card'),
    {
        va: `${T('live-manage-categories')}:not([disabled])`,
        jusqua: LIGNE_CATEGORIE,
        glisse: LIGNE_CATEGORIE,
    },
    ...roue('direct-categories', 76, LIGNE_CATEGORIE, LIGNE_CATEGORIE),
    // La Recherche sans rien taper (« Avant même de taper ») : à froid, puis une 2e fois, son code déjà chargé
    { va: onglet('movies'), jusqua: CARTE },
    ...dans('recherche', [
        { nom: 'ouvrir', ligne: 62, sur: CHAMP, par: 'Enter', vu: DEPART },
    ]),
    { va: onglet('movies'), jusqua: CARTE },
    ...dans('recherche', [
        { nom: 'rouvrir', ligne: 62, sur: CHAMP, par: 'Enter', vu: DEPART },
    ]),
    { mot: 'star', jusqua: RESULTAT },
    ...dans('recherche', [
        { nom: 'filtre-oter', ligne: 65, sur: FILTRE, change: RESULTATS },
        { nom: 'filtre-remettre', ligne: 65, sur: FILTRE, change: RESULTATS },
        {
            nom: 'masques',
            ligne: 65,
            sur: 'app-search-layout .header-right mat-checkbox input',
            change: RESULTATS,
            titreMasque: TITRE_TROUVE,
        },
        {
            nom: 'resultat-ouvrir',
            ligne: 65,
            sur: RESULTAT_TITRE,
            survole: true,
            vu: 'app-content-hero .details__title',
        },
        {
            nom: 'resultat-retour',
            ligne: 65,
            sur: 'body',
            par: 'Escape',
            vu: RESULTAT,
        },
        // Une lettre de plus : l'ancienne liste reste jusqu'à la neuve (search-held-answer.ts) ; les 300 ms que l'app attend après une touche comptent
        {
            nom: 'lettre',
            ligne: 63,
            sur: CHAMP,
            par: 'ecrire',
            valeur: 'star w',
            change: RESULTATS,
        },
    ]),
    // « star w » n'est gardée dans les récentes que si elle est restée 2 s : « star » y repasse en tête, la même à relancer à chaque passage
    { mot: 'star', jusqua: RESULTAT },
    { mot: '', jusqua: RECENTE },
    ...dans('recherche', [
        {
            nom: 'recente-relancer',
            ligne: 64,
            sur: `${RECENTE} .recente__terme`,
            vu: RESULTAT,
        },
    ]),
    { mot: '', jusqua: RECENTE },
    ...dans('recherche', [
        {
            nom: 'recente-oter',
            ligne: 64,
            sur: T('recent-search-remove'),
            compte: RECENTE,
        },
        {
            nom: 'recentes-effacer',
            ligne: 64,
            sur: T('recent-searches-clear'),
            parti: RECENTE,
            facultatif: true,
        },
    ]),
    // La vitrine est tout en haut de Films, et la page y reste au retour (catalog-list-place.ts). Ses images, déjà vues : ce que l'app met à les remontrer
    { va: onglet('movies'), jusqua: CARTE, haut: VITRINE, facultatif: true },
    { va: onglet('series'), jusqua: CARTE, facultatif: true },
    ...dans('films', [
        {
            nom: 'vitrine-images',
            ligne: 43,
            sur: onglet('movies'),
            images: IMAGES_VITRINE,
            facultatif: true,
        },
        // Son titre ouvre la fiche, jamais le film (dashboard-hero.component.html, C120 1)
        {
            nom: 'vitrine-ouvrir',
            ligne: 43,
            sur: VITRINE,
            survole: true,
            vu: FICHE,
            facultatif: true,
        },
    ]),
    // Un titre masqué par le menu de sa carte, puis « N titre(s) masqué(s) · réafficher » : la liste le remontre
    { va: onglet('movies'), jusqua: CARTE, masquer: MASQUES, facultatif: true },
    ...dans('films', [
        {
            nom: 'masques-remontrer',
            ligne: 39,
            sur: MASQUES,
            change: LISTE,
            facultatif: true,
        },
    ]),
    // « Non vus » choisi, la liste descendue : une fiche ouverte puis quittée, et « Vu » mis sur un film, qui doit alors quitter la liste
    {
        va: onglet('movies'),
        jusqua: CARTE,
        regler: 'unwatched',
        facultatif: true,
    },
    ...dans('films', [
        {
            nom: 'filtre-fiche-ouvrir',
            ligne: 37,
            sur: `${FILTRE_ALLUME} ${CARTE}`,
            survole: true,
            vu: FICHE,
            retient: CLE,
            facultatif: true,
        },
        {
            nom: 'filtre-fiche-quitter',
            ligne: 37,
            sur: `body:has(${FICHE})`,
            par: 'Escape',
            vu: CARTE,
            retrouve: CLE,
            facultatif: true,
        },
    ]),
    { marquer: MENU_VU, jusqua: `${FILTRE_ALLUME} ${CARTE}`, facultatif: true },
    ...dans('films', [
        {
            nom: 'filtre-vu',
            ligne: 37,
            sur: MENU_VU,
            partie: CLE,
            facultatif: true,
        },
    ]),
];
/** Les gestes voulus, chacun avec tous les « aller » qui le préparent : deux de suite (Films tout en haut, puis Séries) se gardent tous les deux. */
function garder(suite, motif) {
    if (!motif) return suite.filter((e) => !e.glisse);
    const voulu = new RegExp(motif);
    const voulus = [];
    let allers = [];
    let avant;
    for (const e of suite) {
        if (!e.geste) allers = avant?.geste ? [e] : [...allers, e];
        else if (voulu.test(e.geste)) {
            voulus.push(...allers, e);
            allers = [];
        }
        avant = e;
    }
    return voulus;
}
const SUITE = garder(TOUT, process.env.GESTES);
const GESTES = SUITE.filter((e) => e.geste);
const EFFETS = [
    'change',
    'vu',
    'parti',
    'bascule',
    'compte',
    'grandit',
    'glisse',
    'images',
    'partie',
];

/** Le geste et sa mesure, dans la page (rien d'extérieur : la fonction y est envoyée en texte). */
async function gesteDansLaListe({
    geste,
    sur,
    survole,
    connues,
    par,
    valeur,
    change,
    vu,
    parti,
    bascule,
    compte,
    grandit,
    egal,
    retient,
    retrouve,
    images,
    partie,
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
    const tous = (sel) => [...document.querySelectorAll(sel)];
    const voir = (sel) => tous(sel).some(vis);
    // La carte qu'on ouvre puis qu'on retrouve : une qu'on voit entière. La 1re qui touche la fenêtre peut être cachée sous la barre du haut
    // (« By Any Means », 17:58) : personne ne la touche là, et l'app la montre entière au retour, exprès (400 px d'« écart », aucun défaut).
    const touche = (e, ys) => {
        const r = e.getBoundingClientRect();
        return ys(r).every((y) =>
            e.contains(document.elementFromPoint(r.left + r.width / 2, y))
        );
    };
    const entiere =
        retient &&
        tous(sur).find(
            (e) => place(e) && touche(e, (r) => [r.top + 4, r.bottom - 4])
        );
    const element = retient
        ? (entiere ??
          tous(sur).find(
              (e) => place(e) && touche(e, (r) => [(r.top + r.bottom) / 2])
          ))
        : tous(sur).find(place);
    const rate = (erreur, plus) =>
        Promise.resolve({ ecran: geste, erreur, ...plus });
    if (!element) return rate(`rien à toucher : ${sur}`, { absent: true });
    if (element.disabled) return rate(`inerte : ${sur}`);
    const souris = (type, bubbles, button, carte = element) =>
        carte.dispatchEvent(
            new PointerEvent(type, {
                bubbles,
                cancelable: bubbles,
                button,
                isPrimary: true,
                pointerType: 'mouse',
            })
        );
    const attendre = (ms) => new Promise((r) => setTimeout(r, ms));
    if (connues) {
        const autres = tous(sur)
            .filter((e) => e !== element && place(e))
            .slice(0, connues);
        if (autres.length < 3)
            return rate(
                `${autres.length} autre(s) carte(s) à survoler, il en faut trois : la fiche attendrait 150 ms pour rien`
            );
        for (const carte of autres) {
            souris('pointerover', true, -1, carte);
            souris('pointerenter', false, -1, carte);
            await attendre(900);
            souris('pointerout', true, -1, carte);
            souris('pointerleave', false, -1, carte);
        }
        // La dernière demandée : le fournisseur, puis TMDB
        await attendre(1500);
    }
    if (survole) {
        souris('pointerover', true, -1);
        souris('pointerenter', false, -1);
        await attendre(300);
        souris('pointerdown', true, 0);
        await attendre(80);
        if (!place(element)) return rate(`parti pendant le survol : ${sur}`);
    }
    if (par === 'choisir') {
        if (![...element.options].some((o) => o.value === valeur))
            return rate(`pas de choix « ${valeur} » dans ${sur}`, {
                absent: true,
            });
        if (element.value === valeur)
            return Promise.resolve({ ecran: geste, pareil: true });
    }
    // La vitrine est dans la grille et tourne toute seule : son texte n'est pas la liste (« Tout », 3 212 ms le 25 déc. : son tour, rien d'autre)
    const vitrine = (e) =>
        e.querySelector('[data-test-id="catalog-showcase-lead"]')
            ?.textContent ?? '';
    const texte = (sel) =>
        tous(sel)
            .map((e) =>
                e.textContent
                    .replace(vitrine(e), '')
                    .replace(/\s+/g, ' ')
                    .trim()
            )
            .join('|');
    const avantTexte = change && texte(change);
    const avantAttribut = bascule && element.getAttribute(bascule);
    const avantNombre = compte && tous(compte).length;
    let boite = grandit ? element : null;
    while (
        boite &&
        !(
            boite.scrollHeight > boite.clientHeight + 4 &&
            /auto|scroll/.test(getComputedStyle(boite).overflowY)
        )
    )
        boite = boite.parentElement;
    if (grandit && !boite) return rate('rien ne défile autour de la grille');
    const avantHauteur = boite?.scrollHeight;
    // L'écran quitté a la même vitrine, encore là à la 1re image, et elle tourne : une image ne compte que si elle n'était pas dans la page avant le geste
    // Un dessin gardé compte par son cadre, neuf à chaque visite (le canvas, lui, passe d'une page à l'autre)
    const avantImages =
        images &&
        new Map(
            [
                ...document.images,
                ...tous('canvas').map((c) => c.parentElement),
            ].map((i) => [i, i.src])
        );
    const neuves = (sel) =>
        tous(sel).filter(
            (i) =>
                !(avantImages.has(i) && avantImages.get(i) === i.src) && vis(i)
        );
    const arrivee = (i) =>
        i.tagName === 'IMG'
            ? i.complete && i.naturalWidth > 0
            : i.querySelector('canvas').width > 0;
    const carte = (nom, cle) =>
        tous(`[${nom}]`).find((e) => e.getAttribute(nom) === cle);
    const retenue = window.__quittee;
    if (partie && !retenue) return rate('la carte marquée n’a pas été retenue');
    const fait = () => {
        if (change) {
            const t = texte(change);
            return t !== avantTexte && t.replace(/\|/g, '') !== '';
        }
        if (vu) return voir(vu);
        if (parti) return !voir(parti);
        if (bascule) return element.getAttribute(bascule) !== avantAttribut;
        if (grandit) return boite.scrollHeight > avantHauteur && voir(grandit);
        if (images)
            return images.every((sel) => {
                const n = neuves(sel);
                return n.length > 0 && n.every(arrivee);
            });
        if (partie) return !vis(carte(partie, retenue.cle));
        return tous(compte).length !== avantNombre;
    };
    if (fait()) return rate('l’effet attendu est déjà là avant le geste');
    // La carte qu'on quitte : son nom et sa hauteur, gardés dans la page pour le geste d'après
    if (retient) {
        const c = element.closest(`[${retient}]`);
        window.__quittee = c && {
            cle: c.getAttribute(retient),
            haut: c.getBoundingClientRect().top,
            coupee: !entiere,
        };
    }
    const quittee = retrouve ? window.__quittee : null;
    if (retrouve && !quittee)
        return rate('la carte quittée n’a pas été retenue');
    return new Promise((fin) => {
        const r = {
            ecran: geste,
            contenu: null,
            apresImage: null,
            complet: null,
            changements: 0,
        };
        const attente = egal ? 2000 : 8000;
        let dernier = 0;
        const bouges = [];
        const vus = [];
        /**
         * Ce qui a bougé en dernier à l'œil, nommé une fois le geste fini (rien de plus pendant), comme dans measure-gestes.cjs. Une image dit aussi
         * qui la sert, quand elle est demandée et reçue : une fiche finie tard, c'est l'app, ou internet (5-LISTES-FICHE-DERNIERE-IMAGE-F3).
         * Jamais son adresse : celle d'un fournisseur peut porter le compte.
         */
        const derniers = () => {
            const nom = (n) =>
                n.nodeType === 1
                    ? [n.localName, ...n.classList].join('.')
                    : n.nodeName;
            const venue = (i) => {
                const adresse = i.currentSrc || i.src;
                if (!adresse) return '';
                const { protocol, hostname, href } = new URL(
                    adresse,
                    location.href
                );
                const serveur = !protocol.startsWith('http')
                    ? protocol
                    : /(^|\.)tmdb\.org$/.test(hostname)
                      ? 'tmdb'
                      : 'autre serveur';
                // Moins de 0 : demandée avant le geste. Aucune : jamais demandée, l'image était en mémoire.
                const [p] = performance.getEntriesByName(href).slice(-1);
                return p
                    ? ` [${serveur}, demandée à ${Math.round(p.startTime - t0)}, reçue à ${Math.round(p.responseEnd - t0)}]`
                    : ` [${serveur}, en mémoire]`;
            };
            const lignes = new Map();
            for (const [quand, signe, noeuds, ou] of vus) {
                const ligne =
                    [
                        `${Math.round(quand)} ms :`,
                        signe,
                        ...[...noeuds].map(nom),
                        'dans',
                        nom(ou),
                    ]
                        .join(' ')
                        .slice(0, 200) +
                    (signe === 'image' ? venue(noeuds[0]) : '');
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
                const cale = [...m.removedNodes].some((n) =>
                    n.classList?.contains('grid-list__spacer')
                );
                if (cale) r.cale = Math.round(ms());
                else if (m.removedNodes.length && !m.addedNodes.length)
                    noter(m.target, '−', m.removedNodes, m.target);
            }
        });
        const image = ({ target: i }) =>
            i?.tagName === 'IMG' &&
            noter(i, 'image', [i], i.parentElement ?? i);
        if (retrouve) r.place = null;
        const tour = () => {
            const t = ms();
            for (const [e, quand, quoi] of bouges.splice(0))
                if (vis(e)) {
                    // Son arrivée, plus la mise en page qu'il demande, faite ici.
                    dernier = quand + ms() - t;
                    r.changements++;
                    vus.push([quand, ...quoi]);
                }
            if (retrouve) {
                const c = carte(retrouve, quittee.cle);
                r.ecart =
                    c && place(c)
                        ? Math.round(
                              (c.getBoundingClientRect().top - quittee.haut) *
                                  10
                          ) / 10
                        : null;
                if (r.ecart === null || Math.abs(r.ecart) > 2) r.place = null;
                else r.place ??= Math.round(t);
            }
            if (r.contenu === null && fait()) {
                r.contenu = Math.round(t);
                suivre();
                const canal = new MessageChannel();
                canal.port1.onmessage = () => (r.apresImage = Math.round(ms()));
                canal.port2.postMessage(0);
            }
            const calme =
                r.contenu !== null && t - Math.max(dernier, r.contenu) > 1000;
            if (
                (calme && r.apresImage !== null) ||
                t > (r.contenu === null ? attente : 8000 + r.contenu)
            ) {
                guet.disconnect();
                document.removeEventListener('load', image, true);
                if (calme) r.complet = Math.round(Math.max(dernier, r.contenu));
                r.derniers = derniers();
                // Aucune carte entière à l'écran : l'app remontre la carte coupée, son « écart » ne juge rien
                if (quittee?.coupee) r.coupee = true;
                if (images) r.images = images.map((sel) => neuves(sel).length);
                r.cartes = tous('mat-card').length;
                r.fenetre = document.querySelector('.grid-list--windowed')
                    ? 'tele'
                    : document.querySelector('.grid-list--near-rows')
                      ? 'pc'
                      : 'off';
                if (r.contenu === null && egal) r.pareil = true;
                else if (r.contenu === null) {
                    r.erreur = 'l’effet attendu n’est jamais venu (8 s)';
                    // Aucune vitrine, ou un titre sans image : rien à mesurer. Une image qui se voit et n’arrive pas : une vraie erreur
                    if (images && !images.every((sel) => neuves(sel).length))
                        r.absent = true;
                    const f = document.activeElement;
                    r.focus = f
                        ? [f.tagName.toLowerCase(), ...f.classList]
                              .join('.')
                              .slice(0, 120)
                        : 'aucun';
                }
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
                    'aria-current',
                ],
            });
        document.addEventListener('load', image, true);
        // Le bouton de la souris qui s'enfonce donne le focus à ce qu'il touche, ou l'ôte ; click() seul ne le fait pas. Sans lui la fiche ne
        // prend pas le focus : Échap n'y fait rien (17:07), et la carte quittée n'est pas retrouvée au retour (catalog-return-focus.ts).
        if (par === undefined) {
            const prend = element.closest(
                'a[href], button, input, select, textarea, [tabindex]'
            );
            if (prend) prend.focus({ preventScroll: true });
            else document.activeElement?.blur?.();
        }
        // Chrome n'en garde que 250 : après vingt gestes, une image n'y était plus (« derniers »)
        performance.setResourceTimingBufferSize(5000);
        t0 = performance.now();
        if (par === 'choisir' || par === 'ecrire') {
            element.value = valeur;
            element.dispatchEvent(
                new Event(par === 'choisir' ? 'change' : 'input', {
                    bubbles: true,
                })
            );
        } else if (par === 'Enter') {
            element.focus();
            element.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'Enter',
                    code: 'Enter',
                    keyCode: 13,
                    bubbles: true,
                    cancelable: true,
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
        } else if (par === 'defiler') {
            boite.scrollTop = boite.scrollHeight;
        } else {
            if (survole) souris('pointerup', true, 0);
            element.click();
            if (survole) {
                souris('pointerout', true, -1);
                souris('pointerleave', false, -1);
            }
        }
        requestAnimationFrame(tour);
    });
}

/**
 * Avant de défiler : le guet des images part, et 30 images au repos disent le rythme normal. Rend où poser la souris, et de combien aller.
 * Dans la page, comme le geste au-dessus.
 */
function suivreImages({ geste, sur, glisse, sens, cartes, px, par, suit }) {
    const element = [...document.querySelectorAll(sur)].find(
        (e) => e.getBoundingClientRect().height > 0
    );
    let boite = element;
    while (
        boite &&
        !(
            boite.scrollHeight > boite.clientHeight + 4 &&
            /auto|scroll/.test(getComputedStyle(boite).overflowY)
        )
    )
        boite = boite.parentElement;
    if (!boite)
        return Promise.resolve({
            ecran: geste,
            erreur: 'rien ne défile autour de la grille',
        });
    const b = boite.getBoundingClientRect();
    const hauts = [...document.querySelectorAll(glisse)].map(
        (e) => e.getBoundingClientRect().top
    );
    const colonnes = hauts.filter((h) => Math.abs(h - hauts[0]) < 8).length;
    const rangee = hauts[colonnes] - hauts[0];
    if (!px && !(rangee > 0))
        return Promise.resolve({
            ecran: geste,
            erreur: 'moins de deux rangées de cartes',
        });
    const reste = boite.scrollHeight - boite.clientHeight;
    const s = {
        boite,
        images: [],
        repos: 0,
        vides: 0,
        videPx: 0,
        creees: 0,
        longues: [],
        fini: false,
        depart: boite.scrollTop,
    };
    window.__suivi = s;
    s.guet = new MutationObserver((liste) => {
        for (const m of liste)
            for (const n of m.addedNodes)
                if (n.nodeType === 1 && n.matches(glisse)) s.creees++;
    });
    s.guet.observe(element, { subtree: true, childList: true });
    // Le travail d'une image longue (plus de 50 ms), dit par Chromium lui-même
    if (
        window.PerformanceObserver?.supportedEntryTypes?.includes(
            'long-animation-frame'
        )
    ) {
        s.travail = new PerformanceObserver((l) =>
            s.longues.push(...l.getEntries().map((e) => Math.round(e.duration)))
        );
        s.travail.observe({ type: 'long-animation-frame' });
    }
    // Une image peinte où une cale se voit : un trou dans la liste. Lu APRÈS l'image, jamais pendant
    const canal = new MessageChannel();
    canal.port1.onmessage = () => {
        if (s.fini) return;
        const vu = boite.getBoundingClientRect();
        let trou = 0;
        for (const c of boite.querySelectorAll('.grid-list__spacer')) {
            const r = c.getBoundingClientRect();
            trou = Math.max(
                trou,
                Math.min(r.bottom, vu.bottom) - Math.max(r.top, vu.top)
            );
        }
        if (trou > 1) {
            s.vides++;
            s.videPx = Math.max(s.videPx, Math.round(trou));
        }
    };
    return new Promise((pret) => {
        const tour = (t) => {
            s.images.push(t);
            canal.port2.postMessage(0);
            if (s.images.length === 31) {
                s.repos = 31;
                const y = boite.scrollTop;
                const poignee = Math.max(
                    20,
                    (boite.clientHeight * boite.clientHeight) /
                        boite.scrollHeight
                );
                const aLa = (haut) =>
                    b.top +
                    poignee / 2 +
                    (haut / reste) * (boite.clientHeight - poignee);
                const voulu =
                    par === 'barre'
                        ? y / 2
                        : Math.min(
                              px ?? (cartes / colonnes) * rangee,
                              // « suit » : la liste s'allonge en route, sa fin d'à présent ne borne rien
                              sens < 0 ? y : suit ? Infinity : reste - y
                          );
                s.voulu = Math.round(voulu);
                pret({
                    ecran: geste,
                    x: b.left + boite.clientLeft + boite.clientWidth / 2,
                    y: b.top + boite.clientHeight / 2,
                    crans: Math.floor(voulu / 100),
                    barre: {
                        largeur: boite.offsetWidth - boite.clientWidth,
                        x:
                            b.right -
                            (boite.offsetWidth - boite.clientWidth) / 2,
                        de: aLa(y),
                        a: aLa(y / 2),
                    },
                });
            }
            if (!s.fini) requestAnimationFrame(tour);
            else canal.port1.close();
        };
        requestAnimationFrame(tour);
    });
}

/** La fin du défilement : 400 ms sans bouger, puis ce qui s'est vu pendant. */
function direImages({ geste, par }) {
    const s = window.__suivi;
    return new Promise((fin) => {
        let y = s.boite.scrollTop;
        let calme = performance.now();
        const debut = calme;
        const guetter = () => {
            const t = performance.now();
            if (s.boite.scrollTop !== y) {
                y = s.boite.scrollTop;
                calme = t;
            }
            if (t - calme < 400 && t - debut < 8000)
                return requestAnimationFrame(guetter);
            s.fini = true;
            s.guet.disconnect();
            s.travail?.disconnect();
            const ecarts = (images) =>
                images.slice(1).map((im, i) => im - images[i]);
            const repos = ecarts(s.images.slice(0, s.repos)).sort(
                (a, b) => a - b
            );
            const normale = repos[Math.floor(repos.length / 2)];
            const pendant = ecarts(s.images.slice(s.repos - 1));
            const arrondi = (x) => Math.round(x * 10) / 10;
            const parcouru = Math.abs(y - s.depart);
            const perdu = pendant.reduce(
                (somme, e) => somme + Math.max(0, e - normale),
                0
            );
            const r = {
                ecran: geste,
                contenu: null,
                parcouru: Math.round(parcouru),
                voulu: s.voulu,
                images: pendant.length,
                normale: arrondi(normale),
                plusLongue: arrondi(Math.max(...pendant)),
                lentes: pendant.filter((e) => e > 1.5 * normale).length,
                perdu: Math.round(perdu),
                // Le même pour 1 000 px : deux passages qui n'ont pas défilé d'autant se comparent
                perdu1000: parcouru
                    ? Math.round((perdu * 1000) / parcouru)
                    : null,
                travail: s.longues,
                vides: s.vides,
                videPx: s.videPx,
                creees: s.creees,
                cartes: document.querySelectorAll('mat-card').length,
                fenetre: document.querySelector('.grid-list--windowed')
                    ? 'tele'
                    : document.querySelector('.grid-list--near-rows')
                      ? 'pc'
                      : 'off',
            };
            if (r.parcouru < s.voulu * 0.7)
                r.erreur =
                    par === 'barre'
                        ? 'la barre n’a pas été prise, ou pas assez tirée'
                        : 'la molette n’a pas fait défiler autant que demandé';
            delete window.__suivi;
            fin(r);
        };
        requestAnimationFrame(guetter);
    });
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** La molette ou la barre, par de vrais événements de souris, pendant que la page compte ses images. */
async function glisser(page, e) {
    let avant = null;
    const enleve = e.par === 'barre' ? null : await compteurs.ramasser(page);
    const ou = await page.evaluate(suivreImages, e);
    if (ou.erreur) return ou;
    if (e.par === 'barre') {
        if (!(ou.barre.largeur > 0))
            return {
                ecran: e.geste,
                erreur: 'aucune barre de défilement à prendre',
            };
        await page.mouse.move(ou.barre.x, ou.barre.de);
        await page.mouse.down();
        await page.mouse.move(ou.barre.x, ou.barre.a);
        await page.mouse.up();
    } else {
        await page.mouse.move(ou.x, ou.y);
        avant = await compteurs.compter(page);
        // Un cran toutes les 25 ms ou un peu plus, sans attendre la page : une page lente ne ralentit pas le doigt
        const envois = [];
        for (let i = 0; i < ou.crans; i++) {
            envois.push(page.mouse.wheel(0, e.sens * 100));
            await pause(25);
        }
        await Promise.all(envois);
    }
    const r = await page.evaluate(direImages, e);
    if (avant)
        Object.assign(r, compteurs.pourMille(avant, await compteurs.compter(page), r), { calme: enleve });
    await page.mouse.move(1, 1);
    return r;
}

/** Tout ce qui défile autour de la grille, remis en haut. Dans la page. */
function remonter(sur) {
    for (let e = document.querySelector(sur); e; e = e.parentElement)
        if (e.scrollTop > 0) e.scrollTop = 0;
}

/** Un choix fait dans un select, comme à la souris. Dans la page. */
function choisir([sur, valeur]) {
    const e = document.querySelector(sur);
    if (![...(e?.options ?? [])].some((o) => o.value === valeur))
        throw new Error(`pas de choix « ${valeur} » dans ${sur}`);
    e.value = valeur;
    e.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Ce qui défile autour de la grille, descendu de px. Dans la page. */
function descendre([sur, px]) {
    for (let e = document.querySelector(sur); e; e = e.parentElement)
        if (
            e.scrollHeight > e.clientHeight + 4 &&
            /auto|scroll/.test(getComputedStyle(e).overflowY)
        )
            return void (e.scrollTop += px);
}

/**
 * Ce qu'un geste va toucher, sous le bord de la fenêtre (la vitrine en prend les deux tiers) : la page descend jusqu'à lui. Rend si elle l'a fait. Dans la page.
 * La colonne des catégories n'est pas dans la boîte qui défile, elle la suit par une animation (workspace-shell.component.scss) : scrollIntoView
 * n'y déplaçait rien (25 déc. 2026, 08:17). Sa propre boîte défile d'abord (une longue colonne), puis celle de la grille, du strict nécessaire :
 * passé l'en-tête, l'app remettrait la liste neuve en place dans le temps mesuré (catalog-new-list-scroll.ts).
 */
async function amener([sur, grille]) {
    const la = (e) => e.getBoundingClientRect();
    const posees = [...document.querySelectorAll(sur)].filter(
        (e) => la(e).width > 0 && la(e).height > 0
    );
    if (!posees.length || posees.some((e) => la(e).top < innerHeight))
        return false;
    // Pas de grille (la Recherche) : ce qui défile autour de ce qu'on vise. Aux affiches de taille normale, « star » n'y montre que des chaînes, et
    // « ouvrir un résultat » n'avait rien à toucher (28 déc. 2026, 07:37) ; la série entière passait, les affiches rapetissées par un geste d'avant
    let boite = document.querySelector(grille) ?? posees[0];
    while (
        boite &&
        !(
            boite.scrollHeight > boite.clientHeight + 4 &&
            /auto|scroll/.test(getComputedStyle(boite).overflowY)
        )
    )
        boite = boite.parentElement;
    if (!boite) return false;
    const [vise] = posees;
    const avant = boite.scrollTop;
    vise.scrollIntoView({ block: 'nearest' });
    boite.scrollTop += Math.max(0, la(vise).bottom - innerHeight);
    // La colonne suit la page à l'image d'après
    await new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(r))
    );
    if (la(vise).bottom <= innerHeight + 1) return true;
    boite.scrollTop = avant;
    return false;
}

/** Le menu d'une carte qu'on voit, au clic droit, et sa clé retenue pour le geste d'après. Dans la page. */
function ouvrirMenu([sur, cle]) {
    for (const c of document.querySelectorAll(sur)) {
        const r = c.getBoundingClientRect();
        const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
        const dessus =
            r.width > 0 && r.height > 0
                ? document.elementFromPoint(x, y)
                : null;
        const porte = c.closest(`[${cle}]`);
        if (!dessus || !c.contains(dessus) || !porte) continue;
        window.__quittee = { cle: porte.getAttribute(cle), haut: r.top };
        dessus.dispatchEvent(
            new MouseEvent('contextmenu', {
                bubbles: true,
                cancelable: true,
                button: 2,
                clientX: x,
                clientY: y,
            })
        );
        return;
    }
    window.__quittee = null;
    throw new Error('aucune carte à toucher');
}

/** Le 1er de ces titres, masqué comme par le menu de sa carte (xtream-hidden-titles.service.ts, qui relit sa liste à cet évènement) ; rend la liste d'avant. */
function masquerTitre(sel) {
    const nom = document.querySelector(sel)?.getAttribute('aria-label');
    if (!nom) throw new Error('aucun titre trouvé à masquer');
    const avant = localStorage.getItem('aurora-hidden-titles');
    localStorage.setItem(
        'aurora-hidden-titles',
        JSON.stringify([
            ...JSON.parse(avant ?? '[]'),
            { type: 'vod', name: nom },
            { type: 'series', name: nom },
        ])
    );
    dispatchEvent(new Event('aurora-lists-taken'));
    return { avant };
}

/** La liste d'avant, rendue telle quelle : les gestes d'après voient les mêmes titres. */
function rendreMasques({ avant }) {
    if (avant === null) localStorage.removeItem('aurora-hidden-titles');
    else localStorage.setItem('aurora-hidden-titles', avant);
    dispatchEvent(new Event('aurora-lists-taken'));
}

/** Y aller, hors du temps mesuré ; un onglet passé sous « ⋯ » : l'ouvrir d'abord. */
async function aller(
    page,
    { va, mot, jusqua, haut, masquer, regler, marquer, semer },
    profil
) {
    if (semer) {
        await page.evaluate(
            ([liste, adresse]) => {
                localStorage.setItem(
                    'xtream-new-titles-list',
                    JSON.stringify(liste)
                );
                dispatchEvent(new Event('xtream-new-titles-list'));
                history.pushState(
                    null,
                    '',
                    location.href.replace(/workspace\/.*$/, adresse)
                );
                dispatchEvent(new PopStateEvent('popstate', { state: null }));
            },
            [require('./measure-gestes.cjs').listeNouveautes(profil), semer]
        );
    } else if (mot !== undefined) {
        const champ = page.locator(CHAMP);
        await champ.focus();
        await champ.fill(mot);
        if (mot) await champ.press('Enter');
    } else if (va) {
        const cible = page.locator(va);
        let l = null;
        for (let i = 0; i < 40 && !l; i++) {
            for (const x of await cible.all())
                if (!l && (await x.isVisible().catch(() => false))) l = x;
            if (l) break;
            if (
                i === 10 &&
                (await page
                    .locator(T('rail-more'))
                    .isVisible()
                    .catch(() => false))
            )
                await page.locator(T('rail-more')).click();
            await pause(100);
        }
        if (!l) throw new Error(`rien à toucher : ${va}`);
        await l.evaluate((e) => e.click());
    }
    await page
        .locator(jusqua)
        .first()
        .waitFor({ state: 'visible', timeout: 20000 });
    if (haut) {
        // La liste est revenue à la place où elle était, loin en bas
        await page.evaluate(remonter, GRILLE);
        await page
            .locator(haut)
            .first()
            .waitFor({ state: 'visible', timeout: 5000 });
    }
    if (regler) {
        await page.evaluate(choisir, [T('catalog-watch-select'), regler]);
        await page
            .locator(`${FILTRE_ALLUME} ${CARTE}`)
            .first()
            .waitFor({ state: 'visible', timeout: 5000 });
        // La liste neuve se place d’abord sous les filtres (catalog-new-list-scroll.ts)
        await pause(700);
        await page.evaluate(descendre, [GRILLE, 1500]);
    }
    // Une recherche n'entre dans les récentes qu'après 2 s sans changement (recent-searches.service.ts)
    await pause(mot ? 3000 : 1500);
    if (marquer) {
        await page.evaluate(ouvrirMenu, [CARTE, CLE]);
        await page
            .locator(marquer)
            .waitFor({ state: 'visible', timeout: 5000 });
        await pause(500);
    }
    if (masquer) {
        await page
            .locator(jusqua)
            .first()
            .click({ button: 'right', timeout: 5000 });
        await page.locator(T('catalog-card-hide')).click({ timeout: 5000 });
        await page
            .locator(masquer)
            .waitFor({ state: 'visible', timeout: 5000 });
        // Son message reste 6 s : parti avant la mesure, sinon « complet » compterait son départ
        await page.mouse.move(1, 1);
        await page
            .locator('mat-snack-bar-container')
            .first()
            .waitFor({ state: 'hidden', timeout: 12000 });
        await page.locator(masquer).scrollIntoViewIfNeeded({ timeout: 5000 });
        await pause(500);
    }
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
    // La grille demande à sa création si c'est la coque de la télé : la réponse seule change, aucune classe posée, donc aucun style de la télé.
    const facon = { 1: 'tele', pc: 'pc', 0: 'off' }[process.env.FENETRE];
    // L'interrupteur de l'app, lu quand la grille se crée : Films n'est pas encore ouvert
    if (facon)
        await page.evaluate(
            (f) =>
                f === 'off'
                    ? localStorage.setItem('grid-list:windowing', 'off')
                    : localStorage.removeItem('grid-list:windowing'),
            facon
        );
    if (facon === 'tele')
        await page.evaluate(() => {
            const marques = document.documentElement.classList;
            const vrai = marques.contains.bind(marques);
            marques.contains = (c) => c === 'tv-shell' || vrai(c);
        });
    const resultat = {
        port,
        fenetre: facon,
        debut: new Date().toISOString(),
        vue: await page.evaluate(() => ({
            largeur: innerWidth,
            hauteur: innerHeight,
            dpr: devicePixelRatio,
        })),
        etapes: [],
    };
    // Un seul tour : 40 gestes, environ 110 s ; un 2e tour doublerait le passage sans rien dire de plus (la liste est déjà en mémoire).
    for (const tour of [1])
        for (const e of SUITE) {
            if (!e.geste) {
                const rate = await aller(page, e, profil).then(
                    () => null,
                    (x) => String(x.message).split('\n')[0].slice(0, 200)
                );
                if (rate) {
                    const ou = `aller ${(e.va ?? e.semer ?? (e.mot === undefined ? 'au menu d’une carte' : `« ${e.mot} »`)).slice(0, 50)}`;
                    console.log(`tour ${tour}, ${ou} : ${rate}`);
                    resultat.etapes.push(
                        e.facultatif
                            ? { ecran: ou, tour, passe: rate }
                            : { ecran: ou, tour, erreur: rate }
                    );
                }
                continue;
            }
            // Tous les groupes repliés (réglage gardé dans le profil) : aucune catégorie à toucher ; le premier se déplie, hors du temps mesuré
            if (
                e.deplie &&
                !(await page
                    .locator(e.sur)
                    .first()
                    .isVisible()
                    .catch(() => false))
            ) {
                await page
                    .locator('.category-group__head[aria-expanded="false"]')
                    .first()
                    .evaluate((b) => b.click(), null, { timeout: 5000 })
                    .catch(() => undefined);
                await pause(500);
            }
            // Sans titre à masquer, le geste le dit lui-même : rien ne change, une erreur
            const masques =
                e.titreMasque &&
                (await page
                    .evaluate(masquerTitre, e.titreMasque)
                    .catch(() => null));
            if (masques) await pause(700);
            // Sous le bord de la fenêtre : la page descend jusqu'à ce que le geste touche, hors du temps mesuré
            const amene =
                !e.glisse &&
                (await page
                    .evaluate(amener, [e.sur, GRILLE])
                    .catch(() => false));
            if (amene) await pause(700);
            const r = await (
                e.glisse ? glisser(page, e) : page.evaluate(gesteDansLaListe, e)
            ).catch((x) => ({
                ecran: e.geste,
                erreur: String(x.message).split('\n')[0].slice(0, 200),
            }));
            if (r.absent && e.facultatif) {
                delete r.erreur;
                r.passe = 'absent de ce compte ou à cette taille de fenêtre';
            }
            Object.assign(r, { tour, ligne: e.ligne });
            if (amene) r.amene = true;
            resultat.etapes.push(r);
            console.log(JSON.stringify(r));
            if (tour === 1)
                await page
                    .screenshot({
                        path: sortie.replace(/\.json$/, `-${e.geste}.png`),
                    })
                    .catch(() => undefined);
            if (masques) await page.evaluate(rendreMasques, masques);
            await pause(500);
        }
    // La façon demandée est-elle bien celle qui a servi ? (toute grille de Films et de Séries)
    for (const e of resultat.etapes)
        if (
            facon &&
            /^(films|series)-/.test(e.ecran) &&
            e.cartes > 0 &&
            e.fenetre !== undefined &&
            e.fenetre !== facon
        )
            e.erreur = `la fenêtre de rangées : ${e.fenetre}, demandée : ${resultat.fenetre}`;
    resultat.fin = new Date().toISOString();
    fs.writeFileSync(sortie, JSON.stringify(resultat, null, 1));
    return fermer(resultat.etapes.some((e) => e.erreur) ? 1 : 0);
}

module.exports = {
    TOUT,
    SUITE,
    GESTES,
    EFFETS,
    garder,
    gesteDansLaListe,
    remonter,
    choisir,
    descendre,
    amener,
    ouvrirMenu,
    masquerTitre,
    rendreMasques,
    suivreImages,
    direImages,
    glisser,
};

if (require.main === module) {
    const [port, sortie, option] = process.argv.slice(2);
    if (port === '--liste') {
        for (const g of GESTES)
            console.log(`${String(g.ligne).padStart(3)}  ${g.geste}`);
    } else if (!port || !sortie) {
        console.error(
            'usage : node measure-listes.cjs <port> <sortie.json> [--sans-animations]'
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
                `REFUS : ${profil} absent, ou branché à la sauvegarde en ligne : un réglage de la mesure partirait dans la sienne`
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
