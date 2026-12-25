// JETABLE (window 8, 25 Dec 2026): never on master.
import { test } from './electron-test-fixtures';
import { jouerLeBanc } from './molette-jetable.helpers';

test('@electron @xtream Films under the wheel, no card lit on the way: four ways', async ({
    dataDir,
    request,
}) => {
    await jouerLeBanc(dataDir, request, [
        'base',
        'pile',
        'sans-survol',
        'etoile',
    ]);
});
