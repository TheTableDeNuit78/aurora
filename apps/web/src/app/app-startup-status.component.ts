import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
} from '@angular/core';
import { Location, NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { AppStartupRecoveryComponent } from './app-startup-recovery.component';
import { NavigationEnd, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { filter, map } from 'rxjs';
import {
    PlaylistActions,
    selectPlaylistsLoadFailed,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { readStartupBar } from '@iptvnator/workspace/shell/util';

/** Between two names of the bar: two em spaces, where the line may break. */
const GAP = '\u2003\u2003';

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
                [attr.role]="failed() ? 'alert' : 'status'"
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
                @if (!failed()) {
                    <div class="startup-box">
                        <h1>{{ 'STARTUP.PREPARING' | translate }}</h1>
                        <ul class="startup-steps">
                            <li [class.startup-done]="sourcesReady()">
                                {{ 'STARTUP.STEP_SOURCES' | translate }}
                            </li>
                            <li [class.startup-done]="routeReady()">
                                {{ 'STARTUP.STEP_SETTINGS' | translate }}
                            </li>
                        </ul>
                    </div>
                } @else {
                    <div class="startup-box startup-failed">
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path
                                d="M12 4 2.8 20h18.4L12 4ZM12 10v4.5M12 17.3v.01"
                            />
                        </svg>
                        <h1>{{ 'STARTUP.FAILED' | translate }}</h1>
                        <p>{{ 'STARTUP.FAILED_DETAIL' | translate }}</p>
                        <div class="startup-buttons">
                            <!--
                                Material's button loads with the failure branch
                                so the first screen does not carry the button
                                chunk. A native button retries while the chunk
                                downloads and stays when the load fails.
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
    openSettings(): void {
        void this.router.navigateByUrl('/workspace/settings');
    }

    /** The bar as it was last time: the settings are only being read now. */
    private readonly bar = readStartupBar();
    private readonly path = inject(Location).path().split(/[?#]/)[0];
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
            this.opensHome && !this.failed()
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
}

/** The bar's own name of a screen (`workspace-bar-tabs.ts`). */
function labelKey(tab: string): string {
    return `WORKSPACE.SHELL.BAR.${tab.toUpperCase()}`;
}
