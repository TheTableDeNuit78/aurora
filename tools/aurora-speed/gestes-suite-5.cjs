// La 1, 24 déc. 2026, 04:18 — la 5e série de gestes de 5-GESTES-F1 et 5-AUTRES-ECRANS-F1 : ceux que l'inventaire nomme et qu'aucune des quatre
// autres ne joue. Même sonde, mêmes règles (measure-gestes.cjs) : l'exe, le bureau caché, la copie du profil remise à chaque passage.
//   GESTES_SUITE=5-f1      (la 2 seule ; `node measure-gestes.cjs --liste` avec cette variable : ses gestes)
// RIEN NE SE LIT : une suggestion des Favoris peut être une chaîne, qui se lancerait chez le fournisseur ; seul un film, reconnu à son nom, est touché.
// Le presse-papiers de Hugo ne change pas. Le compte supprimé revient par « Annuler » ; ses 4 s sont allongées, pour qu'il revienne toujours.
'use strict';
const T = (id) => `[data-test-id="${id}"]`;
const E = (id) => `[data-testid="${id}"]`;
const onglet = (cle) => `${T(`bar-tab-${cle}`)}, ${T(`rail-more-tab-${cle}`)}`;
const MENU = '.mat-mdc-menu-panel';
const FENETRE = 'mat-dialog-container';
const CARTE = 'app-grid-list mat-card[data-poster-flight]';
const MENU_CARTE = '.catalog-card-menu-panel';
const REPRENDRE = 'dashboard-continue-watching-rail-card';
const CHAINE = 'app-global-favorites-list [data-test-id="channel-item"]';
const FAVORI = 'app-content-card';
const VU = E('episode-watched-toggle');
const TELECHARGE = '.download-library__card';
const EN_ATTENTE = T('settings-unsaved-bar');
/** Le menu « … » d'une fiche (vod-more-menu.component.html), celui d'un film comme celui d'une série. */
const MENU_FICHE = '.more-menu[role="menu"]';
const PLUS_FILM = E('vod-more-menu');
const PLUS_SERIE = E('series-more-menu');
const LIRE_SERIE = E('series-quick-start');
const SAISON_VUE = E('toggle-season-watched');
const action = (icone) =>
    `${MENU} [mat-menu-item]:has([data-mat-icon-name="${icone}"])`;
/** Les tris des Favoris, dans leur ordre : le tien, de A à Z, de Z à A, les derniers ajoutés (unified-collection-favorites-sort.ts). */
const tri = (n) => `${MENU} [role="menuitemradio"]:nth-of-type(${n})`;

