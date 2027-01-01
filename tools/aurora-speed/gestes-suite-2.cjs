// La 1, 22 déc. 2026, 17:17 — la 2e série de gestes de 5-GESTES-F1 et 5-AUTRES-ECRANS-F1 : les lignes d'INVENTAIRE.md mesurables au PC que
// la 1re (SUITE de measure-gestes.cjs) ne touche pas. Même sonde, mêmes règles : l'exe, le bureau caché, la copie du profil remise à chaque passage.
//   GESTES_SUITE=2 bash depart-gestes.sh 1 "" essai     (la 2 seule ; `node measure-gestes.cjs --liste` avec GESTES_SUITE=2 : ses gestes)
// JAMAIS DANS CETTE SÉRIE, et pourquoi (chaque ligne de l'inventaire qui reste a sa raison ici) :
//   7, 12, 13        au téléphone seulement : à mesurer dans le navigateur, avec ses verrous à lui
//   8                changer d'onglet : c'est le temps de chaque écran (la sonde de la 2)
//   14               la colonne suit la souris image par image
//   17, deux gestes  une flèche clique l'option voisine (radio-group.directive.ts:29-32) : le clic de la 144 ; Échap sous une bulle : un film en plein écran
//   57, 125 à 128    un vrai téléchargement, l'explorateur ou une boîte de Windows : rien ne sort du PC pendant une mesure
//   115, 117         la télé est EN PAUSE
//   131, 132         déplier la santé des serveurs ou nettoyer lance des essais chez ses fournisseurs : le réseau, pas l'app
//   133, 136         la liste des sources récentes et le premier compte : une app vide, un autre profil
//   137 à 140        déjà mesurés (import, mise à jour, guide relu), ou l'état d'une copie en ligne (une copie branchée est refusée)
//   150 à 152        envoyer, reprendre, se connecter, démarrer le serveur : le réseau ; leur page s'ouvre ici (reglages-page-*)
'use strict';
const T = (id) => `[data-test-id="${id}"]`;
const onglet = (cle) => `${T(`bar-tab-${cle}`)}, ${T(`rail-more-tab-${cle}`)}`;
const interrupteur = (id) =>
    `${T(id)} [role="switch"], ${T(id)}[role="switch"]`;
const MENU = '.mat-mdc-menu-panel';
const FENETRE = 'mat-dialog-container';
const TUILE = 'app-grid-list mat-card';
const CHAINE = 'app-global-favorites-list [data-test-id="channel-item"]';
const OEIL = 'app-welcome-account .welcome-field__eye';
const RANGEES = '[data-test-id$="-clear-all"]';
/** Une page des Réglages : l'ouvrir (son 1er réglage se voit). */
const page = (id, ligne, vu, plus) => ({
    geste: `reglages-page-${id}`,
    ligne,
    sur: T(`settings-section-${id}`),
    defiler: true,
    vu,
    ...plus,
});

