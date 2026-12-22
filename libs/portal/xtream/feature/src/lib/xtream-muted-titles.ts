import { Injectable, computed, inject } from '@angular/core';
import type { PortalCatalogMutedTitles } from '@iptvnator/portal/shared/util';
import {
    HIDE_MUTED_OF,
    MUTED_LIST_OF,
    XtreamStore,
    type MutedTitleKind,
    type MutedTitleList,
} from '@iptvnator/portal/xtream/data-access';
import { StreamProbeService } from '@iptvnator/services';
import type {
    StreamProbeHeaders,
    VodSourceProbeResult,
} from '@iptvnator/shared/interfaces';

/** One list per account and screen: `aurora-muted-titles-<playlistId>-<kind>`. */
export const MUTED_TITLES_STORAGE_PREFIX = 'aurora-muted-titles-';
/** Each screen's toolbar switch, as the old `xh:hideMuets:<screen>` was. */
export const hideMutedStorageKey = (kind: MutedTitleKind) =>
    `aurora-catalog-hide-muted-${kind}`;
/** Films' switch, the key C72 A wrote. */
export const HIDE_MUTED_STORAGE_KEY = hideMutedStorageKey('vod');
/** A title's verdict stands this long: reopening it asks nothing. */
export const MUTED_VERDICT_KEPT_MS = 10 * 60_000;
const MAX_VERDICTS = 500;
/** A list past this drops its oldest entries (ids are a few bytes each). */
export const MAX_MUTED_TITLES = 5000;
const KINDS = Object.keys(MUTED_LIST_OF) as MutedTitleKind[];

const listKey = (playlistId: string, kind: MutedTitleKind) =>
    `${MUTED_TITLES_STORAGE_PREFIX}${playlistId}-${kind}`;

/**
 * What one probe says about a title (C72 A): muted when its provider answered
 * 2xx without a byte, 404 or 410; answering when a byte came; nothing for a
 * refusal, a server error or no answer at all — like the old app, which
 * marked neither a 403 nor a 5xx (`ipc/systeme.ts`).
 */
export function mutedVerdict(result: VodSourceProbeResult): boolean | null {
    if (result.httpStatus === 404 || result.httpStatus === 410) return true;
    if (result.status === 'ok' && typeof result.emptyBody === 'boolean') {
        return result.emptyBody;
    }
    return null;
}

function readList(playlistId: string, kind: MutedTitleKind): Set<number> {
    try {
        const saved = JSON.parse(
            localStorage.getItem(listKey(playlistId, kind)) ?? '[]'
        ) as unknown;
        return new Set(
            Array.isArray(saved)
                ? saved.filter(
                      (id): id is number =>
                          Number.isSafeInteger(id) && Number(id) > 0
                  )
                : []
        );
    } catch {
        return new Set();
    }
}

function writeList(
    playlistId: string,
    kind: MutedTitleKind,
    ids: ReadonlySet<number>
): void {
    try {
        localStorage.setItem(
            listKey(playlistId, kind),
            JSON.stringify([...ids])
        );
    } catch {
        // A storage that refuses keeps the list for the session only.
    }
}

const sameIds = (a: ReadonlySet<number>, b: ReadonlySet<number>) =>
    a.size === b.size && [...a].every((id) => b.has(id));

/**
 * The provider's « not for you » on one stream: Hugo's answers it at once,
 * without a byte, on some channels while its others play (S2-1, measured on
 * 28 Nov 2026 from 22:46 to 22:48, `notes/fenetre-1-28nov/s2-1/brut-2246.txt`).
 */
export const REFUSED_STREAM_HTTP_STATUS = 407;

