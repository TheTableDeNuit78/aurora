import {
    ipcMain,
    type BrowserWindow,
    type IpcMainInvokeEvent,
    type UtilityProcess,
} from 'electron';
import { AURORA_CATEGORY_REQUESTS_PATH } from '@iptvnator/shared/interfaces/aurora-categories';
import {
    AURORA_PLAYING_PATH,
    AURORA_TV_REQUESTS_PATH,
    HOSTED_MIRROR_APPLIED,
    HOSTED_MIRROR_WATCHED_CHANGED,
    HOSTED_SERVER_ACCESS_CODE,
    HOSTED_SERVER_CONTROL,
    HOSTED_SERVER_PORT,
    type HostedMirrorWatchedChanged,
    type HostedServerStatus,
    type HostedServerWorkerMessage,
} from '@iptvnator/shared/interfaces';
import { AURORA_TITLE_LISTS_PATH } from '@iptvnator/shared/interfaces/aurora-sync';
import { hostedAudioRelay } from '../events/audio-relay.events';
import { databaseWorkerClient } from './database-worker-client';
import { readHostedAccessCode } from './hosted-access-code';
import { askedPage } from './hosted-asked-page';
import {
    mirrorDeviceId,
    playlists,
    sharedXtreamAccounts,
} from './hosted-mirror-accounts';
import {
    onPcAccountsChanged,
    onPcTitleListsChanged,
} from './hosted-mirror-signal';
import { hostedTitleLists } from './hosted-mirror-title-lists';
import { hostedPcFilms } from './local-film/hosted-pc-films';
import { localFilms } from './local-film/local-film.server';
import { hostedPcLibrary } from './pc-library/hosted-pc-library';
import { pcLibrary } from './pc-library/pc-library.instance';
import { pcActivityDb } from './hosted-server-activity-db';
import { mirrorActivity } from './hosted-server-activity-mirror';
import {
    HOME_HIDDEN_PATH,
    hostedHomeHidden,
} from './hosted-mirror-home-hidden';
import { createPlayingRelay } from './hosted-playing-relay';
import { hostedCatalogPush } from './hosted-catalog-push';
import { hostedRecentPush } from './hosted-recent-push';
import { createHostedTv } from './hosted-tv-relay';
import { workerCategoryRelay } from './hosted-categories-relay';
import { hostedServerDataDir } from './hosted-server-paths';
import {
    dropPreparedServer,
    hostedServerProcess,
    prepareServerProcess,
} from './hosted-server-process';
import { hostedServerBuilt, hostedServerStatus } from './hosted-server-status';
import { hostedTmdbKey, registerHostedTmdbKey } from './hosted-tmdb-key';
import { hostedPcFilm, registerHostedPcFilm } from './hosted-pc-film';
import { hostedPcLive } from './hosted-pc-said';
import { hostedPcStops, registerHostedPcStops } from './hosted-pc-stops';
import { createMirrorRunner } from './hosted-server-mirror-runner';
import {
    HOSTED_MIRROR_ACTIVITY,
    HOSTED_MIRROR_LINKS,
    HOSTED_MIRROR_HOME_HIDDEN,
    HOSTED_SERVER_ENABLED,
    HOSTED_SERVER_LAN_ADDRESS,
    HOSTED_SERVER_PREVIOUS_LAN_ADDRESS,
    store,
    type StoreType,
} from './store.service';
import {
    hostedLanAddressFor,
    previousLanAddressAfterStart,
    privateAddresses,
} from './hosted-lan-address-change';

import {
    getHostedServerAccessCode,
    getHostedServerInstanceId,
    HOSTED_SERVER_LOCAL_URL,
    setHostedServerSession,
} from './hosted-server-session';
const PORT = HOSTED_SERVER_PORT;

/**
 * T3 step 3: a pass every minute while the server runs, for what waited on
 * the PC's catalog (a favourite of the phone whose title the PC has not
 * loaded yet); a quiet pass writes nothing.
 */
const ACTIVITY_SWEEP_MS = 60_000;
let sweep: ReturnType<typeof setInterval> | undefined;
let stopHomeHiddenWatch: (() => void) | undefined;

let mirrorWindow: () => BrowserWindow | null = () => null;
/**
 * The page of the main window, where the Home page keeps its marks; fallen, it
 * refuses what it was asked instead of never answering.
 */
const mainPage = () => {
    const window = mirrorWindow();
    return window && !window.isDestroyed()
        ? askedPage(window.webContents)
        : null;
};

/** The PC's way into its own server, while it runs. */
const ownSession = () => {
    const code = getHostedServerAccessCode();
    return state.state === 'running' && code
        ? {
              apiUrl: `${HOSTED_SERVER_LOCAL_URL}/api`,
              code,
              instanceId: getHostedServerInstanceId(),
          }
        : undefined;
};

