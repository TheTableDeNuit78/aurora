import { test } from './electron-test-fixtures';
import { compterLesGestes } from './f5-comptes.support';

test('@electron @aurora les comptes de la machine 2 (la 5, une mesure)', async ({
    dataDir,
    request,
}, info) => {
    test.setTimeout(900_000);
    await compterLesGestes(dataDir, request, info);
});
