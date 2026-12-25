// THROWAWAY (window 8, 25 Dec 2026), never on master: a measure (f8-cran-guide.support.ts).
import { test } from './electron-test-fixtures';
import { jouer } from './f8-cran-guide.support';

test('@electron @xtream each wheel notch the first time down the TV guide, a provider that takes 100 ms, machine 1', async ({
    dataDir,
    request,
}) => {
    await jouer(dataDir, request, 100);
});