// 3R-TEL-CATALOGUE: the PC's catalogs on its server, for its phone.
const catalogPush = hostedCatalogPush(ownSession);
// 3R-TEL-ACCUEIL-NOUVEAUTES-F5: its Home's newest titles, for the phone's.
const recentPush = hostedRecentPush(ownSession);

// C277 b1: « Retirer de ton accueil » with the phone, in the PC page —
// 3R-TEL-ACCUEIL-LENT: on its own lane, taken at once.
const homeHidden = hostedHomeHidden({
    session: ownSession,
    page: mainPage,
    accounts: sharedXtreamAccounts,
    memory: () => store.get(HOSTED_MIRROR_HOME_HIDDEN, undefined),
    keep: (memory) => store.set(HOSTED_MIRROR_HOME_HIDDEN, memory),
});

// Idea 122: his lists of films and series with the phone, the same way.
const titleLists = hostedTitleLists({
    session: ownSession,
    page: mainPage,
    accounts: sharedXtreamAccounts,
});

/** T3 (C245 b): the PC's accounts on its own server, and back. */
const mirror = createMirrorRunner({
    session: ownSession,
    window: () => mirrorWindow(),
    playlists,
    links: () => store.get(HOSTED_MIRROR_LINKS, {}),
    keepLinks: (links) => store.set(HOSTED_MIRROR_LINKS, links),
    // T3 step 3: then favourites, views and resume points of the Xtream
    // accounts both sides hold (C233 a; Hugo, 30 Nov 2026 at 18:24).
    afterAccounts: async ({ apiUrl, code, instanceId }) => {
        catalogPush.schedule();
        recentPush.schedule();
        if (!instanceId) return;
        const result = await mirrorActivity({
            apiUrl,
            code,
            instanceId,
            deviceId: mirrorDeviceId(),
            accounts: sharedXtreamAccounts,
            db: pcActivityDb((channel, payload) =>
                databaseWorkerClient.request(
                    channel as Parameters<
                        typeof databaseWorkerClient.request
                    >[0],
                    payload
                )
            ),
            state: () => store.get(HOSTED_MIRROR_ACTIVITY, {}),
            keepState: (next) => store.set(HOSTED_MIRROR_ACTIVITY, next),
        });
        for (const error of result.errors)
            console.warn(`[hosted-mirror] activity ${error}`);
        const changed: HostedMirrorWatchedChanged = {
            favorites: result.toPc.favorites > 0,
            history: result.toPc.history > 0,
            positions: result.toPc.positions > 0,
        };
        const window = mirrorWindow();
        if (
            (changed.favorites || changed.history || changed.positions) &&
            window &&
            !window.isDestroyed()
        )
            window.webContents.send(HOSTED_MIRROR_WATCHED_CHANGED, changed);
        // C277 b1: then « Retirer de ton accueil », on its own lane.
        await homeHidden.run();
        await titleLists.run();
    },
    log: (message) => console.warn(message),
});

/** T3 step 5: what the phone reads, for the PC's downloads' pause. */
const playingRelay = createPlayingRelay({
    session: ownSession,
    page: mainPage,
    beside: hostedPcLive.elsewhere,
    log: (message) => console.warn(message),
});
hostedPcLive.link(() => playingRelay.refresh(), mainPage);

/** C249 b: the TV from the phone (`hosted-tv-relay.ts`). */
const hostedTv = createHostedTv({
    session: ownSession,
    // Idea 174: the PC's film, for the phone's « Continuer ici ».
    takeFilm: () => hostedPcFilm.take(mainPage()),
    running: () => state.state === 'running',
    log: (message) => console.warn(message),
});
const tvRelay = hostedTv.relay;
export const connectHostedTv = hostedTv.connect;
export const hostedTvStatusChanged = hostedTv.statusChanged;

/**
 * 3R-TEL-CATEGORIES-GERER-F5: categories hidden and shown from the phone,
 * written as the PC's dialog writes them (`hosted-categories-relay.ts`); its
 * screens read them again, the phone its new catalog.
 */
const categoryRelay = workerCategoryRelay({
    session: ownSession,
    accounts: sharedXtreamAccounts,
    page: mainPage,
    putCatalog: (pcId, type) => {
        recentPush.changed();
        return catalogPush.refresh(pcId, type);
    },
});

// An account, a favourite, a view or a resume point of the PC was written:
// its server takes it (T3).
onPcAccountsChanged(() => {
    if (state.state === 'running') mirror.schedule();
});
onPcTitleListsChanged(() => {
    if (state.state === 'running') void titleLists.run();
});

