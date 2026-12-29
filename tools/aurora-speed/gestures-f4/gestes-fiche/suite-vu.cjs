// La 4, 22 déc. 2026, 20:08 — la suite « vu » de measure-fiches.cjs (FICHES_SUITE=vu) : les gestes que mes tâches de la série 5 changent et que
// personne ne mesure. À PART, pour que les 33 gestes d'une fiche restent les mêmes d'un exe à l'autre.
//   24  « Marquer comme vu » et « Retirer » d'une carte de « Reprendre »      5-ACCUEIL-VU-AU-CLIC-F4, 5-ACCUEIL-RETIRER-UNE-CARTE-AU-CLIC-F4
//   42  « Copier le lien » d'une carte de Films                               5-FILMS-COPIER-LIEN-DEJA-SU-F4
//   56  « Vu » d'un épisode et d'une saison, 58 d'une série entière           5-VU-AU-CLIC-F4
// DÉJÀ À LA 1 (measure-gestes.cjs), pas refaits : « Vu » d'une carte de Films (films-menu-vu), « Vu » d'une fiche de film (fiche-vu), ouvrir et
// fermer ces menus.
// Tout s'écrit dans la COPIE du profil, remise à chaque passage : aucun titre de Hugo n'est marqué ni retiré.
// « Copier le lien » : l'adresse porte son mot de passe. La sonde remplace la copie dans la page AVANT le premier geste (sansPressePapiers) et ne
// garde que le nombre de fois ; son presse-papiers n'est jamais touché. Pas remplacée : rien ne part.
'use strict';
const { TEMOIN, VERS_LE_TEMOIN } = require('../gestes-temoin.cjs');
const REPRENDRE = '[data-test-id="dashboard-continue-watching-rail"]';
const MENU = '.mat-mdc-menu-panel';
const action = (icone) =>
    `${MENU} [mat-menu-item]:has([data-mat-icon-name="${icone}"])`;
const CARTE = 'app-grid-list mat-card:not(.grid-card--tile)';
const MENU_CARTE = '.catalog-card-menu-panel';
const PLUS = '.more-menu[role="menu"]';
const EPISODE = 'app-episode-item';
const VUS = '[data-testid="episode-watched-toggle"][aria-pressed="true"]';
const SAISON = '[data-testid="toggle-season-watched"]';
const SERIE = `${PLUS} [data-menu-item="series-watched"]`;

// En plus des champs de measure-fiches.cjs —
//   va, defiler : amené au milieu de l'écran d'abord ; va, par: 'menu' : le clic droit, la souris posée 0,3 s sur la carte avant ;
//   repos : le temps laissé après l'arrivée (1,5 s sinon) ; pret : attendu avant le geste, hors du temps mesuré ;
//   copie : le lien doit être parti vers la copie (remplacée), sinon le message lu serait celui d'un échec.
module.exports = [
    VERS_LE_TEMOIN,
    TEMOIN,
    { va: '[data-test-id="bar-brand"]', jusqua: `${REPRENDRE} .rail__card` },
    // Une carte à la barre d'avancement : « Marquer comme vu » n'est au menu que d'un titre commencé. Un film s'en va, une série passe à
    // l'épisode suivant : dans les deux cas, le texte de la rangée change.
    {
        va: `${REPRENDRE} .rail__card:has(.rail__art-progress) .rail__action-trigger`,
        defiler: true,
        jusqua: MENU,
        repos: 700,
    },
    {
        geste: 'accueil-carte-vu',
        ligne: 24,
        sur: action('check_circle'),
        change: `${REPRENDRE} .rail__card`,
    },
    {
        va: `${REPRENDRE} .rail__card .rail__action-trigger`,
        defiler: true,
        jusqua: MENU,
        repos: 700,
    },
    {
        geste: 'accueil-carte-retirer',
        ligne: 24,
        sur: action('delete'),
        change: `${REPRENDRE} .rail__card`,
    },

    {
        va: '[data-test-id="bar-tab-movies"], [data-test-id="rail-more-tab-movies"]',
        jusqua: CARTE,
    },
    // La grille de Films commence sous le bord de la fenêtre mesurée (681 px de haut) : sans « defiler », le menu s'ouvrirait hors de l'écran.
    { va: CARTE, par: 'menu', defiler: true, jusqua: MENU_CARTE, repos: 700 },
    {
        geste: 'films-copier-lien',
        ligne: 42,
        sur: '[data-test-id="catalog-card-copy-link"]',
        vu: '.app-toast',
        copie: true,
    },

    // La série aux saisons les plus nombreuses de la copie (choisir-fiches.cjs) : « tout vu » y écrit le plus de lignes.
    {
        fiche: 'serie',
        jusqua: 'app-content-hero .details__title',
        puis: EPISODE,
    },
    {
        geste: 'episode-vu',
        ligne: 56,
        sur: '[data-testid="episode-watched-toggle"][aria-pressed="false"]',
        defiler: true,
        bascule: 'aria-pressed',
    },
    {
        geste: 'episode-pas-vu',
        ligne: 56,
        sur: VUS,
        defiler: true,
        bascule: 'aria-pressed',
    },
    {
        geste: 'saison-vue',
        ligne: 56,
        sur: SAISON,
        pret: `${SAISON}:not([disabled])`,
        defiler: true,
        bascule: 'aria-pressed',
    },
    {
        geste: 'saison-pas-vue',
        ligne: 56,
        sur: SAISON,
        pret: `${SAISON}:not([disabled])`,
        defiler: true,
        bascule: 'aria-pressed',
    },
    {
        va: '[data-testid="series-more-menu"]',
        defiler: true,
        jusqua: PLUS,
        repos: 700,
    },
    {
        geste: 'serie-vue',
        ligne: 58,
        sur: SERIE,
        pret: `${SERIE}:not([disabled])`,
        compte: VUS,
    },
    {
        va: '[data-testid="series-more-menu"]',
        defiler: true,
        jusqua: PLUS,
        repos: 700,
    },
    {
        geste: 'serie-pas-vue',
        ligne: 58,
        sur: SERIE,
        pret: `${SERIE}:not([disabled])`,
        compte: VUS,
    },
    { va: '[data-test-id="bar-brand"]', jusqua: '.rails-page img' },
];
