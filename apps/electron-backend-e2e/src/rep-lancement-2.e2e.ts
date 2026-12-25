// THROWAWAY (window 7): one machine, see rep-lancement.ts.
import { test } from './electron-test-fixtures';
import { measureRehearsal } from './rep-lancement';

test('@electron the whole page drawn at rest: the launch, the home page, a click meanwhile (2)', async ({
    dataDir,
    request,
}) => measureRehearsal(2, dataDir, request));
