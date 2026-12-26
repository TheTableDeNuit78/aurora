// THROWAWAY (window 8, 26 Dec 2026), never on master: a measure (f8-planb.support.ts).
import { test } from './electron-test-fixtures';
import { jouer } from './f8-planb.support';

test('@electron @xtream the window changes painter, its drawings made at rest (1)', async ({
    dataDir,
    request,
}) => {
    await jouer(dataDir, request, 0);
});
