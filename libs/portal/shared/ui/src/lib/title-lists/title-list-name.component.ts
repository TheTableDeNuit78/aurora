import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
    MAT_DIALOG_DATA,
    MatDialogModule,
    MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { TranslatePipe } from '@ngx-translate/core';
import { TitleListsService } from '@iptvnator/portal/shared/data-access/title-lists';
import {
    AURORA_TITLE_LIST_NAME_LENGTH,
    AURORA_TITLE_LISTS_CAP,
    type AuroraTitleList,
} from '@iptvnator/shared/interfaces/aurora-sync';
import {
    DialogFooterDirective,
    DialogShellComponent,
} from '@iptvnator/ui/components';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import { TitleListGesturesService } from './title-list-gestures.service';

/**
 * Idea 122: the name of a new list, or another one for a list he has. Closes
 * with the list's id once it is named, with nothing otherwise.
 */
@Component({
    selector: 'app-title-list-name',
    imports: [
        DialogFooterDirective,
        DialogShellComponent,
        MatButtonModule,
        MatDialogModule,
        MatFormFieldModule,
        MatInputModule,
        TranslatePipe,
    ],
    providers: [provideFormFieldDefaults()],
    template: `
        <form (submit)="save($event)">
            <app-dialog-shell
                icon="bookmark_border"
                [heading]="
                    (list ? 'TITLE_LISTS.RENAME_TITLE' : 'TITLE_LISTS.NEW')
                        | translate
                "
            >
                <mat-form-field class="title-list-name">
                    <mat-label>{{ 'TITLE_LISTS.NAME' | translate }}</mat-label>
                    <input
                        matInput
                        data-test-id="title-list-name"
                        autocomplete="off"
                        [attr.maxlength]="nameLength"
                        [value]="name()"
                        (input)="name.set($any($event.target).value)"
                    />
                </mat-form-field>
                @if (refused(); as why) {
                    <p class="title-list-refused" role="alert">
                        {{ why.key | translate: { count: why.count } }}
                    </p>
                }
                <!-- The action to the left of « Annuler », as every box. -->
                <div appDialogFooter>
                    <button
                        mat-flat-button
                        type="submit"
                        data-test-id="title-list-name-save"
                        [disabled]="refused() !== null || name().trim() === ''"
                    >
                        {{
                            (list ? 'TITLE_LISTS.RENAME' : 'TITLE_LISTS.CREATE')
                                | translate
                        }}
                    </button>
                    <button
                        mat-button
                        type="button"
                        [mat-dialog-close]="undefined"
                    >
                        {{ 'CANCEL' | translate }}
                    </button>
                </div>
            </app-dialog-shell>
        </form>
    `,
    styles: `
        .title-list-name {
            width: 100%;
        }

        .title-list-refused {
            margin: 8px 0 0;
            color: var(--app-danger-text);
            font-size: 12.5px;
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TitleListNameComponent {
    /** The list to rename; null for a new one. */
    protected readonly list = inject<AuroraTitleList | null>(MAT_DIALOG_DATA);
    private readonly lists = inject(TitleListsService);
    private readonly gestures = inject(TitleListGesturesService);
    private readonly dialogRef =
        inject<MatDialogRef<TitleListNameComponent, string>>(MatDialogRef);

    protected readonly nameLength = AURORA_TITLE_LIST_NAME_LENGTH;
    protected readonly name = signal(
        this.list ? this.gestures.label(this.list) : ''
    );
    /** Why this name cannot be kept: no room, or a list that reads the same. */
    protected readonly refused = computed(() => {
        if (!this.list && this.lists.listsFull())
            return {
                key: 'TITLE_LISTS.LISTS_FULL',
                count: AURORA_TITLE_LISTS_CAP,
            };
        const known = this.gestures.named(this.name());
        return known && known.id !== this.list?.id
            ? { key: 'TITLE_LISTS.TAKEN', count: 1 }
            : null;
    });

    protected save(event: Event): void {
        event.preventDefault();
        const name = this.name();
        if (this.refused() || name.trim() === '') return;
        if (this.list) {
            // The same name kept writes nothing: the box closes all the same.
            if (name.trim() !== this.gestures.label(this.list))
                this.lists.rename(this.list.id, name);
            this.dialogRef.close(this.list.id);
            return;
        }
        const made = this.lists.create(name);
        if (made !== null) this.dialogRef.close(made);
    }
}
