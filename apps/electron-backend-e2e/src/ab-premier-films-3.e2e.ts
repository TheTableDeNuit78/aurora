// THROWAWAY (window 7): one machine, see ab-gestes.ts.
import { test } from './electron-test-fixtures';
import { compareGestures } from './ab-gestes';

test('@electron the gestures « premier-films », before against after (3)', async ({
    dataDir,
    request,
}) => compareGestures('premier-films', 3, dataDir, request));
