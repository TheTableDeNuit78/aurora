// Copié de la 3 par la 6 (25 déc. 2026, 05:17), la suite « cinq » en plus. La 3, 25 déc. 2026 — les gestes comparés avant contre après sur GitHub (ab-gestes.ts les joue, juger.cjs les juge). Les étapes sont celles du PC :
// la série « rouvrir » coupée en groupes (une machine a 20 min), et les gestes de la preuve, dont le PC a déjà les deux chiffres.
//   compte : celui du faux portail ; liste : la fausse liste M3U et les faux téléchargements semés ; tours : « a-part » quand le 1er n'est pas le 2e.
'use strict';
const { VERS_LE_TEMOIN, TEMOIN } = require('./measure-gestes.cjs');
const rouvrir = require('./gestes-rouvrir.cjs');
const suite4 = require('./gestes-suite-4.cjs');
const T = (id) => `[data-test-id="${id}"]`;
const onglet = (cle) => `${T(`bar-tab-${cle}`)}, ${T(`rail-more-tab-${cle}`)}`;
const CARTE = 'app-grid-list mat-card:not(.grid-card--tile)';
const FICHE = 'app-content-hero .details__title';

/** Tout en bas, « fois » fois, chaque fois jusqu'aux cartes d'après (measure-listes.cjs, DESCENTES). */
const descendre = (fois) => async (page) => {
    for (let i = 0; i < fois; i++) {
        const avant = await page.locator(CARTE).count();
        await page.evaluate(() => {
            let e = document.querySelector('app-grid-list');
            while (
                e &&
                !(
                    e.scrollHeight > e.clientHeight + 4 &&
                    /auto|scroll/.test(getComputedStyle(e).overflowY)
                )
            )
                e = e.parentElement;
            if (e) e.scrollTop = e.scrollHeight;
        });
        await page
            .waitForFunction(
                ([sur, n]) => document.querySelectorAll(sur).length > n,
                [CARTE, avant],
                { timeout: 8000 }
            )
            .catch(() => undefined);
        await page.waitForTimeout(400);
    }
};

/** Une carte de l'écran ouverte comme au PC : jamais par « aller », qui peut ouvrir « ⋯ » et lui laisser le clavier ; l'app ignore alors Échap. */
const ouvrirUneFiche = async (page) => {
    await page.evaluate((sur) => {
        document.activeElement?.blur?.();
        const carte = [...document.querySelectorAll(sur)].find((e) => {
            const { top, bottom, width } = e.getBoundingClientRect();
            return width > 0 && bottom > top && top >= 0 && bottom <= innerHeight;
        });
        if (!carte) throw new Error('aucune carte entière à l’écran');
        carte.click();
    }, CARTE);
    await page.locator(FICHE).first().waitFor({ state: 'visible', timeout: 20000 });
    await page.waitForTimeout(1200);
    if (!(await page.evaluate(() => !!document.activeElement?.closest('app-portal-detail-shell'))))
        throw new Error('la fiche n’a pas le clavier : Échap ne la quitterait pas');
};

const catalogue = (nom, cle) => [
    { va: T('bar-brand'), jusqua: '.rails-page' },
    {
        geste: `${nom}-ouvrir`,
        ligne: 27,
        sur: onglet(cle),
        vu: CARTE,
        sousLeBord: true,
    },
    { prepare: descendre(5) },
    { prepare: ouvrirUneFiche, neuf: true },
    {
        geste: `${nom}-fiche-quitter`,
        ligne: 54,
        sur: 'body',
        par: 'Escape',
        vu: CARTE,
        neuf: true,
    },
];

/** De l'étape qui suit le geste « apres » jusqu'au geste « dernier », compris. */
const part = (apres, dernier) => {
    const place = (nom) => rouvrir.findIndex((e) => e.geste === nom);
    if (place(dernier) < 0 || (apres && place(apres) < 0))
        throw new Error(`geste inconnu : ${apres} ou ${dernier}`);
    return rouvrir.slice(apres ? place(apres) + 1 : 0, place(dernier) + 1);
};

