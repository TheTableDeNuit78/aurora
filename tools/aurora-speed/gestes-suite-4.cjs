// La 1, 23 déc. 2026, 12:38 — la 4e série de gestes de 5-GESTES-F1 et 5-AUTRES-ECRANS-F1 : ce qu'aucune autre sonde ne mesure. Même sonde, mêmes
// règles (measure-gestes.cjs).      GESTES_SUITE=4-f1 bash depart-gestes.sh 1 "" essai-suite-4     (la 2 seule)
// MESURÉ AILLEURS : 8, 59, 81 et 133 par la 4e série de la 6 (fenetre-6-travail/gestes-suite-4, « f6-gestes-4 ») ; 118, 120 et 129 (ouvrir
// l'Historique, les Favoris, Comptes) par la sonde des écrans de la 2.
// RESTE SANS CHIFFRE, et pourquoi (`node lignes-sans-sonde.cjs`) :
//   7, 12, 13        au téléphone seulement : à mesurer dans le navigateur
//   123              une étoile mise AILLEURS pendant que Favoris est ouvert : un 2e écran, que cette sonde n'a pas
//   151              ces cartes ne se montrent que reliées à un serveur
'use strict';
const T = (id) => `[data-test-id="${id}"]`;
const onglet = (cle) => `${T(`bar-tab-${cle}`)}, ${T(`rail-more-tab-${cle}`)}`;
const MENU = '.mat-mdc-menu-panel';
const ETOILE_D_UN_FILM =
    'app-grid-list mat-card[data-poster-flight] [data-test-id="grid-card-fav"][aria-pressed="true"]';
const film = (favori) =>
    `app-grid-list mat-card[data-poster-flight]:has([data-test-id="grid-card-fav"][aria-pressed="${favori}"])`;

