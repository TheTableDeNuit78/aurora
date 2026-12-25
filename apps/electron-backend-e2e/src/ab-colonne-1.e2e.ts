// THROWAWAY (window 6): one machine, see ab-gestes.ts.
import { test } from './electron-test-fixtures';
import { compareGestures } from './ab-gestes';

test('@electron the gestures « colonne », before against after (1)', async ({
    dataDir,
    request,
}) => compareGestures('colonne', 1, dataDir, request));
