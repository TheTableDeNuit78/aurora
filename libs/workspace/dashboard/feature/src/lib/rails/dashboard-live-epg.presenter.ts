import {
    computed,
    inject,
    Injectable,
    signal,
    type Signal,
    untracked,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import {
    catchError,
    combineLatest,
    concat,
    defaultIfEmpty,
    distinctUntilChanged,
    filter,
    forkJoin,
    map,
    merge,
    of,
    skip,
    startWith,
    switchMap,
    tap,
} from 'rxjs';
import { EpgService } from '@iptvnator/epg/data-access';
import {
    epgProviderClockMs,
    isCatalogUnavailable,
    normalizeDashboardRailsSettings,
    type EpgProgram,
    type PortalActivityItem,
} from '@iptvnator/shared/interfaces';
import { EpgPreferencesService, SettingsStore } from '@iptvnator/services';
import { normalizeEpgUrls } from '@iptvnator/shared/m3u-utils';
import { DashboardDataService } from '@iptvnator/workspace/dashboard/data-access';
import type { DashboardRailCard } from './dashboard-rail.component';
import { DashboardKeptGuideService } from './dashboard-kept-guide.service';
import { DashboardLiveEpgClock } from './dashboard-live-epg-clock';
import { DashboardPortalLiveEpgPresenter } from './dashboard-portal-live-epg.presenter';
import {
    buildDashboardLiveEpgDetails,
    buildLiveEpgLookupGroups,
    getLiveEpgProgramForCard,
    liveEpgAllowsAnySource,
    liveEpgAnswersNeedRefresh,
    liveEpgProgramKey,
    liveEpgScopeKey,
    LIVE_EPG_MAX_ANSWER_AGE_MS,
    sameLiveEpgAnswers,
    type DashboardLiveEpgDetails,
    type DashboardLiveEpgLookupGroup,
} from './dashboard-live-epg.utils';
import { RAIL_ITEM_LIMIT } from './dashboard-rail.utils';

type ScopeAnswer = {
    readonly scopeKey: string;
    readonly programs: ReadonlyMap<string, EpgProgram | null>;
};

const emptyAnswer = (scopeKey: string): ScopeAnswer => ({
    scopeKey,
    programs: new Map<string, EpgProgram | null>(),
});

/**
 * The dashboard's uploaded-XMLTV "now on air" lookup for live cards.
 * Component-provided, so the 30 s heartbeat dies with the page.
 *
 * Best-effort, keyed by the app-wide M3U chain (tvg-id -> tvg-name -> name)
 * with the card title as a final fallback. Xtream/Stalker live items often
 * have no XMLTV side-channel and simply return null — the card then renders
 * without the programme row.
 *
 * One lookup per source scope, not one for the whole page: a `tvg-id` is
 * unique inside a guide, not across imports, so a card is only ever handed
 * the answer resolved in ITS playlist's scope. Each lookup then opts into the
 * any-source retry — Settings global sources first, then every imported
 * XMLTV, which is what the "See all" collection pages resolve against.
 * Without it a channel whose guide only exists in another playlist's XMLTV
 * showed no programme here while its "See all" row had one.
 *
 * It is also the one facade the rails talk to for live EPG: an Xtream or
 * Stalker card has no XMLTV key of its own, so its programme comes from
 * `DashboardPortalLiveEpgPresenter` and only falls back to the title match
 * here.
 */
@Injectable()
export class DashboardLiveEpgPresenter {
    private readonly data = inject(DashboardDataService);
    private readonly epgService = inject(EpgService);
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly settingsStore = inject(SettingsStore);
    /** Xtream/Stalker cards are answered by their portal, not by XMLTV. */
    private readonly portal = inject(DashboardPortalLiveEpgPresenter);
    private readonly clock = inject(DashboardLiveEpgClock);
    private readonly keptGuide = inject(DashboardKeptGuideService);

    private readonly cards = signal<Signal<
        readonly DashboardRailCard[]
    > | null>(null);

    // The XMLTV sources each playlist declares. Same rule as
    // `ChannelListContainerComponent`: only an M3U playlist carries its own
    // guide; a portal playlist is answered from the Settings-managed URLs.
    private readonly sourceUrlsByPlaylist = computed(() => {
        const byPlaylistId = new Map<string, string[]>();
        for (const playlist of this.data.playlists()) {
            byPlaylistId.set(
                playlist._id,
                playlist.serverUrl || playlist.macAddress
                    ? []
                    : normalizeEpgUrls(playlist.epgUrls ?? [])
            );
        }
        return byPlaylistId;
    });

    private readonly rails = computed(() =>
        normalizeDashboardRailsSettings(this.settingsStore.dashboardRails?.())
    );

    // The hero asks nothing here any more: its showcase holds films and
    // series only, as the old Aurora's (Hugo, 17 Nov 2026 at 20:22: « dans
    // la vitrine que des films et serie pas de direct »), so no channel is
    // looked up or pinned on its behalf.
    private readonly lookupGroups = computed(() =>
        !this.epgPreferences.enabled()
            ? []
            : buildLiveEpgLookupGroups(this.cards()?.() ?? [], (card) =>
                  this.sourceUrlsForCard(card)
              )
    );

    private readonly offsetMinutes = computed(() =>
        this.settingsStore.resolvedEpgOffsetMinutes()
    );
    /** Created once: `toObservable` owns an effect for the injector's life. */
    private readonly now$ = toObservable(this.clock.now);

    /** A guide import or source change can replace a programme on air. */
    private readonly guideChanged$ = this.epgService.epgAvailable$.pipe(
        skip(1),
        filter(Boolean),
        map(() => Date.now())
    );

    // Asked on rail or offset change and whenever the guide changes. On
    // clock ticks it is asked again only once an answer can be stale: a
    // programme ended, a key is still without one, or the answer is older
    // than LIVE_EPG_MAX_ANSWER_AGE_MS. An unchanged answer is not
    // re-emitted, so the rails rebuild on a tick only for the progress bars.
    // The page opens on what the guide said at its last visit and is still on
    // (5-ACCUEIL-M3U-EN-COURS-DES-LA-1RE-IMAGE-F4).
    private readonly programs = toSignal(
        combineLatest([
            toObservable(this.lookupGroups),
            toObservable(this.offsetMinutes),
        ]).pipe(
            switchMap(([groups, offsetMinutes]) => {
                if (groups.length === 0) {
                    return of(new Map<string, EpgProgram | null>());
                }
                let answers: ReadonlyMap<string, EpgProgram | null> | null =
                    null;
                let answeredAt = 0;
                const asked = merge(
                    this.now$,
                    this.guideChanged$.pipe(tap(() => (answers = null)))
                ).pipe(
                    filter(
                        (nowMs) =>
                            nowMs - answeredAt >= LIVE_EPG_MAX_ANSWER_AGE_MS ||
                            liveEpgAnswersNeedRefresh(
                                answers,
                                groups,
                                epgProviderClockMs(nowMs, offsetMinutes)
                            )
                    ),
                    switchMap(() => {
                        const keep = this.keptGuide.keeper();
                        return forkJoin(
                            groups.map((group) => this.askScope(group))
                        ).pipe(
                            map((scopes) => mergeAnswers(scopes)),
                            tap(keep)
                        );
                    }),
                    tap((merged) => {
                        answers = merged;
                        answeredAt = Date.now();
                    })
                );
                return concat(of(this.keptAnswers()), asked);
            }),
            startWith(this.keptAnswers()),
            distinctUntilChanged(sameLiveEpgAnswers)
        ),
        { requireSync: true }
    );

    // The Xtream/Stalker live rows behind the two live rails. Their
    // programmes come from the portal, asked for lazily per visible card;
    // M3U rows stay on the XMLTV batch above.
    private readonly portalItems = computed<readonly PortalActivityItem[]>(
        () => {
            const rails = this.rails();
            return [
                ...(rails.liveFavorites
                    ? this.data
                          .globalFavoriteLiveItems()
                          .slice(0, RAIL_ITEM_LIMIT)
                    : []),
                ...(rails.recentlyWatchedLive
                    ? this.data
                          .globalRecentLiveItems()
                          .slice(0, RAIL_ITEM_LIMIT)
                    : []),
            ];
        }
    );

    constructor() {
        this.clock.demand(computed(() => this.lookupGroups().length > 0));
        this.portal.connect(this.portalItems);
    }

    /** The live cards whose rails are enabled (hero candidates are added here). */
    connect(cards: Signal<readonly DashboardRailCard[]>): void {
        this.cards.set(cards);
    }

    /** A rail reported the cards inside its viewport. */
    setVisibleCards(railId: string, cards: readonly DashboardRailCard[]): void {
        this.portal.setVisibleCards(railId, cards);
    }

    /** The rails' cards with their "now on air" row filled in. */
    enrich(cards: readonly DashboardRailCard[]): DashboardRailCard[] {
        return cards.map((card) => {
            const details = this.detailsFor(card);
            // Placeholder only before the FIRST portal answer: a refresh
            // keeps the previous answer on screen instead of flashing.
            const pending = !details && this.isAwaitingFirstAnswer(card);
            if (!details && !pending) {
                return card;
            }
            return {
                ...card,
                ...(details ?? {}),
                nowPlayingState: pending ? 'pending' : null,
            };
        });
    }

    /** `null` when nothing is known about the card's current programme. */
    detailsFor(card: DashboardRailCard | null): DashboardLiveEpgDetails | null {
        if (!this.epgPreferences.enabled()) return null;
        if (!card || isCatalogUnavailable(card)) {
            return null;
        }
        // A portal answer wins. Its `null` ("asked, nothing on air") and
        // "not asked yet" both fall back to the XMLTV lookup, which for a
        // portal card can only ever be a title match.
        const program =
            this.portal.programFor(card.liveEpgSourceKey) ??
            getLiveEpgProgramForCard(
                card,
                this.programs(),
                liveEpgScopeKey(
                    this.sourceUrlsForCard(card),
                    liveEpgAllowsAnySource(card)
                )
            );
        // Read the clock so progress moves on every tick even while the
        // programme itself is unchanged.
        this.clock.now();
        return buildDashboardLiveEpgDetails(
            program,
            Date.now(),
            this.settingsStore.resolvedEpgOffsetMinutes()
        );
    }

    /**
     * True before a card's FIRST portal answer, and while the one it had is
     * over; else a refresh keeps the previous answer on screen instead of
     * flashing a placeholder.
     */
    private isAwaitingFirstAnswer(card: DashboardRailCard): boolean {
        return (
            this.portal.programFor(card.liveEpgSourceKey) === undefined &&
            this.portal.isPending(card.liveEpgSourceKey)
        );
    }

    /** What the guide said last and is still on, at the provider's clock. */
    private keptAnswers(): ReadonlyMap<string, EpgProgram | null> {
        return this.keptGuide.onAir(
            epgProviderClockMs(Date.now(), untracked(this.offsetMinutes))
        );
    }

    /** The XMLTV scope a live card's programme must be resolved in. */
    private sourceUrlsForCard(card: DashboardRailCard): string[] {
        const byPlaylistId = this.sourceUrlsByPlaylist();
        return (
            (card.epgPlaylistId
                ? byPlaylistId.get(card.epgPlaylistId)
                : undefined) ?? []
        );
    }

    private askScope(group: DashboardLiveEpgLookupGroup) {
        const scopeKey = group.scopeKey;
        return this.epgService
            .getCurrentProgramsForChannels(group.lookupKeys, {
                sourceUrls: group.sourceUrls,
                anySourceFallback: group.anySourceFallback,
            })
            .pipe(
                map((programs): ScopeAnswer => ({ scopeKey, programs })),
                // One scope retired by an EPG source change, or failing, must
                // not blank every other scope's answer for the tick:
                // `forkJoin` emits nothing at all when one input completes
                // without a value.
                defaultIfEmpty(emptyAnswer(scopeKey)),
                catchError(() => of(emptyAnswer(scopeKey)))
            );
    }
}

/** Namespaced by scope, so two guides sharing an id stay apart. */
function mergeAnswers(
    answers: readonly ScopeAnswer[]
): Map<string, EpgProgram | null> {
    const merged = new Map<string, EpgProgram | null>();
    for (const answer of answers) {
        for (const [lookupKey, program] of answer.programs) {
            merged.set(liveEpgProgramKey(answer.scopeKey, lookupKey), program);
        }
    }
    return merged;
}