module.exports = [
    { va: T('bar-brand'), jusqua: '.rails-page img' },
    {
        va: onglet('movies'),
        jusqua: 'app-grid-list mat-card:not(.grid-card--tile)',
    },
    // Un pas par image, comme la souris de Chromium ; la grille change de nombre de colonnes en route. Ramenée à sa place : rien ne se garde.
    // La 6 mesure sur la même ligne le délai jusqu'au changement : ici, la plus longue image du trajet, ce qui se sent quand ça accroche.
    {
        geste: 'colonne-elargir',
        ligne: 14,
        sur: 'aside.context-panel .resize-handle',
        tire: 160,
    },
    // 28 (14:20) : revenir de Séries à Films triés par nom, le plafond de 5-FILMS-RETOUR-TRI-GARDE-F1 (avant elle, 107 000 films retriés à chaque
    // retour). Seule une carte de film porte « data-poster-flight » (grid-poster-flight.ts:32). Le tri d'avant est remis après.
    { prepare: 'films-par-nom' },
    {
        va: onglet('series'),
        jusqua: 'app-grid-list mat-card:not(.grid-card--tile)',
    },
    {
        geste: 'films-retour-par-nom',
        ligne: 28,
        sur: onglet('movies'),
        vu: 'app-grid-list mat-card[data-poster-flight]',
        sousLeBord: true,
    },
    // Le même retour, jusqu'à l'étoile d'un favori (la 3, 24 déc. 2026, 5-ETOILES-RETOUR-VIDES-F3) : avant elle, l'affiche arrivait sans étoile, qui
    // s'allumait quand la base avait relu tous les favoris. Elle est mise sur la 1re affiche sans étoile, dans la copie (au 2e tour, la suivante).
    {
        va: 'app-grid-list mat-card[data-poster-flight] [data-test-id="grid-card-fav"][aria-pressed="false"]',
        jusqua: ETOILE_D_UN_FILM,
        defiler: true,
    },
    {
        va: onglet('series'),
        jusqua: 'app-grid-list mat-card:not(.grid-card--tile):not([data-poster-flight])',
    },
    {
        geste: 'films-retour-etoile',
        ligne: 28,
        sur: onglet('movies'),
        vu: ETOILE_D_UN_FILM,
        sousLeBord: true,
    },
    // 56 (la 3, 24 déc. 2026, 5-FICHE-ETOILE-DE-LA-FICHE-D-AVANT-F3) : la fiche d'un favori, jusqu'à son étoile allumée. Avant elle, la fiche gardait
    // l'étoile de la fiche d'avant tant que la base n'avait pas été lue deux fois : un film pas en favori est donc ouvert d'abord.
    {
        va: film(false),
        jusqua: 'app-content-hero .details__title',
        defiler: true,
    },
    { va: T('workspace-header-back'), jusqua: ETOILE_D_UN_FILM },
    {
        geste: 'favori-fiche-etoile',
        ligne: 56,
        sur: film(true),
        defiler: true,
        vu: '[data-testid="vod-favorite-toggle"][aria-pressed="true"]',
    },
    { va: T('workspace-header-back'), jusqua: ETOILE_D_UN_FILM },
    { prepare: 'films-par-date' },
    // 62 (la 3, 24 déc. 2026, 5-RECHERCHE-GROUPE-FAVORIS-DES-LA-1RE-IMAGE-F3) : de Favoris, la loupe et Entrée, jusqu'au groupe « Favoris », en
    // tête. Avant elle, il attendait la base et poussait les résultats. Le film mis en étoile plus haut y est.
    { va: onglet('favorites'), jusqua: '.fav-pill' },
    { va: '.fav-pill[data-pill="movie"]', jusqua: 'app-content-card' },
    { prepare: 'mot-d-un-favori' },
    {
        geste: 'recherche-ouvrir-favoris',
        ligne: 62,
        sur: '#workspace-shell-search-input',
        par: 'Entree',
        vu: T('search-group-favorites'),
    },
    // 69 (la 3, 24 déc. 2026, 5-DIRECT-ETOILES-RETOUR-VIDES-F3) : revenir sur Direct jusqu'à « · 4 dans tes favoris » : avant elle, il arrivait après
    // le reste de la ligne, comme les étoiles de la liste des chaînes. La copie du profil a des chaînes en favori.
    { va: onglet('live'), jusqua: T('live-page-favorites') },
    {
        va: onglet('movies'),
        jusqua: 'app-grid-list mat-card[data-poster-flight]',
    },
    {
        geste: 'direct-retour-compte-favoris',
        ligne: 69,
        sur: onglet('live'),
        vu: T('live-page-favorites'),
    },
    // 28 encore (la 3, 24 déc. 2026, 5-CATEGORIES-LIGNE-AUTRE-LANGUE-TARD-F3) : revenir de l'Accueil à Films, jusqu'à la ligne « ⊘ 122 d'une autre
    // langue ». Avant elle, la base relisait les catégories d'abord, et la ligne poussait la liste vers le bas. Direct a la sienne : de l'Accueil.
    {
        va: onglet('movies'),
        jusqua: `body:has(app-grid-list mat-card[data-poster-flight]) ${T('context-foreign-hidden-chip')}`,
    },
    { va: T('bar-brand'), jusqua: '.rails-page img' },
    {
        geste: 'films-retour-autre-langue',
        ligne: 28,
        sur: onglet('movies'),
        vu: T('context-foreign-hidden-chip'),
    },

    // 63 (la 3, 24 déc. 2026, 5-RECHERCHE-TELE-ET-PERSONNE-TARD-F3) : d'un mot tapé au bouton « À la télé », sous des titres trouvés. La copie n'a
    // aucun guide : une émission de ce nom y est posée. Avant elle, 300 ms sans rien faire après les titres ; la photo de l'acteur attend pareil.
    { prepare: 'emission-a-la-tele' },
    { va: T('bar-brand'), jusqua: '.rails-page img' },
    {
        va: '#workspace-shell-search-input',
        mot: 'zzqqzz',
        jusqua: T('search-wait-ask'),
    },
    {
        geste: 'recherche-a-la-tele',
        ligne: 63,
        sur: '#workspace-shell-search-input',
        par: 'ecrire',
        texte: 'titanic',
        vu: T('search-on-tv'),
        reseau: true,
    },
    // 63 encore (la 3, 24 déc. 2026, 5-RECHERCHE-REVENUE-TELE-ET-PHOTO-TARD-F3) : revenir de la fiche d'un film trouvé, jusqu'au même bouton. Avant
    // elle, le guide du PC était relu d'abord. Un titre avec son année, jamais une chaîne : elle prendrait la place du compte.
    {
        va: 'app-search-layout .content-card__activation:is([aria-label*="(19"], [aria-label*="(20"])',
        jusqua: 'app-content-hero .details__title',
    },
    {
        geste: 'recherche-retour-a-la-tele',
        ligne: 63,
        sur: T('workspace-header-back'),
        vu: T('search-on-tv'),
    },

    { va: onglet('m3u'), jusqua: 'app-source-row' },
    { geste: 'sources-tri-ouvrir', ligne: 129, sur: '.sort-trigger', vu: MENU },
    {
        geste: 'sources-trier',
        ligne: 129,
        sur: `${MENU} [role="menuitemradio"][aria-checked="false"]`,
        change: '.sort-trigger__label',
    },
    {
        geste: 'source-menu-ouvrir',
        ligne: 130,
        sur: '.source-row__more',
        vu: MENU,
    },
    {
        geste: 'source-menu-fermer',
        ligne: 130,
        sur: MENU,
        par: 'Escape',
        parti: MENU,
    },
    // Demandés par la 3 (partage, 15:07), pour 5-COMPTES-CHAQUE-LETTRE-F3 (9dbad62fb8 ; avant elle, 300 ms d'attente à chaque fois) : un mot qui n'existe
    // pas vide la liste, puis elle revient ; une seule source suffit.
    {
        geste: 'sources-chercher',
        ligne: 129,
        sur: T('page-list-search'),
        par: 'ecrire',
        texte: 'zzqqzz',
        compte: 'app-source-row',
        facultatif: true,
    },
    {
        geste: 'sources-chercher-vider',
        ligne: 129,
        sur: T('page-list-search'),
        par: 'ecrire',
        texte: '',
        compte: 'app-source-row',
        facultatif: true,
    },
];
