import {
    applyDefaultAutoSelectFamilyAttemptTimeout,
    AUTO_SELECT_FAMILY_ATTEMPT_TIMEOUT_FLAG,
} from '@iptvnator/shared/host-health';
import type { HostedServerWorkerMessage } from '@iptvnator/shared/interfaces';
import { createHostedAudioRelayRouter } from './app/audio-relay/hosted-audio-relay-router';
import { createHostedStreamProbeRouter } from './app/audio-relay/hosted-stream-probe-router';
import { createParentAudioRelayLink } from './app/audio-relay/parent-audio-relay-link';
import { createHostedWebApp } from './app/hosted-web-app';
import { listenHosted } from './app/hosted-listener';
import { closeGracefully } from './app/graceful-shutdown';
import { createHostedPcFilms } from './app/pc-films/hosted-pc-films';
import { createWebBackendApp } from './app/web-backend-app';
import { createParentTmdbKey } from './app/tmdb-proxy/parent-tmdb-key';
import { createParentPcFilm } from './app/storage/parent-pc-film';
import { createParentPcStops } from './app/storage/parent-pc-stops';
import {
    readServerStorageConfig,
    serverStorageConfigProblem,
} from './app/storage/storage-config';
import {
    openServerStorage,
    type ServerStorage,
} from './app/storage/server-storage';
import { describeStorageError } from './app/storage/storage-route-errors';

type HostPort = {
    postMessage(message: HostedServerWorkerMessage): void;
    on(event: 'message', listener: (event: { data: unknown }) => void): void;
};

const parentPort = (process as NodeJS.Process & { parentPort?: HostPort })
    .parentPort;
const hostedAssets = parentPort && process.env.IPTVNATOR_HOSTED_ASSETS;

/**
 * Where to listen besides this PC, once the PC says it: this server was
 * prepared before the click on « Démarrer » (`hosted-server-process.ts`).
 * Nothing else may be sent before `ready`: it would be lost here.
 */
function toldToListen(): Promise<string> {
    return new Promise((resolve) =>
        parentPort!.on('message', ({ data }) => {
            if (data && typeof data === 'object' && 'listen' in data)
                resolve(String(data.listen));
        })
    );
}

async function start(): Promise<void> {
    const told =
        hostedAssets && process.env.IPTVNATOR_HOSTED_PREPARE
            ? toldToListen()
            : undefined;
    const attemptTimeout = applyDefaultAutoSelectFamilyAttemptTimeout();
    if (attemptTimeout !== null) {
        console.log(
            `[web-backend] connection attempt timeout set to ${attemptTimeout} ms for IPv6->IPv4 fallback; pass ${AUTO_SELECT_FAMILY_ATTEMPT_TIMEOUT_FLAG} via NODE_OPTIONS to override`
        );
    }

    const config = readServerStorageConfig();
    const problem = serverStorageConfigProblem(config);
    if (problem) {
        console.error(`[web-backend] ${problem}`);
        process.exit(1);
    }
    let storage: ServerStorage | null = null;
    if (config.enabled) {
        try {
            storage = await openServerStorage();
            console.log(
                `[web-backend] server storage at ${storage.database.path}`
            );
        } catch (error) {
            console.error(
                `[web-backend] server storage could not open: ${describeStorageError(error)}. Check that IPTVNATOR_DATA_DIR is a writable volume.`
            );
            process.exit(1);
        }
    }

    const port = Number(process.env['PORT'] ?? 3000);
    // 3R-TEL-ACTEUR-TMDB-F5: the PC's TMDB key, sent by the PC (memory only).
    const tmdbKey = createParentTmdbKey();
    // C407 D: the PC's own stops, sent by the PC (memory only), for its phone;
    // and what it reads (4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1, 2/2).
    const pcStops = createParentPcStops();
    // Idea 174: the film the PC plays, sent by the PC (memory only).
    const pcFilm = createParentPcFilm();
    const stopping = new AbortController();
    const app = createWebBackendApp({
        storage,
        accessToken: config.accessToken,
        maxDocumentBytes: config.maxDocumentBytes,
        tmdbKey: tmdbKey.key,
        pcStops: pcStops.stops,
        pcPlaying: pcStops.playing,
        pcLost: pcStops.lost,
        pcSeen: pcStops.seen,
        pcFilm: pcFilm.film,
        stopping: stopping.signal,
    });
    if (hostedAssets) {
        if (!storage || !config.accessToken) {
            parentPort!.postMessage({ error: 'startup' });
            storage?.database.close();
            process.exit(1);
        }
        const listeners: ReturnType<typeof app.listen>[] = [];
        // C329 a: the phone's sound, through the PC's relay.
        const relayLink = createParentAudioRelayLink((message) =>
            parentPort!.postMessage(message)
        );
        try {
            // Idea 137: what is downloaded on the PC, watched on its phone.
            const pcFilms = createHostedPcFilms({
                accessToken: config.accessToken,
                link: relayLink,
            });
            // T3 (C245 b): a device's write, for the PC to take at once.
            const hostedApp = createHostedWebApp(
                app,
                hostedAssets,
                (path) => parentPort!.postMessage({ changed: path }),
                [
                    pcFilms.router,
                    createHostedAudioRelayRouter({
                        accessToken: config.accessToken,
                        link: pcFilms.link,
                    }),
                    // C510 B: the phone's probe, asked of the PC's own.
                    createHostedStreamProbeRouter({
                        accessToken: config.accessToken,
                        link: pcFilms.link,
                    }),
                ]
            );
            // Prepared, all is ready by now, and nothing listens yet.
            const lan = told ? await told : process.env.IPTVNATOR_HOSTED_LAN;
            listeners.push(await listenHosted(hostedApp, '127.0.0.1', port));
            if (lan) listeners.push(await listenHosted(hostedApp, lan, port));
            // Every message, not only the first: the relay's answers come
            // on the same channel as `stop`.
            parentPort!.on('message', ({ data }) => {
                if (
                    relayLink.receive(data) ||
                    tmdbKey.receive(data) ||
                    pcStops.receive(data) ||
                    pcFilm.receive(data)
                )
                    return;
                if (data === 'stop' && !stopping.signal.aborted) {
                    stopping.abort();
                    relayLink.stop();
                    void Promise.all(
                        listeners.map((listener) => closeGracefully(listener))
                    ).then(() => {
                        storage.database.close();
                        process.exit(0);
                    });
                }
            });
            parentPort!.postMessage({
                ready: true,
                instanceId: storage.database.instanceId,
            });
        } catch (error) {
            await Promise.all(
                listeners.map((listener) => closeGracefully(listener))
            );
            storage.database.close();
            parentPort!.postMessage({
                error:
                    (error as NodeJS.ErrnoException).code === 'EADDRINUSE'
                        ? 'port'
                        : 'startup',
            });
            process.exit(1);
        }
        return;
    }

    // 3R-WEB-BACKEND-PORT-PRIS-DIT-ECOUTE-F4: Express 5 hands a failed listen
    // (a port already taken) to this callback, not to an 'error' event; read
    // it, or the backend says it listens, then exits with code 0.
    const server = app.listen(port, (error?: Error) => {
        if (error) {
            const code = (error as NodeJS.ErrnoException).code ?? error.message;
            console.error(
                `[web-backend] could not listen on port ${port}: ${code}`
            );
            storage?.database.close();
            process.exit(1);
            return;
        }
        console.log(
            `IPTVnator web backend listening on http://localhost:${port}`
        );
    });

    const shutdown = () => {
        void closeGracefully(server).then(() => {
            storage?.database.close();
            process.exit(0);
        });
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
}

void start();
