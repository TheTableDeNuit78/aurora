// THROWAWAY (window 3): one machine, see ab-gestes.ts.
import { test } from './electron-test-fixtures';
import { compareGestures } from './ab-gestes';

test('@electron the gestures « rouvrir-1 », before against after (2)', async ({
    dataDir,
    request,
}) => compareGestures('rouvrir-1', 2, dataDir, request));
