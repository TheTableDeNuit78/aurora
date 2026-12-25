import { test } from './electron-test-fixtures';
import { comparerLesFeuilles } from './f7-guide-feuilles.support';

// UNE MESURE JETABLE, jamais commitée (5-GUIDE-FEUILLES-DE-DIRECT-F7).
test('@electron @aurora le Guide TV, ses feuilles gardées ou non (2)', async ({
    dataDir,
    request,
}) => comparerLesFeuilles(2, dataDir, request));