/** Revenir sur Films (la 4e série du PC) : trié par nom, jusqu'à l'étoile d'un favori, sa fiche, puis la ligne « d'une autre langue ». */
const retour = () => {
    const ou = (juge) => {
        const i = suite4.findIndex(juge);
        if (i < 0) throw new Error('la 4e série du PC a changé');
        return i;
    };
    const langue = ou((e) => e.geste === 'films-retour-autre-langue');
    return [
        ...suite4.slice(0, 2),
        ...suite4.slice(
            ou((e) => e.prepare === 'films-par-nom'),
            ou((e) => e.prepare === 'films-par-date') + 1
        ),
        ...suite4.slice(langue - 2, langue + 1),
    ];
};

/** La souris de Hugo : elle arrive sur l'onglet, s'y pose 200 ms, l'enfonce ; le geste d'après est le clic (la sonde clique sans survoler). */
const survoler = (cle) => async (page) => {
    const envoyer = (type) =>
        page.evaluate(
            ({ sur, type }) => {
                const e = [...document.querySelectorAll(sur)].find(
                    (x) => x.getBoundingClientRect().width > 0
                );
                if (!e) throw new Error(`rien à survoler : ${sur}`);
                e.dispatchEvent(
                    new PointerEvent(type, {
                        bubbles: type !== 'pointerenter',
                        pointerType: 'mouse',
                    })
                );
            },
            { sur: onglet(cle), type }
        );
    await envoyer('pointerenter');
    await page.waitForTimeout(200);
    await envoyer('pointerdown');
    await page.waitForTimeout(80);
};
const alaSouris = (nom, cle, vu) => [
    { va: T('bar-brand'), jusqua: '.rails-page' },
    { prepare: survoler(cle) },
    {
        geste: `${nom}-ouvrir-souris`,
        ligne: 27,
        sur: onglet(cle),
        vu,
        sousLeBord: true,
    },
];

/** Une carte de l'écran sous la souris, 1,2 s comme à la main : sa fiche est demandée d'avance ; le geste d'après est le clic. */
const survolerUneCarte = (n) => async (page) => {
    await page.evaluate(
        ([sur, n]) => {
            for (const e of document.querySelectorAll('[data-ab]'))
                e.removeAttribute('data-ab');
            const carte = document.querySelectorAll(sur)[n];
            if (!carte) throw new Error(`pas de ${n + 1}e carte`);
            carte.scrollIntoView({ block: 'center' });
            carte.setAttribute('data-ab', 'ici');
        },
        [CARTE, n]
    );
    await page.waitForTimeout(800);
    await page.locator('[data-ab="ici"]').hover();
    await page.waitForTimeout(1200);
};
const quitterLaFiche = async (page) => {
    await page.keyboard.press('Escape');
    await page.locator(FICHE).first().waitFor({ state: 'hidden', timeout: 20000 });
    await page.locator(CARTE).first().waitFor({ state: 'visible', timeout: 20000 });
    await page.waitForTimeout(1200);
};
/** Deux fiches du même onglet : au 1er tour jamais ouvertes, au 2e gardées. */
const ouvrirDesFiches = (nom, cle) => [
    { va: T('bar-brand'), jusqua: '.rails-page' },
    { va: onglet(cle), jusqua: CARTE },
    ...[
        ['a', 2],
        ['b', 5],
    ].flatMap(([lettre, n]) => [
        { prepare: survolerUneCarte(n), neuf: true },
        {
            geste: `${nom}-fiche-${lettre}`,
            ligne: 27,
            sur: '[data-ab="ici"]',
            vu: FICHE,
            neuf: true,
        },
        { prepare: quitterLaFiche, neuf: true },
    ]),
];

const { listes, recherche } = require('./cinq.cjs');

