// THROWAWAY (window 8, Dec 25): never on master; one machine, see depart-nuit.ts.
import { compareStarts } from './depart-nuit';
import { test } from './electron-test-fixtures';

test('@electron the start of the app, yesterday against tonight (2)', async ({
    dataDir,
    request,
}) => compareStarts(2, dataDir, request));
