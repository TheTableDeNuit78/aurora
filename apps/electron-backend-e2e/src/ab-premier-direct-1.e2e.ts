// THROWAWAY (window 7): one machine, see ab-gestes.ts.
import { test } from './electron-test-fixtures';
import { compareGestures } from './ab-gestes';

test('@electron the gestures « premier-direct », before against after (1)', async ({
    dataDir,
    request,
}) => compareGestures('premier-direct', 1, dataDir, request));
