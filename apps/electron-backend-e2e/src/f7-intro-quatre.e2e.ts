import { comparerLIntro } from './f7-intro.support';
import { test } from './electron-test-fixtures';

// UNE MESURE JETABLE, jamais commitée : l'app ouverte comme l'exe, avec son intro puis sans (5-MESURE-INTRO-SAUTEE-F7).
test('@electron @aurora sans intro, les mêmes temps, quatre', async ({
    dataDir,
    request,
}) => {
    await comparerLIntro('sautée', { dataDir, request });
});
