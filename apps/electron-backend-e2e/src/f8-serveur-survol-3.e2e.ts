// THROWAWAY (window 8, 26 Dec 2026), never on master: a measure (f8-serveur-survol.support.ts).
import { HOSTED_SERVER_PORT_LOCK } from './e2e-locks';
import { test } from './electron-test-fixtures';
import { jouer } from './f8-serveur-survol.support';

// The phone server's fixed port: never two such e2e at once (e2e-locks.ts).
test.describe.configure({ lock: HOSTED_SERVER_PORT_LOCK });

test('@electron « Démarrer le serveur » with and without a hover before the click (3)', async ({
    dataDir,
}) => {
    await jouer(dataDir);
});
