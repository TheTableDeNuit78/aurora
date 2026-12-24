import { computed, type Signal } from '@angular/core';
import type { TranslateService } from '@ngx-translate/core';
import {
    durationChipLabel,
    playbackProgressPercent,
    ratingChipLabel,
    sheetHeading,
} from '@iptvnator/portal/shared/util';
import type { CrossPortalSimilarItem } from '@iptvnator/services';
import type { NormalizedVodMeta } from '@iptvnator/shared/interfaces';
import {
    buildCastMembers,
    buildCountryChips,
    buildDirectorMembers,
    buildGenreChips,
    buildPrimaryAction,
    buildSimilarRailItems,
    buildVodMenuSections,
    labelOf,
    vodDurationSeconds,
    formatPlaybackClock,
} from './vod-details-presentation';

export interface VodDetailsHeroStateDeps {
    readonly meta: Signal<NormalizedVodMeta>;
    readonly sourceLabel: Signal<string | null>;
    readonly playbackPosition: Signal<number | null>;
    readonly playbackDurationSeconds: Signal<number | null>;
    readonly hasPlaybackPosition: Signal<boolean>;
    readonly isWatched: Signal<boolean>;
    /** Play/Resume clicked, stream still resolving (Stalker `create_link`). */
    readonly playbackStartPending: Signal<boolean>;
    readonly isOfflinePrimary: Signal<boolean>;
    readonly similarInPortals: Signal<readonly CrossPortalSimilarItem[]>;
    /** `currentLang` names the countries in the app's language (#16). */
    readonly translate: Pick<
        TranslateService,
        'instant' | 'currentLang' | 'defaultLang'
    >;
    /**
     * The host's `injectTranslationTick()`: ticks on a language switch and
     * when a dictionary lands. Every label below is worded through a wrapper
     * that reads it, so the computeds re-word instead of keeping the
     * language (or the raw keys) they first ran with.
     */
    readonly language: Signal<unknown>;
}

/**
 * Everything the shared VOD hero shows, derived from the host's inputs:
 * the kind label, the heading, chips, primary button lines, resume bar,
 * credits, the Similar rail and the rows of the "…" menu.
 */
export function createVodDetailsHeroState(deps: VodDetailsHeroStateDeps) {
    const translate = (key: string, params?: Record<string, unknown>) => {
        deps.language();
        return deps.translate.instant(key, params);
    };
    const kindLabel = computed(() => {
        const kind = translate('WORKSPACE.DASHBOARD.TYPE_MOVIE');
        const source = deps.sourceLabel()?.trim();
        return source ? `${kind} · ${source}` : kind;
    });
    const durationSeconds = computed(() =>
        vodDurationSeconds(deps.meta(), deps.playbackDurationSeconds())
    );
    /** The old sheet's « 1 h 52 » chip. */
    const durationLabel = computed(() =>
        labelOf(durationChipLabel(durationSeconds()), translate)
    );
    const castMembers = computed(() => buildCastMembers(deps.meta()));
    const directorMembers = computed(() => buildDirectorMembers(deps.meta()));

    return {
        kindLabel,
        /**
         * The heading beside « (2026) », as the Xtream sheet's: the same-year
         * tag and the provider's « FR - » go, the language becomes the first
         * chip. A portal's cards compare no countries and name no category:
         * neither does its sheet.
         */
        heading: computed(() => {
            const { title, year } = deps.meta();
            return sheetHeading(title, year);
        }),
        /** The old sheet's « ★ 7.4 » chip: one decimal, none for a zero. */
        ratingChip: computed(() => ratingChipLabel(deps.meta().ratingImdb)),
        /** Kinopoisk's own, written as the « ★ » is: never « 7.455 ». */
        kinopoiskRating: computed(() =>
            ratingChipLabel(deps.meta().ratingKinopoisk)
        ),
        durationSeconds,
        durationLabel,
        genreChips: computed(() => {
            deps.language();
            return buildGenreChips(
                deps.meta(),
                deps.translate.currentLang || deps.translate.defaultLang
            );
        }),
        countryChips: computed(() => {
            deps.language();
            return buildCountryChips(
                deps.meta(),
                deps.translate.currentLang || deps.translate.defaultLang
            );
        }),
        castMembers,
        directorMembers,
        castNames: computed(() => castMembers().map((member) => member.name)),
        directorNames: computed(() =>
            directorMembers().map((member) => member.name)
        ),
        progress: computed(() =>
            deps.hasPlaybackPosition()
                ? playbackProgressPercent({
                      positionSeconds: deps.playbackPosition() ?? 0,
                      durationSeconds: durationSeconds() || undefined,
                  })
                : null
        ),
        primaryAction: computed(() =>
            buildPrimaryAction(
                {
                    isOfflinePrimary: deps.isOfflinePrimary(),
                    hasPlaybackPosition: deps.hasPlaybackPosition(),
                    positionSeconds: deps.playbackPosition(),
                    durationSeconds: durationSeconds(),
                    formattedPosition: formatPlaybackClock(
                        deps.playbackPosition()
                    ),
                },
                translate
            )
        ),
        similarRailItems: computed(() =>
            buildSimilarRailItems(deps.similarInPortals())
        ),
        menuSections: computed(() =>
            buildVodMenuSections({
                hasPlaybackPosition: deps.hasPlaybackPosition(),
                hasStoredProgress:
                    (deps.playbackPosition() ?? 0) > 0 || deps.isWatched(),
                // Inline playback collapses the hero; a start still resolving
                // its stream can still own the row while the menu is reachable.
                startPending: deps.playbackStartPending(),
            })
        ),
    };
}
