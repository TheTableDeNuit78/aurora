// La 4, 24 déc. 2026, 07:10 — 5-SONDE-PAGES-ROUVERTES-F4 : chaque page qu'on ROUVRE, du clic à ce qu'elle montrait déjà la dernière fois. Même sonde,
// mêmes règles (measure-gestes.cjs). Avant les corrections de cette nuit-là, la page revenait vide, puis se remplissait. L'étape d'avant chaque geste
// attend que la page soit remplie une première fois : sans elle, le geste mesurerait une première ouverture.
//   GESTES_SUITE=rouvrir SPEED_BEFORE_EXE=gestes-rouvrir-semer.cjs SPEED_PROBE=measure-gestes.cjs bash pass.sh <n> <sortie> <exe>
// Ses chaînes à lui n'ont que les émissions du fournisseur ; la fausse liste M3U a son guide (gestes-rouvrir-semer.cjs).
'use strict';
const { arreterLesFlux, attendreLeCalme } = require('./direct-guide-flux.cjs');
const T = (id) => `[data-test-id="${id}"]`;
const onglet = (cle) => `${T(`bar-tab-${cle}`)}, ${T(`rail-more-tab-${cle}`)}`;
const FICHE = 'app-content-hero .details__title';
const NOUVEAUTES = '[data-test-id$="-new-titles"]';
const VITRINE = `${T('catalog-showcase-lead')} .hero__title`;
// Sa première image : chargée, ou gardée de la dernière visite, son dessin dans son cadre (dashboard-hero-still.ts : il n'y entre que fini). Le cadre de
// la deuxième (C261) a la même classe, sans canvas : jamais lui.
const VITRINE_IMAGE = `${T('catalog-showcase-lead')} .hero__backdrop-image:is(img, :has(canvas))`;
const OU_TU_EN_ES = `${T('library-list-progress')} [role="progressbar"]`;
// Les chaînes de la fausse liste s'appellent toutes « Chaîne 00001 » : celles de son compte sont les autres.
const DE_LA_LISTE = '[title^="Chaîne "]';
const FAVORI = `app-unified-favorites-families mat-card.grid-card--tile:not(${DE_LA_LISTE}) .channel-tile-now-title`;
const DIRECT =
    'body:not(:has(app-m3u-live-tiles)) app-grid-list .channel-tile-now-title';
const ACCUEIL_M3U = `${T('dashboard-live-favorites-rail-card')}${DE_LA_LISTE} .rail__channel-time`;
// L'heure de l'émission est dans la page, jamais montrée au PC (dashboard-rail.component.scss, .rail__channel-progress-row) : comptée, elle se lit ;
// attendue à l'œil, elle ne vient jamais. Ce qui se voit, c'est le titre, sur la carte qui a son heure.
const ACCUEIL_M3U_VU = `${T('dashboard-live-favorites-rail-card')}${DE_LA_LISTE}:has(.rail__channel-time) .rail__channel-now`;
const M3U = 'app-m3u-live-tiles .channel-tile-now-title';
const M3U_LOGO = 'app-m3u-live-tiles .channel-tile-logo img';
const SOURCE = '.source-row';
const LOUPE = '#workspace-shell-search-input';
const CE_SOIR = T('search-tonight-row');
const TOUTES = T('context-show-all');
const CHAINE = `#live-channel-tiles ${T('channel-tile-title')}`;
// Le bouton du Guide TV est toujours dans la barre ; une chaîne choisie l'allume.
const GUIDE = `${T('xtream-epg-guide')}:not(:disabled)`;
// Rempli : des émissions à l'écran, et plus aucune ligne qui attend les siennes.
const GUIDE_REMPLI =
    '.epg-guide__viewport:not(:has(.epg-guide-row__loading)) .epg-guide-row__block';

const AILLEURS = {
    va: onglet('movies'),
    jusqua: 'app-grid-list mat-card[data-poster-flight]',
};
const ACCUEIL = { va: T('bar-brand'), jusqua: '.rails-page img' };
const SOURCES = { va: onglet('m3u'), jusqua: SOURCE };

/** Six minutes de plus à l'horloge de la page : aucune réponse du guide n'est encore bonne (les essais d'écran font pareil, painted-text.helpers.ts). */
const plusTard = (page) =>
    page.evaluate(() => {
        const avant = Date.now.bind(Date);
        Date.now = () => avant() + 6 * 60000;
    });

