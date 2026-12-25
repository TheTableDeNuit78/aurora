// THROWAWAY (window 5): one machine, see ab-gestes.ts.
import { test } from './electron-test-fixtures';
import { compareGestures } from './ab-gestes';

test('@electron the gestures « accueil », before against after (3)', async ({
    dataDir,
    request,
}) => compareGestures('accueil', 3, dataDir, request));
