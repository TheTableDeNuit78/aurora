import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import {
    HOSTED_MIRROR_HEADER,
    HOSTED_SERVER_PC_FILM,
    HOSTED_SERVER_TAKE_PHONE_FILM,
    type HostedServerParentMessage,
    type PhoneAppFilm,
} from '@iptvnator/shared/interfaces';
import {
    AURORA_PHONE_FILM_PATH,
    AURORA_PHONE_FILM_WAIT_MS,
    AURORA_TAKE_PC_FILM_GLOBAL,
    parseAuroraPlayingFilm,
    parseTakenPcFilm,
    type AuroraPlayingFilm,
} from '@iptvnator/shared/interfaces/aurora-playing-film';
import { pcAccountId, remoteAccountId } from './hosted-mirror-accounts';
import type { PlayingRelaySession } from './hosted-playing-relay';

interface PcFilmWorker {
    postMessage(message: HostedServerParentMessage): void;
}

/** The PC's page, as `webContents`. */
export interface PcFilmPage {
    executeJavaScript(code: string): Promise<unknown>;
}

/** Closes the page's player; answers its film, or null. */
export function takePcFilmScript(): string {
    return `window[${JSON.stringify(AURORA_TAKE_PC_FILM_GLOBAL)}]?.() ?? null`;
}

/** The same film, its account by its other id: its sheet's address and state too. */
export function withFilmAccount(film: PhoneAppFilm, id: string): PhoneAppFilm {
    if (id === film.playlistId) return film;
    const written = (text: string) => JSON.stringify(text).slice(1, -1);
    return JSON.parse(
        JSON.stringify(film).split(written(film.playlistId)).join(written(id))
    );
}

/**
 * Idea 174: what film the PC plays, from its page to its server, for the
 * phone's « Sur ton PC »; and the phone's « Continuer ici », asked of the
 * page. In this process's memory only.
 */
export function createHostedPcFilm() {
    let film: AuroraPlayingFilm | null = null;
    let worker: PcFilmWorker | undefined;
    let changed: () => void = () => undefined;
    const set = (value: unknown): void => {
        film = parseAuroraPlayingFilm(value);
        worker?.postMessage({ pcFilm: film });
        changed();
    };
    return {
        /** From the PC's page: the film it plays now, null once closed. */
        set,
        /** The same for his other devices, by his backup (`pc-live.ts`). */
        now: () => film,
        onChange(listener: () => void): void {
            changed = listener;
        },
        /**
         * The phone takes it: the page closes its player and says where it
         * was, on the account's id the phone knows. Null: nothing plays
         * there any more (the card goes too).
         */
        async take(page: PcFilmPage | null): Promise<PhoneAppFilm | null> {
            const taken = page
                ? parseTakenPcFilm(
                      await page.executeJavaScript(takePcFilmScript())
                  )
                : null;
            if (!taken) set(null);
            return (
                taken &&
                withFilmAccount(taken, remoteAccountId(taken.playlistId))
            );
        },
        /** The server is ready: it takes it at once. */
        attach(process: PcFilmWorker): void {
            worker = process;
            if (film) process.postMessage({ pcFilm: film });
        },
        /** The server exited: the next one takes it when ready. */
        detach(process: PcFilmWorker): void {
            if (worker === process) worker = undefined;
        },
    };
}

export const hostedPcFilm = createHostedPcFilm();

export interface PhoneFilmDeps {
    /** The PC's way into its own server, while it runs. */
    session(): PlayingRelaySession | undefined;
    /** What the phone reads and stopped, read again and set in the page. */
    readPhone(): Promise<void>;
    log(message: string): void;
    fetch?: typeof fetch;
}

/**
 * Idea 174, the other way: « Continuer ici » on the PC. The server asks the
 * phone, which closes its player and gives its film, on the account's id the
 * PC knows; null when it plays none any more. Null alone: no answer.
 */
export async function takePhoneFilm(
    deps: PhoneFilmDeps,
    device: unknown
): Promise<{ film: PhoneAppFilm | null } | null> {
    const session = deps.session();
    if (!session?.instanceId) return null;
    try {
        const response = await (deps.fetch ?? fetch)(
            `${session.apiUrl}${AURORA_PHONE_FILM_PATH}`,
            {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${session.code}`,
                    'Content-Type': 'application/json',
                    'x-iptvnator-instance-id': session.instanceId,
                    [HOSTED_MIRROR_HEADER]: '1',
                },
                body: JSON.stringify({ device }),
                redirect: 'error',
                // Its two waits, and a little more.
                signal: AbortSignal.timeout(
                    2 * AURORA_PHONE_FILM_WAIT_MS + 4000
                ),
            }
        );
        if (!response.ok) throw new Error(`${response.status}`);
        const body = (await response.json()) as { film?: unknown } | null;
        const film = parseTakenPcFilm(body?.film);
        // The PC asks the provider for this place next: its « Compte plein »
        // must know by then that the phone gave it back.
        await deps.readPhone();
        return {
            film: film && withFilmAccount(film, pcAccountId(film.playlistId)),
        };
    } catch (error) {
        deps.log(
            `[hosted-phone-film] ${(error as Error)?.message ?? String(error)}`
        );
        return null;
    }
}

/** Only the PC's main page says what it plays, and takes a phone's film. */
export function registerHostedPcFilm(
    checkSender: (event: IpcMainInvokeEvent) => void,
    phone: PhoneFilmDeps
): void {
    ipcMain.handle(HOSTED_SERVER_TAKE_PHONE_FILM, (event, device: unknown) => {
        checkSender(event);
        return takePhoneFilm(phone, device);
    });
    ipcMain.handle(HOSTED_SERVER_PC_FILM, (event, value: unknown) => {
        checkSender(event);
        hostedPcFilm.set(value);
    });
}
