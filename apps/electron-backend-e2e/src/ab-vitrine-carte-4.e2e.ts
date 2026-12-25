// THROWAWAY (window 4): one machine, see ab-vitrine.ts.
import { compareShowcase } from './ab-vitrine';
import { test } from './electron-test-fixtures';

test('@electron the showcase opened again, five ways, « carte » (4)', async ({
    dataDir,
    request,
}) => compareShowcase('carte', 4, dataDir, request));
