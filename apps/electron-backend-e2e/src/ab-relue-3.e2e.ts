// THROWAWAY (window 5): one machine, see ab-gestes.ts.
import { test } from './electron-test-fixtures';
import { compareGestures } from './ab-gestes';

test('@electron the gestures « relue », before against after (3)', async ({
    dataDir,
    request,
}) => compareGestures('relue', 3, dataDir, request));
