import { comparerLesReglages } from './f7-reglages.support';
import { test } from './electron-test-fixtures';

// UNE MESURE JETABLE, jamais commitée : les pages des Réglages, l'app ouverte avec son intro puis sans (5-MESURE-INTRO-SAUTEE-F7).
test('@electron @aurora les pages des Réglages sans intro, quatre', async ({
    dataDir,
    request,
}) => {
    await comparerLesReglages('sautée', { dataDir, request });
});
