import {
    Component,
    DestroyRef,
    computed,
    effect,
    inject,
    input,
    linkedSignal,
    signal,
    untracked,
    viewChild,
    ElementRef,
    ChangeDetectionStrategy,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslateModule } from '@ngx-translate/core';
import { HeroTrailerBackdropComponent } from '../detail-ui/hero-trailer-backdrop.component';
import { HeadGlide } from './head-glide';
import { PosterArrivalDirective } from './poster-arrival.directive';
import { PosterFlight } from './poster-flight.service';
import { posterInitials } from './poster-initials';
import { PosterTwins } from './poster-twins.service';

/** `stage` keeps room for a 16:9 backdrop; `compact` is sized by the content. */
export type ContentHeroLayout = 'stage' | 'compact';

/**
 * The loading hero's shape. `default`: a title, its chips, the summary, the
 * button row and the credits (a movie). `series`: the old series sheet's
 * head — the star under the title, no button row (it sits under the
 * seasons) and no credits.
 */
export type ContentHeroSkeleton = 'default' | 'series';

const NO_BROKEN_POSTER: ReadonlySet<string> = new Set<string>();

/**
 * The poster, then its alternates: each address once, blanks left out. The
 * alternates stand in for a poster that breaks (piste 3), never for one that
 * was not sent: that title draws its letters at once (série 1, 4.2).
 */
function posterAddresses(
    poster: string | undefined,
    alternates: readonly (string | null | undefined)[]
): readonly string[] {
    if (!poster) return [];
    const addresses: string[] = [];
    for (const url of [poster, ...alternates]) {
        if (url && url.trim() && !addresses.includes(url)) addresses.push(url);
    }
    return addresses;
}

/**
 * C160 b (Hugo, 27 Nov 2026 at 16:55: « C160 B »): each address with its
 * TMDB twin right after it — or before it, once its site is dead for this
 * session (`PosterTwins`) — each address once.
 */
function withTwins(
    addresses: readonly string[],
    twins: PosterTwins
): readonly string[] {
    const all: string[] = [];
    for (const address of addresses) {
        for (const url of twins.addresses(address)) {
            if (!all.includes(url)) all.push(url);
        }
    }
    return all;
}

function sameAddresses(a: readonly string[], b: readonly string[]): boolean {
    return a.length === b.length && a.every((url, index) => url === b[index]);
}

@Component({
    selector: 'app-content-hero',
    standalone: true,
    imports: [
        HeroTrailerBackdropComponent,
        MatIconModule,
        MatButtonModule,
        MatTooltipModule,
        PosterArrivalDirective,
        TranslateModule,
    ],
    templateUrl: './content-hero.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
    // The phone's sheet after the PC's: its rules win where both apply.
    styleUrls: ['./content-hero.component.scss', './content-hero.phone.scss'],
})
export class ContentHeroComponent {
    private readonly destroyRef = inject(DestroyRef);
    /**
     * D604 without its flight (C150 c, Hugo, 27 Nov 2026 at 02:12): the
     * poster a film card handed over (`PosterFlight`) — the sheet shows it in
     * its place while its own loads, and enters without its rise: nothing
     * moves, neither the poster nor the sheet.
     */
    protected readonly flight = inject(PosterFlight);

