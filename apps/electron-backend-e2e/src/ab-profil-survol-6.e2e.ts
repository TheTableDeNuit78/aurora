// THROWAWAY (window 7): one machine, see ab-profil.ts.
import { test } from './electron-test-fixtures';
import { profileGestures } from './ab-profil';

test('@electron the gestures « survol », where the time goes (6)', async ({
    dataDir,
    request,
}) => profileGestures('survol', 6, dataDir, request));