/** Optional, like a probe that cannot reach the provider. */
export interface MutedProbeOptions {
    /**
     * A playback just failed: ask again even within the kept verdict, as the
     * old player did (D1228) — never trust the page's earlier answer.
     */
    readonly fresh?: boolean;
    /**
     * S2-1 (Hugo, 28 Nov 2026 at 20:30: « pour Ciné Plus classique, ils me
     * disent impossible de charger le flux. Donc là, mettre une petite
     * pastille »): asked when the provider refused the stream with a 407 —
     * `true` when the refusal is the title's own (nobody else holds the
     * account), which keeps it muted; `false` or a failure gives no verdict.
     * Without it a 407 says nothing, as before (Films and Series).
     */
    readonly confirmRefusal?: () => Promise<boolean>;
}

/**
 * « Masquer ceux qui ne répondent pas » (C72 A, Hugo, 18 Nov 2026 at 20:05;
 * C103 A, 21 Nov 2026 at 21:21: « pour film serie et direct »): a film or a
 * series page opened, or a channel that failed to play, asks its provider for
 * 4 KB; the titles that answer without a byte, 404 or 410 make the account's
 * list for that screen, which its toolbar offers to hide, and a title that
 * answers again leaves it. The screen shown is the store's content type.
 */
@Injectable({ providedIn: 'root' })
export class XtreamMutedTitlesService implements PortalCatalogMutedTitles {
    private readonly store = inject(XtreamStore);
    private readonly probes = inject(StreamProbeService);
    /** `playlist:kind:title` → when its verdict was asked; oldest first. */
    private readonly verdicts = new Map<string, number>();

    private readonly kind = computed((): MutedTitleKind =>
        this.store.selectedContentType()
    );
    private readonly shownIds = computed(() => {
        const list = this.listOf(this.kind());
        return list && list.playlistId === this.store.currentPlaylist()?.id
            ? list.ids
            : null;
    });
    /** Films, Series and Direct, each with its own list and switch. */
    readonly supported = computed(() => KINDS.includes(this.kind()));
    readonly count = computed(() => this.shownIds()?.size ?? 0);
    readonly ids = computed<ReadonlySet<string>>(
        () => new Set([...(this.shownIds() ?? [])].map(String))
    );
    readonly enabled = computed(() => this.switchOf(this.kind()));

    /**
     * The screen shown, or the one named: Direct names `live`, whatever the
     * store last listed (C103 A).
     */
    setEnabled(value: boolean, kind: MutedTitleKind = this.kind()): void {
        this.writeSwitch(kind, value);
        try {
            localStorage.setItem(hideMutedStorageKey(kind), value ? '1' : '0');
        } catch {
            // A storage that refuses keeps it for the session only.
        }
    }

    /** Each screen's list and switch for the account, read back into the store. */
    restore(playlistId: string | undefined): void {
        for (const kind of KINDS) {
            let hide = false;
            try {
                hide = localStorage.getItem(hideMutedStorageKey(kind)) === '1';
            } catch {
                // Unreadable storage: the switch stays off.
            }
            this.writeSwitch(kind, hide);
            if (playlistId)
                this.publish(kind, playlistId, readList(playlistId, kind));
        }
    }

    /** Asks the provider about the film whose page just opened (C72 A). */
    probeOpenedFilm(
        playlistId: string,
        filmId: number,
        streamUrl: string,
        headers: StreamProbeHeaders
    ): Promise<boolean | null> {
        return this.probeTitle('vod', playlistId, filmId, streamUrl, headers);
    }

