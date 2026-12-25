import { regarderLesRamassages } from './f7-code-attente.support';
import { test } from './electron-test-fixtures';

// UNE MESURE JETABLE, jamais commitée : le code préparé d'avance, trois minutes plus tard (5-CODE-JETE-APRES-3-MIN-F7).
test('@electron @aurora le code après l’attente, repos', async ({
    dataDir,
    request,
}) => {
    await regarderLesRamassages({ dataDir, request });
});
