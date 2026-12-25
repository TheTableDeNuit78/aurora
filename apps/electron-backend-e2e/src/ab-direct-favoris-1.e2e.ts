// THROWAWAY (window 7): one machine, see ab-gestes.ts.
import { test } from './electron-test-fixtures';
import { compareGestures } from './ab-gestes';

test('@electron the gestures « direct-favoris », three probes (1)', async ({
    dataDir,
    request,
}) => compareGestures('direct-favoris', 1, dataDir, request));
