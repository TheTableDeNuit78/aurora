import {
    Component,
    DestroyRef,
    computed,
    effect,
    inject,
    ChangeDetectionStrategy,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import {
    MAT_DIALOG_DATA,
    MatDialogModule,
    MatDialogRef,
} from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslatePipe } from '@ngx-translate/core';
import { injectDateLocale } from '@iptvnator/services';
import {
    SourceCleanupContext,
    SourceCleanupService,
} from '@iptvnator/portal/shared/data-access';
import { PlaylistMeta, sourceHealthType } from '@iptvnator/shared/interfaces';
import {
    DialogFooterDirective,
    DialogShellComponent,
} from '@iptvnator/ui/components';

export interface SourceCleanupDialogData extends SourceCleanupContext {
    playlists: readonly PlaylistMeta[];
}

const TYPE_NAMES = {
    xtream: 'Xtream',
    m3u: 'M3U',
    stalker: 'Stalker',
} as const;

@Component({
    selector: 'app-source-cleanup-dialog',
    imports: [
        DatePipe,
        DialogFooterDirective,
        DialogShellComponent,
        MatDialogModule,
        MatButtonModule,
        MatCheckboxModule,
        MatProgressBarModule,
        TranslatePipe,
    ],
    providers: [SourceCleanupService],
    template: `
        <!-- While sources are being deleted, Stop is the one way out: the
             header close would end the dialog and the batch with it. -->
        <app-dialog-shell
            icon="cleaning_services"
            iconTone="warn"
            [heading]="'SOURCE_CLEANUP.TITLE' | translate"
            [showClose]="!locked()"
        >
            <p>{{ 'SOURCE_CLEANUP.SCOPE' | translate }}</p>
            <p>{{ 'SOURCE_CLEANUP.CONSEQUENCES' | translate }}</p>
            @if (model.phase() === 'checking' || model.phase() === 'deleting') {
                <mat-progress-bar mode="determinate" [value]="progress()" />
            }
            <p role="status" aria-live="polite">
                {{ 'SOURCE_CLEANUP.SUMMARY' | translate: summary() }}
            </p>
            @if (locked()) {
                <p role="status">
                    {{
                        'SOURCE_CLEANUP.DELETE_PROGRESS'
                            | translate
                                : {
                                      done: model.processed(),
                                      total: model.totalSelected(),
                                  }
                    }}
                </p>
            }
            @if (!locked()) {
                <div class="cleanup__selection">
                    <button
                        mat-flat-button
                        [disabled]="checking()"
                        (click)="model.selectAll(true)"
                    >
                        {{ 'SOURCE_CLEANUP.SELECT_ALL' | translate }}
                    </button>
                    <button
                        mat-flat-button
                        [disabled]="checking()"
                        (click)="model.selectAll(false)"
                    >
                        {{ 'SOURCE_CLEANUP.SELECT_NONE' | translate }}
                    </button>
                </div>
            }
            @for (group of groups(); track group.key) {
                @if (group.entries.length) {
                    <h3 class="cleanup__group">
                        {{ 'SOURCE_CLEANUP.GROUP.' + group.key | translate }}
                    </h3>
                    @for (entry of group.entries; track entry.playlist._id) {
                        <div
                            class="source-row"
                            [attr.data-source-id]="entry.playlist._id"
                            [attr.data-status]="entry.status"
                        >
                            <mat-checkbox
                                [checked]="entry.selected"
                                [disabled]="
                                    locked() ||
                                    !model.candidate(entry) ||
                                    data.protected(entry.playlist._id)
                                "
                                (change)="
                                    model.select(
                                        entry.playlist._id,
                                        $event.checked
                                    )
                                "
                            >
                                <span class="source-title">{{
                                    entry.playlist.title ||
                                        entry.playlist.filename ||
                                        ('SOURCE_CLEANUP.UNTITLED' | translate)
                                }}</span>
                            </mat-checkbox>
                            <div class="source-meta">
                                <span>{{ typeName(entry.playlist) }}</span>
                                @if (entry.status === 'ready') {
                                    <span>{{
                                        'SOURCE_HEALTH.REASON.' +
                                            $safeNavigationMigration(
                                                entry.health?.reason
                                            ) | translate
                                    }}</span>
                                } @else {
                                    <span>{{
                                        'SOURCE_CLEANUP.STATUS.' + entry.status
                                            | translate
                                    }}</span>
                                }
                                @if (entry.health?.checkedAt) {
                                    <time>{{
                                        $safeNavigationMigration(
                                            entry.health?.checkedAt
                                        )
                                            | date
                                                : 'shortTime'
                                                : ''
                                                : dateLocale()
                                    }}</time>
                                }
                                @if (entry.warning) {
                                    <span>{{
                                        'SOURCE_CLEANUP.CLEANUP_WARNING'
                                            | translate
                                    }}</span>
                                }
                            </div>
                            @if (
                                !locked() &&
                                entry.status !== 'deleted' &&
                                entry.status !== 'skipped'
                            ) {
                                <button
                                    mat-button
                                    (click)="model.recheck(entry)"
                                >
                                    {{ 'SOURCE_HEALTH.RECHECK' | translate }}
                                </button>
                            }
                        </div>
                    }
                }
            }
            <div appDialogFooter>
                @if (locked()) {
                    <button
                        mat-button
                        [disabled]="model.stopRequested()"
                        (click)="model.stop()"
                    >
                        {{ 'SOURCE_CLEANUP.STOP' | translate }}
                    </button>
                } @else {
                    <button mat-button mat-dialog-close>
                        {{ 'SOURCE_CLEANUP.CLOSE' | translate }}
                    </button>
                    <button
                        mat-flat-button
                        class="app-destructive-button"
                        [disabled]="!selectedCount() || checking()"
                        (click)="model.removeSelected()"
                    >
                        {{
                            'SOURCE_CLEANUP.DELETE'
                                | translate: { count: selectedCount() }
                        }}
                    </button>
                }
            </div>
        </app-dialog-shell>
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrl: './source-cleanup-dialog.component.scss',
})
export class SourceCleanupDialogComponent {
    readonly data = inject<SourceCleanupDialogData>(MAT_DIALOG_DATA);
    readonly model = inject(SourceCleanupService);
    /** The language shown, for the dates: DatePipe alone stays in en-US. */
    readonly dateLocale = injectDateLocale();
    private readonly ref = inject(MatDialogRef<SourceCleanupDialogComponent>);
    /** « Xtream », never the code's own « xtream ». */
    protected typeName(playlist: PlaylistMeta): string {
        const type = sourceHealthType(playlist);
        return type ? TYPE_NAMES[type] : '';
    }
    readonly locked = computed(() => this.model.phase() === 'deleting');
    readonly checking = computed(() =>
        this.model.entries().some((e) => e.status === 'checking')
    );
    readonly selectedCount = computed(
        () =>
            this.model
                .entries()
                .filter(
                    (e) =>
                        e.selected &&
                        this.model.candidate(e) &&
                        !this.data.protected(e.playlist._id)
                ).length
    );
    readonly summary = computed(() => {
        const entries = this.model.entries();
        return {
            total: entries.length,
            checked: entries.filter((e) => e.status !== 'checking').length,
            available: entries.filter((e) => e.health?.state === 'active')
                .length,
            deleted: entries.filter((e) => e.status === 'deleted').length,
            skipped: entries.filter((e) => e.status === 'skipped').length,
            failed: entries.filter((e) => e.status === 'failed').length,
        };
    });
    readonly progress = computed(() =>
        this.locked()
            ? (100 * this.model.processed()) /
              Math.max(1, this.model.totalSelected())
            : (100 * this.summary().checked) / Math.max(1, this.summary().total)
    );
    readonly groups = computed(() => {
        const entries = this.model.entries();
        return [
            {
                key: 'confirmed',
                entries: entries.filter(
                    (e) => e.status === 'ready' && e.health?.confirmedInactive
                ),
            },
            {
                key: 'uncertain',
                entries: entries.filter(
                    (e) =>
                        e.status === 'checking' ||
                        (e.status === 'ready' &&
                            !e.health?.confirmedInactive &&
                            e.health?.state !== 'active')
                ),
            },
            {
                key: 'skipped',
                entries: entries.filter((e) => e.status === 'skipped'),
            },
            {
                key: 'results',
                entries: entries.filter((e) =>
                    ['deleting', 'deleted', 'failed'].includes(e.status)
                ),
            },
        ];
    });
    constructor() {
        effect(() => {
            this.ref.disableClose = this.locked();
        });
        inject(DestroyRef).onDestroy(() => this.model.dispose());
        void this.model.start(this.data.playlists, this.data);
    }
}
