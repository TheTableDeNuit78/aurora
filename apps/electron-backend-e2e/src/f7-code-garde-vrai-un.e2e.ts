import { mesurer } from './f7-code-garde.support';
import { test } from './electron-test-fixtures';

// UNE MESURE JETABLE, jamais commitée : une part (5-CODE-JETE-APRES-3-MIN-F7).
test('@electron @aurora le code gardé, vrai-un', async ({
    dataDir,
    request,
}) => {
    await mesurer(['exe', 'gardé'], true, { dataDir, request });
});
