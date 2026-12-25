// THROWAWAY (window 7): one machine of the dry run, see a-blanc.ts.
import { playDry } from './a-blanc';
import { test } from './electron-test-fixtures';

test('@electron the probes of the speed measures, once each (6)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(19 * 60_000);
    await playDry(["cadre-court-m6","cadre-fixe-m6"], 6, { dataDir, request });
});
