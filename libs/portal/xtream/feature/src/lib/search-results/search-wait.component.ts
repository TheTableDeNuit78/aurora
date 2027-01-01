import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    input,
    untracked,
} from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { WaitedSearchesService } from '@iptvnator/portal/shared/data-access';
import { LazySnackBar, RuntimeCapabilitiesService } from '@iptvnator/services';
import type { SearchFilters } from '@iptvnator/portal/xtream/data-access';
import { phoneApp } from '@iptvnator/shared/interfaces';

const WAIT_KEYS = 'PORTALS.SEARCH_VIEW.WAIT';
/** Long enough to read « Tu seras prévenu… ». */
const ASKED_TOAST_MS = 4000;

/**
 * Idea 15 « Me prévenir quand il arrive » under « Aucun résultat » (Hugo,
 * 17 Nov 2026 at 12:27: « me prévenir quand il arrive à un titre
 * attendu »). The old app's block (`notes/ecrans-ancien/recherche.md:100-106`):
 * not waited yet, the button and « Aurora refait cette recherche… »; waited,
 * the clock, « Tu seras prévenu dès que « x » arrive… » and « Ne plus
 * attendre ». The search is kept with the account and the filters on screen:
 * what arrives is what this very search would show.
 *
 * Where Aurora updates the catalog itself, and so runs it again: on the PC
 * (`runXtreamDailyUpdate`) and in the phone app (4.47, `provider-arrivals`),
 * never in a browser. Its search found again — a waited title that
 * arrived, searched by hand — is seen: no toast for it at the next launch.
 */
@Component({
    selector: 'app-search-wait',
    imports: [MatButton, MatIcon, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        @if (offered()) {
            <div class="search-wait" data-test-id="search-wait">
                @if (waiting()) {
                    <mat-icon
                        class="search-wait__clock search-wait__clock--on"
                        aria-hidden="true"
                        svgIcon="schedule"
                    />
                    <span data-test-id="search-wait-waiting">{{
                        keys + '.WAITING' | translate: { term: term() }
                    }}</span>
                    <button
                        type="button"
                        mat-stroked-button
                        class="search-wait__button"
                        data-test-id="search-wait-stop"
                        (click)="stop()"
                    >
                        {{ keys + '.STOP' | translate }}
                    </button>
                } @else {
                    <button
                        type="button"
                        mat-flat-button
                        class="search-wait__button"
                        data-test-id="search-wait-ask"
                        (click)="wait()"
                    >
                        <mat-icon
                            class="search-wait__clock"
                            aria-hidden="true"
                            svgIcon="schedule"
                        />{{ keys + '.ASK' | translate }}
                    </button>
                    <span class="search-wait__hint">{{
                        keys + '.HINT' | translate
                    }}</span>
                }
            </div>
        }
    `,
    styles: `
        :host {
            display: block;
        }

        .search-wait {
            display: flex;
            align-items: center;
            justify-content: center;
            flex-wrap: wrap;
            gap: 10px;
            margin: -6px 0 18px;
            color: var(--app-body-color);
            font-size: 14px;
        }

        .search-wait__button {
            --mat-button-filled-icon-spacing: 8px;
            --mat-button-outlined-icon-spacing: 8px;
        }

        .search-wait__clock {
            width: 14px;
            height: 14px;
            margin-right: 8px;
            vertical-align: middle;
        }

        .search-wait__clock--on {
            width: 15px;
            height: 15px;
            margin-right: 0;
        }

        .search-wait__hint {
            font-size: 12px;
            color: var(--app-body-color);
        }
    `,
})
export class SearchWaitComponent {
    readonly term = input.required<string>();
    readonly playlistId = input<string | null | undefined>(null);
    readonly filters = input.required<SearchFilters>();
    readonly excludeHidden = input(false);
    /** What the page shows for the term, all groups counted. */
    readonly results = input(0);
    /** A search in flight or failed: neither « Aucun résultat » nor this. */
    readonly busy = input(false);
    readonly minLength = input(3);

    protected readonly keys = WAIT_KEYS;
    private readonly waited = inject(WaitedSearchesService);
    private readonly updatesItself =
        inject(RuntimeCapabilitiesService).supportsXtreamSqliteDataSource ||
        phoneApp() !== null;
    private readonly snackBar = inject(LazySnackBar);
    private readonly translate = inject(TranslateService);

    private readonly kept = computed(() => {
        // Read so a change of the list redraws the block.
        this.waited.searches();
        const id = this.playlistId();
        return id ? this.waited.find(id, this.term()) : undefined;
    });
    protected readonly waiting = computed(() => !!this.kept());

    /** Shown with « Aucun résultat » (`SearchLayoutComponent.showNoResults`). */
    protected readonly offered = computed(
        () =>
            this.updatesItself &&
            !!this.playlistId() &&
            this.term().trim().length >= this.minLength() &&
            this.results() === 0 &&
            !this.busy()
    );

    constructor() {
        effect(() => {
            const kept = this.kept();
            if (kept?.arrived && !kept.seen && this.results() > 0)
                untracked(() => this.waited.markSeen([kept]));
        });
    }

    protected wait(): void {
        const playlistId = this.playlistId();
        if (!playlistId) return;
        const filters = this.filters();
        this.waited.wait({
            term: this.term(),
            playlistId,
            types: (Object.keys(filters) as (keyof SearchFilters)[]).filter(
                (type) => filters[type]
            ),
            excludeHidden: this.excludeHidden(),
        });
        // Android's own window, the first time (6.2): it says it at night.
        phoneApp()?.tell('askNotices');
        void this.snackBar.open(
            this.translate.instant(`${WAIT_KEYS}.ASKED`, {
                term: this.term().trim(),
            }),
            undefined,
            { duration: ASKED_TOAST_MS }
        );
    }

    protected stop(): void {
        const playlistId = this.playlistId();
        if (playlistId) this.waited.stop(playlistId, this.term());
    }
}
