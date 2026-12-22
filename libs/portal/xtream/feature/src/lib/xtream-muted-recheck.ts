import { DestroyRef, Injectable, Injector, inject } from '@angular/core';
import {
    XtreamApiService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    liveCheckCredentials,
    readLiveAccount,
    readMutedTitleIds,
} from '@iptvnator/portal/xtream/muted-titles';
import { DownloadsService, StreamProbeService } from '@iptvnator/services';
import type { StreamProbeHeaders } from '@iptvnator/shared/interfaces';
import { PlayingAnywhereService } from '@iptvnator/ui/playback';
import { downloadsPulling } from './account-full/account-full';

/** The muted lists' own ask (`XtreamMutedTitlesService.probeTitle`). */
export type RecheckAsk = (
    kind: RecheckKind,
    playlistId: string,
    titleId: number,
    streamUrl: string,
    headers: StreamProbeHeaders,
    options: { readonly keepIf: () => boolean }
) => Promise<boolean | null>;

/** A film or a series kept muted, asked again after this long (C425's X). */
export const MUTED_RECHECK_EVERY_MS = 3 * 60 * 60_000;
/** How often the app looks whether a recheck may run. */
export const MUTED_RECHECK_TICK_MS = 60_000;
export const MUTED_RECHECK_STORAGE_PREFIX = 'aurora-muted-recheck:';
/** Where the account's name and password stood: never kept. */
const ACCOUNT_MARK = '/{u}/{p}/';

export type RecheckKind = 'vod' | 'series';

/** One title's address (without the account) and when it was last asked. */
export interface KeptRecheck {
    readonly url: string;
    readonly at: number;
}

export type KeptRechecks = Record<string, KeptRecheck>;

const keyOf = (kind: RecheckKind, titleId: number) => `${kind}:${titleId}`;

/** The address with the account's name and password taken out; null if absent. */
export function recheckAddressOf(
    url: string,
    username: string | undefined,
    password: string | undefined
): string | null {
    if (!username || !password) return null;
    const own = `/${username}/${password}/`;
    const at = url.indexOf(own);
    return at < 0
        ? null
        : url.slice(0, at) + ACCOUNT_MARK + url.slice(at + own.length);
}

/** The address again, with the account's name and password. */
export function recheckAddressFor(
    kept: string,
    username: string,
    password: string
): string {
    return kept.replace(ACCOUNT_MARK, `/${username}/${password}/`);
}

export function readKeptRechecks(playlistId: string): KeptRechecks {
    try {
        const raw = localStorage.getItem(
            MUTED_RECHECK_STORAGE_PREFIX + playlistId
        );
        const parsed: unknown = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as KeptRechecks)
            : {};
    } catch {
        return {};
    }
}

function writeKeptRechecks(playlistId: string, kept: KeptRechecks): void {
    try {
        const key = MUTED_RECHECK_STORAGE_PREFIX + playlistId;
        if (Object.keys(kept).length === 0) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(kept));
    } catch {
        // A storage that refuses: no recheck after a restart, nothing worse.
    }
}

/** A title to ask again: its kind, id and kept address. */
export interface DueRecheck {
    readonly kind: RecheckKind;
    readonly titleId: number;
    readonly url: string;
}

/**
 * The titles still muted whose last ask is at least
 * {@link MUTED_RECHECK_EVERY_MS} old, the oldest first; `kept` loses the
 * titles no list holds any more (they answered, or were dropped).
 */
export function dueRechecks(
    kept: KeptRechecks,
    muted: Readonly<Record<RecheckKind, ReadonlySet<number>>>,
    now: number
): { readonly due: DueRecheck[]; readonly kept: KeptRechecks } {
    const left: KeptRechecks = {};
    const due: (DueRecheck & { at: number })[] = [];
    for (const [key, entry] of Object.entries(kept)) {
        const [kind, id] = key.split(':');
        const titleId = Number(id);
        if (
            (kind !== 'vod' && kind !== 'series') ||
            !muted[kind].has(titleId) ||
            typeof entry?.url !== 'string' ||
            typeof entry.at !== 'number'
        )
            continue;
        left[key] = entry;
        if (now - entry.at >= MUTED_RECHECK_EVERY_MS)
            due.push({ kind, titleId, url: entry.url, at: entry.at });
    }
    due.sort((a, b) => a.at - b.at);
    return {
        due: due.map(({ kind, titleId, url }) => ({ kind, titleId, url })),
        kept: left,
    };
}

