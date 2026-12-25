// THROWAWAY (window 7): one machine of the dry run, see a-blanc.ts.
import { playDry } from './a-blanc';
import { test } from './electron-test-fixtures';

test('@electron the probes of the speed measures, once each (1)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(19 * 60_000);
    await playDry(["molette-sans-1","molette-mesurees-1","molette-fixees-1","molette-fixees-2","molette-mesurees-2","molette-sans-2"], 1, { dataDir, request });
});
