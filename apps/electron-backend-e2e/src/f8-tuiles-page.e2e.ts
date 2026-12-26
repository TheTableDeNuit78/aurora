// THROWAWAY (window 8, 26 Dec 2026), never on master: a measure (f8-page.support.ts).
import { test } from './electron-test-fixtures';
import { jouer } from './f8-page.support';

test('@electron @xtream the page of Direct, with multisampling and without', async ({
    dataDir,
    request,
}) => {
    await jouer(dataDir, request);
});
