import { ipcMain, session } from 'electron';
import {
    PLAYBACK_REDEMAND_ANSWERED,
    PLAYBACK_REDEMAND_ASKED,
} from '@iptvnator/shared/interfaces';

/**
 * How long after a cut the same address asked again is the player's own
 * doing. Chromium asks 25 ms after an answer that ends too early, and 300 ms
 * after an error, 50 ms later each time, up to thirty times
 * (`resource_multi_buffer_data_provider.cc`): 1.75 s at most.
 */
export const REDEMAND_WINDOW_MS = 3_000;

/**
 * The page never answered: the request is dropped, never sent on a doubt.
 * Longer than the page's own patience (`REDEMAND_PATIENCE_MS`, 30 s).
 */
export const REDEMAND_ANSWER_MS = 40_000;

/**
 * What a server that lets go of the film gives. Nothing else is held: a jump
 * and a closed film end in `ERR_ABORTED`; and after his own network fell
 * (`ERR_NETWORK_CHANGED`, `ERR_INTERNET_DISCONNECTED`, `ERR_TIMED_OUT`) the
 * provider still counts our place, so the account would say « full » of
 * ourselves.
 */
const LET_GO = new Set([
    'net::ERR_CONNECTION_CLOSED',
    'net::ERR_CONNECTION_RESET',
    'net::ERR_CONTENT_LENGTH_MISMATCH',
    'net::ERR_EMPTY_RESPONSE',
    'net::ERR_INCOMPLETE_CHUNKED_ENCODING',
]);

export interface MediaRequest {
    readonly id: number;
    readonly url: string;
}

export interface MediaRedemandGateDeps {
    readonly now: () => number;
    /** Whether the film of this address may go on; the page answers. */
    readonly ask: (filmUrl: string) => Promise<boolean>;
}

/**
 * 3R-LECTEUR-REPREND-LA-PLACE-SEUL-F1 (Hugo, 22 Dec 2026 at 21:35, #2628:
 * « il y avait une deuxième personne sur le compte, donc un de mes
 * parents »). The film's connection is cut while it plays, and Chromium asks
 * for the rest by itself, before the app knows: the provider keeps the most
 * recent connection, so the film took the place back and cut his parents.
 * The app's own restart asks the account first; this one could not.
 *
 * Here that second request waits for the page's answer
 * (`WebPlayerCutRestart.mayGoOn`). The place is free: it leaves, and the cut
 * is not even seen. Somebody holds it: it is dropped, and the player says so.
 *
 * Requests are followed by their id: a provider that sends the film to
 * another address fails on that one. The player asks for either again, and
 * after a jump for that one alone (`MultiBufferDataSource::OnRedirected`).
 */
export class MediaRedemandGate {
    /** The film of each request, by its own address. */
    private readonly running = new Map<number, string>();
    /** The film behind each other address it was sent to. */
    private readonly films = new Map<string, string>();
    /** When each film was last cut or dropped. */
    private readonly cuts = new Map<string, number>();

    constructor(private readonly deps: MediaRedemandGateDeps) {}

    /** True: the request may leave. */
    async before({ id, url }: MediaRequest): Promise<boolean> {
        const sent = this.running.get(id);
        if (sent !== undefined) {
            // Sent on to another address: already let go.
            this.films.set(url, sent);
            return true;
        }
        const film = this.films.get(url) ?? url;
        const cutAt = this.cuts.get(film);
        if (cutAt === undefined || this.isOld(cutAt)) {
            this.running.set(id, film);
            return true;
        }
        // However long the page takes, a jump made meanwhile waits too.
        this.cuts.set(film, Infinity);
        if (await this.mayGoOn(film)) {
            this.cuts.delete(film);
            this.running.set(id, film);
            return true;
        }
        // The next start of the same film counts from here.
        this.cuts.set(film, this.deps.now());
        return false;
    }

    failed({ id }: Pick<MediaRequest, 'id'>, error: string): void {
        const film = this.running.get(id);
        this.running.delete(id);
        if (film === undefined || !LET_GO.has(error)) return;
        this.cuts.set(film, this.deps.now());
    }

    completed({ id }: Pick<MediaRequest, 'id'>): void {
        this.running.delete(id);
    }

    private isOld(at: number): boolean {
        return this.deps.now() - at >= REDEMAND_WINDOW_MS;
    }

    private async mayGoOn(film: string): Promise<boolean> {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const silence = new Promise<boolean>((resolve) => {
            timer = setTimeout(() => resolve(false), REDEMAND_ANSWER_MS);
        });
        try {
            return await Promise.race([this.deps.ask(film), silence]);
        } catch {
            return false;
        } finally {
            clearTimeout(timer);
        }
    }
}

/**
 * Puts the gate on the app's own media requests, and the question to its
 * page. Electron keeps one listener per event: these three are nobody else's
 * (the headers use `onBeforeSendHeaders`). Called once the app is ready,
 * before the window loads.
 */
export function registerMediaRedemandGate(
    mainWindow: () => Electron.BrowserWindow | null
): void {
    const asked = new Map<number, (mayGoOn: boolean) => void>();
    let questions = 0;
    const gate = new MediaRedemandGate({
        now: () => performance.now(),
        ask: (filmUrl) =>
            new Promise((resolve) => {
                const window = mainWindow();
                if (!window || window.isDestroyed()) return resolve(false);
                questions += 1;
                asked.set(questions, resolve);
                window.webContents.send(
                    PLAYBACK_REDEMAND_ASKED,
                    questions,
                    filmUrl
                );
            }),
    });
    ipcMain.on(PLAYBACK_REDEMAND_ANSWERED, (_event, question, mayGoOn) => {
        asked.get(question)?.(mayGoOn === true);
        asked.delete(question);
    });

    const { webRequest } = session.defaultSession;
    const media: Electron.WebRequestFilter = {
        urls: ['http://*/*', 'https://*/*'],
        types: ['media'],
    };
    webRequest.onBeforeRequest(media, (details, callback) => {
        void gate
            .before(details)
            .then((leaves) => callback({ cancel: !leaves }));
    });
    webRequest.onErrorOccurred(media, (details) =>
        gate.failed(details, details.error)
    );
    webRequest.onCompleted(media, (details) => gate.completed(details));
}
