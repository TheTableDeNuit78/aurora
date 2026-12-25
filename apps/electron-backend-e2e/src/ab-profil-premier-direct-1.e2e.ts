// THROWAWAY (window 7): one machine, see ab-profil.ts.
import { test } from './electron-test-fixtures';
import { profileGestures } from './ab-profil';

test('@electron the gestures « premier-direct », where the time goes (1)', async ({
    dataDir,
    request,
}) => profileGestures('premier-direct', 1, dataDir, request));
