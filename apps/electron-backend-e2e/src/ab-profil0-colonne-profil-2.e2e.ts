// THROWAWAY (window 6): one machine, see ab-profil.ts.
import { test } from './electron-test-fixtures';
import { profileGestures } from './ab-profil';

test('@electron the gestures « colonne-profil », where the time goes (2)', async ({
    dataDir,
    request,
}) => profileGestures('colonne-profil', 2, dataDir, request, true));
