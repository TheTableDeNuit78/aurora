import { formatDate } from '@angular/common';
import {
    computed,
    effect,
    inject,
    Injector,
    type Signal,
    signal,
} from '@angular/core';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { buildXtreamNavigationTarget } from '@iptvnator/portal/shared/util';
import { isHevcName, XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    EpgPreferencesService,
    injectTranslationTick,
    onContentLanguageChange,
    SettingsStore,
} from '@iptvnator/services';
import {
    channelNameWithoutFrames,
    epgDisplayTimeMs,
    epgProviderClockMs,
    type ProgrammeSearchChannel,
    type ProgrammeSearchHit,
} from '@iptvnator/shared/interfaces';
import { applyChannelNameStrip } from '@iptvnator/shared/m3u-utils';
import { type SearchListRow, titleMatchesTerm } from './search-extra-groups';

/** The typing pauses this long before the guide is read, never each letter. */
export const ON_TV_PAUSE_MS = 300;
/** Two letters are a channel's (« M6 »), never a programme's. */
const MIN_LETTERS = 3;

const TEXTS = 'PORTALS.SEARCH_VIEW';

/** What the group reads of the search page. */
interface SearchedPage {
    /** The term searched, at each letter. */
    readonly term: Signal<string>;
    /** The term the titles above are for, null when none answered. */
    readonly answeredTerm: Signal<string | null>;
    readonly playlistId: () => string | null | undefined;
    /** « TV en direct » is ticked. */
    readonly live: () => boolean;
    readonly excludeHidden: Signal<boolean>;
}

/** « À la télé », drawn as the page's other groups. */
export interface SearchOnTv {
    readonly kind: 'tv';
    readonly titleKey: string;
    readonly cards: readonly never[];
    readonly rows: readonly SearchListRow[];
}

/** What the guide found, for the account it was asked for. */
interface Found {
    readonly playlistId: string;
    readonly hits: readonly ProgrammeSearchHit[];
}

/**
 * The channel a programme opens on: the account's first, but not in HEVC when
 * another shows it too — not every player decodes that one.
 */
function channelToOpen({
    channels,
}: ProgrammeSearchHit): ProgrammeSearchChannel {
    return channels.find(({ title }) => !isHevcName(title)) ?? channels[0];
}

/** The days between two instants, by the reader's calendar. */
function daysBetween(fromMs: number, toMs: number): number {
    const midnight = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
    return Math.round((midnight(toMs) - midnight(fromMs)) / 86_400_000);
}

/**
 * Idea 57: « tu tapes « Koh-Lanta » dans la Recherche : en plus des films et
 * des séries, « À la télé », avec la chaîne et l'heure. Un clic lance la
 * chaîne si c'est en cours, sinon ouvre l'émission dans le Guide ». The guide
 * already on the PC is read, once the titles have answered and the typing
 * pauses: the search waits for nothing more, the provider is asked nothing.
 * No such guide (a phone, the guide turned off), an error: the page without
 * it.
 */