/**
 * C425 (Hugo, 9 Dec 2026 at 02:30: « verifie tout les X si le ou les films
 * ou series sont revenus »): every title of Films and Series kept muted is
 * asked again {@link MUTED_RECHECK_EVERY_MS} after its last ask, and leaves
 * the list — its ⚠ with it — once it answers. Only while the window is
 * hidden (reduced, behind another, in the tray), nothing of this app nor the
 * phone reads, no download pulls from the account and the provider counts a
 * free place: a probe holds Hugo's one place about 90 s, which a « Lire »
 * would wait out (`account-full-check.service.ts`, `ownHoldUntil`). One title
 * at a time; a window shown again or a playback that starts ends the round,
 * and its answer is dropped. The account shown only; desktop only.
 */
@Injectable({ providedIn: 'root' })
export class XtreamMutedRecheck {
    private readonly injector = inject(Injector);
    private readonly store = inject(XtreamStore);
    private timer: ReturnType<typeof setInterval> | null = null;
    private running = false;
    private ask: RecheckAsk | null = null;

    constructor() {
        inject(DestroyRef).onDestroy(() => {
            clearInterval(this.timer ?? undefined);
            this.timer = null;
        });
    }

    /**
     * The muted lists' service hands its ask once it is built (it holds
     * the lists; this service never builds it: no import cycle), and the
     * looks start — nothing in the web build, which cannot reach a provider.
     */
    attach(ask: RecheckAsk): void {
        this.ask = ask;
        if (
            this.timer !== null ||
            !this.injector.get(StreamProbeService).isAvailable
        )
            return;
        this.timer = setInterval(() => void this.tick(), MUTED_RECHECK_TICK_MS);
    }

    /** A probe's verdict on a film or a series, with the address it asked. */
    note(
        kind: RecheckKind,
        playlistId: string,
        titleId: number,
        streamUrl: string,
        muted: boolean,
        now = Date.now()
    ): void {
        const kept = readKeptRechecks(playlistId);
        const key = keyOf(kind, titleId);
        if (!muted) {
            if (!(key in kept)) return;
            delete kept[key];
            writeKeptRechecks(playlistId, kept);
            return;
        }
        const account = this.store.currentPlaylist();
        const url =
            account?.id === playlistId
                ? recheckAddressOf(
                      streamUrl,
                      account.username,
                      account.password
                  )
                : null;
        if (!url) return;
        kept[key] = { url, at: now };
        writeKeptRechecks(playlistId, kept);
    }

    /** One look: the due titles of the account shown, asked one by one. */
    async tick(now = Date.now()): Promise<void> {
        const ask = this.ask;
        if (this.running || !ask) return;
        const account = this.store.currentPlaylist();
        const { serverUrl, username, password } = account ?? {};
        if (!account || !serverUrl || !username || !password) return;
        const quiet = () =>
            document.hidden &&
            this.store.currentPlaylist()?.id === account.id &&
            this.injector.get(PlayingAnywhereService).playingUrls().length ===
                0 &&
            downloadsPulling(
                this.injector.get(DownloadsService).downloads(),
                account.id
            ).length === 0;
        if (!quiet()) return;
        const { due, kept } = dueRechecks(
            readKeptRechecks(account.id),
            {
                vod: readMutedTitleIds(account.id, 'vod'),
                series: readMutedTitleIds(account.id, 'series'),
            },
            now
        );
        writeKeptRechecks(account.id, kept);
        if (due.length === 0) return;
        this.running = true;
        try {
            const credentials = liveCheckCredentials({
                serverUrl,
                username,
                password,
                userAgent: account.userAgent,
            });
            const read = await readLiveAccount(
                this.injector.get(XtreamApiService),
                credentials
            );
            if (!read.room) return;
            for (const title of due) {
                if (!quiet()) break;
                const asked = readKeptRechecks(account.id);
                const key = keyOf(title.kind, title.titleId);
                if (asked[key]) {
                    asked[key] = { url: title.url, at: Date.now() };
                    writeKeptRechecks(account.id, asked);
                }
                await ask(
                    title.kind,
                    account.id,
                    title.titleId,
                    recheckAddressFor(title.url, username, password),
                    {
                        userAgent: account.userAgent,
                        referer: account.referrer,
                        origin: account.origin,
                    },
                    { keepIf: quiet }
                );
            }
        } finally {
            this.running = false;
        }
    }
}
