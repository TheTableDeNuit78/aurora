// La 8, 22 déc. 2026, 19:30 — la 3e série de gestes de 5-GESTES-F1 et 5-AUTRES-ECRANS-F1 : ce que les suites 1 et 2 de la 1 ne touchent pas,
// pour les lignes 124, 126, 127, 128, 141 à 149 et 152 d'INVENTAIRE.md. Même sonde, mêmes règles (measure-gestes.cjs) : l'exe, le bureau caché, la copie.
//   GESTES_SUITE=3 bash depart-gestes.sh 1 "" essai-3     (la 2 seule, une fois poser.cjs passé)
// La copie n'a aucun téléchargement : semer.cjs y met de faux films et de fausses séries, de petits fichiers sur le disque, AVANT l'exe ;
// { prepare: 'telechargements' } remet au 2e tour ce que le 1er a ôté.
// JAMAIS ICI, et pourquoi :
//   115              copier le lien du lecteur : il faut un film qui joue, donc la place du compte. Son geste est prêt dans LECTEUR, pour la
//                    mesure clic-image, qui lit un vrai film. (Un film gardé s'ouvre dans le lecteur de Windows : downloads.events.ts, DOWNLOADS_PLAY_FILE.)
//   128              changer de dossier : une fenêtre de Windows ; mesurer le débit : le réseau
//   142              réessayer : seulement quand la base ne s'ouvre pas
//   144              le thème : la page Apparence n'a pas ce choix (settings-appearance-section.component.html) ; ligne de l'inventaire à corriger
//   147, 148         actualiser le guide, vider le guide jusqu'au bout (il se relit aussitôt), essayer la clé : le réseau
//   150              envoyer, reprendre, se connecter : le réseau ; la page s'ouvre dans la suite 2
//   151              copier entre appareils : ces cartes ne se montrent que reliées à un serveur (settings-server-section.component.html, sync.connection)
'use strict';
const T = (id) => `[data-test-id="${id}"]`;
const onglet = (cle) => `${T(`bar-tab-${cle}`)}, ${T(`rail-more-tab-${cle}`)}`;
const FENETRE = 'mat-dialog-container';
const LISTE = '.mat-mdc-select-panel';
const AUTRE_CHOIX = `${LISTE} mat-option[aria-selected="false"]`;
const CARTES = '.download-library__card';
const LIGNES = '.library-list__line';
const ECHECS = '[data-test-id^="download-queue-item-"]';
const EN_ATTENTE = T('settings-unsaved-bar');
/** Aller à une page des Réglages, sans la mesurer (son ouverture l'est déjà, suites 1 et 2). */
const page = (id, repere) => ({
    va: T(`settings-section-${id}`),
    defiler: true,
    jusqua: repere,
});
/** Défaire les choix en attente : la barre du bas est toujours à l'écran (sauf sur Apparence, où c'est l'essai). */
const defaire = {
    va: `${EN_ATTENTE} ${T('discard-settings')}`,
    jusqua: T('settings-page-header'),
};

