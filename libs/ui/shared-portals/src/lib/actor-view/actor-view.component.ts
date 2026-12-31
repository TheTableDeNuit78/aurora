import { NgTemplateOutlet } from '@angular/common';
import {
    afterRenderEffect,
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    ElementRef,
    inject,
    input,
    linkedSignal,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    phoneUpright,
    PosterTwins,
    SheetPrefetchDirective,
} from '@iptvnator/ui/components';
import { map } from 'rxjs';
import { registerWorkspaceBack } from '@iptvnator/portal/shared/data-access';
import { SheetUnderBarService } from '@iptvnator/portal/shared/util';
import { ActorFilmographyCredit, ActorProfile } from '@iptvnator/services';
import { ActorPagePlaces } from './actor-page-place';
import {
    ActorCardBadge,
    ActorKindFilter,
    ActorOrigin,
    ActorTitleState,
    ActorViewText,
    cardBadge,
    isActorOrigin,
    leadBeforeTitle,
    originLine,
    resumeTitle,
    cardProgress,
    cardSubline,
    careerTexts,
    factTexts,
    filmographyCounts,
    filterByKind,
    sortByFame,
} from './actor-view.utils';

/**
 * One filmography entry as rendered on the actor page. `available` marks a
 * confident catalog match (direct navigation); the rest open the portal
 * search prefilled with the title.
 */
export interface ActorViewItem extends ActorFilmographyCredit, ActorTitleState {
    available: boolean;
    /** Playlist name shown in the badge (All-portals scope) */
    availableIn?: string;
}

/** The actor page's « this portal » / « all portals » chip. */
export type ActorViewScope = 'portal' | 'global';

/** One card of a row: the credit, its grey line, its stand-in tone. */
export interface ActorCard {
    item: ActorViewItem;
    /** The credit's kind, for the « Films » and « Séries » pills */
    mediaType: ActorViewItem['mediaType'];
    key: string;
    subline: ActorViewText[];
    /** Its poster at the size the grids' cards ask (`PosterTwins`), or null */
    poster: string | null;
    /** Which of the mock-up's drawn posters stands in for a missing one */
    tone: number;
    /** « Sur le disque » or « Nouveau » on the poster */
    badge: ActorCardBadge | null;
    /** The bar of a title started, or null */
    progress: number | null;
}

/** What the sheet or the search that opens the page already shows of them. */
export type ActorKnown = Pick<ActorProfile, 'name' | 'photoUrl'>;

const POSTER_TONES = 6;

/**
 * An actor's sheet, drawn from the validated mock-up
 * (notes/maquettes-validees/fiche-acteur.html, Idée 1): the photo, the
 * career line, the name, the pills, a three-line biography that opens;
 * then the « Dans ton IPTV » row and « Toute sa filmographie », the best
 * known first, each title saying whether the IPTV has it.
 */
