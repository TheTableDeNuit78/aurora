// THROWAWAY (window 4): one machine, see carte-ab.ts.
import { compareLaunches } from './carte-ab';
import { test } from './electron-test-fixtures';

test('@electron the graphics card at a launch, V0 to V2 (1)', async ({
    dataDir,
    request,
}) => compareLaunches(1, dataDir, request));
