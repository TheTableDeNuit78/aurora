// THROWAWAY (window 5): one machine, see ab-versions.ts.
import { compareVersions } from './ab-versions';
import { test } from './electron-test-fixtures';

test('@electron Series opened again, five hours of Dec 22 (4)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(33 * 60_000);
    await compareVersions(4, dataDir, request);
});
