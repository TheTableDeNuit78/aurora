import { Clipboard } from '@angular/cdk/clipboard';
import { DragDropModule } from '@angular/cdk/drag-drop';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    input,
    output,
    signal,
    untracked,
} from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatDivider } from '@angular/material/divider';
import { MatIcon } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBar } from '@angular/material/progress-bar';
import { MatProgressSpinner } from '@angular/material/progress-spinner';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { normalizeDateLocale } from '@iptvnator/pipes';
import { SourceStatusService } from '@iptvnator/portal/shared/data-access';
import { injectTranslationTick } from '@iptvnator/services';
import { phoneSaysCopied, PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    sourceCopyUrl,
    sourceDisplayName,
    SourceFormatContext,
    sourceMetaParts,
    sourceStatusTag,
} from '@iptvnator/playlist/shared/util';
import { SourceClock } from './source-clock';

/**
 * One card of « Playlists M3U », as the old Aurora drew it (T18): the name
 * over « channels · address · updated », and its buttons always in view —
 * « Chaînes », edit, refresh, delete, then ⋯.
 *
 * The card opens from the keyboard through its title block, a
 * `role="button"` sibling of the drag handle and the actions, so no control
 * sits inside a button.
 */
@Component({
    selector: 'app-source-row',
    imports: [
        DragDropModule,
        MatButton,
        MatDivider,
        MatIcon,
        MatIconButton,
        MatMenuModule,
        MatProgressBar,
        MatProgressSpinner,
        MatTooltip,
        TranslatePipe,
    ],
    templateUrl: './source-row.component.html',
    styleUrl: './source-row.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SourceRowComponent {
    private readonly statusService = inject(SourceStatusService);
    private readonly clock = inject(SourceClock);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly clipboard = inject(Clipboard);
    private readonly snackBar = inject(MatSnackBar);

    readonly playlist = input.required<PlaylistMeta>();
    /** The active playlist: the accent on its line, `aria-current`. */
    readonly current = input(false);
    /** Runs a passive reachability check while the row is shown. */
    readonly checkHealth = input(true);
    readonly canRefresh = input(false);
    readonly draggable = input(false);
    readonly refreshing = input(false);
    readonly deleting = input(false);
    readonly busyMessage = input('');
    readonly busyProgress = input<number | null>(null);
    readonly canCancelBusy = input(false);
    /** False while something else, such as a refresh, holds the source. */
    readonly removable = input(true);

    readonly activated = output<void>();
    readonly refreshRequested = output<void>();
    readonly editRequested = output<void>();
    readonly removeRequested = output<void>();
    readonly cancelBusyRequested = output<void>();

    readonly menuOpen = signal(false);
    readonly busy = computed(() => this.refreshing() || this.deleting());
    readonly status = computed(() =>
        this.statusService.statusOf(this.playlist())
    );
    readonly failing = computed(() => {
        const reachability = this.status()?.reachability;
        return reachability === 'bad' || reachability === 'expired';
    });
    readonly canRecheck = computed(() =>
        this.statusService.tracks(this.playlist())
    );
    readonly copyUrl = computed(() => sourceCopyUrl(this.playlist()));

    private readonly formatContext = computed<SourceFormatContext>(() => {
        this.languageTick();
        return {
            translate: (key, params) => this.translate.instant(key, params),
            locale: normalizeDateLocale(
                this.translate.currentLang || this.translate.defaultLang
            ),
            now: Date.now(),
        };
    });
    readonly name = computed(() => {
        this.languageTick();
        return (
            sourceDisplayName(this.playlist()) ??
            this.translate.instant('HOME.PLAYLISTS.UNTITLED_PLAYLIST')
        );
    });
    readonly meta = computed(() =>
        sourceMetaParts(this.playlist(), this.formatContext())
    );
    /** Reads the shared clock, so a failure's duration keeps counting. */
    readonly tag = computed(() =>
        sourceStatusTag(this.status(), {
            ...this.formatContext(),
            now: this.clock.now(),
        })
    );
    /**
     * The row's name (axe « label-content-name-mismatch », WCAG 2.5.3, 20 Nov
     * 2026): what it writes, in its order — the name, its tag, its grey line,
     * then an import's message and progress. A voice user names a row by
     * what is written on it, and a screen reader user heard only the name.
     */
    readonly label = computed(() => {
        const busy =
            this.busy() && this.busyMessage()
                ? [
                      this.busyMessage(),
                      this.busyProgress() === null
                          ? null
                          : `${this.busyProgress()}%`,
                  ]
                : [];
        return [
            this.name(),
            this.tag()?.label,
            ...this.meta().map((part) => part.text),
            ...busy,
        ]
            .filter((part): part is string => !!part)
            .join(', ');
    });

    constructor() {
        effect((onCleanup) => {
            const playlist = this.playlist();
            if (!this.checkHealth()) {
                return;
            }
            const controller = new AbortController();
            untracked(() =>
                this.statusService.ensureChecked(playlist, controller.signal)
            );
            onCleanup(() => controller.abort());
        });
    }

    onRowClick(): void {
        if (!this.busy()) {
            this.activated.emit();
        }
    }

    /** Enter/Space on the title block; Space must not scroll the page. */
    onActivationKey(event: Event): void {
        event.preventDefault();
        this.onRowClick();
    }

    /** `R` refreshes the focused row, as its menu item says. */
    onRowKeydown(event: KeyboardEvent): void {
        const plain =
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            !event.shiftKey;
        if (
            plain &&
            event.key.toLowerCase() === 'r' &&
            this.canRefresh() &&
            !this.busy()
        ) {
            event.preventDefault();
            this.refreshRequested.emit();
        }
    }

    recheck(): void {
        this.statusService.recheck(this.playlist());
    }

    copyUrlToClipboard(): void {
        const url = this.copyUrl();
        if (url && this.clipboard.copy(url) && !phoneSaysCopied()) {
            this.snackBar.open(
                this.translate.instant('HOME.PLAYLISTS.INFO_DIALOG.URL_COPIED'),
                undefined,
                { duration: 2000 }
            );
        }
    }
}
