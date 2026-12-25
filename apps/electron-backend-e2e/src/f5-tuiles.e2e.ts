import { test } from './electron-test-fixtures';
import { mesurerLesTuiles } from './f5-tuiles.support';

// UNE MESURE JETABLE, jamais commitée (la 5, 25 déc. 2026). Des lettres
// seules, aucun nom de chaîne.
const MOTIFS = [
    {
        "q": 0.25,
        "motif": "--nnneennneennnnnnnn",
        "avant": 12,
        "apres": 10
    },
    {
        "q": 0.5,
        "motif": "--eeeneeeeennenee-en",
        "avant": 19,
        "apres": 16
    },
    {
        "q": 0.75,
        "motif": "-e-ee-enee-ee-eeneee",
        "avant": 20,
        "apres": 15
    }
];
test('@electron @aurora les tuiles vides de Direct, deux ordres (la 5, une mesure)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(900_000);
    await mesurerLesTuiles(MOTIFS, dataDir, request, test.info());
});
