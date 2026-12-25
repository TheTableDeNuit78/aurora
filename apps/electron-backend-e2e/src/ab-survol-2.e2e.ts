// THROWAWAY (window 7): one machine, see ab-gestes.ts.
import { test } from './electron-test-fixtures';
import { compareGestures } from './ab-gestes';

test('@electron the gestures « survol », before against after (2)', async ({
    dataDir,
    request,
}) => compareGestures('survol', 2, dataDir, request));
