// THROWAWAY (window 7): one machine, see ab-gestes.ts.
import { test } from './electron-test-fixtures';
import { compareGestures } from './ab-gestes';

test('@electron the gestures « rouvrir-3 », three probes (1)', async ({
    dataDir,
    request,
}) => compareGestures('rouvrir-3', 1, dataDir, request));
