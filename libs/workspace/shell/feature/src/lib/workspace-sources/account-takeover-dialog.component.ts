import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    inject,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import type { PwaXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
import { announceActivityChange } from '@iptvnator/services/activity-changes';
import type {
    AccountTakeoverCandidate,
    AccountTakeoverChoice,
    AccountTakeoverDoubt,
    AccountTakeoverPreview,
    AccountTakeoverTitle,
    PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import {
    DialogFooterDirective,
    DialogShellComponent,
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
} from '@iptvnator/ui/components';

export interface AccountTakeoverDialogData {
    /** The open account, which goes on with what he had on another one. */
    readonly to: PlaylistMeta;
    /** Those he may take from, the one ending first at the head. */
    readonly from: readonly PlaylistMeta[];
    /** In the phone app, without a PC: his things are on the phone (4.69). */
    readonly phone?: Pick<
        PwaXtreamDataSource,
        'previewTakeover' | 'applyTakeover'
    >;
}

const KEY = 'WORKSPACE.SOURCES.TAKEOVER.';

/**
 * Idea 159 (Hugo, 22 Dec 2026: « Est-ce que ça serait possible de reprendre
 * les films que j'ai vus, les séries que j'ai vues, favoris, historiques et
 * tout le bordel sur l'autre compte? »): what the open account can take from
 * another one, shown before anything is written — the titles to check first,
 * each with its likeliest match, then those this account lacks, then those
 * found. No count: the app gives no figure of what he watches.
 */
@Component({
    selector: 'app-account-takeover-dialog',
    imports: [
        DialogFooterDirective,
        DialogShellComponent,
        MatButtonModule,
        MatIconModule,
        MatMenuModule,
        MatProgressBarModule,
        MenuItemRadioCheckDirective,
        MenuItemRadioDirective,
        TranslatePipe,
    ],
    templateUrl: './account-takeover-dialog.component.html',
    styleUrl: './account-takeover-dialog.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountTakeoverDialogComponent {
    readonly data = inject<AccountTakeoverDialogData>(MAT_DIALOG_DATA);
    private readonly dialog = inject(
        MatDialogRef<AccountTakeoverDialogComponent, boolean>
    );
    private readonly snackBar = inject(MatSnackBar);
    private readonly translate = inject(TranslateService);

    readonly from = signal(this.data.from[0]);
    readonly preview = signal<AccountTakeoverPreview | null>(null);
    readonly error = signal<'read' | 'write' | null>(null);
    readonly saving = signal(false);
    /** For each doubtful title, the one he takes; `null`: he leaves it. */
    private readonly choices = signal<ReadonlyMap<string, number | null>>(
        new Map()
    );

    readonly nothing = computed(() => {
        const preview = this.preview();
        return (
            !!preview &&
            preview.found.length +
                preview.doubtful.length +
                preview.missing.length ===
                0
        );
    });
    readonly canTake = computed(
        () =>
            !this.saving() &&
            ((this.preview()?.found.length ?? 0) > 0 ||
                [...this.choices().values()].some((to) => to !== null))
    );
    private request = 0;

    constructor() {
        inject(DestroyRef).onDestroy(() => ++this.request);
        void this.read(this.from());
    }

    keyOf({ type, xtreamId }: AccountTakeoverTitle): string {
        return `${type}:${xtreamId}`;
    }

    async read(from: PlaylistMeta): Promise<void> {
        const request = ++this.request;
        this.from.set(from);
        this.preview.set(null);
        this.choices.set(new Map());
        this.error.set(null);
        try {
            const { phone, to } = this.data;
            const preview = await (phone
                ? phone.previewTakeover(from._id, to._id)
                : window.electron.dbPreviewAccountTakeover(from._id, to._id));
            // He chose another account, or closed the box, in the meantime.
            if (request !== this.request) return;
            this.choices.set(
                new Map(
                    preview.doubtful.map((title) => [
                        this.keyOf(title),
                        title.candidates[0].xtreamId,
                    ])
                )
            );
            this.preview.set(preview);
        } catch {
            if (request === this.request) this.error.set('read');
        }
    }

    chosen(title: AccountTakeoverDoubt): AccountTakeoverCandidate | null {
        const to = this.choices().get(this.keyOf(title));
        return title.candidates.find(({ xtreamId }) => xtreamId === to) ?? null;
    }

    choose(title: AccountTakeoverDoubt, to: number | null): void {
        this.choices.update((all) => new Map(all).set(this.keyOf(title), to));
    }

    async take(): Promise<void> {
        const preview = this.preview();
        if (!preview || !this.canTake()) return;
        this.saving.set(true);
        this.error.set(null);
        this.dialog.disableClose = true;
        const choices = preview.doubtful
            .map((title) => ({
                type: title.type,
                from: title.xtreamId,
                to: this.choices().get(this.keyOf(title)) ?? null,
            }))
            .filter(
                (choice): choice is AccountTakeoverChoice => choice.to !== null
            );
        const { phone, to } = this.data;
        try {
            await (phone
                ? phone.applyTakeover(this.from()._id, to._id, choices)
                : window.electron.dbApplyAccountTakeover(
                      this.from()._id,
                      to._id,
                      choices
                  ));
        } catch {
            this.error.set('write');
            this.saving.set(false);
            this.dialog.disableClose = false;
            return;
        }
        // The signals each screen reads its lists again upon.
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        window.dispatchEvent(new Event('iptvnator-history-changed'));
        announceActivityChange();
        this.snackBar.open(
            this.translate.instant(`${KEY}DONE`, {
                account: this.from().title,
            }),
            undefined,
            { duration: 4000 }
        );
        this.dialog.close(true);
    }

    cancel(): void {
        this.dialog.close();
    }
}
