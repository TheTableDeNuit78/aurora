// THROWAWAY (window 5, 25 Dec 2026), never on master: what still moves once the TV guide is closed (f5-guide-ferme.support.ts).
import { test } from './electron-test-fixtures';
import { jouer } from './f5-guide-ferme.support';

test('@electron @xtream names what still moves once the TV guide is closed, with the provider alone', async ({
    dataDir,
    request,
}) => {
    await jouer(dataDir, request, false);
});
