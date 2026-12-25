// THROWAWAY (window 7): one machine, see ab-gestes.ts.
import { test } from './electron-test-fixtures';
import { compareGestures } from './ab-gestes';

test('@electron the gestures « retour-part », before against after (3)', async ({
    dataDir,
    request,
}) => compareGestures('retour-part', 3, dataDir, request));
