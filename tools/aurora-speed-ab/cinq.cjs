// La 6, 25 déc. 2026, 05:18 ; refait à 06:20 en deux suites — les cinq gestes à 80 ms ou plus cédés par la 3 (ETAT.md) : leurs étapes, prises par ab-suites.cjs.
// Les gestes d'origine : tools/aurora-speed/measure-listes.cjs, 68-77, 205-255 et 264-331. Tous « neufs » : l'un raté, il se dit, les autres restent bons.
// Le premier jet s'est fait couper à 20 min : deux repères qui ne viennent jamais, attendus 20 et 30 s à chaque tour (ETAT.md, « 06:20 »).
//   « 012 » : 200 titres au plus rendus par la base, et ce compte a 60 000 chaînes : elles prennent toutes les places, pas un film. Pour ouvrir un titre : « Movie 0012 ».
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
/** « En cours » vide a son propre écran, jamais VIDE (category-content-view.component.html:683) ; en erreur, son bouton n'a pas cette classe. */
const RIEN_EN_COURS = '.watch-filter-state .watch-filter-clear.is-primary';
const DES_CHAINES = '012';
const DES_FILMS = 'Movie 0012';

/** Huit secondes au plus : un repère qui ne vient pas coûte une étape, plus jamais le passage. */
const attendre = (page, sur, state = 'visible') =>
    page.locator(sur).first().waitFor({ state, timeout: 8000 });

/** « En cours » choisi : rien de commencé, la liste est vide. « Tous » se remet par un bouton à moi : la sonde ne sait pas choisir dans une liste. */
const choisirEnCours = async (page) => {
    await attendre(page, VUS, 'attached');
    await page.evaluate((sur) => {
        const choisir = (valeur) => {
            const choix = document.querySelector(sur);
            choix.value = valeur;
            choix.dispatchEvent(new Event('change', { bubbles: true }));
        };
        document.querySelector('#f6-tous')?.remove();
        const bouton = document.createElement('button');
        bouton.id = 'f6-tous';
        bouton.style.cssText =
            'position:fixed;left:0;bottom:0;width:12px;height:12px;z-index:99999';
        bouton.addEventListener('click', () => choisir(''));
        document.body.append(bouton);
        choisir('in-progress');
    }, VUS);
    await attendre(page, RIEN_EN_COURS);
    await page.waitForTimeout(1200);
};

const listes = [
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
        // « Tous » remis d'office : le geste d'avant raté, la liste resterait sur « En cours », et celui-ci tomberait avec lui.
        prepare: async (page) => {
            await page.evaluate(() => {
                const bouton = document.querySelector('#f6-tous');
                bouton?.click();
                bouton?.remove();
            });
            await attendre(page, CARTE);
            await page.locator(LISTE).fill('zzqxzzqx', { timeout: 8000 });
            await attendre(page, VIDE);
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
];

const recherche = [
    { va: T('bar-brand'), jusqua: '.rails-page' },
    { va: onglet('movies'), jusqua: CARTE },
    { va: CHAMP, mot: DES_CHAINES, jusqua: RESULTAT, neuf: true },
    {
        // Les chaînes ôtées, d'abord bien là : le geste d'après les remet.
        prepare: async (page) => {
            await attendre(page, CHAINE, 'attached');
            await page
                .locator(CHAINES)
                .first()
                .evaluate((e) => e.click());
            await attendre(page, CHAINE, 'detached');
            await attendre(page, TITRE, 'attached');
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
    // Des films seulement, cinquante : la fiche d'un titre, jamais une chaîne (elle ouvrirait le Direct).
    { va: CHAMP, mot: DES_FILMS, jusqua: TITRE, neuf: true },
    {
        prepare: async (page) => {
            await page.evaluate((sur) => {
                document.activeElement?.blur?.();
                const titre = document.querySelector(sur);
                if (!titre) throw new Error('aucun titre à ouvrir');
                titre.click();
            }, TITRE);
            await attendre(page, FICHE);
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
    { va: CHAMP, mot: DES_FILMS, jusqua: RESULTAT, neuf: true },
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
module.exports = { listes, recherche };
