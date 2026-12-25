// THROWAWAY (window 5): one machine, see ab-profil.ts.
import { test } from './electron-test-fixtures';
import { profileGestures } from './ab-profil';

test('@electron the gestures « direct », where the time goes (1)', async ({
    dataDir,
    request,
}) => profileGestures('direct', 1, dataDir, request));
