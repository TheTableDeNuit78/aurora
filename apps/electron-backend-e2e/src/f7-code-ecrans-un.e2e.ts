import { mesurerLesEcrans } from './f7-code-ecrans.support';
import { test } from './electron-test-fixtures';

// UNE MESURE JETABLE, jamais commitée : chaque écran ouvert pour la première fois (5-LECTEUR-1RE-FOIS-CODE-COMPILE-F7).
test('@electron @aurora le code de chaque écran, un', async ({
    dataDir,
    request,
}) => {
    await mesurerLesEcrans(['exe', 'partout', 'partout', 'exe'], 0, {
        dataDir,
        request,
    });
});
