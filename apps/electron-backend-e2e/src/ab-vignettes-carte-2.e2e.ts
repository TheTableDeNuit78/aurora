// THROWAWAY (window 5): one machine, see ab-vignettes.ts.
import { compareThumbnails } from './ab-vignettes';
import { test } from './electron-test-fixtures';

test('@electron the showcase’s thumbnails, two ways (2)', async ({
    dataDir,
    request,
}) => compareThumbnails('carte', 2, dataDir, request));
