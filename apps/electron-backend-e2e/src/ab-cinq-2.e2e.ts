// THROWAWAY (window 6): one machine, see ab-gestes.ts.
import { test } from './electron-test-fixtures';
import { compareGestures } from './ab-gestes';

test('@electron the gestures « cinq », before against after (2)', async ({
    dataDir,
    request,
}) => compareGestures('cinq', 2, dataDir, request));
