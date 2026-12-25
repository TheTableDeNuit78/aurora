// THROWAWAY (window 7): one machine, see ab-profil.ts.
import { test } from './electron-test-fixtures';
import { profileGestures } from './ab-profil';

test('@electron the gestures « premier-series », where the time goes (1)', async ({
    dataDir,
    request,
}) => profileGestures('premier-series', 1, dataDir, request));
