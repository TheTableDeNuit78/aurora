// JETABLE (window 8, 25 Dec 2026): never on master.
import { test } from './electron-test-fixtures';
import { jouerLeBanc } from './molette-jetable.helpers';

test('@electron @xtream Films under the wheel: the fade, the scroller, the hover, everything', async ({
    dataDir,
    request,
}) => {
    await jouerLeBanc(dataDir, request, [
        'base',
        'lettres-fondu',
        'defile-a-part',
        'sans-survol',
        'tout',
    ]);
});