function stopSweep(): void {
    if (sweep) clearInterval(sweep);
    sweep = undefined;
    stopHomeHiddenWatch?.();
    stopHomeHiddenWatch = undefined;
}

let child: UtilityProcess | undefined;
let state: HostedServerStatus = { state: 'stopped' };
let transition = Promise.resolve();

/** What the page shows of the server (`hosted-server-status.ts`). */
const status = () => hostedServerStatus(state);

/**
 * Each write rewrites the whole settings file and waits for the disk: what a
 * start finds already kept is not written again.
 */
function keep<K extends keyof StoreType>(key: K, value: StoreType[K]): void {
    if (store.get(key) !== value) store.set(key, value);
}

async function start(lanAddress: string): Promise<void> {
    if (child || !hostedServerBuilt()) return;
    state = { state: 'starting' };
    const lanHost = hostedLanAddressFor(lanAddress, privateAddresses());
    let failure: HostedServerStatus['error'] = 'startup';
    try {
        // 3R-TEL-CODE6: 6 digits, the same at every start.
        const code = readHostedAccessCode(hostedServerDataDir());
        const process = hostedServerProcess(code, lanHost);
        child = process;
        // C329 a: the phone's sound relay; closed when the server exits.
        // Idea 137: with what is downloaded here, asked the same way, and
        // « Mes fichiers » (Hugo, 25 Dec 2026 at 16:49).
        hostedAudioRelay.attach(
            process,
            hostedPcFilms,
            hostedPcLibrary(pcLibrary, localFilms)
        );
        const instanceId = await new Promise<string>((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error()), 20000);
            // A device's write (`changed`) may come before `ready`: only
            // `ready` or `error` ends the wait.
            const onMessage = (message: HostedServerWorkerMessage) => {
                if ('ready' in message) {
                    process.off('message', onMessage);
                    clearTimeout(timeout);
                    resolve(message.instanceId);
                } else if ('error' in message) {
                    process.off('message', onMessage);
                    clearTimeout(timeout);
                    failure = message.error;
                    reject(new Error());
                }
            };
            process.on('message', onMessage);
            process.once('exit', () => {
                clearTimeout(timeout);
                if (child !== process) return;
                child = undefined;
                hostedTmdbKey.detach(process);
                hostedPcStops.detach(process);
                hostedPcFilm.detach(process);
                stopSweep();
                mirror.stop();
                catalogPush.stop();
                recentPush.stop();
                void playingRelay.stop();
                tvRelay.stop();
                categoryRelay.stop();
                setHostedServerSession();
                if (state.state !== 'stopping')
                    state = { state: 'error', error: failure };
                reject(new Error());
            });
        });
        // 3R-TEL-ADRESSE-CHANGE: the address the phone knows, kept before the
        // saved one is replaced below; `sharedBefore` is the one shared before
        // this start, whoever asked (rule: previousLanAddressAfterStart). With
        // sharing cut (no address asked), the phone still knows the saved one.
        const previous = store.get(HOSTED_SERVER_PREVIOUS_LAN_ADDRESS, '');
        const sharedBefore = store.get(HOSTED_SERVER_LAN_ADDRESS, '');
        keep(
            HOSTED_SERVER_PREVIOUS_LAN_ADDRESS,
            lanAddress
                ? previousLanAddressAfterStart(sharedBefore, lanHost, previous)
                : previous || sharedBefore
        );
        // The address taken in place of a gone one is the one kept from now
        // on; with none on the network for now, the chosen one stays.
        keep(HOSTED_SERVER_LAN_ADDRESS, lanHost || lanAddress);
        keep(HOSTED_SERVER_ENABLED, true);
        setHostedServerSession({ instanceId, code });
        state = {
            state: 'running',
            localUrl: HOSTED_SERVER_LOCAL_URL,
            ...(lanHost ? { lanUrl: `http://${lanHost}:${PORT}` } : {}),
        };
        // A device wrote on the server (the phone's page): the PC takes it —
        // what the phone reads goes to the PC's page, the rest to the mirror.
        process.on('message', (message: HostedServerWorkerMessage) => {
            if (message && typeof message === 'object' && 'changed' in message)
                if (message.changed === AURORA_PLAYING_PATH)
                    void playingRelay.refresh();
                // C249 b: the phone asked for the TV — taken at once.
                else if (message.changed === AURORA_TV_REQUESTS_PATH)
                    void tvRelay.refresh();
                // 3R-TEL-CATEGORIES-GERER-F5: hidden or shown, at once.
                else if (message.changed === AURORA_CATEGORY_REQUESTS_PATH)
                    void categoryRelay.refresh();
                // 3R-TEL-ACCUEIL-LENT: the phone's « Retirer », at once.
                else if (message.changed === HOME_HIDDEN_PATH)
                    void homeHidden.run();
                // Idea 122: a title put in a list on the phone, at once.
                else if (message.changed === AURORA_TITLE_LISTS_PATH)
                    void titleLists.run();
                else mirror.schedule();
        });
        // The phone's bar starts from what the TV does now.
        hostedTv.started();
        // 3R-TEL-ACTEUR-TMDB-F5: the PC's TMDB key, lent to its phone.
        hostedTmdbKey.attach(process);
        // C407 D: the PC's own stops, for its phone's « Compte plein ».
        hostedPcStops.attach(process);
        // Idea 174: the film the PC plays, for its phone's Home.
        hostedPcFilm.attach(process);
        mirror.schedule();
        stopSweep();
        sweep = setInterval(() => mirror.schedule(), ACTIVITY_SWEEP_MS);
        sweep.unref?.();
        // C277 b1: the PC's own « Retirer » reaches its phone within seconds
        // — its lane alone, not a whole mirror pass (3R-TEL-ACCUEIL-LENT).
        stopHomeHiddenWatch = homeHidden.watch();
    } catch {
        child?.kill();
        state = { state: 'error', error: failure };
    }
}

