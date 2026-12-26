// THROWAWAY (window 8, 26 Dec 2026), never on master: a measure (f8-bascule.support.ts).
import { test } from './electron-test-fixtures';
import { jouer } from './f8-bascule.support';

test('@electron @xtream the window changes painter over the tiles of Direct (2)', async ({
    dataDir,
    request,
}) => {
    await jouer(dataDir, request, 1);
});
