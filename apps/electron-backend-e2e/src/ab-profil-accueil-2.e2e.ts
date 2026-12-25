// THROWAWAY (window 5): one machine, see ab-profil.ts.
import { test } from './electron-test-fixtures';
import { profileGestures } from './ab-profil';

test('@electron the gestures « accueil », where the time goes (2)', async ({
    dataDir,
    request,
}) => profileGestures('accueil', 2, dataDir, request));
