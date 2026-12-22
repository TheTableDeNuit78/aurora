import { CAST_RECEIVER_ID, type CastChannel, type CastIncoming } from './cast-channel';
import { CAST_DEFAULT_RECEIVER_APP_ID, CAST_NAMESPACE } from './cast-protocol';

/** The receiver takes a few seconds to open on the TV; never wait forever. */
const LAUNCH_TIMEOUT_MS = 20000;

/** One entry of a MEDIA_STATUS, as a Cast TV sends it. */
export interface MediaStatusEntry {
    mediaSessionId?: number;
    playerState?: string;
    idleReason?: string;
    currentTime?: number;
    media?: { duration?: number };
    /** « LOADING » while the TV opens the stream (Freebox Player POP). */
    extendedStatus?: { playerState?: string };
}

/** The media receiver opened on the TV. */
export interface LaunchedReceiver {
    readonly transportId: string;
    readonly sessionId: string;
}

/** The default media receiver in a RECEIVER_STATUS, or null when absent. */
export function launchedApp(message: CastIncoming): Record<string, unknown> | null {
    if (message.payload['type'] !== 'RECEIVER_STATUS') return null;
    const status = (message.payload['status'] ?? {}) as {
        applications?: Array<Record<string, unknown>>;
    };
    return (
        status.applications?.find(
            (app) =>
                app['appId'] === CAST_DEFAULT_RECEIVER_APP_ID &&
                typeof app['transportId'] === 'string'
        ) ?? null
    );
}

/** Opens the default media receiver on the TV, then connects to it. */
export async function launchReceiver(channel: CastChannel): Promise<LaunchedReceiver> {
    const app = await new Promise<Record<string, unknown>>((resolve, reject) => {
        const timer = setTimeout(() => {
            stopListening();
            reject(new Error('LAUNCH timed out'));
        }, LAUNCH_TIMEOUT_MS);
        const fail = (error: Error) => {
            clearTimeout(timer);
            stopListening();
            reject(error);
        };
        const stopListening = channel.onMessage((message) => {
            const found = launchedApp(message);
            if (found) {
                clearTimeout(timer);
                stopListening();
                resolve(found);
            }
        });
        channel
            .request(CAST_NAMESPACE.receiver, CAST_RECEIVER_ID, {
                type: 'LAUNCH',
                appId: CAST_DEFAULT_RECEIVER_APP_ID,
            })
            .then((answer) => {
                if (answer.payload['type'] === 'LAUNCH_ERROR') {
                    fail(new Error('LAUNCH_ERROR'));
                }
            }, fail);
    });
    const transportId = String(app['transportId']);
    channel.send(CAST_NAMESPACE.connection, transportId, { type: 'CONNECT' });
    return { transportId, sessionId: String(app['sessionId'] ?? '') };
}

/** A request answered within `waitMs`, else rejected. */
export async function requestWithin(
    channel: CastChannel,
    namespace: string,
    destinationId: string,
    payload: Record<string, unknown>,
    waitMs: number
): Promise<CastIncoming> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            channel.request(namespace, destinationId, payload),
            new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error('no answer in time')), waitMs);
            }),
        ]);
    } finally {
        if (timer) clearTimeout(timer);
    }
}
