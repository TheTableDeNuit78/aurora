// THROWAWAY (window 7): one machine, see ab-profil.ts.
import { test } from './electron-test-fixtures';
import { profileGestures } from './ab-profil';

test('@electron the gestures « survol », where the time goes (5)', async ({
    dataDir,
    request,
}) => profileGestures('survol', 5, dataDir, request));
