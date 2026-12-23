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
 * another address fails on that one, and the player may ask for either again.
 */
export class MediaRedemandGate {
    /** The addresses each request went through, the film's own first. */
    private readonly running = new Map<number, string[]>();
    /** When each address was last cut or dropped, and whose film it is. */
    private readonly cuts = new Map<string, { at: number; film: string }>();

    constructor(private readonly deps: MediaRedemandGateDeps) {}

    /** True: the request may leave. */
    async before({ id, url }: MediaRequest): Promise<boolean> {
        const through = this.running.get(id);
        if (through) {
            // Sent on to another address: already let go.
            through.push(url);
            return true;
        }
        const cut = this.cuts.get(url);
        if (!cut || this.isOld(cut.at)) {
            this.running.set(id, [url]);
            return true;
        }
        // However long the page takes, a jump made meanwhile waits too.
        this.cutAt(cut.film, Infinity);
        if (await this.mayGoOn(cut.film)) {
            this.cutAt(cut.film, -Infinity);
            this.running.set(id, cut.film === url ? [url] : [cut.film, url]);
            return true;
        }
        // The next start of the same film counts from here.
        this.cutAt(cut.film, this.deps.now());
        return false;
    }

    failed({ id }: Pick<MediaRequest, 'id'>, error: string): void {
        const urls = this.running.get(id);
        this.running.delete(id);
        if (!urls || !LET_GO.has(error)) return;
        for (const [url, { at }] of this.cuts)
            if (this.isOld(at)) this.cuts.delete(url);
        const at = this.deps.now();
        for (const url of urls) this.cuts.set(url, { at, film: urls[0] });
    }

    completed({ id }: Pick<MediaRequest, 'id'>): void {
        this.running.delete(id);
    }

    /** Every address of this film counts as cut at that moment. */
    private cutAt(film: string, at: number): void {
        for (const [url, cut] of this.cuts)
            if (cut.film === film) this.cuts.set(url, { at, film });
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
