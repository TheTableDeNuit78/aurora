import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    inject,
    input,
    signal,
} from '@angular/core';
import { DOCUMENT, Location, NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { AppStartupRecoveryComponent } from './app-startup-recovery.component';
import { NavigationEnd, NavigationError, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { filter, map, tap } from 'rxjs';
import {
    PlaylistActions,
    selectPlaylistsLoadFailed,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { phoneApp } from '@iptvnator/shared/interfaces';
import {
    isTouchPhoneAnyWay,
    readStartupBar,
} from '@iptvnator/workspace/shell/util';

/** Between two names of the bar: two em spaces, where the line may break. */
const GAP = '\u2003\u2003';

/** What a phone waits before the way out: index.html's own delay (C594 A). */
const LATE_AFTER_MS = 15_000;
/**
 * What the desktop app waits before it asks whether a damaged base is being
 * checked: an ordinary start is over by then and never asks, and a base found
 * sound is not told for a second. Measured on a copy of his base (1,052 MB, 22
 * Dec 2026): 6.1 s to find it sound, 31 to 35 s to rebuild it.
 */
const ASK_CHECK_AFTER_MS = 8_000;

/**
 * The first screen of the launch, until the first route and the accounts are
 * there. 3R-DEMARRAGE-ET-SECOURS-TROP-DE-VIDE-F5
 * (C588 B, C589 B; Hugo, 19 Dec 2026 at 20:20: « 57B , 58B », « il y a trop
 * de vide » in the text alone on the left): the Accueil is drawn in grey, his
 * own bar's screens at its top, and a small bar at the bottom says what the
 * launch waits for, each step turning until it is there — the accounts read,
 * then the settings with the guide's sources (`settingsReadyResolver` runs
 * `loadSettings`, which reconciles them). When the accounts cannot be read,
 * the same drawing stands still and dark behind a box with the ways out.
 *
 * 3R-DEMARRAGE-MORCEAU-PERDU-SANS-FIN-F5: the same box when the first page
 * cannot open (`lost`) — its code is a file of its own, which the PC serves to
 * a phone —, and, on a phone, a way out under the steps once the wait is long
 * (`late`): a file never answered raises no error. Both used to turn for ever.
 *
 * 4-24C-MESURE-RECONSTRUCTION-F4: a base marked damaged is checked, and
 * rebuilt if it must, before anything opens it; the steps turned meanwhile
 * with no word of why. The box now says it, and to leave Aurora open.
 *
 * 5-LANCEMENT-COMPTEURS-REMONTES-F2: the box waits for its words. Drawn before
 * the language file was read, it was two empty circles that grew by 445 px
 * under the eye once the words came. One with a way out never waits.
 *
 * Still light: no Material, no icon registry, one image the loading screen
 * already shows. The grey blocks are written in the template, never made by a
 * loop, and the bar's names are three texts: Angular inserts the whole screen
 * at once, so drawing it adds next to nothing to the changes the launch
 * counts (`renderer.domMutationsToFirstCard`).
 */
@Component({
    selector: 'app-startup-status',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [AppStartupRecoveryComponent, NgTemplateOutlet, TranslatePipe],
    template: `
        @if (!complete()) {
            <section
                [attr.role]="stopped() ? 'alert' : 'status'"
                aria-live="polite"
            >
                <div
                    class="startup-outline"
                    [class.startup-home]="opensHome"
                    aria-hidden="true"
                >
                    <div class="startup-top">
                        <span class="startup-brand"
                            ><img
                                src="./assets/icons/icon-64.png"
                                alt=""
                            />Aurora</span
                        >
                        <span class="startup-tabs"
                            >{{ tabs().before }}<b>{{ tabs().open }}</b
                            >{{ tabs().after }}</span
                        >
                    </div>
                    <div class="startup-hero"><i></i><i></i><i></i><i></i></div>
                    <i></i>
                    <div><i></i><i></i><i></i><i></i><i></i><i></i></div>
                    <i></i>
                    <div><i></i><i></i><i></i><i></i><i></i><i></i></div>
                    <i></i>
                    <div><i></i><i></i><i></i><i></i><i></i><i></i></div>
                    <i></i>
                    <div><i></i><i></i><i></i><i></i><i></i><i></i></div>
                </div>
                @let title = 'STARTUP.PREPARING' | translate;
                @if (!stopped()) {
                    @if (title || late() || checkingDatabase()) {
                        <div class="startup-box">
                            <h1>{{ title }}</h1>
                            <ul class="startup-steps">
                                <li [class.startup-done]="sourcesReady()">
                                    {{ 'STARTUP.STEP_SOURCES' | translate }}
                                </li>
                                <li [class.startup-done]="routeReady()">
                                    {{ 'STARTUP.STEP_SETTINGS' | translate }}
                                </li>
                            </ul>
                            @if (late()) {
                                <p>
                                    {{ 'STARTUP.LATE' | translate }}
                                    {{ 'STARTUP.LOST_NETWORK' | translate }}
                                </p>
                                <ng-container
                                    [ngTemplateOutlet]="reloadButton"
                                />
                            }
                            @if (checkingDatabase()) {
                                <p class="startup-why">
                                    {{
                                        'STARTUP.CHECKING_DATABASE' | translate
                                    }}
                                </p>
                            }
                        </div>
                    }
                } @else {
                    <div class="startup-box startup-failed">
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path
                                d="M12 4 2.8 20h18.4L12 4ZM12 10v4.5M12 17.3v.01"
                            />
                        </svg>
                        @if (lost()) {
                            <h1>{{ 'STARTUP.LOST' | translate }}</h1>
                            <p>{{ lostHint | translate }}</p>
                            <div class="startup-buttons">
                                <ng-container
                                    [ngTemplateOutlet]="reloadButton"
                                />
                            </div>
                        } @else {
                            <h1>{{ 'STARTUP.FAILED' | translate }}</h1>
                            <p>{{ 'STARTUP.FAILED_DETAIL' | translate }}</p>
                            <div class="startup-buttons">
                                <!--
                                    Material's button loads with the failure
                                    branch so the first screen does not carry
                                    the button chunk. A native button retries
                                    while the chunk downloads and stays when
                                    the load fails.
                                -->
                                @defer (on immediate) {
                                    <app-startup-recovery />
                                } @placeholder {
                                    <ng-container
                                        [ngTemplateOutlet]="nativeRetry"
                                    />
                                } @error {
                                    <ng-container
                                        [ngTemplateOutlet]="nativeRetry"
                                    />
                                }
                            </div>
                        }
                        <ng-template #nativeRetry>
                            <button
                                class="startup-button startup-primary"
                                type="button"
                                (click)="retry()"
                            >
                                {{ 'RETRY' | translate }}
                            </button>
                            <button
                                type="button"
                                class="startup-button"
                                data-test-id="startup-open-settings"
                                [attr.aria-label]="
                                    'WORKSPACE.SHELL.OPEN_SETTINGS' | translate
                                "
                                (click)="openSettings()"
                            >
                                {{
                                    'WORKSPACE.SHELL.RAIL_SETTINGS' | translate
                                }}
                            </button>
                        </ng-template>
                    </div>
                }
                <!-- No chunk of its own: what is missing may be one. -->
                <ng-template #reloadButton>
                    <button
                        class="startup-button startup-primary"
                        type="button"
                        data-test-id="startup-reload"
                        (click)="reload()"
                    >
                        {{ 'RETRY' | translate }}
                    </button>
                </ng-template>
            </section>
        }
    `,
    styleUrl: './app-startup-status.component.scss',
})
export class AppStartupStatusComponent {
    private readonly store = inject(Store);
    readonly routeReady = input(false);
    readonly sourcesReady = this.store.selectSignal(selectPlaylistsLoadingFlag);
    readonly failed = this.store.selectSignal(selectPlaylistsLoadFailed);
    private readonly router = inject(Router);
    private readonly document = inject(DOCUMENT);
    private readonly location = inject(Location);
    private readonly destroyRef = inject(DestroyRef);
    private readonly navigationFailed = toSignal(
        this.router.events.pipe(
            filter((event) => event instanceof NavigationError),
            // The router has already put the address back, « / » at the launch:
            // a new start, ours or the browser's, opens the page asked for.
            tap(({ url }) => {
                if (!this.routeReady()) this.location.replaceState(url);
            }),
            map(() => true)
        ),
        { initialValue: false }
    );
    /**
     * The first page could not open: nothing will open it but a new start.
     * Before the accounts' own failure, whose « Réessayer » reads them again
     * and would leave this page missing.
     */
    readonly lost = computed(
        () => this.navigationFailed() && !this.routeReady()
    );
    /** The launch stands still: the box and its ways out, no step turning. */
    readonly stopped = computed(() => this.lost() || this.failed());
    /** Both apps have their files with them; a browser, from the PC. */
    readonly lostHint =
        inject(RuntimeCapabilitiesService).isElectron || phoneApp()
            ? 'STARTUP.LOST_PC'
            : 'STARTUP.LOST_NETWORK';
    /** A phone only, as index.html's own message (C594 A). */
    readonly late = signal(false);
    /** 4-24 c: what the launch waits for is a damaged base being mended. */
    readonly checkingDatabase = signal(false);

    constructor() {
        const checkRunning =
            this.document.defaultView?.electron?.databaseCheckRunning;
        if (checkRunning) {
            this.after(ASK_CHECK_AFTER_MS, () => {
                if (this.complete()) return;
                checkRunning().then(
                    (running) => this.checkingDatabase.set(running),
                    () => undefined
                );
            });
        }
        if (isTouchPhoneAnyWay()) {
            this.after(LATE_AFTER_MS, () => this.late.set(true));
        }
    }

    private after(ms: number, run: () => void): void {
        const timer = setTimeout(run, ms);
        this.destroyRef.onDestroy(() => clearTimeout(timer));
    }

    openSettings(): void {
        void this.router.navigateByUrl('/workspace/settings');
    }

    /** The bar as it was last time: the settings are only being read now. */
    private readonly bar = readStartupBar();
    private readonly path = this.location.path().split(/[?#]/)[0];
    /**
     * Whether « Accueil » is what comes next: its address, or none and the
     * app opens there. Elsewhere (a page reloaded, the last view restored, no
     * Accueil) the drawing has no showcase and no screen lit in its bar.
     */
    readonly opensHome = /^(\/workspace)?\/?$/.test(this.path)
        ? this.bar.opensHome
        : this.path === '/workspace/dashboard';
    private readonly labels = toSignal(
        inject(TranslateService)
            .stream(this.bar.tabs.map(labelKey))
            .pipe(
                map((texts: Record<string, string>) =>
                    // A name never breaks: the bar hides whole names only.
                    this.bar.tabs.map((tab) =>
                        texts[labelKey(tab)].replace(/ /g, '\u00a0')
                    )
                )
            ),
        { initialValue: [] as string[] }
    );
    /** The bar's names in three texts: those before the open one, it, after. */
    readonly tabs = computed(() => {
        const labels = this.labels();
        const open =
            this.opensHome && !this.stopped()
                ? this.bar.tabs.indexOf('home')
                : -1;
        return {
            before: labels
                .slice(0, open < 0 ? labels.length : open)
                .map((label) => label + GAP)
                .join(''),
            open: labels[open] ?? '',
            after:
                open < 0
                    ? ''
                    : labels
                          .slice(open + 1)
                          .map((label) => GAP + label)
                          .join(''),
        };
    });
    private readonly url = toSignal(
        this.router.events.pipe(
            filter((event) => event instanceof NavigationEnd),
            map((event) => event.urlAfterRedirects)
        ),
        { initialValue: this.router.url }
    );
    /**
     * All settings remain reachable while the source inventory
     * is pending or failed, so recovery never depends on a provider download.
     */
    private readonly onRecoveryPage = computed(
        () =>
            this.url().split(/[?#]/)[0] === '/workspace/settings' ||
            this.url().startsWith('/workspace/settings/')
    );
    readonly complete = computed(
        () =>
            this.routeReady() && (this.sourcesReady() || this.onRecoveryPage())
    );

    retry(): void {
        this.store.dispatch(PlaylistActions.loadPlaylists());
    }

    /**
     * A new start: a browser may keep a module's failed load for the page's
     * whole life, so asking the router again could fail without a request.
     */
    reload(): void {
        this.document.defaultView?.location.reload();
    }
}

/** The bar's own name of a screen (`workspace-bar-tabs.ts`). */
function labelKey(tab: string): string {
    return `WORKSPACE.SHELL.BAR.${tab.toUpperCase()}`;
}