const SUITE = [
    { va: T('bar-brand'), jusqua: '.rails-page img' },
    { prepare: 'telechargements' },
    {
        geste: 'telechargements-ouvrir',
        ligne: 124,
        sur: onglet('downloads'),
        vu: `${ECHECS}, ${CARTES}`,
    },
    { va: T('downloads-tab-active'), jusqua: ECHECS },
    // Demandés par la 8 (15:01, 5-TELECHARGEMENTS-CHAQUE-LETTRE-F8) : les six faux échecs s'appellent « Échec de mesure 01 » à « 06 ».
    {
        geste: 'telechargements-chercher',
        ligne: 124,
        sur: T('page-list-search'),
        par: 'ecrire',
        texte: 'mesure 03',
        compte: ECHECS,
    },
    {
        geste: 'telechargements-chercher-vider',
        ligne: 124,
        sur: T('page-list-search'),
        par: 'ecrire',
        texte: '',
        compte: ECHECS,
    },
    {
        geste: 'telechargements-vider-question',
        ligne: 128,
        sur: T('downloads-clear-finished'),
        vu: T('confirm-dialog-cancel'),
    },
    {
        geste: 'telechargements-vider',
        ligne: 128,
        sur: T('confirm-dialog-confirm'),
        compte: ECHECS,
    },

    // « Sur le disque », plein : 36 films et 3 séries (la suite 1 l'ouvre vide).
    {
        geste: 'disque-plein-ouvrir',
        ligne: 124,
        sur: T('downloads-tab-disk'),
        vu: CARTES,
    },
    {
        geste: 'disque-series',
        ligne: 124,
        sur: T('downloads-disk-kind-series'),
        compte: CARTES,
    },
    {
        geste: 'disque-tout',
        ligne: 124,
        sur: T('downloads-disk-kind-all'),
        compte: CARTES,
    },
    {
        geste: 'disque-chercher',
        ligne: 124,
        sur: T('downloads-disk-filter'),
        par: 'ecrire',
        texte: 'mesure 07',
        compte: CARTES,
    },
    {
        geste: 'disque-chercher-vider',
        ligne: 124,
        sur: T('downloads-disk-filter'),
        par: 'ecrire',
        texte: '',
        compte: CARTES,
    },
    {
        geste: 'disque-liste',
        ligne: 124,
        sur: T('downloads-disk-view-list'),
        vu: T('library-list'),
    },
    // Déjà triée par taille, la plus grande en tête : retoucher la colonne retourne l'ordre (download-library-sort.ts:19).
    {
        geste: 'disque-trier',
        ligne: 124,
        sur: T('library-list-sort-size'),
        change: `${LIGNES} .library-list__title`,
    },
    {
        geste: 'disque-cocher',
        ligne: 124,
        sur: T('library-list-check'),
        vu: T('library-list-bar'),
    },
    {
        geste: 'disque-decocher',
        ligne: 124,
        sur: T('library-list-uncheck'),
        parti: T('library-list-bar'),
    },
    // Un faux fichier de la copie, jamais un vrai : semer.cjs le remet au tour suivant.
    {
        geste: 'disque-oter-question',
        ligne: 126,
        sur: T('library-list-remove'),
        vu: T('disk-removal-confirm'),
    },
    {
        geste: 'disque-oter',
        ligne: 126,
        sur: T('disk-removal-confirm'),
        compte: LIGNES,
    },
    // Le bouton répond au clic ; « Vérification… » reste 600 ms au moins, exprès, pour se lire (library-rescan.ts:7) : c'est son « complet ».
    {
        geste: 'disque-relire',
        ligne: 128,
        sur: T('downloads-disk-rescan'),
        bascule: 'aria-busy',
    },
    {
        geste: 'disque-affiches',
        ligne: 124,
        sur: T('downloads-disk-view-posters'),
        vu: CARTES,
    },

    {
        geste: 'film-garde-ouvrir',
        ligne: 127,
        sur: `${CARTES}:not(.download-library__card--row) .download-library__artwork-button`,
        defiler: true,
        vu: T('offline-file-size'),
    },
    {
        geste: 'film-garde-retour',
        ligne: 127,
        sur: 'body',
        par: 'Escape',
        parti: T('offline-file-size'),
    },
    {
        geste: 'serie-gardee-episodes',
        ligne: 127,
        sur: '.download-library__episodes-button',
        defiler: true,
        vu: '.downloaded-series-dialog__episode',
    },
    {
        geste: 'serie-gardee-episodes-fermer',
        ligne: 127,
        sur: FENETRE,
        par: 'Escape',
        parti: FENETRE,
    },
    {
        geste: 'serie-gardee-ouvrir',
        ligne: 127,
        sur: T('download-library-series-open'),
        defiler: true,
        vu: 'app-content-hero .details__title',
    },
    {
        geste: 'serie-gardee-saison',
        ligne: 127,
        sur: '.offline-detail__season-tab[aria-selected="false"]',
        defiler: true,
        bascule: 'aria-selected',
    },
    {
        geste: 'serie-gardee-retour',
        ligne: 127,
        sur: 'body',
        par: 'Escape',
        parti: '.offline-detail__season-tab',
    },

    { va: T('bar-brand'), jusqua: '.rails-page img' },
    { prepare: 'titres-caches' },
    {
        geste: 'reglages-ouvrir',
        ligne: 141,
        sur: T('bar-settings'),
        vu: T('settings-page-header'),
    },
    {
        geste: 'reglages-chercher-mot',
        ligne: 141,
        sur: T('settings-page-search'),
        par: 'ecrire',
        texte: 'guide',
        vu: '.settings-search-result',
    },
    {
        geste: 'reglages-resultat-ouvrir',
        ligne: 141,
        sur: '.settings-search-result',
        parti: T('settings-search-results'),
    },

    page('general', T('select-startup-behavior')),
    {
        geste: 'general-demarrage-ouvrir',
        ligne: 143,
        sur: `${T('select-startup-behavior')} .mat-mdc-select-trigger`,
        defiler: true,
        vu: LISTE,
    },
    {
        geste: 'general-demarrage-choisir',
        ligne: 143,
        sur: AUTRE_CHOIX,
        change: `${T('select-startup-behavior')} .mat-mdc-select-value-text`,
    },
    {
        geste: 'titres-caches-tous',
        ligne: 149,
        sur: T('hidden-titles-more'),
        defiler: true,
        compte: T('hidden-title-row'),
    },
    {
        geste: 'titres-caches-remontrer',
        ligne: 149,
        sur: T('hidden-title-show'),
        defiler: true,
        compte: T('hidden-title-row'),
    },
    defaire,

    // L'essai d'un réglage : l'aperçu arrive à côté dès qu'un choix change.
    page('appearance', T('cover-titles-toggle')),
    {
        geste: 'apparence-essai-ouvrir',
        ligne: 142,
        sur: '.cover-size-slider__notch[aria-checked="false"]',
        vu: T('settings-trial'),
    },
    {
        geste: 'apparence-essai-revenir',
        ligne: 142,
        sur: `${T('settings-trial')} ${T('discard-settings')}`,
        defiler: true,
        parti: T('settings-trial'),
    },
    {
        geste: 'apparence-ordre-descendre',
        ligne: 144,
        sur: `${T('bar-order-item')}:first-child [data-move="down"]`,
        defiler: true,
        change: `${T('bar-order-item')}:first-child .bar-order__name`,
    },
    // Le bouton s'éteint dans le même rendu que la liste (isDefaultBarOrder) ; le 1er nom, lui, peut être plus haut que l'écran.
    {
        geste: 'apparence-ordre-remettre',
        ligne: 144,
        sur: `${T('bar-order-reset')}:not([disabled])`,
        defiler: true,
        vu: `${T('bar-order-reset')}[disabled]`,
    },

    page('playback', T('select-preferred-audio-language')),
    {
        geste: 'lecture-langue-ouvrir',
        ligne: 146,
        sur: `${T('select-preferred-audio-language')} .mat-mdc-select-trigger`,
        defiler: true,
        vu: LISTE,
    },
    {
        geste: 'lecture-langue-choisir',
        ligne: 146,
        sur: AUTRE_CHOIX,
        change: `${T('select-preferred-audio-language')} .mat-mdc-select-value-text`,
    },
    defaire,

    // Le guide peut être coupé dans la copie : ses gestes se disent « absents » sans compter pour une erreur.
    page('epg', T('toggle-epg-enabled')),
    {
        geste: 'guide-decalage',
        ligne: 147,
        sur: '.settings-stepper__button:last-child',
        defiler: true,
        vu: EN_ATTENTE,
        facultatif: true,
    },
    {
        geste: 'guide-source-ajouter',
        ligne: 147,
        sur: '.epg-sources-empty button, .settings-section__actions button:last-child',
        defiler: true,
        compte: '.epg-source-row',
        facultatif: true,
    },
    // La ligne vide qu'on vient d'ajouter, jamais une vraie source.
    {
        geste: 'guide-source-oter',
        ligne: 147,
        sur: `.epg-source-row:last-child ${T('epg-source-remove')}`,
        defiler: true,
        compte: '.epg-source-row',
        facultatif: true,
    },
    {
        geste: 'guide-vider-question',
        ligne: 147,
        sur: 'app-settings-epg-section .app-destructive-button',
        defiler: true,
        vu: T('confirm-dialog-cancel'),
        facultatif: true,
    },
    {
        geste: 'guide-vider-non',
        ligne: 147,
        sur: FENETRE,
        par: 'Escape',
        parti: FENETRE,
        facultatif: true,
    },
    // Un geste, pas « defaire » : guide coupé, rien n'attend. Laissé là, le décalage ouvrirait « modifications pas enregistrées » en quittant
    // les Réglages au 2e tour (settings-unsaved-changes.guard.ts:29-33), et tout le tour raterait derrière.
    {
        geste: 'guide-annuler',
        ligne: 142,
        sur: `${EN_ATTENTE} ${T('discard-settings')}`,
        parti: EN_ATTENTE,
        facultatif: true,
    },

    // Les fiches gardées, 292 dans la copie : vidées pour de vrai, remises par semer.cjs au tour suivant.
    page('tmdb', T('tmdb-cache-size')),
    {
        geste: 'fiches-cache-question',
        ligne: 148,
        sur: T('tmdb-clear-cache'),
        defiler: true,
        vu: T('confirm-dialog-cancel'),
    },
    {
        geste: 'fiches-cache-vider',
        ligne: 148,
        sur: T('confirm-dialog-confirm'),
        change: T('tmdb-cache-size'),
    },

    // EN DERNIER : démarré, le serveur recopie les comptes en fond. Jamais partagé sur le réseau : sans adresse, il n'écoute que ce PC
    // (hosted-server.service.ts, start) ; « :not(:has(…)) » refuse le départ si le partage est coché. « neuf » : jamais joués justes, et la page est
    // vide dans une app sans les fichiers du serveur (hosted-server-status.ts) — ratés, ils se disent sans jeter le passage des autres.
    { ...page('server', T('hosted-server-start')), neuf: true },
    {
        geste: 'serveur-partager',
        neuf: true,
        ligne: 152,
        sur: `${T('hosted-server-share-lan')} input:not(:checked)`,
        defiler: true,
        compte: '.hosted-warning',
    },
    {
        neuf: true,
        va: `${T('hosted-server-share-lan')} input:checked`,
        jusqua: T('hosted-server-start'),
    },
    // Préparé dès que la souris arrive dessus (c0f9d2dc8c) : cliqué sans elle, il mesurait un geste que personne ne fait (248 à 325 ms).
    {
        geste: 'serveur-demarrer',
        neuf: true,
        ligne: 152,
        pose: 200,
        sur: `.hosted-controls:not(:has(.hosted-warning)) ${T('hosted-server-start')}`,
        vu: T('hosted-server-stop'),
    },
    {
        geste: 'serveur-arreter',
        neuf: true,
        ligne: 152,
        sur: T('hosted-server-stop'),
        vu: T('hosted-server-start'),
    },
];

/** Pour la mesure clic-image, un film qui joue : la barre du haut du lecteur, son dernier bouton (portal-inline-player.component.html:200-211). */
const LECTEUR = [
    {
        geste: 'lecteur-copier-lien',
        ligne: 115,
        sur: '.player-shell__actions button:has(mat-icon[svgicon="content_copy"])',
        vu: 'mat-snack-bar-container',
    },
];

module.exports = SUITE;
module.exports.LECTEUR = LECTEUR;
