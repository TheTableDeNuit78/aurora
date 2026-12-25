// THROWAWAY (window 8, Dec 25): never on master; one machine, see eclair.ts.
import { filmLaunches } from './eclair';
import { test } from './electron-test-fixtures';

test('@electron the splash kept until the intro, filmed (1)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(40 * 60_000);
    await filmLaunches(1, dataDir, request);
});
