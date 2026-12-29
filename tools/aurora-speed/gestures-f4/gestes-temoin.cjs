// La 4, 22 déc. 2026, 22:52 — le témoin de mes sondes : une page des Réglages qu'on ouvre. Joué à chaque tour de chaque suite, il dit si la machine est
// chargée ; aucun commit de la série 5 ne change ce geste (vu dans git le 22 déc.).
// Sans lui, « vu », « telechargement » et « places » n'avaient que des gestes que la série 5 change : la lenteur revenue sur le témoin se serait lue
// « machine chargée, à refaire », chaque nuit, et son verrou ne serait jamais tombé.
'use strict';
const VERS_LE_TEMOIN = {
    va: '[data-test-id="bar-settings"]',
    jusqua: '[data-test-id="settings-overview-summary"]',
};
/** La 1re carte du sommaire, toujours à l'écran ; le titre d'une page y ramène, et n'est un lien que là. */
const TEMOIN = {
    geste: 'reglages-page',
    ligne: 141,
    nom: 'Réglages, ouvrir la page Général',
    sur: '[data-test-id="settings-section-general"]',
    vu: '[data-test-id="settings-open-overview"]',
};

module.exports = { TEMOIN, VERS_LE_TEMOIN };
