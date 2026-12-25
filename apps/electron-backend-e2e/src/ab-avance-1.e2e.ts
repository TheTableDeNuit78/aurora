// THROWAWAY (window 3): one machine, see ab-gestes.ts.
import { test } from './electron-test-fixtures';
import { compareGestures } from './ab-gestes';

test('@electron the gestures « avance », before against after (1)', async ({
    dataDir,
    request,
}) => compareGestures('avance', 1, dataDir, request));
