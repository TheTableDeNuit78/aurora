import { ipcMain, session } from 'electron';
import { AURORA_PLAYING_STOPPED_MS } from '@iptvnator/shared/interfaces/aurora-playing';
import {
    PLAYBACK_FILMS_RESTED,
    PLAYBACK_REDEMAND_ANSWERED,
    PLAYBACK_REDEMAND_ASKED,
} from '@iptvnator/shared/interfaces/ipc-commands';
import { beforeRequestsOf } from './before-request';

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
    /**
     * Whether the film of this address may go on; the page answers. `cut`:
     * its connection was cut; else it was closed long ago.
     */
    readonly ask: (filmUrl: string, cut: boolean) => Promise<boolean>;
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
 * Chromium asks 25 to 300 ms after the cut, up to thirty times
 * (`resource_multi_buffer_data_provider.cc`); but in a pause, once it holds
 * enough, it hears of the cut only at his « Lecture »
 * (`MojoURLLoaderClient::DeferredOnComplete`). So a cut film is asked about
 * whenever it is wanted again; one he opens himself, the page lets go on.
 *
 * 3R-LECTURE-APRES-PAUSE-PREND-LA-PLACE-F1: a film paused while small or
 * hidden is put to sleep, its connection closed 15 to 20 s later
 * (`WebMediaPlayerImpl::OnIdleTimeout`), and his « Lecture » asks for the rest
 * by itself. Six minutes after it closed, a place the account counts is
 * somebody else's: that request waits for the page too. Sooner, the account
 * still counts ours, and would say « full » of ourselves. Except a film the
 * page put to sleep (IDEE-160, {@link rested}): it gave its place back.
 *
 * Requests are followed by their id: a provider that sends the film to
 * another address fails on that one. The player asks for either again, and
 * after a jump for that one alone (`MultiBufferDataSource::OnRedirected`).
 */
export class MediaRedemandGate {
    /** The film of each request under way, by its own address. */
    private readonly running = new Map<number, string>();
    /** The film behind each other address it was sent to. */
    private readonly films = new Map<string, string>();
    /** The films a server let go of, and that did not go on since. */
    private readonly cuts = new Set<string>();
    /** The films asleep, their place given back, and not asked for since. */
    private readonly resting = new Set<string>();
    /** When each film's last request ended, however it did. */
    private readonly ends = new Map<string, number>();
    /** The requests that wait here for the page's answer. */
    private readonly waiting = new Set<number>();

    constructor(private readonly deps: MediaRedemandGateDeps) {}

    /** The film of these addresses gave its place back (IDEE-160). */
    rested(urls: readonly string[]): void {
        for (const url of urls) this.resting.add(this.films.get(url) ?? url);
    }

    /** True: the request may leave. */
    async before({ id, url }: MediaRequest): Promise<boolean> {
        const sent = this.running.get(id);
        if (sent !== undefined) {
            // Sent on to another address: already let go.
            this.films.set(url, sent);
            return true;
        }
        const film = this.films.get(url) ?? url;
        const cut = this.cuts.has(film);
        if (!cut && !this.resting.has(film) && !this.leftItsPlace(film)) {
            this.running.set(id, film);
            return true;
        }
        this.waiting.add(id);
        const mayGoOn = await this.mayGoOn(film, cut);
        // The player may have dropped it meanwhile, for a jump.
        const wanted = this.waiting.delete(id);
        if (mayGoOn) {
            this.cuts.delete(film);
            this.resting.delete(film);
            if (wanted) this.running.set(id, film);
        }
        return mayGoOn;
    }

    failed({ id }: Pick<MediaRequest, 'id'>, error: string): void {
        this.waiting.delete(id);
        const film = this.ended(id);
        if (film === undefined || !LET_GO.has(error)) return;
        // Another of its requests is open: the provider kept that one, as it
        // keeps the most recent. The place is still his.
        if (!this.reads(film)) this.cuts.add(film);
    }

    completed({ id }: Pick<MediaRequest, 'id'>): void {
        this.ended(id);
    }

    private ended(id: number): string | undefined {
        const film = this.running.get(id);
        if (film === undefined) return undefined;
        this.running.delete(id);
        this.ends.set(film, this.deps.now());
        return film;
    }

    /** Nothing of it was read for longer than the provider counts it. */
    private leftItsPlace(film: string): boolean {
        const endedAt = this.ends.get(film);
        return (
            endedAt !== undefined &&
            this.deps.now() - endedAt >= AURORA_PLAYING_STOPPED_MS &&
            !this.reads(film)
        );
    }

    private reads(film: string): boolean {
        return [...this.running.values()].includes(film);
    }

    private async mayGoOn(film: string, cut: boolean): Promise<boolean> {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const silence = new Promise<boolean>((resolve) => {
            timer = setTimeout(() => resolve(false), REDEMAND_ANSWER_MS);
        });
        try {
            return await Promise.race([this.deps.ask(film, cut), silence]);
        } catch {
            return false;
        } finally {
            clearTimeout(timer);
        }
    }
}

/**
 * Puts the gate on the app's own media requests, and the question to its
 * page. Electron keeps one listener per event: the first is shared with the
 * pictures (`before-request.ts`), the two others are nobody else's. Called
 * once the app is ready, before the window loads.
 */
export function registerMediaRedemandGate(
    mainWindow: () => Electron.BrowserWindow | null
): void {
    const asked = new Map<number, (mayGoOn: boolean) => void>();
    let questions = 0;
    const gate = new MediaRedemandGate({
        now: () => performance.now(),
        ask: (filmUrl, cut) =>
            new Promise((resolve) => {
                const window = mainWindow();
                if (!window || window.isDestroyed()) return resolve(false);
                questions += 1;
                asked.set(questions, resolve);
                window.webContents.send(
                    PLAYBACK_REDEMAND_ASKED,
                    questions,
                    filmUrl,
                    cut
                );
            }),
    });
    ipcMain.on(PLAYBACK_REDEMAND_ANSWERED, (_event, question, mayGoOn) => {
        asked.get(question)?.(mayGoOn === true);
        asked.delete(question);
    });

    ipcMain.on(PLAYBACK_FILMS_RESTED, (_event, urls) => {
        if (Array.isArray(urls))
            gate.rested(urls.filter((url) => typeof url === 'string'));
    });

    const { webRequest } = session.defaultSession;
    const media: Electron.WebRequestFilter = {
        urls: ['http://*/*', 'https://*/*'],
        types: ['media'],
    };
    beforeRequestsOf('media', async (details) => ({
        cancel: !(await gate.before(details)),
    }));
    webRequest.onErrorOccurred(media, (details) =>
        gate.failed(details, details.error)
    );
    webRequest.onCompleted(media, (details) => gate.completed(details));
}