/** « Ce soir » s'arrête à minuit, et la page l'oublie : à moins d'une demi-heure, elle passe d'abord au lendemain. La dernière émission semée commence
 * à 23:45 : elle est encore à venir six minutes plus tard. */
const loinDeMinuit = (page) =>
    page.evaluate(() => {
        const avant = Date.now.bind(Date);
        const reste = new Date(avant()).setHours(24, 0, 0, 0) - avant();
        if (reste < 30 * 60000) Date.now = () => avant() + reste + 60000;
    });

/** Une chaîne ne se choisit qu'après : son flux est arrêté avant de partir, jusqu'à la fin de la mesure. La place du compte reste à Hugo. */
let flux = null;
const sansFlux = async (page) => {
    flux ??= await arreterLesFlux(page);
};
const chaineCalme = async (page) => {
    await attendreLeCalme(page, flux);
    if (flux.partis)
        throw new Error('REFUS : un flux est parti chez le fournisseur');
};
const fermerLeGuide = async (page) => {
    const guide = page.locator('app-epg-guide');
    for (let i = 0; i < 8 && (await guide.count()); i++) {
        await page.keyboard.press('Escape');
        await page.waitForTimeout(500);
    }
    if (await guide.count())
        throw new Error('le Guide TV ne se ferme pas à Échap');
};

/** Amener à l'écran ce que l'étape d'après touche. */
const amener = (sur) => async (page) => {
    await page.locator(sur).first().scrollIntoViewIfNeeded({ timeout: 20000 });
    await page.waitForTimeout(1200);
};

