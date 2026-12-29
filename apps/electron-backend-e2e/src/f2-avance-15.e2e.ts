// THROWAWAY (window 2, 29 Dec 2026), never on master: a measure (f2-avance.support.ts).
import { test } from './electron-test-fixtures';
import { jouer } from './f2-avance.support';

test('@electron @xtream the first search of a launch, its database asked ahead (15)', async ({
    dataDir,
    request,
}) => {
    await jouer(dataDir, request, 14);
});
