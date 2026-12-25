// THROWAWAY (window 8, 25 Dec 2026), never on master: a measure (f8-guide-molette.support.ts).
import { test } from './electron-test-fixtures';
import { jouer } from './f8-guide-molette.support';

test('@electron @xtream the wheel over the TV guide, one thing stopped at a time, machine 1', async ({
    dataDir,
    request,
}) => {
    await jouer(dataDir, request);
});
