import { DatePipe } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { normalizeDateLocale } from '@iptvnator/pipes';
import {
    injectTranslationTick,
    TmdbCardPostersService,
} from '@iptvnator/services';
import {
    categoryLanguageShown,
    channelNameWithoutFrames,
    titleDisplay,
} from '@iptvnator/shared/interfaces';
import {
    PosterTwins,
    SheetPrefetchDirective,
    type SheetPrefetchEvent,
} from '@iptvnator/ui/components';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { CoverTitlesService } from '../../cover-titles/cover-titles.service';
import {
    GridPosterArtwork,
    tmdbPosterOf,
} from '../grid-list/grid-poster-artwork';
import { PosterDrawnDirective } from '../grid-list/poster-drawn.directive';
import { ContentCardCategoryNames } from './content-card-category-names';

/** Channel-like cards always keep their label: logos rarely identify them. */
const LABELLED_CONTENT_TYPES: ReadonlySet<string> = new Set(['live']);

/** The types whose name Films writes clean, its language on the poster. */
const CATALOG_TYPES: ReadonlySet<string> = new Set(['movie', 'series']);

/**
 * The type badge's words, in the language shown (#25 of window 5: it read
 * the raw type, « MOVIE » / « SERIES » in a French app). As the old app's
 * search grid (`recherche.md:54-57`), a series is marked and a film is not:
 * films are most results, the badge names the exception. A channel keeps
 * one, as the app's word for live TV.
 */
const TYPE_BADGE_KEYS: ReadonlyMap<string, string> = new Map([
    ['series', 'WORKSPACE.DASHBOARD.TYPE_SERIES'],
    ['live', 'WORKSPACE.DASHBOARD.TYPE_LIVE'],
]);

