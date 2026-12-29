import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    input,
    signal,
    untracked,
} from '@angular/core';
import { formatSeriesEpisodeCode } from '@iptvnator/portal/shared/util';
import { injectTranslationTick, TmdbAiringService } from '@iptvnator/services';
import {
    AnnouncedEpisode,
    announcedNextEpisode,
    EpisodeRank,
    localDay,
    TmdbAiring,
} from '@iptvnator/shared/tmdb';
import { normalizeDateLocale } from '@iptvnator/pipes/date-format';
import { TranslateService } from '@ngx-translate/core';
import { nextEpisodeDay } from './next-episode-day';

/**
 * The ES2020 `Intl.DisplayNames`, typed here as `country-short-name.ts` does:
 * the web app compiles with the ES2018 library, every engine it runs in has it.
 */
const RegionDisplayNames = (
    Intl as unknown as {
        DisplayNames?: new (
            locales: string[],
            options: { type: 'region' }
        ) => { of(code: string): string | undefined };
    }
).DisplayNames;

function countryName(code: string | null, locale: string): string | null {
    if (!code || !RegionDisplayNames) return null;
    try {
        const name = new RegionDisplayNames([locale], { type: 'region' }).of(
            code
        );
        return name && name !== code ? name : null;
    } catch {
        return null;
    }
}

/**
 * Idea 9 (CHOISIES.md:41; Hugo, 22 Nov 2026 at 14:45): « Prochain épisode :
 * S03E07, le jeudi 26 nov. (États-Unis) » under a series' title, from TMDB.
 * Nothing while the episodes load, without TMDB, without a sure day, or once
 * the provider already has that episode.
 */
@Component({
    selector: 'app-next-episode-line',
    template: `
        @if (line(); as text) {
            <p
                class="next-episode"
                data-test-id="series-next-episode"
                [attr.title]="hint()"
            >
                {{ text }}
            </p>
        }
    `,
    styles: `
        // The old \`.prochainEp\` (styles.css:4614-4620): 13.5 px, 600, the
        // dim grey, close under the title and 12 px above the chips. It
        // leads the chips' wrapping row, on a line of its own.
        :host {
            display: block;
            flex-basis: 100%;
            margin: -6px 0 4px;
        }
        :host(.next-episode-line--empty) {
            display: none;
        }
        .next-episode {
            margin: 0;
            /* The old --text-dim: #9494a4 in the Aurora theme. */
            color: var(--app-muted-color, #9494a4);
            font-size: 13.5px;
            font-weight: 600;
            line-height: 1.4;
        }
    `,
    host: { '[class.next-episode-line--empty]': '!line()' },
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NextEpisodeLineComponent {
    /** The show's TMDB id; nothing is asked without one. */
    readonly tmdbId = input<number | null | undefined>(null);
    /** The furthest episode the provider has, once its episodes are read. */
    readonly lastEpisode = input<EpisodeRank | null>(null);
    /** False while the provider's episodes are still on their way. */
    readonly ready = input(true);

    private readonly airingService = inject(TmdbAiringService);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly airing = signal<TmdbAiring | null>(null);

    constructor() {
        effect((onCleanup) => {
            const tmdbId = this.tmdbId();
            // C145 d2: asked ahead with its hovered card, the answer is here
            // already — drawn in the sheet's first frame, nothing asked.
            const known = tmdbId
                ? untracked(() => this.airingService.peek(tmdbId))
                : undefined;
            this.airing.set(known ?? null);
            if (!tmdbId || known !== undefined) return;
            let current = true;
            onCleanup(() => (current = false));
            void this.airingService
                .getAiring(tmdbId)
                .then((airing) => {
                    if (current) this.airing.set(airing);
                })
                .catch(() => undefined);
        });
    }

    private readonly announced = computed<AnnouncedEpisode | null>(() =>
        this.ready()
            ? announcedNextEpisode(
                  this.airing(),
                  this.lastEpisode(),
                  localDay(new Date())
              )
            : null
    );

    readonly line = computed(() => {
        const next = this.announced();
        if (!next?.date) return '';
        this.languageTick();
        const locale = normalizeDateLocale(
            this.translate.currentLang || this.translate.defaultLang
        );
        const day = nextEpisodeDay(next.date, localDay(new Date()), locale);
        const dayText =
            day.kind === 'today'
                ? this.translate.instant('PORTALS.DETAIL.NEXT_EPISODE_TODAY')
                : day.kind === 'tomorrow'
                  ? this.translate.instant(
                        'PORTALS.DETAIL.NEXT_EPISODE_TOMORROW'
                    )
                  : this.translate.instant('PORTALS.DETAIL.NEXT_EPISODE_ON', {
                        date: day.date,
                    });
        const country = countryName(this.airing()?.country ?? null, locale);
        return this.translate.instant(
            country
                ? 'PORTALS.DETAIL.NEXT_EPISODE_IN_COUNTRY'
                : 'PORTALS.DETAIL.NEXT_EPISODE',
            {
                code: formatSeriesEpisodeCode(next.season, next.episode),
                day: dayText,
                country,
            }
        );
    });

    readonly hint = computed(() => {
        this.languageTick();
        return this.translate.instant('PORTALS.DETAIL.NEXT_EPISODE_HINT');
    });
}
