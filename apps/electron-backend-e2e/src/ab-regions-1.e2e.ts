// THROWAWAY (window 3): one machine, see ab-regions.ts.
import { test } from './electron-test-fixtures';
import { weighScreens } from './ab-regions';

test('@electron what each box of a screen costs (1)', async ({
    dataDir,
    request,
}) => weighScreens(1, dataDir, request));