@Component({
    selector: 'app-content-card',
    standalone: true,
    imports: [
        DatePipe,
        MatIcon,
        MatIconButton,
        MatTooltip,
        PosterDrawnDirective,
        SheetPrefetchDirective,
        TranslatePipe,
    ],
    templateUrl: './content-card.component.html',
    styleUrls: ['./content-card.component.scss', './content-card-aurora.scss'],
    host: {
        '[class.content-card--posters-only]': 'postersOnly()',
        '[class.content-card--aurora]': 'aurora()',
    },
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ContentCardComponent {
    private readonly translate = inject(TranslateService);
    private readonly coverTitles = inject(CoverTitlesService);
    private readonly categoryNames = inject(ContentCardCategoryNames);
    private readonly languageTick = injectTranslationTick();
    private readonly tmdbPosters = inject(TmdbCardPostersService);

    /** URL of the poster image */
    readonly posterUrl = input<string>();

    /** Title to display */
    readonly title = input.required<string>();
    readonly disabled = input(false);
    readonly statusLabel = input('');

    /** Content type (live, movie, series) */
    readonly type = input<string>();

    /**
     * A film's or series' account and category row id: a name that tells no
     * language wears the one its category names, as on Films (D1202).
     */
    readonly playlistId = input<string | null>();
    readonly categoryId = input<string | number | null>();

    /** Optional date to display (Date, string, or timestamp number) */
    readonly date = input<Date | string | number>();

    /** Whether to show the remove button */
    readonly showRemoveButton = input<boolean>(false);

    /** Tooltip text for the remove button; empty means the generic "Remove" */
    readonly removeTooltip = input<string>('');

    /** Whether to show placeholder when no poster */
    readonly showPlaceholder = input<boolean>(true);

    /** Whether to render the type badge (live/movie/series) on the poster */
    readonly showTypeBadge = input<boolean>(true);

    /**
     * Whether this card may join the posters-only wall
     * (`Settings.showCoverTitles === false`). Hosts whose grids answer by
     * name — search results, "recently added" rails — pass false so their
     * labels stay put regardless of the preference.
     */
    readonly allowPostersOnly = input<boolean>(true);

    /**
     * The old app's jaquette (`MediaCard`, T14 F4; `favoris.md` § « La
     * jaquette » → `nouveautes.md` § 2), as Films draws it: the framed 2/3
     * poster that lifts, its veil and round « open » button, the 13px title;
     * the Remove control becomes the yellow star of a favourite, top right.
     * Same controls and same words: only Favourites asks for it.
     */
    readonly aurora = input<boolean>(false);

    /** Emitted when the card is clicked */
    readonly cardClick = output<void>();
    /**
     * C145 d2: a film or series card the pointer or the keyboard frame rests
     * on for 0.15 s (`urgent` once its main button is down): the host can
     * fetch its sheet before the click. Never for channels.
     */
    readonly cardPrefetch = output<SheetPrefetchEvent>();

    /** Emitted when the remove button is clicked */
    readonly remove = output<void>();
    /**
     * What broke, as Films' cards keep it: a new address gets a fresh try.
     * A favourite of a dead site (« AR - An Easy Girl (2019) », 20 Dec 2026)
     * stayed empty while Films drew its poster from TMDB.
     */
    protected readonly artwork = new GridPosterArtwork(inject(PosterTwins));
    /**
     * The address drawn: the poster's own, its TMDB twin, then the poster
     * TMDB gave the name; a channel's logo keeps its one address. None once
     * every one broke.
     */
    protected readonly poster = computed(() =>
        this.artwork.shown(this.posterUrl(), this.type() === 'live', () =>
            tmdbPosterOf(
                this.tmdbPosters,
                { title: this.title() },
                this.type() ?? ''
            )
        )
    );
    protected readonly artworkMissing = computed(() => !this.poster());
    protected readonly postersOnly = computed(
        () =>
            this.allowPostersOnly() &&
            this.coverTitles.postersOnly() &&
            !LABELLED_CONTENT_TYPES.has(this.type() ?? '')
    );
    /**
     * A film's or series' name as Films writes it (`gridCardLabels`), as the
     * old search and favourite cards did (`MediaCard.tsx:318`, `TitreMedia
     * avecLangue={false}`): « FR - Dune (2021) » is « Dune (2021) » under a
     * poster framed « FR » (seen by the 5 in global search on 22 Nov 2026 at
     * 00:09). A channel keeps its name, its prefix written Direct's way, but
     * not the provider's frames (idea 7, C104 A: « FR - TF1 FHD ◉ » reads
     * « FR - TF1 FHD », as its tile in Direct). The card's accessible name
     * and the posters-only caption keep the provider's name, as Films' do.
     */
    private readonly display = computed(() =>
        CATALOG_TYPES.has(this.type() ?? '') ? titleDisplay(this.title()) : null
    );
    protected readonly shownTitle = computed(() =>
        this.type() === 'live'
            ? channelNameWithoutFrames(this.title())
            : this.display()?.cardName || this.title()
    );
    /**
     * The language its name tells, else the one its category names — the
     * category read only then, as the old card asked « alors seulement »
     * (`MediaCard.tsx:72-80`; Films' `gridCardLabels`, D1202).
     */
    protected readonly language = computed(() => {
        const display = this.display();
        if (!display) return null;
        if (display.language) return display.language;
        const type = this.type();
        if (type !== 'movie' && type !== 'series') return null;
        return categoryLanguageShown(
            this.categoryNames.name(this.playlistId(), type, this.categoryId())
        );
    });
    /** Empty where no badge is drawn (a film, an unknown type). */
    protected readonly typeBadge = computed(() => {
        this.languageTick();
        const key = TYPE_BADGE_KEYS.get(this.type() ?? '');
        return key ? this.translate.instant(key) : '';
    });
    readonly currentLocale = computed(() => {
        this.languageTick();
        return normalizeDateLocale(
            this.translate.currentLang || this.translate.defaultLang
        );
    });

    /** Get the icon for the placeholder based on type */
    getPlaceholderIcon(): string {
        switch (this.type()) {
            case 'live':
                return 'live_tv';
            case 'series':
                return 'tv';
            default:
                return 'movie';
        }
    }

    onCardClick(): void {
        if (!this.disabled()) this.cardClick.emit();
    }

    /**
     * Enter/Space activate the card like a click; Space also prevents the
     * page scroll. The Remove control is a sibling of the activation
     * surface, never a descendant, so its keys cannot reach this handler.
     */
    onCardKey(event: Event): void {
        event.preventDefault();
        this.onCardClick();
    }

    onRemoveClick(event: Event): void {
        event.stopPropagation();
        this.remove.emit();
    }
}
