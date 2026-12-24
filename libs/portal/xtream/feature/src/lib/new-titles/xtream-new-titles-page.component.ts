import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatIcon } from '@angular/material/icon';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    registerWorkspaceBack,
    WorkspaceBackNavigationService,
} from '@iptvnator/portal/shared/data-access';
import {
    GridListComponent,
    type GridListItem,
} from '@iptvnator/portal/shared/ui';
import {
    buildXtreamNavigationTarget,
    PORTAL_SHEET_PREFETCH,
} from '@iptvnator/portal/shared/util';
import { provideWorkspaceSheetPrefetch } from '@iptvnator/portal/xtream/data-access';
import {
    DatabaseService,
    injectTranslationTick,
    readXtreamNewTitlesList,
    XTREAM_NEW_TITLES_KEYS,
    XtreamNewTitlesLanguage,
    type XtreamNewTitlesList,
} from '@iptvnator/services';
import {
    isXtreamAccountPlaylist,
    playlistDisplayLabel,
} from '@iptvnator/shared/interfaces';
import { XTREAM_CATALOG_SORT_STATE } from '../xtream-catalog-facade.service';
import { newTitlesFirstCards } from './new-titles-first-cards';
import { NewTitlesKept } from './new-titles-kept';
import { createNewTitlesReturn, type NewTitlesKind } from './new-titles-place';
import {
    loadXtreamNewTitles,
    type XtreamNewTitleCard,
    type XtreamNewTitlesShown,
} from './xtream-new-titles-load';

const KEYS = 'WORKSPACE.NEW_TITLES';

/**
 * 3R-NOUVEAUTES-ECRAN (C369 3 B, C371 1 A and 2 b; Hugo, 5 Dec 2026 at 20:59:
 * « je valide ta maquette ,2: B », his go at 21:03: « fait le 1 »; the
 * mock-up: `notes/fenetre-5-3r/nouveautes-ecran/nouveautes.html`). The page
 * « Voir » opens: only the films and series of the last update that brought
 * new ones — the titles its message counted —, films then series, Films'
 * own posters (`app-grid-list`), « Tout » / « Films » / « Séries » when
 * there are both. A title gone from the provider since is not shown. Better
 * than the old app's page (« arrivés depuis ta dernière visite », a « NOUVEAU »
 * on every poster): the message's titles, their count on each chip.
 */