    /**
     * Asks the provider about one title — a series by its own id (never an
     * episode's), probed through the stream of one of its episodes — and
     * keeps the verdict in that screen's list. Resolves to the verdict:
     * muted, answering, or null when the provider said nothing usable.
     */
    async probeTitle(
        kind: MutedTitleKind,
        playlistId: string,
        titleId: number,
        streamUrl: string,
        headers: StreamProbeHeaders,
        options: MutedProbeOptions = {}
    ): Promise<boolean | null> {
        if (
            !this.probes.isAvailable ||
            !streamUrl ||
            !Number.isSafeInteger(titleId) ||
            titleId <= 0
        )
            return null;
        const key = `${playlistId}:${kind}:${titleId}`;
        const askedAt = this.verdicts.get(key);
        if (
            !options.fresh &&
            askedAt !== undefined &&
            Date.now() - askedAt < MUTED_VERDICT_KEPT_MS
        )
            return null;
        this.verdicts.delete(key);
        this.verdicts.set(key, Date.now());
        if (this.verdicts.size > MAX_VERDICTS) {
            this.verdicts.delete(this.verdicts.keys().next().value as string);
        }

        const result = await this.probes.probe(streamUrl, 'GET', headers, {
            detectEmptyBody: true,
        });
        let muted = mutedVerdict(result);
        if (
            muted === null &&
            result.httpStatus === REFUSED_STREAM_HTTP_STATUS &&
            options.confirmRefusal
        ) {
            const own = await options.confirmRefusal().catch(() => false);
            muted = own ? true : null;
        }
        if (muted === null) {
            // No verdict: the next opening asks again.
            this.verdicts.delete(key);
            return null;
        }
        this.recordVerdict(kind, playlistId, titleId, muted);
        return muted;
    }

    /**
     * Keeps a verdict learnt without a probe — a channel whose picture came
     * leaves Direct's list at once (C103 A: « une chaîne qui remarche en
     * sort »).
     */
    recordVerdict(
        kind: MutedTitleKind,
        playlistId: string,
        titleId: number,
        muted: boolean
    ): void {
        if (!Number.isSafeInteger(titleId) || titleId <= 0) return;
        const ids = readList(playlistId, kind);
        if (ids.has(titleId) === muted)
            return this.publish(kind, playlistId, ids);
        if (muted) {
            ids.add(titleId);
            for (const oldest of ids) {
                if (ids.size <= MAX_MUTED_TITLES) break;
                ids.delete(oldest);
            }
        } else {
            ids.delete(titleId);
        }
        writeList(playlistId, kind, ids);
        this.publish(kind, playlistId, ids);
    }

    /** Whether a title is in the list of the account shown. */
    isMuted(kind: MutedTitleKind, titleId: number): boolean {
        const list = this.listOf(kind);
        return (
            !!list &&
            list.playlistId === this.store.currentPlaylist()?.id &&
            list.ids.has(titleId)
        );
    }

    /** A screen's own switch, whatever the store shows (Direct reads its own). */
    hiddenOn(kind: MutedTitleKind): boolean {
        return this.switchOf(kind);
    }

    /** The muted ids of a screen for the account shown (Direct reads its own). */
    idsOf(kind: MutedTitleKind): ReadonlySet<number> {
        const list = this.listOf(kind);
        return list && list.playlistId === this.store.currentPlaylist()?.id
            ? list.ids
            : new Set();
    }

    /** A store without a screen's list (an older one) holds none. */
    private listOf(kind: MutedTitleKind): MutedTitleList | null {
        return this.store[MUTED_LIST_OF[kind]]?.() ?? null;
    }

    private switchOf(kind: MutedTitleKind): boolean {
        return this.store[HIDE_MUTED_OF[kind]]?.() ?? false;
    }

    /** Films go through `setHideMutedVod`, the setter C72 A's callers know. */
    private writeSwitch(kind: MutedTitleKind, value: boolean): void {
        if (this.switchOf(kind) === value) return;
        if (kind === 'vod') this.store.setHideMutedVod(value);
        else this.store.setHideMutedTitles(kind, value);
    }

    /**
     * Into the store, for the account shown only (a probe can settle after
     * a switch), unless it already holds this very list — or holds nothing
     * of this account and there is nothing to hold.
     */
    private publish(
        kind: MutedTitleKind,
        playlistId: string,
        ids: ReadonlySet<number>
    ): void {
        if (this.store.currentPlaylist()?.id !== playlistId) return;
        const held = this.listOf(kind);
        if (held?.playlistId === playlistId && sameIds(held.ids, ids)) return;
        if (ids.size === 0 && held?.playlistId !== playlistId) return;
        if (kind === 'vod') this.store.setMutedVod(playlistId, ids);
        else this.store.setMutedTitles(kind, playlistId, ids);
    }
}
