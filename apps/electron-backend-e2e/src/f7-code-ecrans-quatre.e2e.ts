import { mesurerLesEcrans } from './f7-code-ecrans.support';
import { test } from './electron-test-fixtures';

// UNE MESURE JETABLE, jamais commitée : chaque écran ouvert pour la première fois (5-LECTEUR-1RE-FOIS-CODE-COMPILE-F7).
test('@electron @aurora le code de chaque écran, quatre', async ({
    dataDir,
    request,
}) => {
    await mesurerLesEcrans(['partout', 'exe', 'exe', 'partout'], 3, {
        dataDir,
        request,
    });
});
