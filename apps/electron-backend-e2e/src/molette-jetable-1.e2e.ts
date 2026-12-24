// JETABLE (window 8, 25 Dec 2026): never on master.
import { test } from './electron-test-fixtures';
import { jouerLeBanc } from './molette-jetable.helpers';

test('@electron @xtream Films under the wheel: the letters, the veil at rest, the frame', async ({
    dataDir,
    request,
}) => {
    await jouerLeBanc(dataDir, request, ['base', 'lettres', 'repos', 'coupe']);
});