export function injectSearchOnTv(
    page: SearchedPage
): Signal<SearchOnTv | null> {
    // There from the start on the PC, never elsewhere.
    if (!window.electron?.dbSearchProgrammes) return signal(null);
    const injector = inject(Injector);
    const languageTick = injectTranslationTick();
    const answer = signal<Found | null>(null);
    const languageChanges = signal(0);
    onContentLanguageChange(() => languageChanges.update((n) => n + 1));

    const offsetMinutes = () =>
        injector.get(SettingsStore).resolvedEpgOffsetMinutes();
    const isSearched = () => page.live() && page.term().length >= MIN_LETTERS;

    // Back from the channel: the page opens on titles found before, and finds
    // the group where it was at once. Never a term being typed: read at its
    // third letter, the guide was read twice.
    let foundBefore: string | null | undefined;
    effect((onCleanup) => {
        languageChanges();
        const term = page.term();
        if (foundBefore === undefined) foundBefore = page.answeredTerm();
        const playlistId = page.playlistId();
        const excludeHidden = page.excludeHidden();
        const search = window.electron?.dbSearchProgrammes;
        if (!search || !playlistId || !isSearched()) return;
        if (page.answeredTerm() !== term) return;
        if (!injector.get(EpgPreferencesService).enabled()) return;
        let current = true;
        const pause = term === foundBefore ? 0 : ON_TV_PAUSE_MS;
        const timer = setTimeout(async () => {
            foundBefore = null;
            try {
                const hits = await search({
                    playlistId,
                    term,
                    nowMs: epgProviderClockMs(Date.now(), offsetMinutes()),
                    excludeHidden,
                });
                if (current) answer.set({ playlistId, hits });
            } catch {
                /* The titles found are there without them. */
            }
        }, pause);
        onCleanup(() => {
            current = false;
            clearTimeout(timer);
        });
    });

    /** « TF1 · en ce moment, jusqu'à 22:05 », « M6 · demain à 20:55 ». */
    const whenAndWhere = (
        channel: ProgrammeSearchChannel,
        startMs: number,
        stopMs: number
    ): string => {
        const translate = injector.get(TranslateService);
        const language = translate.currentLang || translate.defaultLang || 'fr';
        // « 20:55 » in every language, as the guide writes it.
        const time = (ms: number) => formatDate(ms, 'HH:mm', 'en-US');
        const now = Date.now();
        const isOn = startMs <= now;
        const days = daysBetween(now, startMs);
        const key = isOn
            ? 'TV_NOW'
            : days === 0
              ? 'TV_TODAY'
              : days === 1
                ? 'TV_TOMORROW'
                : 'TV_DAY';
        return translate.instant(`${TEXTS}.${key}`, {
            channel: applyChannelNameStrip(
                channelNameWithoutFrames(channel.title),
                injector.get(SettingsStore).stripCountryPrefix?.()
            ),
            time: time(isOn ? stopMs : startMs),
            day: new Intl.DateTimeFormat(language, {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
            }).format(startMs),
        });
    };

    /**
     * Its channel plays, as from its own result; a programme still to come
     * opens in the guide over it, which only a playing channel has.
     */
    const open = (
        playlistId: string,
        channel: ProgrammeSearchChannel,
        { title, description, start, stop }: ProgrammeSearchHit
    ): void => {
        const startMs = epgDisplayTimeMs(Date.parse(start), offsetMinutes());
        const target = buildXtreamNavigationTarget({
            playlistId,
            type: 'live',
            categoryId: channel.categoryId,
            itemId: channel.xtreamId,
            title: channel.title,
            imageUrl: channel.posterUrl,
            ...(startMs > Date.now()
                ? {
                      programme: {
                          title,
                          desc: description,
                          start,
                          stop,
                          channel: channel.title,
                          category: null,
                      },
                  }
                : {}),
        });
        injector.get(XtreamStore).setSelectedContentType('live');
        void injector
            .get(Router)
            .navigate(target.link, { state: target.state });
    };

    return computed(() => {
        languageTick();
        const found = answer();
        if (!found || !isSearched() || found.playlistId !== page.playlistId())
            return null;
        const term = page.term();
        const offset = offsetMinutes();
        const rows: SearchListRow[] = [];
        for (const hit of found.hits) {
            const stopMs = epgDisplayTimeMs(Date.parse(hit.stop), offset);
            // A letter more is typed: what still holds it stays meanwhile.
            if (stopMs <= Date.now() || !titleMatchesTerm(hit.title, term))
                continue;
            const channel = channelToOpen(hit);
            const startMs = epgDisplayTimeMs(Date.parse(hit.start), offset);
            rows.push({
                id: `${channel.xtreamId}@${hit.start}`,
                title: hit.title,
                subtitle: whenAndWhere(channel, startMs, stopMs),
                open: () => open(found.playlistId, channel, hit),
            });
        }
        return rows.length > 0
            ? { kind: 'tv', titleKey: `${TEXTS}.GROUP_TV`, cards: [], rows }
            : null;
    });
}