module.exports = [
    { va: T('bar-brand'), jusqua: '.rails-page img' },
    {
        geste: 'vitrine-etoile',
        ligne: 21,
        sur: '.hero__favorite',
        bascule: 'aria-pressed',
    },
    {
        geste: 'accueil-carte-menu-ouvrir',
        ligne: 24,
        sur: '.rail__action-trigger',
        defiler: true,
        vu: MENU,
    },
    {
        geste: 'accueil-carte-menu-fermer',
        ligne: 24,
        sur: MENU,
        par: 'Escape',
        parti: MENU,
    },
    // « Vider » demande d'abord ; « Retirer » : la rangée quitte la page ; « Annuler », en bas, la remet. Dans la copie seulement.
    {
        geste: 'accueil-vider-question',
        ligne: 25,
        sur: RANGEES,
        defiler: true,
        vu: T('confirm-dialog-cancel'),
    },
    {
        geste: 'accueil-tout-effacer',
        ligne: 25,
        sur: T('confirm-dialog-confirm'),
        compte: RANGEES,
    },
    {
        geste: 'accueil-annuler',
        ligne: 15,
        sur: T('dashboard-cleared-toast-undo'),
        compte: RANGEES,
    },

    { va: onglet('history'), jusqua: '.hist-row' },
    {
        geste: 'historique-chercher',
        ligne: 119,
        sur: '.hist-search__box',
        par: 'ecrire',
        texte: 'an',
        compte: '.hist-row',
    },
    {
        geste: 'historique-chercher-vider',
        ligne: 119,
        sur: '.hist-search__box',
        par: 'ecrire',
        texte: '',
        compte: '.hist-row',
    },
    {
        geste: 'historique-oter',
        ligne: 119,
        sur: '.hist-remove',
        defiler: true,
        compte: '.hist-row',
    },
    // « Es-tu sûr ? » : ouverte, puis fermée par Échap ; jamais « Oui ».
    {
        geste: 'es-tu-sur-ouvrir',
        ligne: 16,
        sur: '.hist-clear',
        vu: T('confirm-dialog-cancel'),
    },
    {
        geste: 'es-tu-sur-fermer',
        ligne: 16,
        sur: FENETRE,
        par: 'Escape',
        parti: FENETRE,
    },

    { va: onglet('favorites'), jusqua: '.fav-pill' },
    // Le 1er tour finit sur « Chaînes » : « Tout » d'abord, où chaque favori a sa croix.
    { va: '.fav-pill[data-pill="all"]', jusqua: 'app-content-card' },
    // Un mot qu'aucun titre ne contient, comme « sources-chercher » (5-SONDE-FAVORIS-CHERCHER-RIEN-NE-CHANGE-F6) : « an » gardait tout quand la
    // seule carte restée au 2e tour, celle que « vitrine-etoile » venait de remettre, l'avait dans son titre (le grand contrôle du 1er janv. 2027).
    {
        geste: 'favoris-chercher',
        ligne: 121,
        sur: T('page-list-search'),
        par: 'ecrire',
        texte: 'zzqqzz',
        compte: 'app-content-card',
        facultatif: true,
    },
    {
        geste: 'favoris-chercher-vider',
        ligne: 121,
        sur: T('page-list-search'),
        par: 'ecrire',
        texte: '',
        compte: 'app-content-card',
        facultatif: true,
    },
    {
        geste: 'favoris-oter',
        ligne: 122,
        sur: 'app-content-card .remove-button',
        defiler: true,
        compte: 'app-content-card',
    },

    // 77 et 78 : au Direct, la liste ne se montre que pendant qu'une chaîne joue (live-stream-layout.component.ts:331-333), et rien ne se lit ici.
    // Favoris › « Chaînes » : la même liste, le même menu. Un clic sur une chaîne la lirait : jamais ici, le clic droit seul.
    { prepare: 'chaines-au-guide' },
    { va: '.fav-pill[data-pill="live"]', jusqua: CHAINE },
    {
        geste: 'chaine-menu-ouvrir',
        ligne: 77,
        sur: CHAINE,
        par: 'menu',
        vu: MENU,
    },
    // La 1re action du menu lui lie un guide (channel-context-menu.component.html:10-15) ; jamais « Enregistrer » : aucun guide lié, même dans la copie.
    {
        geste: 'chaine-lier-guide-ouvrir',
        ligne: 78,
        sur: `${MENU} [mat-menu-item]`,
        vu: FENETRE,
    },
    {
        geste: 'chaine-lier-guide-chercher',
        ligne: 78,
        sur: '.epg-mapping-search input',
        par: 'ecrire',
        texte: 'tf1',
        vu: '.epg-mapping-result',
    },
    {
        geste: 'chaine-lier-guide-choisir',
        ligne: 78,
        sur: '.epg-mapping-result',
        bascule: 'aria-pressed',
    },
    {
        geste: 'chaine-lier-guide-fermer',
        ligne: 78,
        sur: FENETRE,
        par: 'Escape',
        parti: FENETRE,
    },

    { va: onglet('live'), jusqua: TUILE },
    {
        geste: 'direct-etoile-mettre',
        ligne: 77,
        sur: 'app-grid-list [data-test-id="grid-card-fav"][aria-pressed="false"]',
        bascule: 'aria-pressed',
    },
    {
        geste: 'direct-etoile-oter',
        ligne: 77,
        sur: 'app-grid-list [data-test-id="grid-card-fav"][aria-pressed="true"]',
        bascule: 'aria-pressed',
    },
    // 11 : repliée, la case de la recherche est transparente ; Ctrl+F y met le curseur et la déplie, comme un clic sur la loupe (:focus-within).
    {
        geste: 'loupe-ouvrir',
        ligne: 11,
        sur: 'body',
        par: 'Ctrl+F',
        vu: '.search-box',
    },
    // 66 : un titre qui n'existe pas, attendu, rouvert, puis plus attendu : le 2e tour repart du même état.
    {
        va: '#workspace-shell-search-input',
        mot: 'zzqqzz',
        jusqua: T('search-wait-ask'),
    },
    {
        geste: 'prevenir-attendre',
        ligne: 66,
        sur: T('search-wait-ask'),
        vu: T('search-wait-stop'),
    },
    {
        va: '#workspace-shell-search-input',
        mot: '',
        jusqua: T('search-waited-open'),
    },
    {
        geste: 'prevenir-rouvrir',
        ligne: 66,
        sur: T('search-waited-open'),
        vu: T('search-wait-stop'),
    },
    {
        geste: 'prevenir-arreter',
        ligne: 66,
        sur: T('search-wait-stop'),
        vu: T('search-wait-ask'),
    },

    { va: onglet('accounts'), jusqua: T('account-add') },
    {
        geste: 'compte-choisir',
        ligne: 130,
        sur: T('account-card'),
        change: T('account-poster'),
        facultatif: true,
    },
    {
        geste: 'compte-details-ouvrir',
        ligne: 134,
        sur: T('account-edit'),
        vu: FENETRE,
    },
    {
        geste: 'compte-details-fermer',
        ligne: 134,
        sur: FENETRE,
        par: 'Escape',
        parti: FENETRE,
    },
    // 17 (la 7, 20:04) : le bouton du mot de passe, sur le champ VIDE de la fenêtre d'ajout ; jamais sur les détails d'un compte : la sonde prend
    // une image après chaque geste, même raté, et y montrerait son mot de passe.
    { va: T('account-add'), jusqua: T('welcome-password') },
    {
        geste: 'mot-de-passe-montrer',
        ligne: 17,
        sur: OEIL,
        bascule: 'aria-pressed',
    },
    {
        geste: 'mot-de-passe-cacher',
        ligne: 17,
        sur: OEIL,
        bascule: 'aria-pressed',
    },
    {
        geste: 'ajouter-m3u',
        ligne: 135,
        sur: T('welcome-kind-m3u'),
        vu: T('welcome-m3u-url'),
    },
    {
        geste: 'ajouter-xtream',
        ligne: 135,
        sur: T('welcome-kind-xtream'),
        vu: T('welcome-server'),
    },
    {
        geste: 'ajouter-xtream-fermer',
        ligne: 135,
        sur: FENETRE,
        par: 'Escape',
        parti: FENETRE,
    },

    { va: T('bar-settings'), jusqua: T('settings-page-header') },
    {
        geste: 'reglages-chercher',
        ligne: 141,
        sur: T('settings-page-search'),
        par: 'ecrire',
        texte: 'guide',
        vu: T('settings-search-results'),
    },
    {
        geste: 'reglages-chercher-vider',
        ligne: 141,
        sur: T('settings-page-search'),
        par: 'ecrire',
        texte: '',
        parti: T('settings-search-results'),
    },
    page('general', 143, T('select-language')),
    {
        geste: 'general-langue-ouvrir',
        ligne: 143,
        sur: `${T('select-language')} .mat-mdc-select-trigger`,
        vu: '.mat-mdc-select-panel',
    },
    {
        geste: 'general-langue-fermer',
        ligne: 143,
        sur: '.mat-mdc-select-panel',
        par: 'Escape',
        parti: '.mat-mdc-select-panel',
    },
    {
        geste: 'general-francais-seul',
        ligne: 143,
        sur: interrupteur('show-french-content-only-toggle'),
        defiler: true,
        bascule: 'aria-checked',
    },
    {
        geste: 'general-titre-remontrer',
        ligne: 149,
        sur: T('hidden-title-show'),
        defiler: true,
        compte: T('hidden-title-row'),
        facultatif: true,
    },
    page('appearance', 144, T('cover-titles-toggle')),
    {
        geste: 'apparence-taille-affiches',
        ligne: 144,
        sur: '.cover-size-slider__notch[aria-checked="false"]',
        defiler: true,
        bascule: 'aria-checked',
    },
    {
        geste: 'apparence-ordre-barre',
        ligne: 144,
        sur: `${T('bar-order-item')}:first-child [data-move="down"]`,
        defiler: true,
        change: `${T('bar-order-item')}:first-child .bar-order__name`,
    },
    page('playback', 146, T('web-player-shared-controls-setting')),
    {
        geste: 'lecture-carte-suivant',
        ligne: 146,
        sur: interrupteur('player-up-next-card-toggle'),
        defiler: true,
        bascule: 'aria-checked',
    },
    page('epg', 147, T('toggle-epg-enabled')),
    {
        geste: 'guide-fichier-d-abord',
        ligne: 147,
        sur: interrupteur('toggle-prefer-uploaded-epg'),
        defiler: true,
        bascule: 'aria-checked',
    },
    page('tmdb', 148, T('tmdb-enabled')),
    {
        geste: 'fiches-m3u',
        ligne: 148,
        sur: interrupteur('tmdb-m3u-vod-details'),
        defiler: true,
        bascule: 'aria-checked',
    },
    // Jusqu'à l'état de la sauvegarde, et jusqu'à la carte du serveur (la 3, 24 déc. 2026, 5-REGLAGES-SAUVEGARDE-ET-TELEPHONE-VIDES-D-ABORD-F3) :
    // avant elle, les deux attendaient la réponse du moteur, la première sous des champs de connexion.
    page('backup', 150, '#firebase-backup [data-test="state"]', {
        sousLeBord: true,
    }),
    page('server', 152, '[data-setting-id="hosted-server"]'),
    // Partir avec des réglages changés : la fenêtre qui le demande, puis « Ne pas enregistrer » ; l'Accueil revient.
    {
        geste: 'reglages-quitter-question',
        ligne: 16,
        sur: T('bar-brand'),
        vu: T('unsaved-dialog-discard'),
    },
    {
        geste: 'reglages-quitter-sans-garder',
        ligne: 16,
        sur: T('unsaved-dialog-discard'),
        parti: FENETRE,
    },
];
