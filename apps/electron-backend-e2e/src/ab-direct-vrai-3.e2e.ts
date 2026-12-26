// THROWAWAY (window 3): one machine, see ab-gestes.ts.
import { test } from './electron-test-fixtures';
import { compareGestures } from './ab-gestes';

test('@electron the gestures « direct-vrai », before against after (3)', async ({
    dataDir,
    request,
}) => compareGestures('direct-vrai', 3, dataDir, request));
