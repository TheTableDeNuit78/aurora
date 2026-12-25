// THROWAWAY (window 7): one machine, see ab-gestes.ts.
import { test } from './electron-test-fixtures';
import { compareGestures } from './ab-gestes';

test('@electron the gestures « direct-comme-au-pc », before against after (1)', async ({
    dataDir,
    request,
}) => compareGestures('direct-comme-au-pc', 1, dataDir, request));
