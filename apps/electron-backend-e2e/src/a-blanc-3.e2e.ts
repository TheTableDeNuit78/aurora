// THROWAWAY (window 7): one machine of the dry run, see a-blanc.ts.
import { playDry } from './a-blanc';
import { test } from './electron-test-fixtures';

test('@electron the probes of the speed measures, once each (3)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(19 * 60_000);
    await playDry(["nouv-sans-trace","nouv-bornee-trace","nouv-bloc4-trace","nouv-sans-5","nouv-bloc2-5","nouv-bloc4-5","nouv-bloc2-6","nouv-sans-6"], 3, { dataDir, request });
});
