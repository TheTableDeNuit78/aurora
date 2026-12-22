import { createServer } from 'net';
import { workerMockPort } from '../e2e-mock-ports';

/**
 * Where, next to the worker's Stalker mock (MOCK_PORT, moved by
 * AURORA_E2E_MOCK_PORT_STEP per worker like the mocks: e2e-mock-ports.ts),
 * the ports a test may give the remote control sit: base + 6, + 8 and + 9. The
 * mocks take base + 0 … + 2 (Stalker, Xtream, source sync); these stay clear
 * of the other servers the e2e start on these hundreds: the web e2e backends
 * of each copy (33x3 … 33x5), the TV e2e (3420, 3421, 3433, 3434:
 * apps/tv-e2e/ports.ts) and the source-sync backend left on its default
 * (3347, + 100 per worker: e2e-mock-ports.ts) — + 7 would land on it for the
 * bases ending in 40 (free-port.spec.ts caught it).
 */
export const REMOTE_CONTROL_PORT_OFFSETS = [6, 8, 9] as const;

let nextOffset = 0;

/** Whether the app could listen on this port right now (on every address, as it does). */
function canListen(port: number): Promise<boolean> {
    return new Promise((resolve) => {
        const server = createServer();
        server.once('error', () => resolve(false));
        server.listen(port, () => server.close(() => resolve(true)));
    });
}

/**
 * A TCP port for a server the app opens on the test's demand (the remote
 * control), free on this machine right now.
 *
 * One of the worker's own ports (REMOTE_CONTROL_PORT_OFFSETS), never a port
 * the system hands out: a port from listen(0) is an ephemeral one (Windows:
 * 49152-65535), the range every outgoing connection and every other
 * listen(0) server draws from, so between its reservation and the app's own
 * listen another worker could take it — settings.e2e.ts:149 fell so once at
 * 6 workers, the app rightly saying « Check the remote-control port and save
 * again » (3R-E2E-TROIS-INSTABLES-A-6-F4, groupe-3-172/comparer-6.txt).
 * Never one fixed port either: two runs at once (another hidden desktop,
 * another window) each have their own MOCK_PORT (C530 B, 12 Dec 2026). The
 * ports turn round, so a test never takes the one the previous test's app
 * may still hold while it closes.
 */
export async function reserveFreePort(
    environment: NodeJS.ProcessEnv = process.env
): Promise<number> {
    const base = Number(
        workerMockPort(environment['MOCK_PORT'] ?? '3210', environment)
    );
    const tried: number[] = [];
    for (let k = 0; k < REMOTE_CONTROL_PORT_OFFSETS.length; k++) {
        const port = base + REMOTE_CONTROL_PORT_OFFSETS[nextOffset];
        nextOffset = (nextOffset + 1) % REMOTE_CONTROL_PORT_OFFSETS.length;
        if (await canListen(port)) {
            return port;
        }
        tried.push(port);
    }
    throw new Error(
        `No remote-control port free for this worker: ${tried.join(', ')} are all taken.`
    );
}
