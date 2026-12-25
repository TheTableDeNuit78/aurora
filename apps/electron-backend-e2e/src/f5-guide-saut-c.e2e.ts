// THROWAWAY (window 5, 25 Dec 2026), never on master: a measure (f5-guide-saut.support.ts).
import { test } from './electron-test-fixtures';
import { jouer } from './f5-guide-saut.support';

test('@electron @xtream the TV guide scrolled (saut), what this PC knows read at once or once it is still, against as before, machine 3', async ({
    dataDir,
    request,
}) => {
    await jouer(dataDir, request, 'saut');
});
