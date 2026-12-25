// La 1, 25 déc. 2026, 04:25 — LA SUITE COURTE DE « UN TIERS PLUS LENTS » (5-GESTES-UN-TIERS-PLUS-LENTS-DEPUIS-LE-24-F1, Hugo #2910).
// Rien de neuf : des étapes prises telles quelles dans gestes-suite-2.cjs, dans leur ordre ; le témoin (reglages-page) est mis devant par measure-gestes.cjs.
// Un geste renommé ou parti de la suite 2 fait tomber ce fichier, au lieu de mesurer moins sans le dire.
//   GESTES_SUITE=tiers SPEED_PROBE=measure-gestes.cjs bash pass.sh …      (preuve.sh, à côté)
'use strict';
const SUITE_2 = require('./gestes-suite-2.cjs');
const T = (id) => `[data-test-id="${id}"]`;
const geste = (nom) => {
    const trouves = SUITE_2.filter((e) => e.geste === nom);
    if (trouves.length !== 1)
        throw new Error(`${nom} : ${trouves.length} fois dans la suite 2`);
    return trouves[0];
};
const aller = (sur) => {
    const trouves = SUITE_2.filter((e) => e.va === sur);
    if (trouves.length !== 1)
        throw new Error(`aller à ${sur} : ${trouves.length} fois dans la suite 2`);
    return trouves[0];
};

module.exports = [
    aller(T('bar-brand')),
    geste('accueil-vider-question'),
    geste('accueil-tout-effacer'),
    geste('accueil-annuler'),
    aller(T('bar-settings')),
    geste('reglages-page-general'),
    geste('reglages-page-playback'),
    geste('reglages-page-tmdb'),
    // Le 2e tour part de l'Accueil, comme dans la suite 2 (elle quitte les Réglages par le logo) ; rien n'est changé ici : aucune question.
    aller(T('bar-brand')),
];
