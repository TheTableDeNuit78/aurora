// THROWAWAY (window 6): one machine, see ab-profil.ts.
import { test } from './electron-test-fixtures';
import { profileGestures } from './ab-profil';

test('@electron the gestures « listes », where the time goes (1)', async ({
    dataDir,
    request,
}) => profileGestures('listes', 1, dataDir, request));
