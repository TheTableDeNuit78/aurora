// THROWAWAY (window 7): one machine of the dry run, see a-blanc.ts.
import { playDry } from './a-blanc';
import { test } from './electron-test-fixtures';

test('@electron the probes of the speed measures, once each (2)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(19 * 60_000);
    await playDry(["nouv-bloc4-3","nouv-deux-3","nouv-sans-3","nouv-bornee-3","nouv-bornee-4","nouv-sans-4","nouv-deux-4","nouv-bloc4-4"], 2, { dataDir, request });
});