    readonly title = input<string>();
    /**
     * The title's hover hint: the provider's name when TMDB's title took its
     * place (`sheetHeading`), so the name the cards show stays one hover away.
     */
    readonly titleHint = input<string | null | undefined>(null);
    /**
     * The name the title's card drew its avatar from — the provider's, as
     * the list sent it (« FR - Dune (2021) »). The sheet's title has lost its
     * language tag and the closing year its detail states (« Dune », under a
     * « FR » chip): from it, the colour would not be the card's (e′; the old
     * card and sheet both took `hueFor` of that name, MediaCard.tsx:281,
     * MovieDetailPage.tsx:445, SeriesDetailPage.tsx:724).
     */
    readonly avatarName = input<string | null | undefined>(null);
    /** "Movie · playlist name" eyebrow above the title. */
    readonly kindLabel = input<string | null>(null);
    readonly description = input<string>();
    /** The sheet's poster as given; `shownPosterUrl()` is the one being shown. */
    readonly posterUrl = input<string | undefined>(undefined);
    /**
     * Piste 3 (Hugo, 27 Nov 2026 at 12:52: « Piste 3, oui »): the addresses a
     * broken poster tries next, in order — the detail's other poster, then
     * the card's — before the avatar. None given: the avatar at once.
     */
    readonly posterAlternates = input<readonly (string | null | undefined)[]>(
        []
    );
    private readonly twins = inject(PosterTwins);
    private readonly posterCandidates = computed(
        () =>
            withTwins(
                posterAddresses(this.posterUrl(), this.posterAlternates()),
                this.twins
            ),
        { equal: sameAddresses }
    );
    /** The candidates that broke here, for this title. */
    private readonly brokenPosters = linkedSignal<
        string | null,
        ReadonlySet<string>
    >({
        source: () => this.contentKey(),
        computation: () => NO_BROKEN_POSTER,
    });
    /** The first candidate that has not broken here: the one drawn. */
    readonly shownPosterUrl = computed<string | undefined>(() => {
        const broken = this.brokenPosters();
        return (
            this.posterCandidates().find((url) => !broken.has(url)) ??
            this.posterUrl()
        );
    });
    readonly backdropUrl = input<string>();
    /**
     * Stable identity of the shown title (provider + id). The layout is
     * decided once per identity; enrichment may replace the title itself.
     */
    readonly contentKey = input<string | null>(null);
    /** 0–100 watched share; renders the resume bar above the actions. */
    readonly progress = input<number | null>(null);
    /** With the setting on, this trailer plays muted behind the details. */
    readonly trailerBackdropUrl = input<string | null>(null);
    readonly isLoading = input(false);
    /**
     * C141 a (Hugo, 25 Nov 2026): the head drawn from what the list knows
     * (title, year, rating, poster, backdrop) while the provider's detail is
     * on its way. The summary, the credits and the chips the detail brings
     * keep their grey place, and the hero keeps the loading one's stage
     * height: the layout is decided when the detail has arrived.
     */
    readonly pending = input(false);
    /** The loading hero's shape; see `ContentHeroSkeleton`. */
    readonly skeleton = input<ContentHeroSkeleton>('default');
    readonly errorMessage = input<string>();

    readonly posterError = signal(false);
    /**
     * The title's avatar under the poster (the old `PosterFallback`,
     * common.tsx:540-570): from the card's name (`avatarName`), so its
     * letters and colour are the card's (`gridPosterInitials`); without one,
     * the provider's name when TMDB's title took its place, then the title.
     */
    readonly avatar = computed(() =>
        posterInitials(
            this.avatarName() || this.titleHint() || this.title() || ''
        )
    );
    /** The card's poster that failed to load here: not drawn again. */
    protected readonly failedHanded = signal<string | null>(null);
    /**
     * C141 a: the poster the list gave the pending head, kept for this title
     * once its detail has landed — the old `precedente` (common.tsx:386):
     * under the detail's own poster while it arrives, so neither the avatar
     * nor an empty frame comes between the two.
     */
    private readonly previewPoster = linkedSignal<
        { pending: boolean; key: string | null; url: string | null },
        string | null
    >({
        source: () => ({
            pending: this.pending(),
            key: this.contentKey(),
            url: (!this.posterError() && this.shownPosterUrl()) || null,
        }),
        computation: (source, previous) => {
            if (source.pending) return source.url;
            return previous?.source.key === source.key ? previous.value : null;
        },
    });
    /**
     * Which picture the sheet's own `<img>` is. A new one only when the
     * detail's poster replaces another the pending head showed — the old
     * `key={affichee}`: it fades in over that one, as the sheet's own over
     * the card's. A same address keeps its picture; a later address (TMDB's)
     * keeps the shown one up until it arrives (`PosterArrivalDirective`).
     */
    readonly posterPicture = linkedSignal<
        { pending: boolean; key: string | null },
        number
    >({
        source: () => ({ pending: this.pending(), key: this.contentKey() }),
        computation: (source, previous) => {
            if (!previous) return 0;
            const landed =
                previous.source.pending &&
                !source.pending &&
                previous.source.key === source.key;
            return landed &&
                untracked(this.shownPosterUrl) !== untracked(this.previewPoster)
                ? previous.value + 1
                : previous.value;
        },
    });
    /**
     * The old `precedente` (D1229): the poster the card painted stays over
     * the avatar while the sheet's own, at another address, loads — never
     * in place of a broken or missing one (the avatar then).
     */
    readonly handedPoster = computed(() => {
        const preview = this.previewPoster();
        const handed =
            this.flight.arrival()?.src || (this.pending() ? null : preview);
        const poster = this.shownPosterUrl();
        return handed &&
            poster &&
            !this.posterError() &&
            handed !== poster &&
            handed !== this.failedHanded()
            ? handed
            : null;
    });
    private readonly failedBackdropUrl = signal<string | undefined>(undefined);
    readonly backdropSourceUrl = computed(
        () => this.backdropUrl() || this.shownPosterUrl()
    );
    readonly backdropError = computed(() => {
        const source = this.backdropSourceUrl();
        return !!source && this.failedBackdropUrl() === source;
    });
    /**
     * IPTVnator's: no 16:9 backdrop, or the provider sent the poster twice,
     * and the poster, blurred and scaled, became the backdrop. The sheet no
     * longer draws it (see `backdropImageUrl`); kept, as IPTVnator's code.
     */
    readonly usesPosterBackdrop = computed(() => {
        const poster = this.shownPosterUrl();
        const backdrop = this.backdropUrl();
        return (
            !!poster &&
            (!backdrop || backdrop === poster) &&
            !this.backdropError()
        );
    });
    private readonly hasRealBackdrop = computed(() => {
        const backdrop = this.backdropUrl();
        return !!backdrop && backdrop !== this.shownPosterUrl();
    });
    /**
     * The old sheet's band (`MovieDetailPage.tsx:274,438`,
     * `SeriesDetailPage.tsx:387,717`; fiche-film.md:449): the backdrop it is
     * given, sharp — even a poster the provider sent as its backdrop, as
     * the old film sheet showed `m.backdrop[0]` as sent
     * (xtream/client.ts:1190) —, or no band at all: the veil alone, on the
     * page's ink. Never the poster put in a missing backdrop's place, nor
     * blurred (IPTVnator's). One that fails to load leaves the veil alone.
     */
    readonly backdropImageUrl = computed(() =>
        this.backdropUrl() && !this.backdropError()
            ? this.backdropUrl()
            : undefined
    );
    /**
     * The backdrop's address once decoded: the old `ImageDeFond` (its D1379
     * and D1407; fiche-film.md:199-207) — hidden until it has arrived and
     * `decode()` has decoded it off the main thread, then there at once,
     * with no fade. A decode the browser refuses shows it all the same, or
     * it would stay hidden. Kept by address: a new one hides again until
     * its own decode.
     */
    readonly shownBackdropUrl = signal<string | null>(null);
    /**
     * Decided once per title: a backdrop that TMDB enrichment adds a moment
     * later fills the compact hero instead of growing it under the user's
     * cursor. Keyed by `contentKey`, falling back to the title for hosts
     * without one; a `pending` head keeps the stage and decides again once
     * the detail is there.
     */
    readonly layout = linkedSignal<string, ContentHeroLayout>({
        source: () =>
            `${this.pending() ? 'pending:' : ''}${this.contentKey() ?? this.title() ?? ''}`,
        computation: () =>
            untracked(() => this.pending() || this.hasRealBackdrop())
                ? 'stage'
                : 'compact',
    });