const suites = {
    // 5-FILMS-COLONNE-TIREE-A-COUP-F6 : la poignée tirée de 160 px (la grille change de colonnes en route, le geste du PC) ou de 40 px (elle s'étire
    // seulement), tout en haut de Films, puis plus bas. Les rangées qui s'ajoutent au repos sont là d'abord.
    colonne: {
        compte: 'performance',
        tours: 'a-part',
        etapes: [
            { va: T('bar-brand'), jusqua: '.rails-page' },
            { va: onglet('movies'), jusqua: CARTE },
            ...['haut', 'bas'].flatMap((ou) => [
                { prepare: ou === 'bas' ? descendre(2) : (page) => page.waitForTimeout(1000), neuf: true },
                { prepare: (page) => page.waitForTimeout(4000), neuf: true },
                ...[40, 160].map((px) => ({
                    geste: `colonne-${ou}-${px}`,
                    ligne: 14,
                    sur: 'aside.context-panel .resize-handle',
                    tire: px,
                    neuf: true,
                })),
            ]),
        ],
    },
    // Le même, pour le profil : les 160 px seuls (le texte rendu par GitHub est compté).
    'colonne-profil': {
        compte: 'performance',
        tours: 'a-part',
        etapes: [
            { va: T('bar-brand'), jusqua: '.rails-page' },
            { va: onglet('movies'), jusqua: CARTE },
            ...['haut', 'bas'].flatMap((ou) => [
                { prepare: ou === 'bas' ? descendre(2) : (page) => page.waitForTimeout(1000), neuf: true },
                { prepare: (page) => page.waitForTimeout(4000), neuf: true },
                { geste: `colonne-${ou}-160`, ligne: 14, sur: 'aside.context-panel .resize-handle', tire: 160, neuf: true },
            ]),
        ],
    },
    // Les cinq gestes cédés par la 3 à la 6 (cinq.cjs) : à part, le 1er tour charge le code des pages.
    listes: {
        compte: 'performance',
        tours: 'a-part',
        etapes: listes,
    },
    recherche: {
        compte: 'performance',
        tours: 'a-part',
        etapes: recherche,
    },
    // Ouvrir une fiche : a-part, la toute première d'une séance coûte 41 à 50 ms de plus (la 4, ouvrir-serie/LU-0355.md).
    fiche: {
        compte: 'performance',
        tours: 'a-part',
        etapes: [
            ...ouvrirDesFiches('film', 'movies'),
            ...ouvrirDesFiches('serie', 'series'),
        ],
    },
    // Le tout premier clic d'une séance : l'app au repos d'abord (tout ce qu'elle prépare seule est fini).
    survol: {
        compte: 'performance',
        tours: 'a-part',
        etapes: [
            { prepare: (page) => page.waitForTimeout(4000) },
            ...alaSouris('films', 'movies', CARTE),
            ...alaSouris('series', 'series', CARTE),
            ...alaSouris(
                'direct',
                'live',
                'app-grid-list mat-card.grid-card--tile'
            ),
        ],
    },
    preuve: {
        compte: 'performance',
        tours: 'a-part',
        etapes: [
            ...catalogue('films', 'movies'),
            ...catalogue('series', 'series'),
        ],
    },
    retour: { compte: 'performance', etranger: true, etapes: retour() },
    'rouvrir-1': {
        compte: 'large',
        liste: true,
        etapes: part(null, 'series-retour-vitrine-image'),
    },
    'rouvrir-2': {
        compte: 'large',
        liste: true,
        etapes: part('series-retour-vitrine-image', 'favoris-retour-emission'),
    },
    'rouvrir-3': {
        compte: 'large',
        liste: true,
        etapes: part('favoris-retour-emission', 'recherche-rouvrir-ce-soir'),
    },
    'rouvrir-4': {
        compte: 'large',
        liste: true,
        etapes: part('recherche-rouvrir-ce-soir', 'm3u-retour-logo'),
    },
};
// Le témoin du PC, une page des Réglages que ces changements ne touchent pas, à la fin : « Films, la 1re fois » se joue ainsi depuis l'Accueil.
for (const suite of Object.values(suites))
    suite.etapes = [...suite.etapes, VERS_LE_TEMOIN, TEMOIN];
module.exports = suites;
