// THROWAWAY (window 7): one machine, see ab-profil.ts.
import { test } from './electron-test-fixtures';
import { profileGestures } from './ab-profil';

test('@electron the gestures « des-l-intro », where the time goes (1)', async ({
    dataDir,
    request,
}) => profileGestures('des-l-intro', 1, dataDir, request));