    readonly descriptionEl =
        viewChild<ElementRef<HTMLElement>>('descriptionEl');
    readonly isDescriptionExpanded = signal(false);
    readonly hasDescriptionOverflow = signal(false);

    /** C145 d3: the loaded head's frame, its poster and its details column. */
    private readonly heroEl = viewChild<ElementRef<HTMLElement>>('heroEl');
    private readonly headPoster =
        viewChild<ElementRef<HTMLElement>>('headPoster');
    private readonly headDetails =
        viewChild<ElementRef<HTMLElement>>('headDetails');
    private readonly posterArrival = viewChild(PosterArrivalDirective);

    /**
     * C145 d3 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
     * ect »): the poster that was shown when a new address replaced it in the
     * same picture — TMDB's poster after the list's. The browser kept it up
     * until the new one arrived, then swapped the two at once; drawn over the
     * new one, it fades out once that one has arrived, in 0.2 s.
     */
    readonly leavingPoster = signal<string | null>(null);
    /** True once the poster that replaced `leavingPoster` has arrived. */
    readonly leavingGone = computed(
        () =>
            this.leavingPoster() !== null &&
            this.posterArrival()?.arrived() === this.shownPosterUrl()
    );

    private resizeObserver?: ResizeObserver;
    private headGlide: HeadGlide | null = null;

