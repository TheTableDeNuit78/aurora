// THROWAWAY (window 3): one machine, see ab-gestes.ts.
import { test } from './electron-test-fixtures';
import { compareGestures } from './ab-gestes';

test('@electron the gestures « survol », one app, its sheet edited (2)', async ({
    dataDir,
    request,
}) => compareGestures('survol', 2, dataDir, request));
