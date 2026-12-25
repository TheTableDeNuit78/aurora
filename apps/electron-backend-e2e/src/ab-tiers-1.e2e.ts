// THROWAWAY (window 3): one machine, see ab-gestes.ts.
import { test } from './electron-test-fixtures';
import { compareGestures } from './ab-gestes';

test('@electron the gestures « tiers », before against after (1)', async ({
    dataDir,
    request,
}) => compareGestures('tiers', 1, dataDir, request));
