// JETABLE (window 8, 25 Dec 2026): never on master.
import { test } from './electron-test-fixtures';
import { jouerLeBanc } from './molette-jetable.helpers';

test('@electron @xtream Films under the wheel, no card lit on the way: four ways, in another order', async ({
    dataDir,
    request,
}) => {
    await jouerLeBanc(dataDir, request, [
        'etoile',
        'sans-survol',
        'pile',
        'base',
    ]);
});
