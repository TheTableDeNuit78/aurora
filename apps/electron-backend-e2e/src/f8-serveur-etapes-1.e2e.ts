// THROWAWAY (window 8, 26 Dec 2026), never on master: a measure (f8-serveur-etapes.support.ts).
import { HOSTED_SERVER_PORT_LOCK } from './e2e-locks';
import { test } from './electron-test-fixtures';
import { jouer } from './f8-serveur-etapes.support';

// The phone server's fixed port: never two such e2e at once (e2e-locks.ts).
test.describe.configure({ lock: HOSTED_SERVER_PORT_LOCK });

test('@electron where the time goes when the phone server starts (1)', async ({
    dataDir,
}) => {
    await jouer(dataDir);
});