@Component({
    selector: 'app-actor-view',
    imports: [
        MatProgressSpinnerModule,
        NgTemplateOutlet,
        SheetPrefetchDirective,
        TranslatePipe,
    ],
    templateUrl: './actor-view.component.html',
    // The phone's sheet after the PC's: its rules win where both apply.
    styleUrls: ['./actor-view.component.scss', './actor-view.phone.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ActorViewComponent {
    private readonly translate = inject(TranslateService);
    private readonly twins = inject(PosterTwins);
    private readonly places = inject(ActorPagePlaces);
    /** Where a Back finds the page; null: a new visit, at its top. */
    private readonly place = this.places.back;

    readonly profile = input<ActorProfile | null>(null);
    /**
     * 5-ACTEUR-PAGE-VIDE-ATTEND-INTERNET-F6: drawn in the page's first
     * picture, while TMDB is asked for the rest; without it, a spinner alone.
     */
    readonly known = input<ActorKnown | null>(null);
    readonly items = input<ActorViewItem[]>([]);
    readonly isLoading = input(false);
    /** The person did not come; the page asks again by itself */
    readonly failed = input(false);
    /** Cross-playlist matching in flight (All-portals scope) */
    readonly isMatching = input(false);
    /**
     * Whether `available` is known — a local catalog, or the All-portals
     * match: the « Dans ton IPTV » row, the pill or « Pas dans ton IPTV »
     * on each card, the dimmed cards. Unknown, the cards say nothing of it.
     */
    readonly showAvailabilityFilter = input(false);
    /** Shows the this-portal/all-portals scope switch (Electron only) */
    readonly showScopeToggle = input(false);
    readonly scope = input<ActorViewScope>('portal');
    /**
     * The title whose sheet opened this page (A5): its backdrop behind the
     * head, the way back with the role, « D'où tu viens » on its card.
     */
    readonly origin = input<ActorOrigin | null>(null);

    readonly itemClicked = output<ActorViewItem>();
    /**
     * « ▶ Lire » on a card the IPTV has, « ▶ Reprendre « X » » in the head
     * (A2b): the title, to be opened and played.
     */
    readonly playClicked = output<ActorViewItem>();
    /**
     * C145 d2: the title whose card, « ▶ Lire » or « ▶ Reprendre » the
     * pointer rests on (`urgent` once pressed): its sheet can be fetched
     * before the click.
     */
    readonly itemPrefetch = output<{ item: ActorViewItem; urgent: boolean }>();
    /** The workspace header's Back on this page. */
    readonly backClicked = output<void>();
    readonly scopeChanged = output<ActorViewScope>();

    private readonly language = toSignal(
        this.translate.onLangChange.pipe(map((event) => event.lang)),
        {
            initialValue:
                this.translate.currentLang ||
                this.translate.defaultLang ||
                'en',
        }
    );

    /** The person, once TMDB's answer is there. */
    readonly person = computed(() =>
        this.isLoading() ? null : this.profile()
    );
    /** Whom the head draws: the photo and the name stay when it comes. */
    readonly head = computed<ActorKnown | null>(
        () => this.person() ?? this.known()
    );

    /** « Devant la caméra depuis 2004 · 46 rôles · 2 réalisations » */
    readonly career = computed(() => careerTexts(this.person()?.career));
    /** « Naissance : 12 mars 1979 », « 47 ans », « Lyon, France » */
    readonly facts = computed(() => {
        const person = this.person();
        return person ? factTexts(person, this.language(), new Date()) : [];
    });

    /**
     * The spinner belongs to the All-portals scope only: on this portal,
     * a match still in flight must not hide its known cards.
     */
    readonly matchingVisible = computed(
        () => this.isMatching() && this.scope() === 'global'
    );

    /** The origin's credit in this filmography, once it is there. */
    readonly originItem = computed(() => {
        const origin = this.origin();
        return origin
            ? (this.items().find((item) => isActorOrigin(item, origin)) ?? null)
            : null;
    });
    /** « Distribution de X · rôle : Y · 2e nom de l'affiche » */
    readonly originLine = computed(() => {
        const item = this.originItem();
        return item ? originLine(item) : null;
    });
    /** Its translated lead, then a space — none after « d' ». */
    protected readonly leadBeforeTitle = leadBeforeTitle;

    /** « ▶ Reprendre « X » »: the film started most recently, if any. */
    readonly resume = computed(() =>
        this.showAvailabilityFilter() ? resumeTitle(this.items()) : null
    );

    /** Every credit, the best known first, as cards. */
    private readonly cards = computed<ActorCard[]>(() => {
        const origin = this.origin();
        return sortByFame(this.items()).map((item) => ({
            item,
            mediaType: item.mediaType,
            key: `${item.mediaType}-${item.tmdbId}`,
            subline: cardSubline(item),
            poster: this.twins.cardAddresses(item.posterUrl)[0] ?? null,
            tone: Math.abs(item.tmdbId) % POSTER_TONES,
            badge: cardBadge(item, isActorOrigin(item, origin)),
            progress: cardProgress(item),
        }));
    });
    private readonly iptvCards = computed(() =>
        this.showAvailabilityFilter()
            ? this.cards().filter((card) => card.item.available)
            : []
    );

    /** « Toute sa filmographie 48 », « Tout · 48 », « Films · 41 »… */
    readonly allCounts = computed(() =>
        filmographyCounts(this.cards().map((card) => card.item))
    );
    readonly iptvCounts = computed(() =>
        filmographyCounts(this.iptvCards().map((card) => card.item))
    );

    private readonly personId = computed(() => this.profile()?.tmdbId);
    /** Each row's pill; back to « Tout » for another person. */
    readonly allKind = this.pill(this.place?.allKind);
    readonly iptvKind = this.pill(this.place?.iptvKind);

    readonly allVisible = computed(() =>
        filterByKind(this.cards(), this.allKind())
    );
    readonly iptvVisible = computed(() =>
        filterByKind(this.iptvCards(), this.iptvKind())
    );

    /** The « Dans ton IPTV » row: what the IPTV has, once it is known. */
    readonly showIptvRow = computed(
        () => !this.matchingVisible() && this.iptvCards().length > 0
    );
    /** « 7 dans ton IPTV, 41 non » under the whole filmography. */
    readonly showSplit = computed(
        () => this.showAvailabilityFilter() && !this.matchingVisible()
    );

    /** The biography is cut at three lines until it is opened. */
    readonly bioOpen = signal(this.place?.bioOpen ?? false);
    /** Whether three lines hide some of it (the « read it all » shows). */
    readonly bioCut = signal(false);
    private readonly bio = viewChild<ElementRef<HTMLElement>>('bio');
    /** The pixel the bar watches on a phone held upright (always there). */
    private readonly barMark =
        viewChild.required<ElementRef<HTMLElement>>('barMark');
    private readonly phone = phoneUpright();
    /** The box that scrolls, and « Dans ton IPTV » inside. */
    private readonly page = viewChild.required<ElementRef<HTMLElement>>('page');
    private readonly rail = viewChild<ElementRef<HTMLElement>>('rail');

    constructor() {
        this.keepPlace();
        registerWorkspaceBack({ run: () => this.backClicked.emit() });
        // 3R-TEL-FICHE-ACTEUR-F5: on a phone held upright the page runs under
        // the bar, laid on the image of the sheet the viewer came from (the
        // mock-up's `.entete.sur-image`), which drops its background until
        // the portrait reaches it — as a film's sheet. Not on the PC, nor on
        // a phone turned sideways: their page starts below the bar.
        const underBar = inject(SheetUnderBarService);
        effect((onCleanup) => {
            if (this.phone()) {
                onCleanup(underBar.watch(this, this.barMark().nativeElement));
            }
        });
        afterRenderEffect(() => {
            const element = this.bio()?.nativeElement;
            this.profile();
            if (element && !this.bioOpen()) {
                this.bioCut.set(
                    element.scrollHeight > element.clientHeight + 1
                );
            }
        });
    }

    toggleBio(): void {
        this.bioOpen.update((open) => !open);
    }

    /** `left`: the pill a Back finds on the first person shown. */
    private pill(left?: ActorKindFilter) {
        return linkedSignal<number | undefined, ActorKindFilter>({
            source: this.personId,
            computation: (person, before) =>
                (before?.source === undefined ? left : null) ?? 'all',
        });
    }

    /** Its place is noted as it is left, and given back before it is painted. */
    private keepPlace(): void {
        const waits = () => !this.person() || this.matchingVisible();
        const stop = this.places.watch(() =>
            waits()
                ? null
                : {
                      scope: this.scope(),
                      allKind: this.allKind(),
                      iptvKind: this.iptvKind(),
                      bioOpen: this.bioOpen(),
                      top: this.page().nativeElement.scrollTop,
                      rail: this.rail()?.nativeElement.scrollLeft ?? 0,
                  }
        );
        inject(DestroyRef).onDestroy(stop);
        let { place } = this;
        afterRenderEffect(() => {
            if (!place || waits()) return;
            this.page().nativeElement.scrollTop = place.top;
            const rail = this.rail()?.nativeElement;
            if (rail) rail.scrollLeft = place.rail;
            place = null;
        });
    }
}
