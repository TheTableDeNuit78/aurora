// THROWAWAY (window 3): one machine, see ab-gestes.ts.
import { test } from './electron-test-fixtures';
import { compareGestures } from './ab-gestes';

test('@electron the gestures « direct-vrai-anime », before against after (2)', async ({
    dataDir,
    request,
}) => compareGestures('direct-vrai-anime', 2, dataDir, request));
