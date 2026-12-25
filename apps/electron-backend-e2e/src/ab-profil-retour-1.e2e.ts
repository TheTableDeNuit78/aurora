// THROWAWAY (window 3): one machine, see ab-profil.ts.
import { test } from './electron-test-fixtures';
import { profileGestures } from './ab-profil';

test('@electron the gestures « retour », where the time goes (1)', async ({
    dataDir,
    request,
}) => profileGestures('retour', 1, dataDir, request));
