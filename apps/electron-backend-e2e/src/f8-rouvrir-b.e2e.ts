import { test } from './electron-test-fixtures';
import { mesurerLesFacons } from './f8-rouvrir.support';

// UNE MESURE JETABLE, jamais commitée (la 8, 25 déc. 2026).
test('@electron @aurora le Guide TV rouvert, jeté ou gardé, machine b (la 8, une mesure)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(900_000);
    await mesurerLesFacons(dataDir, request, test.info());
});