module.exports = [
    // 44 (5-NOUVEAUTES-REVENUE-DES-LA-1RE-IMAGE-F4) : revenir de la fiche d'un film à ses affiches.
    ACCUEIL,
    { prepare: 'nouveautes' },
    { prepare: amener(NOUVEAUTES) },
    { va: NOUVEAUTES, jusqua: '.new-titles__grid mat-card' },
    { va: '.new-titles__grid mat-card', jusqua: FICHE },
    {
        geste: 'nouveautes-retour',
        ligne: 44,
        sur: T('workspace-header-back'),
        vu: '.new-titles__grid mat-card',
    },

    // 28 (5-FILMS-REVENU-GRANDE-IMAGE-DES-LA-1RE-IMAGE-F4) : Films jusqu'au titre de la vitrine, Séries jusqu'à sa grande image, décodée.
    { va: onglet('movies'), jusqua: VITRINE },
    ACCUEIL,
    {
        geste: 'films-retour-vitrine',
        ligne: 28,
        sur: onglet('movies'),
        vu: VITRINE,
    },
    { va: onglet('series'), jusqua: VITRINE_IMAGE },
    ACCUEIL,
    {
        geste: 'series-retour-vitrine-image',
        ligne: 28,
        sur: onglet('series'),
        vu: VITRINE_IMAGE,
    },

    // 124 (5-TELECHARGEMENTS-PLACE-LIBRE-DES-LA-1RE-IMAGE-F4) : la place libre du disque.
    { va: onglet('downloads'), jusqua: T('downloads-free-space') },
    AILLEURS,
    {
        geste: 'telechargements-place-libre',
        ligne: 124,
        sur: onglet('downloads'),
        vu: T('downloads-free-space'),
    },
    // 124 (5-TELECHARGEMENTS-DISQUE-PROGRESSION-DES-LA-1RE-IMAGE-F4) : « Sur le disque », en liste, jusqu'à « Où tu en es ». Compté : la liste
    // s'ouvre sur les plus gros, et la fenêtre mesurée (681 px de haut) peut ne montrer que des séries et des films jamais commencés.
    { va: T('downloads-tab-disk'), jusqua: T('downloads-disk') },
    { va: T('downloads-disk-view-list'), jusqua: OU_TU_EN_ES },
    AILLEURS,
    { va: onglet('downloads'), jusqua: T('downloads-tabs') },
    { va: T('downloads-tab-active'), jusqua: T('downloads-panel-active') },
    {
        geste: 'disque-ou-tu-en-es',
        ligne: 124,
        sur: T('downloads-tab-disk'),
        compte: OU_TU_EN_ES,
    },

    // 121 (5-FAVORIS-DIRECT-EN-COURS-DES-LA-1RE-IMAGE-F4) : l'émission en cours d'une de ses chaînes en favori.
    { va: onglet('favorites'), jusqua: FAVORI },
    AILLEURS,
    {
        geste: 'favoris-retour-emission',
        ligne: 121,
        sur: onglet('favorites'),
        vu: FAVORI,
        reseau: true,
    },

    // 69 (5-DIRECT-REVENU-EMISSIONS-DES-LA-1RE-IMAGE-F4) : Direct, six minutes plus tard, jusqu'à la première émission. Films d'abord : au 2e tour, la
    // liste M3U est le compte ouvert, et « Direct » irait chez elle.
    AILLEURS,
    { va: onglet('live'), jusqua: DIRECT },
    AILLEURS,
    { prepare: plusTard },
    {
        geste: 'direct-retour-emission',
        ligne: 69,
        sur: onglet('live'),
        vu: DIRECT,
        reseau: true,
    },

    // 24 (5-ACCUEIL-M3U-EN-COURS-DES-LA-1RE-IMAGE-F4) : l'émission en cours d'une chaîne M3U en favori. La rangée peut être sous l'écran : comptée.
    { va: T('bar-brand'), jusqua: ACCUEIL_M3U_VU },
    AILLEURS,
    { prepare: plusTard },
    {
        geste: 'accueil-retour-emission-m3u',
        ligne: 24,
        sur: T('bar-brand'),
        compte: ACCUEIL_M3U,
        reseau: true,
    },

    // 62 (la 8, pour 5-RECHERCHE-CE-SOIR-REVENUE-VIDE-F3) : de Films, Entrée dans la loupe vide, jusqu'à la première ligne de « Ce soir à la télé ».
    // Avant la liste M3U (80) : une fois le compte ouvert, elle ôte « Films » de la barre (workspace-bar-tabs.ts), et sa loupe n'a pas cette page
    // (run 51677667657). Un mot sans résultat, puis effacé, remplit la page une première fois.
    // Neuf : s'il rate, il le dit, et les autres gestes gardent leurs passages (measure-gestes.cjs, jouer).
    ...[
        AILLEURS,
        { prepare: loinDeMinuit },
        { va: LOUPE, mot: 'zzqqzz', jusqua: T('search-wait-ask') },
        { va: LOUPE, mot: '', jusqua: CE_SOIR },
        AILLEURS,
        { prepare: plusTard },
        {
            geste: 'recherche-rouvrir-ce-soir',
            ligne: 62,
            sur: LOUPE,
            par: 'Entree',
            vu: CE_SOIR,
            reseau: true,
        },
    ].map((etape) => ({ ...etape, neuf: true })),

    // 84 (5-GUIDE-REVENU-AU-DIRECT-REMPLI-F4) : le Guide TV lu une fois, Direct quitté pour Films, puis revenu : de son bouton à ses lignes remplies.
    // Avant la liste M3U, comme le geste d'avant ; neuf, comme lui.
    ...[
        AILLEURS,
        { va: onglet('live'), jusqua: CHAINE },
        { va: TOUTES, jusqua: `${TOUTES}.is-chosen` },
        { prepare: sansFlux },
        { va: CHAINE, jusqua: GUIDE },
        { prepare: chaineCalme },
        { va: GUIDE, jusqua: GUIDE_REMPLI },
        { prepare: fermerLeGuide },
        AILLEURS,
        { va: onglet('live'), jusqua: CHAINE },
        { va: CHAINE, jusqua: GUIDE },
        { prepare: chaineCalme },
        {
            geste: 'guide-revenu',
            ligne: 84,
            sur: GUIDE,
            vu: GUIDE_REMPLI,
            reseau: true,
        },
        { prepare: fermerLeGuide },
        AILLEURS,
    ].map((etape) => ({ ...etape, neuf: true })),

    // 80 (5-DIRECT-M3U-REVENU-EMISSIONS-DES-LA-1RE-IMAGE-F4,5-DIRECT-M3U-REVENU-LOGOS-DU-GUIDE-F4) : la liste M3U, jusqu'à la première émission, puis
    // jusqu'au premier logo venu du guide.
    SOURCES,
    { va: SOURCE, jusqua: M3U },
    SOURCES,
    { prepare: plusTard },
    { geste: 'm3u-retour-emission', ligne: 80, sur: SOURCE, vu: M3U },
    SOURCES,
    { prepare: plusTard },
    { geste: 'm3u-retour-logo', ligne: 80, sur: SOURCE, vu: M3U_LOGO },
];
