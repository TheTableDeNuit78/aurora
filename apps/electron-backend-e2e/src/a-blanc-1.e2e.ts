// THROWAWAY (window 7): one machine of the dry run, see a-blanc.ts.
import { playDry } from './a-blanc';
import { test } from './electron-test-fixtures';

test('@electron the probes of the speed measures, once each (1)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(19 * 60_000);
    await playDry(["nouv-sans-1","nouv-bornee-1","nouv-bloc4-1","nouv-deux-1","nouv-deux-2","nouv-bloc4-2","nouv-bornee-2","nouv-sans-2"], 1, { dataDir, request });
});
