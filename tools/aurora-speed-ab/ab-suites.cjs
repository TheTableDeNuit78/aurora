// La 3, 25 déc. 2026 — les gestes comparés avant contre après sur GitHub (ab-gestes.ts les joue, juger.cjs les juge). Les étapes sont celles du PC :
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

/** Un geste de la 4e série du PC, avec les « avant » étapes qui y mènent. */
const part4 = (nom, avant) => {
    const i = suite4.findIndex((e) => e.geste === nom);
    if (i < avant || suite4.slice(i - avant, i).some((e) => !e.va))
        throw new Error(`la 4e série du PC a changé : ${nom}`);
    return suite4.slice(i - avant, i + 1);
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

const suites = {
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
    // Films seul, l'app posée : des tours courts, donc plus de lancements pour un petit écart (accueil-code, 25 déc. 2026, 05:29).
    'premier-films': {
        compte: 'performance',
        tours: 'a-part',
        etapes: [
            { prepare: (page) => page.waitForTimeout(4000) },
            ...alaSouris('films', 'movies', CARTE),
        ],
    },
    // Les clics du PC dans leur ordre (tools/aurora-speed/measure.cjs, « tousLesTours ») : 2 s après l'Accueil, Films, Séries, puis Direct,
    // 2 s entre chaque ; le 1er et le 2e tour dans le même lancement (la 7, 25 déc. 2026, 08:14, direct-monte/ETAT.md).
    'direct-comme-au-pc': {
        compte: 'performance',
        tours: 'a-part',
        etapes: [
            { prepare: (page) => page.waitForTimeout(2000) },
            { va: onglet('movies'), jusqua: CARTE },
            { prepare: (page) => page.waitForTimeout(2000) },
            { va: onglet('series'), jusqua: CARTE },
            { prepare: (page) => page.waitForTimeout(2000) },
            {
                geste: 'direct-ouvrir',
                ligne: 27,
                sur: onglet('live'),
                vu: 'app-grid-list mat-card.grid-card--tile',
                sousLeBord: true,
            },
            { prepare: (page) => page.waitForTimeout(2000) },
            { va: T('bar-brand'), jusqua: '.rails-page' },
        ],
    },
    'premier-direct': {
        compte: 'performance',
        tours: 'a-part',
        etapes: [
            { prepare: (page) => page.waitForTimeout(4000) },
            ...alaSouris('direct', 'live', 'app-grid-list mat-card.grid-card--tile'),
            ...alaSouris('films', 'movies', CARTE),
        ],
    },
    'premier-series': {
        compte: 'performance',
        tours: 'a-part',
        etapes: [
            { prepare: (page) => page.waitForTimeout(4000) },
            ...alaSouris('series', 'series', CARTE),
            ...alaSouris('films', 'movies', CARTE),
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
    // La même, chaque tour à part : les Réglages ne s'ouvrent qu'à la fin du 1er (la 7, 25 déc. 2026, 06:22, retour-bloc/).
    'retour-part': { compte: 'performance', etranger: true, tours: 'a-part', etapes: retour() },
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
    // Demandée par la 8 (25 déc. 2026, 07:45) : revenir sur Direct jusqu'à « … dans tes favoris » (gestes-suite-4.cjs, 69).
    'direct-favoris': {
        compte: 'large',
        liste: true,
        etapes: part4('direct-retour-compte-favoris', 2),
    },
};
// Le témoin du PC, une page des Réglages que ces changements ne touchent pas, à la fin : « Films, la 1re fois » se joue ainsi depuis l'Accueil.
for (const suite of Object.values(suites))
    suite.etapes = [...suite.etapes, VERS_LE_TEMOIN, TEMOIN];
module.exports = suites;
