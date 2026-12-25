// THROWAWAY (window 3): one machine, see ab-profil.ts.
import { test } from './electron-test-fixtures';
import { profileGestures } from './ab-profil';

test('@electron the gestures « reglages », where the time goes (1)', async ({
    dataDir,
    request,
}) => profileGestures('reglages', 1, dataDir, request));