module.exports = [
    // 24 : le menu d'une carte de « Reprendre ». « Vu » d'abord : la carte change ou s'en va ; puis « Retirer » : la suivante prend sa place.
    { va: T('bar-brand'), jusqua: '.rails-page img' },
    { va: T(`${REPRENDRE}-actions`), defiler: true, jusqua: MENU },
    {
        geste: 'accueil-carte-vue',
        ligne: 24,
        sur: action('check_circle'),
        change: T(REPRENDRE),
    },
    { va: T(`${REPRENDRE}-actions`), defiler: true, jusqua: MENU },
    {
        geste: 'accueil-carte-retirer',
        ligne: 24,
        sur: action('delete'),
        change: T(REPRENDRE),
    },

    // La grille de Films commence sous le bord de la fenêtre mesurée (681 px, vu par la 3) : chaque carte à toucher est amenée d'abord.
    // 42 et 15 : le menu du clic droit d'une affiche. Le lien se demande au fournisseur à l'ouverture du menu ; le geste part 1,2 s après.
    { va: onglet('movies'), jusqua: CARTE },
    { prepare: 'presse-papiers-ferme' },
    { va: CARTE, par: 'menu', defiler: true, jusqua: MENU_CARTE },
    {
        geste: 'films-copier-lien',
        ligne: 42,
        sur: T('catalog-card-copy-link'),
        vu: 'html[data-mesure-lien] mat-snack-bar-container',
        reseau: true,
    },
    { va: CARTE, par: 'menu', defiler: true, jusqua: MENU_CARTE },
    {
        geste: 'films-cacher',
        ligne: 42,
        sur: T('catalog-card-hide'),
        vu: '.hidden-toast__undo',
    },
    {
        geste: 'films-cacher-annuler',
        ligne: 15,
        sur: '.hidden-toast__undo',
        parti: '.hidden-toast__undo',
    },
    { va: CARTE, par: 'menu', defiler: true, jusqua: MENU_CARTE },
    { va: T('catalog-card-hide'), jusqua: '.hidden-toast__close' },
    {
        geste: 'message-fermer',
        ligne: 15,
        sur: '.hidden-toast__close',
        parti: '.hidden-toast__close',
    },
    // Un film de plus en favori : plus bas, « tout effacer » vide les films à chaque tour.
    {
        va: `${CARTE} [data-test-id="grid-card-fav"][aria-pressed="false"]`,
        defiler: true,
        jusqua: `${CARTE} [data-test-id="grid-card-fav"][aria-pressed="true"]`,
    },

    // 34 : la 1re catégorie change de case, puis « Enregistrer » ; au 2e tour elle revient. Dans la copie seulement.
    {
        va: onglet('live'),
        jusqua: `${T('live-manage-categories')}:not([disabled])`,
    },
    {
        va: T('live-manage-categories'),
        jusqua: '.category-management .category-item',
    },
    {
        va: '.category-management .category-item mat-checkbox input',
        jusqua: '.category-management .category-item',
    },
    {
        geste: 'categories-enregistrer',
        ligne: 34,
        sur: `${FENETRE} [appDialogFooter] button:last-of-type`,
        parti: FENETRE,
    },

    // 119 : une sorte, puis « Tout ». Les films vus gardent leur nom : c'est à lui qu'une suggestion des Favoris se reconnaît, plus bas.
    { va: onglet('history'), jusqua: '.hist-row' },
    {
        geste: 'historique-films',
        ligne: 119,
        sur: '.hist-chip[data-pill="movie"]',
        vu: FAVORI,
    },
    { prepare: 'noms-des-films' },
    {
        geste: 'historique-tout',
        ligne: 119,
        sur: '.hist-chip[data-pill="all"]',
        // Les cartes « Reprendre » remplissent la fenêtre (681 px) : les lignes du jour sont dessous (vu à blanc, 25 déc. 2026).
        vu: '.hist-row',
        sousLeBord: true,
    },

    // 121 : trier les chaînes. De A à Z hors du temps mesuré, puis de Z à A : la 1re change forcément. Jamais un clic sur une chaîne.
    { va: onglet('favorites'), jusqua: '.fav-pill' },
    { va: '.fav-pill[data-pill="live"]', jusqua: CHAINE },
    // 122 : ranger à la souris, dans son ordre à lui seulement ; la 1re chaîne descend d'une place, au 2e tour l'autre. Une poignée ne lance rien.
    { va: '.favorites-sort-button', jusqua: MENU },
    { va: tri(1), jusqua: `${CHAINE} .drag-icon` },
    {
        geste: 'favoris-ranger',
        ligne: 122,
        sur: `${CHAINE} .drag-icon`,
        ranger: true,
        change: `${CHAINE} .channel-name`,
    },
    { va: '.favorites-sort-button', jusqua: MENU },
    { va: tri(2), jusqua: CHAINE },
    {
        geste: 'favoris-tri-ouvrir',
        ligne: 121,
        sur: '.favorites-sort-button',
        vu: MENU,
    },
    { geste: 'favoris-trier', ligne: 121, sur: tri(3), change: CHAINE },
    // 78 : un guide lié, gardé pour de vrai ; dans la copie seulement, remise à chaque passage.
    { prepare: 'chaines-au-guide' },
    { va: CHAINE, par: 'menu', jusqua: MENU },
    { va: `${MENU} [mat-menu-item]`, jusqua: '.epg-mapping-search input' },
    {
        va: '.epg-mapping-search input',
        mot: 'tf1',
        jusqua: '.epg-mapping-result',
    },
    {
        va: '.epg-mapping-result',
        jusqua: `${FENETRE} [appDialogFooter] button:last-of-type:not([disabled])`,
    },
    {
        geste: 'chaine-lier-guide-enregistrer',
        ligne: 78,
        sur: `${FENETRE} [appDialogFooter] button:last-of-type`,
        parti: FENETRE,
    },

    // 58 et 10 : la série en favori ; un épisode vu, son menu, ses infos ; puis la fiche quittée par le bouton « Retour » (Échap : la 1re série).
    { va: '.fav-pill[data-pill="series"]', jusqua: FAVORI },
    { va: `${FAVORI} .content-card__activation`, jusqua: VU },
    {
        geste: 'episode-vu',
        ligne: 58,
        sur: `${VU}[aria-pressed="false"]`,
        defiler: true,
        bascule: 'aria-pressed',
    },
    {
        geste: 'episode-menu-ouvrir',
        ligne: 58,
        sur: E('episode-more-button'),
        defiler: true,
        vu: MENU,
    },
    {
        geste: 'episode-infos-ouvrir',
        ligne: 58,
        sur: E('episode-info-button'),
        vu: FENETRE,
    },
    {
        geste: 'episode-infos-fermer',
        ligne: 58,
        sur: FENETRE,
        par: 'Escape',
        parti: FENETRE,
    },
    // La saison, puis la série entière, vues puis remises comme avant : au 2e tour, « un épisode vu » en retrouve un à marquer.
    {
        geste: 'saison-vue',
        ligne: 58,
        sur: SAISON_VUE,
        defiler: true,
        bascule: 'aria-pressed',
    },
    {
        geste: 'saison-pas-vue',
        ligne: 58,
        sur: SAISON_VUE,
        defiler: true,
        bascule: 'aria-pressed',
    },
    {
        geste: 'serie-menu-ouvrir',
        ligne: 58,
        sur: PLUS_SERIE,
        defiler: true,
        vu: MENU_FICHE,
    },
    {
        geste: 'serie-vue',
        ligne: 58,
        sur: T('toggle-series-watched'),
        change: LIRE_SERIE,
    },
    { va: PLUS_SERIE, defiler: true, jusqua: T('toggle-series-watched') },
    {
        geste: 'serie-pas-vue',
        ligne: 58,
        sur: T('toggle-series-watched'),
        change: LIRE_SERIE,
    },
    {
        geste: 'fiche-retour-bouton',
        ligne: 10,
        sur: T('workspace-header-back'),
        parti: VU,
    },

    // 121 : « tout effacer » sur les films (dans la copie) ; vide, l'écran propose ce que tu regardes : un film s'ouvre, jamais une chaîne.
    { va: '.fav-pill[data-pill="movie"]', jusqua: FAVORI },
    {
        geste: 'favoris-tout-effacer-question',
        ligne: 121,
        sur: '.collection-header-actions button:has([data-mat-icon-name="delete_sweep"])',
        vu: T('confirm-dialog-cancel'),
    },
    {
        geste: 'favoris-tout-effacer',
        ligne: 121,
        sur: T('confirm-dialog-confirm'),
        compte: FAVORI,
    },
    {
        va: '.fav-pill[data-pill="movie"]',
        jusqua: '.fav-suggestions__item',
    },
    { prepare: 'suggestion-d-un-film' },
    {
        geste: 'favoris-suggestion-ouvrir',
        ligne: 121,
        sur: '.fav-suggestions__item[data-mesure="film"]',
        defiler: true,
        vu: 'app-content-hero .details__title',
    },

    // 58 : sur ce film, le menu « … » : son lien (le presse-papiers fermé), puis sa catégorie dans Films. Jamais « Recommencer » : il le lirait.
    { prepare: 'presse-papiers-ferme' },
    { va: PLUS_FILM, defiler: true, jusqua: MENU_FICHE },
    {
        geste: 'fiche-lien-copier',
        ligne: 58,
        sur: T('vod-menu-copy-url'),
        vu: 'html[data-mesure-lien] mat-snack-bar-container',
    },
    { va: PLUS_FILM, defiler: true, jusqua: T('vod-menu-show-in-category') },
    {
        geste: 'fiche-dans-sa-categorie',
        ligne: 58,
        sur: T('vod-menu-show-in-category'),
        vu: CARTE,
        sousLeBord: true,
    },

    // 129 : son choix se garde ; la copie n'a qu'une liste M3U, l'ordre ne bouge donc pas : c'est le menu qui se referme.
    { va: onglet('m3u'), jusqua: 'app-source-row' },
    { va: '.sort-trigger', jusqua: MENU },
    {
        geste: 'sources-pannes-d-abord',
        ligne: 129,
        sur: '.sort-failing-first',
        parti: MENU,
    },

    // 135 : une adresse tapée, l'app y reconnaît un compte Xtream ; rien ne part (elle n'existe pas), rien ne s'ajoute.
    {
        va: '.m3u-add-card__import',
        defiler: true,
        jusqua: `${FENETRE} input[formcontrolname="playlistUrl"]`,
    },
    {
        geste: 'ajouter-adresse-taper',
        ligne: 135,
        sur: `${FENETRE} input[formcontrolname="playlistUrl"]`,
        par: 'ecrire',
        texte: 'http://mesure.invalid:8080/get.php?username=mesure&password=mesure&type=m3u_plus',
        vu: T('xtream-url-suggestion'),
    },
    {
        va: `${FENETRE} [appDialogFooter] button:first-of-type`,
        jusqua: '.m3u-add-card__import',
    },

    // 126 : le lien d'un faux film téléchargé (gestes-semer.cjs, avant l'exe), dans son menu ; le presse-papiers reste fermé.
    { va: onglet('downloads'), jusqua: T('downloads-tab-disk') },
    { va: T('downloads-tab-disk'), jusqua: TELECHARGE },
    { va: T('downloads-disk-kind-movies'), jusqua: TELECHARGE },
    { prepare: 'presse-papiers-ferme' },
    { va: `${TELECHARGE} .download-library__more`, jusqua: MENU },
    {
        geste: 'telechargement-copier',
        ligne: 126,
        sur: action('content_copy'),
        vu: 'html[data-mesure-lien] mat-snack-bar-container',
    },

    // 148 : une clé tapée, la barre « pas enregistré » arrive ; elle ne s'essaie pas (le réseau) et ne se garde pas.
    { va: T('bar-settings'), jusqua: T('settings-page-header') },
    { va: T('settings-section-tmdb'), jusqua: T('tmdb-enabled') },
    {
        geste: 'fiches-cle',
        ligne: 148,
        sur: T('tmdb-api-key'),
        defiler: true,
        par: 'ecrire',
        texte: 'cle-de-mesure',
        vu: EN_ATTENTE,
    },
    {
        va: `${EN_ATTENTE} ${T('discard-settings')}`,
        jusqua: T('settings-page-header'),
    },

    // 143 : les noms courts des titres, basculés puis annulés : rien ne se garde.
    {
        va: T('settings-section-general'),
        defiler: true,
        jusqua: T('strip-country-prefix-toggle'),
    },
    {
        geste: 'general-noms-courts',
        ligne: 143,
        sur: `${T('strip-country-prefix-toggle')} [role="switch"], ${T('strip-country-prefix-toggle')}[role="switch"]`,
        defiler: true,
        bascule: 'aria-checked',
    },
    {
        va: `${EN_ATTENTE} ${T('discard-settings')}`,
        jusqua: T('settings-page-header'),
    },

    // 134 : le nom seul change : rien ne part chez le fournisseur (playlist-info-saver.ts, updateXtreamPlaylist).
    { va: onglet('accounts'), jusqua: T('account-edit') },
    { va: T('account-edit'), jusqua: FENETRE },
    {
        geste: 'compte-details-changer',
        ligne: 134,
        sur: `${FENETRE} input[formcontrolname="title"]`,
        par: 'ecrire',
        texte: 'Compte de mesure',
        vu: `${FENETRE} button[type="submit"]:not([disabled])`,
    },
    {
        geste: 'compte-details-enregistrer',
        ligne: 134,
        sur: `${FENETRE} button[type="submit"]`,
        parti: FENETRE,
    },
    // 130, EN DERNIER : aucune question, un message avec « Annuler » (source-removal.service.ts) ; il revient aussitôt.
    { prepare: 'compte-retenu' },
    {
        geste: 'compte-supprimer',
        ligne: 130,
        sur: T('account-delete'),
        vu: '.source-removal-toast__undo',
    },
    {
        geste: 'compte-supprimer-annuler',
        ligne: 130,
        sur: '.source-removal-toast__undo',
        parti: '.source-removal-toast__undo',
    },
    { prepare: 'compte-rendu' },
];
