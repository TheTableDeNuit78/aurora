// La 6, 25 déc. 2026, 05:18 — les cinq gestes à 80 ms ou plus cédés par la 3 (ETAT.md) : leurs étapes, prises par ab-suites.cjs.
// Les gestes d'origine : tools/aurora-speed/measure-listes.cjs, 68-77, 205-255 et 264-331. Tous « neufs » : l'un raté, il se dit, les autres restent bons.
// Le mot : « 012 », des chaînes, des films et des séries du compte « performance » (« FR - Performance Movie 000012 »).
'use strict';
const T = (id) => `[data-test-id="${id}"]`;
const onglet = (cle) => `${T(`bar-tab-${cle}`)}, ${T(`rail-more-tab-${cle}`)}`;
const CARTE = 'app-grid-list mat-card:not(.grid-card--tile)';
const CHAMP = '#workspace-shell-search-input';
const RESULTATS = 'app-search-layout .results-container';
const RESULTAT = `${RESULTATS} .content-card__activation`;
const TITRE = `${RESULTATS} app-content-card:not(:has(.type-badge.live)) .content-card__activation`;
const CHAINE = `${RESULTATS} .type-badge.live`;
const CHAINES = 'app-search-layout .type-filters mat-checkbox input';
const RECENTE = T('recent-search');
const FICHE = 'app-content-hero .details__title';
const VUS = T('catalog-watch-select');
const LISTE = T('catalog-list-search');
const VIDE = T('catalog-empty');
const MOT = '012';

const visible = (page, sur) =>
    page
        .locator(sur)
        .first()
        .waitFor({ state: 'visible', timeout: 20000 });

/** « En cours » choisi : rien de commencé, la liste est vide. « Tous » se remet par un bouton à moi : la sonde ne sait pas choisir dans une liste. */
const choisirEnCours = async (page) => {
    await page.locator(VUS).selectOption('in-progress');
    await visible(page, VIDE);
    await page.evaluate((sur) => {
        document.querySelector('#f6-tous')?.remove();
        const bouton = document.createElement('button');
        bouton.id = 'f6-tous';
        bouton.style.cssText =
            'position:fixed;left:0;bottom:0;width:12px;height:12px;z-index:99999';
        bouton.addEventListener('click', () => {
            const choix = document.querySelector(sur);
            choix.value = '';
            choix.dispatchEvent(new Event('change', { bubbles: true }));
        });
        document.body.append(bouton);
    }, VUS);
    await page.waitForTimeout(1200);
};

const cinq = [
    { va: T('bar-brand'), jusqua: '.rails-page' },
    { va: onglet('movies'), jusqua: CARTE },
    { prepare: choisirEnCours, neuf: true },
    {
        geste: 'films-vus-tous',
        ligne: 37,
        sur: '#f6-tous',
        vu: CARTE,
        sousLeBord: true,
        neuf: true,
    },
    {
        prepare: async (page) => {
            await page.evaluate(() =>
                document.querySelector('#f6-tous')?.remove()
            );
            await page.locator(LISTE).fill('zzqxzzqx');
            await visible(page, VIDE);
            await page.waitForTimeout(1200);
        },
        neuf: true,
    },
    {
        geste: 'films-liste-effacer',
        ligne: 38,
        sur: LISTE,
        par: 'ecrire',
        texte: '',
        vu: CARTE,
        sousLeBord: true,
        neuf: true,
    },
    { va: CHAMP, mot: MOT, jusqua: RESULTAT, neuf: true },
    {
        // Les chaînes ôtées, d'abord bien là : le geste d'après les remet.
        prepare: async (page) => {
            await page
                .locator(CHAINE)
                .first()
                .waitFor({ state: 'attached', timeout: 20000 });
            await page.locator(CHAINES).first().evaluate((e) => e.click());
            await page
                .locator(CHAINE)
                .first()
                .waitFor({ state: 'detached', timeout: 20000 });
            await page.waitForTimeout(1200);
        },
        neuf: true,
    },
    {
        geste: 'recherche-filtre-remettre',
        ligne: 65,
        sur: CHAINES,
        vu: CHAINE,
        sousLeBord: true,
        neuf: true,
    },
    {
        // Un titre, jamais une chaîne : elle ouvrirait le Direct.
        prepare: async (page) => {
            await page.locator(TITRE).first().scrollIntoViewIfNeeded();
            await page.waitForTimeout(800);
            await page.evaluate((sur) => {
                document.activeElement?.blur?.();
                document.querySelector(sur).click();
            }, TITRE);
            await visible(page, FICHE);
            await page.waitForTimeout(1200);
        },
        neuf: true,
    },
    {
        geste: 'recherche-resultat-retour',
        ligne: 65,
        sur: 'body',
        par: 'Escape',
        vu: RESULTAT,
        neuf: true,
    },
    // Le mot reste 2,5 s : l'app ne garde une recherche dans les récentes qu'après 2 s.
    { va: CHAMP, mot: MOT, jusqua: RESULTAT, neuf: true },
    { prepare: (page) => page.waitForTimeout(2500), neuf: true },
    { va: CHAMP, mot: '', jusqua: RECENTE, neuf: true },
    {
        geste: 'recherche-recente-relancer',
        ligne: 64,
        sur: `${RECENTE} .recente__terme`,
        vu: RESULTAT,
        sousLeBord: true,
        neuf: true,
    },
];
module.exports = cinq;
