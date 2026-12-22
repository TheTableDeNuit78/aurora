import { createConnection } from 'net';
import { PlayerContentInfo } from '@iptvnator/shared/interfaces';
import { externalPlayerPositions } from './external-player-position-save';
import { sendPlaybackPositionUpdate } from './external-player-runtime';

/**
 * Playback-position polling of an external MPV over its IPC socket. One poll
 * runs at a time across launches: starting a new one stops the previous one.
 *
 * 3R-POSITION-MPV-1S (Hugo, 30 Nov 2026 at 19:53: « Pour les films, il
 * faudrait savoir exactement la position »): MPV is read every second. Every
 * fifth read goes to the page as before (one position every 5 s, with the
 * duration); the reads in between only give `time-pos` to the main
 * process's saver (`externalPlayerPositions.keep`), which writes the newest
 * when MPV closes or Aurora quits: the resume point is the last second read.
 */

/** MPV opens its IPC socket meanwhile. */
const POSITION_POLLING_START_DELAY_MS = 2000;
const POSITION_READ_INTERVAL_MS = 1000;
/** The page gets every fifth read: one position every 5 s, as before. */
const READS_PER_PAGE_UPDATE = 5;

let positionPollingInterval: NodeJS.Timeout | null = null;
// The first poll waits for MPV to open its IPC socket. The handle is kept so
// a player that exits during that wait does not start an orphaned interval.
let positionPollingDelay: NodeJS.Timeout | null = null;
// Bumped on every stop. A poll that was already awaiting an IPC reply when
// polling stopped (for example when a reused player loads the next stream)
// must not report what it reads under the previous content.
let positionPollingGeneration = 0;
let positionPollingSessionId: string | null = null;

async function getMpvProperty(
    socketPath: string,
    property: string
): Promise<number | null> {
    return new Promise((resolve) => {
        const client = createConnection(socketPath);
        const request =
            JSON.stringify({
                command: ['get_property', property],
            }) + '\n';

        let data = '';

        client.on('connect', () => {
            client.write(request);
        });

        const timeoutHandle = setTimeout(() => {
            client.destroy();
            resolve(null);
        }, 2000);

        client.on('data', (chunk) => {
            data += chunk.toString();
            if (data.includes('\n')) {
                clearTimeout(timeoutHandle);
                try {
                    const lines = data.split('\n');
                    for (const line of lines) {
                        if (!line.trim()) continue;
                        const response = JSON.parse(line);
                        if (response.data !== undefined) {
                            client.destroy();
                            resolve(response.data);
                            return;
                        }
                    }
                } catch {
                    // Ignore partial JSON while MPV is still writing.
                }
            }
        });

        client.on('end', () => {
            clearTimeout(timeoutHandle);
            if (data && !data.includes('\n')) {
                try {
                    const response = JSON.parse(data);
                    resolve(response.data ?? null);
                } catch {
                    resolve(null);
                }
            }
        });

        client.on('error', () => {
            clearTimeout(timeoutHandle);
            resolve(null);
        });
    });
}

export function stopPositionPolling(sessionId?: string): void {
    if (sessionId !== undefined && sessionId !== positionPollingSessionId)
        return;
    positionPollingGeneration += 1;
    positionPollingSessionId = null;
    if (positionPollingDelay) {
        clearTimeout(positionPollingDelay);
        positionPollingDelay = null;
    }
    if (positionPollingInterval) {
        clearInterval(positionPollingInterval);
        positionPollingInterval = null;
    }
}

export function startPositionPolling(
    socketPath: string,
    contentInfo: PlayerContentInfo,
    sessionId: string
): void {
    stopPositionPolling();
    positionPollingSessionId = sessionId;
    const generation = positionPollingGeneration;
    const isCurrent = () => generation === positionPollingGeneration;

    let reads = 0;
    // Reads awaiting MPV. A second-by-second read starts only when none is,
    // so a slow MPV never piles up connections; the page's read keeps its
    // instants whatever happens, as before.
    let readsInFlight = 0;
    // Start order of the reads, and the newest one taken: a read answered
    // after a newer one is dropped, so an older second never replaces it.
    let lastStarted = 0;
    let lastTaken = 0;
    // The duration the page got last, kept with the reads in between so the
    // row written at the end matches the page's own.
    let durationSeconds: number | null = null;

    const updatePage = async (): Promise<void> => {
        const order = ++lastStarted;
        readsInFlight += 1;
        try {
            const position = await getMpvProperty(socketPath, 'time-pos');
            if (!isCurrent()) return;
            const duration = await getMpvProperty(socketPath, 'duration');
            if (!isCurrent()) return;

            if (position !== null) {
                lastTaken = Math.max(lastTaken, order);
                durationSeconds = duration ? Math.floor(duration) : null;
                sendPlaybackPositionUpdate(sessionId, contentInfo, {
                    positionSeconds: Math.floor(position),
                    durationSeconds,
                });
            }
        } catch {
            if (isCurrent()) stopPositionPolling(sessionId);
        } finally {
            readsInFlight -= 1;
        }
    };

    const keepLatest = async (): Promise<void> => {
        const order = ++lastStarted;
        readsInFlight += 1;
        try {
            const position = await getMpvProperty(socketPath, 'time-pos');
            if (!isCurrent() || typeof position !== 'number') return;
            if (order < lastTaken) return;
            lastTaken = order;
            externalPlayerPositions.keep(sessionId, contentInfo, {
                positionSeconds: position,
                durationSeconds,
            });
        } catch {
            // A read that fails keeps nothing; the page's updates go on.
        } finally {
            readsInFlight -= 1;
        }
    };

    positionPollingDelay = setTimeout(() => {
        positionPollingDelay = null;
        positionPollingInterval = setInterval(() => {
            reads += 1;
            if (reads % READS_PER_PAGE_UPDATE === 0) void updatePage();
            else if (readsInFlight === 0) void keepLatest();
        }, POSITION_READ_INTERVAL_MS);
    }, POSITION_POLLING_START_DELAY_MS);
}
