import {
    XTREAM_CLIENT_USER_AGENT,
    heardFrenchKey,
    normalizeXtreamServerUrl,
    type SoundTrack,
    type SoundTracksOfTitle,
} from '@iptvnator/shared/interfaces';
import type { SoundTracksAccount } from '../database/operations/sound-tracks.operations';
import { sheetUrl } from './french-audio-listening.service';

/**
 * The titles of another language kept for a French sound, checked in their
 * own files (Hugo, 20 Dec 2026 at 01:20: « il y a des titres etranger qui
 * sont dans fr alors que pas de piste audio fr ? on peut eviter ce genre de
 * truc »; at 01:21: « analyse les pistes audio pour chaque nouveau film […]
 * en arriere plan sans prendre la place du compte »). Of 712 read on his
 * provider, 34 held none. So are the titles not shown whose sheet says French is
 * spoken (01:55: « voir tous les films […] ils ont un audio français »).
 *
 * A pass is asked by the page once nothing plays, and cut as soon as
 * something does. It opens a file only on an account nobody uses, one at a
 * time: the provider still counts the last one about five minutes.
 */
export interface SoundTracksReadingDeps {
    readonly toRead: (
        limit: number,
        except: readonly string[]
    ) => Promise<SoundTracksAccount[]>;
    readonly readSheet: (
        url: string,
        userAgent: string,
        signal: AbortSignal
    ) => Promise<unknown>;
    /** Every sound track of the file; throws when it could not be read. */
    readonly tracksOf: (
        url: string,
        userAgent: string,
        signal: AbortSignal
    ) => Promise<readonly SoundTrack[]>;
    /** `true` when the titles shown changed. */
    readonly note: (heard: SoundTracksOfTitle) => Promise<boolean>;
    /** "Show French content only" is on, and no download has the place. */
    readonly mayRead: () => boolean;
    readonly notifyChanged: () => void;
    readonly sleep: (ms: number) => Promise<void>;
}

type Title = SoundTracksAccount['titles'][number];

/**
 * Titles read by one pass, about 40 s. His provider refused every file after
 * some 760 in a row (20 Dec 2026 at 02:18).
 */
export const SOUND_TRACKS_PER_PASS = 30;
export const SOUND_TRACKS_PAUSE_MS = 400;
/** Refused or unreadable so many times in a row: the account waits. */
export const SOUND_TRACKS_MAX_FAILURES = 3;

export class SoundTracksReading {
    private running: AbortController | null = null;
    /** Not read, and not tried again before the next start. */
    private readonly failed = new Set<string>();

    constructor(private readonly deps: SoundTracksReadingDeps) {}

    /** One pass, never two at once; the last address it opened, else null. */
    async run(): Promise<string | null> {
        if (this.running || !this.deps.mayRead()) return null;
        const controller = new AbortController();
        this.running = controller;
        try {
            return await this.pass(controller.signal);
        } finally {
            this.running = null;
        }
    }

    stop(): void {
        this.running?.abort();
    }

    private async pass(signal: AbortSignal): Promise<string | null> {
        const opened = { last: null as string | null };
        let changed = false;
        for (const account of await this.deps.toRead(SOUND_TRACKS_PER_PASS, [
            ...this.failed,
        ])) {
            if (!(await this.isFree(account, signal))) continue;
            changed = (await this.read(account, opened, signal)) || changed;
        }
        if (changed) this.deps.notifyChanged();
        return opened.last;
    }

    /** Nobody watches on this account; `false` when it does not say. */
    private async isFree(
        account: SoundTracksAccount,
        signal: AbortSignal
    ): Promise<boolean> {
        const url = new URL(sheetUrl(account, { type: 'movie', xtreamId: 0 }));
        url.searchParams.delete('action');
        url.searchParams.delete('vod_id');
        try {
            const answer = (await this.deps.readSheet(
                url.href,
                userAgentOf(account),
                signal
            )) as { user_info?: { active_cons?: unknown } } | null;
            const used = answer?.user_info?.active_cons;
            return used === 0 || used === '0';
        } catch {
            return false;
        }
    }

    private async read(
        account: SoundTracksAccount,
        opened: { last: string | null },
        signal: AbortSignal
    ): Promise<boolean> {
        const userAgent = userAgentOf(account);
        let changed = false;
        let failures = 0;
        for (const title of account.titles) {
            if (signal.aborted || !this.deps.mayRead()) break;
            try {
                const sheet = await this.deps.readSheet(
                    sheetUrl(account, title),
                    userAgent,
                    signal
                );
                const url = fileUrl(account, title, sheet);
                opened.last = url;
                const tracks = await this.deps.tracksOf(url, userAgent, signal);
                failures = 0;
                const { playlistId } = account;
                if (
                    await this.deps.note({
                        playlistId,
                        ...title,
                        tracks,
                        complete: true,
                    })
                )
                    changed = true;
            } catch {
                // Cut by a film: this title is read another time.
                if (signal.aborted) break;
                this.failed.add(heardFrenchKey(title.type, title.xtreamId));
                if (++failures >= SOUND_TRACKS_MAX_FAILURES) break;
            }
            await this.deps.sleep(SOUND_TRACKS_PAUSE_MS);
        }
        return changed;
    }
}

const userAgentOf = (account: SoundTracksAccount): string =>
    account.userAgent?.trim() || XTREAM_CLIENT_USER_AGENT;

/** The film's file, or the series' first episode's; throws without one. */
function fileUrl(
    account: SoundTracksAccount,
    { type, xtreamId }: Title,
    sheet: unknown
): string {
    const said = sheet as {
        movie_data?: { container_extension?: unknown };
        episodes?: Record<string, unknown>;
    } | null;
    const file =
        type === 'movie'
            ? said?.movie_data && { ...said.movie_data, id: xtreamId }
            : (Object.values(said?.episodes ?? {}).flat()[0] as
                  { id?: unknown; container_extension?: unknown } | undefined);
    const id = String(file?.id ?? '');
    if (!file || !/^\d+$/.test(id)) throw new Error('No file in the sheet');
    const extension = String(file.container_extension ?? '');
    return [
        normalizeXtreamServerUrl(account.serverUrl),
        type,
        encodeURIComponent(account.username.trim()),
        encodeURIComponent(account.password.trim()),
        `${id}.${/^[a-z0-9]{1,5}$/i.test(extension) ? extension : 'mp4'}`,
    ].join('/');
}
