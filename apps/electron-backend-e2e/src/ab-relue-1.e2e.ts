// THROWAWAY (window 5): one machine, see ab-gestes.ts.
import { test } from './electron-test-fixtures';
import { compareGestures } from './ab-gestes';

test('@electron the gestures « relue », before against after (1)', async ({
    dataDir,
    request,
}) => compareGestures('relue', 1, dataDir, request));