    constructor() {
        effect(() => {
            this.shownPosterUrl();
            untracked(() => this.posterError.set(false));
        });
        this.followPosterChanges();
        effect(() => {
            // C160 b: a drawn poster keeps its site alive for this session.
            const drawn = this.posterArrival()?.arrived();
            untracked(() => this.twins.drew(drawn));
        });
        effect(() => {
            // C145 d3: a new loaded head (or none): follow its parts.
            const hero = this.heroEl()?.nativeElement;
            const details = this.headDetails()?.nativeElement;
            const poster = this.headPoster()?.nativeElement;
            untracked(() => {
                this.headGlide?.stop();
                this.headGlide = null;
                if (!hero || !details) return;
                this.headGlide = new HeadGlide(hero, () => [
                    ...(poster ? [poster] : []),
                    ...(Array.from(details.children) as HTMLElement[]),
                ]);
                this.headGlide.start([hero, details]);
            });
        });
        this.destroyRef.onDestroy(() => this.headGlide?.stop());
        effect(() => {
            // Re-measure whenever description content or the element changes.
            this.description();
            const el = this.descriptionEl()?.nativeElement;
            if (!el) return;

            // untracked: measureOverflow reads isDescriptionExpanded();
            // tracking it would re-run this effect (and rebuild the
            // ResizeObserver) on every expand/collapse click.
            untracked(() => {
                this.measureOverflow(el);
                this.observeOverflow(el);
            });
        });

        this.destroyRef.onDestroy(() => this.resizeObserver?.disconnect());
    }

    /**
     * A broken poster: the next candidate that has not broken (piste 3) — its
     * TMDB twin first (C160 b) —, and the avatar once none is left.
     */
    onPosterError(): void {
        const current = this.shownPosterUrl();
        this.twins.broke(current);
        const broken = this.brokenPosters();
        const next = this.posterCandidates().find(
            (url) => url !== current && !broken.has(url)
        );
        if (current && next) {
            this.brokenPosters.set(new Set([...broken, current]));
            return;
        }
        this.posterError.set(true);
    }

    /**
     * C145 d3: keeps the shown poster over its replacement — same title, same
     * picture, an address that changed after the old one had arrived. Another
     * title, a new picture (it fades in on its own) or no poster: none.
     */
    private followPosterChanges(): void {
        let previous: {
            key: string | null;
            url: string | null;
            picture: number;
        } | null = null;
        effect(() => {
            const key = this.contentKey();
            const url = (!this.posterError() && this.shownPosterUrl()) || null;
            const picture = this.posterPicture();
            untracked(() => {
                const before = previous;
                previous = { key, url, picture };
                if (!url || !before || before.key !== key) {
                    this.leavingPoster.set(null);
                    return;
                }
                if (before.picture !== picture) {
                    this.leavingPoster.set(null);
                    return;
                }
                if (
                    before.url &&
                    before.url !== url &&
                    this.posterArrival()?.arrived() === before.url
                ) {
                    this.leavingPoster.set(before.url);
                }
            });
        });
    }

    onBackdropError(): void {
        this.failedBackdropUrl.set(this.backdropSourceUrl());
    }

    /** Its load: decode it, then show it — the address it was loaded for. */
    onBackdropLoad(image: HTMLImageElement, url: string): void {
        const show = () => this.shownBackdropUrl.set(url);
        if (typeof image.decode === 'function') {
            image.decode().then(show, show);
        } else {
            show();
        }
    }

    readonly formattedTitle = computed(() => {
        const t = this.title();
        if (!t) return '';
        // Replace underscores with spaces for cleaner UX on slug/filename style titles
        return t.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
    });

    private calculateHue(text: string): number {
        if (!text) return 0;
        let hash = 0;
        for (let i = 0; i < text.length; i++) {
            hash = text.charCodeAt(i) + ((hash << 5) - hash);
            hash = hash & hash;
        }
        return Math.abs(hash) % 360;
    }

    readonly fallbackPosterBackground = computed(() => {
        const hue = this.calculateHue(this.title() || 'placeholder');
        const h2 = (hue + 40) % 360;
        return `linear-gradient(135deg, hsl(${hue}, 40%, 25%) 0%, hsl(${h2}, 50%, 15%) 100%)`;
    });

    readonly fallbackBackdropBackground = computed(() => {
        const hue = this.calculateHue(this.title() || 'placeholder');
        const h2 = (hue + 60) % 360;
        return `linear-gradient(135deg, hsl(${hue}, 50%, 15%) 0%, hsl(${h2}, 80%, 5%) 100%)`;
    });

    toggleDescription(): void {
        this.isDescriptionExpanded.update((v) => !v);
    }

    private measureOverflow(el: HTMLElement): void {
        // Measure only in the clamped state; if already expanded, clamped overflow
        // is implied when the element previously overflowed.
        if (this.isDescriptionExpanded()) return;
        this.hasDescriptionOverflow.set(el.scrollHeight > el.clientHeight + 1);
    }

    private observeOverflow(el: HTMLElement): void {
        this.resizeObserver?.disconnect();
        if (typeof ResizeObserver === 'undefined') {
            this.measureOverflow(el);
            return;
        }
        this.resizeObserver = new ResizeObserver(() =>
            this.measureOverflow(el)
        );
        this.resizeObserver.observe(el);
    }
}
