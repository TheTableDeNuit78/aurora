// THROWAWAY (window 3): one machine, see ab-gestes.ts.
import { test } from './electron-test-fixtures';
import { compareGestures } from './ab-gestes';

test('@electron the gestures « ordre-films », before against after (1)', async ({
    dataDir,
    request,
}) => compareGestures('ordre-films', 1, dataDir, request));
