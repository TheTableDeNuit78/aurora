// THROWAWAY (window 4): one machine, see ab-vitrine.ts.
import { compareShowcase } from './ab-vitrine';
import { test } from './electron-test-fixtures';

test('@electron the showcase opened again, five ways, « sans » (1)', async ({
    dataDir,
    request,
}) => compareShowcase('sans', 1, dataDir, request));
