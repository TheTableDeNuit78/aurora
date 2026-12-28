// THROWAWAY (window 1, 28 Dec 2026), never on master: a measure (f1-avance.support.ts).
import { test } from './electron-test-fixtures';
import { jouer } from './f1-avance.support';

test('@electron @xtream the first search of a launch, its database asked ahead (3)', async ({
    dataDir,
    request,
}) => {
    await jouer(dataDir, request, 2);
});
