import { A11yModule } from '@angular/cdk/a11y';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    inject,
    signal,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { WorkspaceModalCoverService } from '@iptvnator/workspace/shell/util';
import {
    AURORA_LOADING_SCREEN_SLOW_AFTER_MS,
    auroraLoadingHeadServer,
    auroraLoadingServerLabel,
    buildAuroraLoadingJournal,
    type AuroraLoadingStep,
    type AuroraLoadingStepKey,
} from '../../services/helpers/aurora-loading-screen';
import { formatLocalizedNumber } from '../../services/helpers/workspace-shell-import-labels';
import { WorkspaceShellXtreamImportService } from '../../services/workspace-shell-xtream-import.service';

const KEY = 'WORKSPACE.SHELL.AURORA_LOADING';

const STEP_LABEL: Record<AuroraLoadingStepKey, string> = {
    prepare: `${KEY}.STEP_PREPARE`,
    live: 'WORKSPACE.SHELL.RAIL_LIVE',
    vod: 'WORKSPACE.SHELL.RAIL_MOVIES',
    series: 'WORKSPACE.SHELL.RAIL_SERIES',
};

/**
 * The icons the command palette gave each type; the screen keeps them since
 * the palette left the app (3R-PALETTE-CTRL-K-SUPPRIMER-F1).
 */
const STEP_ICON: Record<AuroraLoadingStepKey, string> = {
    prepare: 'inventory_2',
    live: 'live_tv',
    vod: 'movie',
    series: 'video_library',
};

const COUNT_KEY: Record<AuroraLoadingStepKey, string> = {
    prepare: `${KEY}.COUNT_RECORDS`,
    live: `${KEY}.COUNT_CHANNELS`,
    vod: `${KEY}.COUNT_MOVIES`,
    series: `${KEY}.COUNT_SERIES`,
};

/**
 * **Aurora's loading screen** (proposal N2, validated by Hugo on 17 Nov
 * 2026), adapted from the old Aurora's « Le journal » (validated on 4 Oct
 * 2026): on the left the percentage, the steps and the button; on the right
 * what really arrived from the provider. Everything comes from the Xtream
 * store, partly through `WorkspaceShellXtreamImportService`, which decides
 * when it shows (only past 450 ms, or at once for an account just added).
 */
@Component({
    selector: 'app-aurora-loading-screen',
    imports: [A11yModule, MatIcon, TranslatePipe],
    templateUrl: './aurora-loading-screen.component.html',
    // The phone's sheet after the PC's: its rules, all in the phone's query,
    // win by coming later (`chargement.html`).
    styleUrls: [
        './aurora-loading-screen.component.scss',
        './aurora-loading-screen-phone.scss',
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AuroraLoadingScreenComponent {
    protected readonly xtreamImport = inject(WorkspaceShellXtreamImportService);
    private readonly xtreamStore = inject(XtreamStore);
    private readonly translate = inject(TranslateService);

    private readonly now = signal(Date.now());

    protected readonly ready = this.xtreamImport.isAuroraLoadingReady;
    protected readonly steps = this.xtreamImport.auroraLoadingSteps;
    protected readonly percent = this.xtreamImport.auroraLoadingPercent;
    /** What only the screen reads: computed only while it is up. */
    protected readonly journal = computed(() =>
        buildAuroraLoadingJournal(this.steps(), {
            live: this.xtreamStore.liveCategories(),
            vod: this.xtreamStore.vodCategories(),
            series: this.xtreamStore.serialCategories(),
        })
    );
    protected readonly account = computed(() => {
        const playlist = this.xtreamStore.currentPlaylist();
        return playlist?.title || playlist?.name || null;
    });
    protected readonly server = computed(() =>
        auroraLoadingServerLabel(this.xtreamStore.currentPlaylist()?.serverUrl)
    );
    /** The head's server: not when the name already says it. */
    protected readonly headServer = computed(() =>
        auroraLoadingHeadServer(this.account(), this.server())
    );
    protected readonly phase = this.xtreamImport.xtreamImportPhaseLabel;
    protected readonly canCancel = this.xtreamImport.canCancelXtreamImport;
    protected readonly cancelling = this.xtreamImport.isCancellingXtreamImport;

    protected readonly stepsDone = computed(
        () => this.steps().filter((step) => step.state === 'done').length
    );
    protected readonly elapsedSeconds = computed(() =>
        Math.max(
            0,
            Math.floor(
                (this.now() - this.xtreamImport.auroraLoadingShownAt()) / 1000
            )
        )
    );
    /** The provider is slow: the screen says so (old Aurora, D289). */
    protected readonly slow = computed(
        () =>
            !this.ready() &&
            this.now() - this.xtreamImport.auroraLoadingShownAt() >=
                AURORA_LOADING_SCREEN_SLOW_AFTER_MS
    );

    constructor() {
        // The seconds shown, and the slow notice; stopped with the screen.
        const timer = setInterval(() => this.now.set(Date.now()), 1000);
        const destroyRef = inject(DestroyRef);
        destroyRef.onDestroy(() => clearInterval(timer));
        // The screen covers the window, and « Annuler » is its way out: the
        // shortcuts that act on the page behind it stand still while it is
        // up (Ctrl/Cmd+F opened the search and paused the loading). Android's
        // back leaves it, never the page under it: the loading goes on.
        destroyRef.onDestroy(
            inject(WorkspaceModalCoverService).hold(() => this.onContinue())
        );
    }

    protected stepLabel(key: AuroraLoadingStepKey): string {
        return STEP_LABEL[key];
    }

    protected stepIcon(step: AuroraLoadingStep): string {
        if (step.state === 'done') return 'check';
        if (step.state === 'current') return 'sync';
        return STEP_ICON[step.key];
    }

    /** "1 film" / "3 184 films": the translation key, singular below 2. */
    protected countKey(key: AuroraLoadingStepKey, value: number): string {
        return `${COUNT_KEY[key]}_${value < 2 ? 'ONE' : 'MANY'}`;
    }

    protected categoriesKey(value: number): string {
        return `${KEY}.CATEGORIES_${value < 2 ? 'ONE' : 'MANY'}`;
    }

    protected stepsDoneKey(value: number): string {
        return `${KEY}.STEPS_DONE_${value < 2 ? 'ONE' : 'MANY'}`;
    }

    /** The number beside a step: what arrived, never a guess. */
    protected stepCount(step: AuroraLoadingStep): string {
        if (step.state === 'waiting' || step.count === null) {
            return step.state === 'current' ? '…' : '';
        }
        if (step.state === 'current') {
            return `${this.format(Math.floor(step.count * step.fraction))}…`;
        }
        return this.format(step.count);
    }

    /** A count in the app's language (French in Aurora). */
    protected format(value: number): string {
        return formatLocalizedNumber(
            value,
            this.translate.currentLang,
            this.translate.defaultLang
        );
    }

    protected onContinue(): void {
        this.xtreamImport.continueWithoutWaiting();
    }

    protected onCancel(): void {
        this.xtreamImport.cancelXtreamImport();
    }
}
