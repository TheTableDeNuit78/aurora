// THROWAWAY (window 5, 25 Dec 2026), never on master; one machine, see reprendre.support.ts.
import { test } from './electron-test-fixtures';
import { jouer } from './reprendre.support';

test('@electron @xtream a paused download taken up again, said at the click or once the engine answers (1)', async ({
    dataDir,
    request,
}) => jouer(1, dataDir, request));
