// THROWAWAY (window 8, Dec 25): never on master; one machine, see carte-ab.ts.
import { compareLaunches } from './carte-ab';
import { test } from './electron-test-fixtures';

test('@electron the launch, V0 against V1I (1)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(42 * 60_000);
    await compareLaunches(1, dataDir, request);
});