@Component({
    selector: 'app-xtream-new-titles-page',
    imports: [GridListComponent, MatIcon, TranslatePipe],
    providers: [provideWorkspaceSheetPrefetch()],
    templateUrl: './xtream-new-titles-page.component.html',
    styleUrl: './xtream-new-titles-page.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class XtreamNewTitlesPageComponent {
    private readonly db = inject(DatabaseService);
    private readonly router = inject(Router);
    private readonly backNavigation = inject(WorkspaceBackNavigationService);
    private readonly sheetPrefetch = inject(PORTAL_SHEET_PREFETCH);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly playlists = toSignal(
        inject(Store).select(selectAllPlaylistsMeta),
        { initialValue: [] }
    );

    protected readonly keys = KEYS;
    private readonly list: XtreamNewTitlesList | null = readXtreamNewTitlesList(
        globalThis.localStorage
    );
    /** Null while the titles load. */
    protected readonly shown = signal<XtreamNewTitlesShown | null>(null);
    protected readonly kind = signal<NewTitlesKind>('all');

    protected readonly movies = computed(() => this.shown()?.movies ?? []);
    protected readonly series = computed(() => this.shown()?.series ?? []);
    protected readonly categoryNames = computed(
        () => this.shown()?.categoryNames ?? null
    );
    protected readonly empty = computed(
        () =>
            this.shown() !== null &&
            this.movies().length + this.series().length === 0
    );
    /** The chips only when the update brought both. */
    protected readonly both = computed(
        () => this.movies().length > 0 && this.series().length > 0
    );
    /** Back from a sheet: the place the page was left at. */
    private readonly left = createNewTitlesReturn(
        this.list?.at ?? null,
        () => this.kind(),
        () => this.shown() !== null
    );
    /** The cards of the chosen chip built so far: the window's first. */
    protected readonly built = newTitlesFirstCards(
        computed(() => (this.kind() === 'series' ? [] : this.movies())),
        computed(() => (this.kind() === 'movies' ? [] : this.series())),
        this.left.place && this.left.place.scrollTop > 0
            ? this.left.place.before
            : null
    );

    /** « Arrivés sur « s » à la mise à jour de 21:14 ». */
    protected readonly subtitle = computed(() => {
        this.languageTick();
        const list = this.list;
        if (!list || this.empty() || this.shown() === null) return '';
        const names = list.accounts
            .map((account) =>
                this.playlists().find((item) => item._id === account.playlistId)
            )
            .filter((item) => item !== undefined)
            .map((item) =>
                String(
                    this.translate.instant(`${KEYS}.ACCOUNT`, {
                        name: playlistDisplayLabel(item.title),
                    })
                )
            );
        return String(
            this.translate.instant(
                names.length > 0 ? `${KEYS}.SUBTITLE` : `${KEYS}.SUBTITLE_TIME`,
                { accounts: names.join(', '), time: this.time(list.at) }
            )
        );
    });

    protected readonly moviesTitle = computed(() =>
        this.countText('MOVIES', this.movies().length)
    );
    protected readonly seriesTitle = computed(() =>
        this.countText('SERIES', this.series().length)
    );

    /** The account of « Tous les films → »: the first with new films, else an Xtream one. */
    private readonly moviesAccount = computed(
        () => this.movies()[0]?.playlist_id ?? this.anyXtreamAccount()
    );
    private readonly seriesAccount = computed(
        () => this.series()[0]?.playlist_id ?? this.anyXtreamAccount()
    );
    protected readonly canBrowse = computed(
        () => this.anyXtreamAccount() !== null
    );

    constructor() {
        // The header's « Retour », never a second one in the page (seen in
        // the exe at 21:48: both showed). Back where you came from; the
        // Home page when this page opened the session.
        registerWorkspaceBack({
            run: () => this.backNavigation.back(() => '/workspace/dashboard'),
        });
        const language = inject(XtreamNewTitlesLanguage);
        const kept = inject(NewTitlesKept);
        // The list still names an account deleted since.
        const there = new Set(this.playlists().map(({ _id }) => _id));
        const accounts = this.list?.accounts.filter(({ playlistId }) =>
            there.has(playlistId)
        ).length;
        const list = `${this.list?.at}|${language.follows()}|${accounts}`;
        const last = kept.last(list);
        if (last) this.show(last);
        void loadXtreamNewTitles(this.db, this.list, (playlistId, titles) =>
            language.rule(playlistId, titles)
        ).then(
            (answer) => {
                const shown = kept.keep(list, answer);
                if (!last) this.show(shown);
                else {
                    this.shown.set(shown);
                    // One kind left: no chip to leave the other one's.
                    if (!this.both()) this.kind.set('all');
                }
            },
            () => {
                if (!last)
                    this.shown.set({
                        movies: [],
                        series: [],
                        categoryNames: null,
                    });
            }
        );
    }

    /** The page's first titles; back from a sheet, at the place it was left. */
    private show(titles: XtreamNewTitlesShown): void {
        this.shown.set(titles);
        const { place } = this.left;
        if (place && this.both()) this.kind.set(place.kind);
        this.left.giveBack();
    }

    protected open(item: GridListItem): void {
        const card = item as XtreamNewTitleCard;
        const navigation = buildXtreamNavigationTarget({
            playlistId: card.playlist_id,
            type: card.type === 'series' ? 'series' : 'movie',
            categoryId: card.category_id,
            itemId: card.xtream_id,
            title: card.title,
            imageUrl: card.poster_url,
        });
        void this.router.navigate(navigation.link, {
            state: navigation.state,
        });
    }

    /**
     * C145 d2: a poster rested on (`urgent` once pressed) asks its sheet
     * ahead, as every other does; this page had been left out.
     */
    protected prefetch(item: GridListItem, urgent: boolean): void {
        const card = item as XtreamNewTitleCard;
        this.sheetPrefetch.prefetch(
            {
                kind: card.type === 'series' ? 'series' : 'vod',
                id: card.xtream_id,
                categoryId: card.category_id,
                playlistId: card.playlist_id,
            },
            urgent
        );
    }

    /** Films, or Séries, sorted by « Ajouts récents » for this visit only. */
    protected browse(section: 'vod' | 'series'): void {
        const playlistId =
            section === 'vod' ? this.moviesAccount() : this.seriesAccount();
        if (!playlistId) return;
        void this.router.navigate(
            ['/workspace', 'xtreams', playlistId, section],
            { state: { [XTREAM_CATALOG_SORT_STATE]: 'date-desc' } }
        );
    }

    private anyXtreamAccount(): string | null {
        return (
            this.list?.accounts[0]?.playlistId ??
            this.playlists().find((item) => isXtreamAccountPlaylist(item))
                ?._id ??
            null
        );
    }

    private countText(kind: 'MOVIES' | 'SERIES', count: number): string {
        this.languageTick();
        return String(
            this.translate.instant(
                `${XTREAM_NEW_TITLES_KEYS}.${kind}_${count === 1 ? 'ONE' : 'MANY'}`,
                { count }
            )
        );
    }

    /** « 21:14 » today, « 4 déc. à 21:14 » before. */
    private time(at: number): string {
        const lang =
            this.translate.currentLang || this.translate.defaultLang || 'fr';
        const date = new Date(at);
        const hour = date.toLocaleTimeString(lang, {
            hour: '2-digit',
            minute: '2-digit',
        });
        if (date.toDateString() === new Date().toDateString()) return hour;
        return String(
            this.translate.instant(`${KEYS}.DAY_AT`, {
                day: date.toLocaleDateString(lang, {
                    day: 'numeric',
                    month: 'short',
                }),
                hour,
            })
        );
    }
}
