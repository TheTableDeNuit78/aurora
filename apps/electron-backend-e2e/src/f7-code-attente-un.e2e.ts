import { mesurerApresLAttente } from './f7-code-attente.support';
import { test } from './electron-test-fixtures';

// UNE MESURE JETABLE, jamais commitée : le code préparé d'avance, trois minutes plus tard (5-CODE-JETE-APRES-3-MIN-F7).
test('@electron @aurora le code après l’attente, un', async ({
    dataDir,
    request,
}) => {
    await mesurerApresLAttente(
        [
            { liste: 'exe', gardes: [false, true] },
            { liste: 'partout', gardes: [false, true] },
        ],
        { dataDir, request }
    );
});
