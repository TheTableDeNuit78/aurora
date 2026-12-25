// THROWAWAY (window 6): one machine, see ab-gestes.ts.
import { test } from './electron-test-fixtures';
import { compareGestures } from './ab-gestes';

test('@electron the gestures « colonne », before against after (3)', async ({
    dataDir,
    request,
}) => compareGestures('colonne', 3, dataDir, request));