async function shutdownWorker(): Promise<void> {
    const process = child;
    if (process) {
        state = { state: 'stopping' };
        stopSweep();
        mirror.stop();
        catalogPush.stop();
        recentPush.stop();
        void playingRelay.stop();
        tvRelay.stop();
        categoryRelay.stop();
        await new Promise<void>((resolve) => {
            const timeout = setTimeout(() => process.kill(), 6000);
            process.once('exit', () => {
                clearTimeout(timeout);
                resolve();
            });
            process.postMessage('stop');
        });
    }
    state = { state: 'stopped' };
}

function run(operation: () => Promise<void>): Promise<HostedServerStatus> {
    const result = transition.then(operation);
    transition = result.catch(() => undefined);
    return result.then(status);
}

export function restoreHostedServer(): Promise<HostedServerStatus> {
    return run(() => start(store.get(HOSTED_SERVER_LAN_ADDRESS, '')));
}

export function stopHostedServerOnQuit(): void {
    dropPreparedServer();
    child?.kill();
}

export function registerHostedServerEvents(
    getWindow: () => BrowserWindow | null
): void {
    mirrorWindow = getWindow;
    const checkSender = (event: IpcMainInvokeEvent) => {
        if (
            event.sender !== getWindow()?.webContents ||
            event.senderFrame !== event.sender.mainFrame
        )
            throw new Error('Invalid hosted server request');
    };
    ipcMain.handle(HOSTED_SERVER_CONTROL, (event, command: unknown) => {
        checkSender(event);
        if (command === 'status') return status();
        // 5-REGLAGES-DEMARRER-SERVEUR-314MS-F8: « Démarrer » is about to be
        // clicked.
        if (command === 'prepare') {
            if (!child && hostedServerBuilt())
                prepareServerProcess(
                    readHostedAccessCode(hostedServerDataDir())
                );
            return status();
        }
        // « C’est fait »: not a transition, the server keeps running.
        if (command === 'forget-previous-address') {
            store.set(HOSTED_SERVER_PREVIOUS_LAN_ADDRESS, '');
            return status();
        }
        if (command === 'stop')
            return run(async () => {
                store.set(HOSTED_SERVER_ENABLED, false);
                await shutdownWorker();
            });
        if (
            command &&
            typeof command === 'object' &&
            'start' in command &&
            command.start === true
        ) {
            const address = 'lanAddress' in command ? command.lanAddress : '';
            if (
                typeof address !== 'string' ||
                (address && !privateAddresses().includes(address))
            )
                throw new Error('Invalid hosted server address');
            return run(() => start(address));
        }
        throw new Error('Invalid hosted server command');
    });
    ipcMain.handle(HOSTED_SERVER_ACCESS_CODE, (event) => {
        checkSender(event);
        if (state.state !== 'running') throw new Error('Server is unavailable');
        return getHostedServerAccessCode();
    });
    registerHostedTmdbKey(checkSender);
    registerHostedPcStops(checkSender);
    registerHostedPcFilm(checkSender, {
        session: ownSession,
        readPhone: () => playingRelay.refresh(),
        log: (message) => console.warn(message),
    });
    ipcMain.handle(
        HOSTED_MIRROR_APPLIED,
        (event, requestId: unknown, ids: unknown) => {
            checkSender(event);
            mirror.applied(requestId, ids);
        }
    );
}
