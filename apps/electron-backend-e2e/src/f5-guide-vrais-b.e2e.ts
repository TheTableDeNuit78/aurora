// THROWAWAY (window 5, 25 Dec 2026), never on master: a measure (f5-guide-saut.support.ts).
import { test } from './electron-test-fixtures';
import { jouer } from './f5-guide-saut.support';

test('@electron @xtream the TV guide still again (vrais), the rows on screen read ahead of the hidden ones, against as before, machine 2', async ({
    dataDir,
    request,
}) => {
    await jouer(dataDir, request, 'vrais');
});
