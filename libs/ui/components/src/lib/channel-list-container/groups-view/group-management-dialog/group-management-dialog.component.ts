import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import {
    MAT_DIALOG_DATA,
    MatDialogModule,
    MatDialogRef,
} from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { foldSearchText } from '@iptvnator/shared/interfaces';
import { checkListFirstRows } from '../../../check-list/check-list-first-rows';
import { DialogShellComponent } from '../../../dialog-shell/dialog-shell.component';
import { DialogFooterDirective } from '../../../dialog-shell/dialog-shell.directives';

export interface GroupManagementDialogGroup {
    readonly count: number;
    readonly key: string;
}

export interface GroupManagementDialogData {
    readonly groups: GroupManagementDialogGroup[];
    readonly hiddenGroupTitles: string[];
}

export interface GroupManagementDialogResult {
    readonly hiddenGroupTitles: string[];
}

interface GroupWithSelection extends GroupManagementDialogGroup {
    readonly selected: boolean;
}

@Component({
    selector: 'app-group-management-dialog',
    imports: [
        DialogFooterDirective,
        DialogShellComponent,
        MatDialogModule,
        MatButtonModule,
        MatCheckboxModule,
        MatIconModule,
        TranslatePipe,
    ],
    templateUrl: './group-management-dialog.component.html',
    styleUrl: './group-management-dialog.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GroupManagementDialogComponent {
    private readonly dialogRef = inject(
        MatDialogRef<
            GroupManagementDialogComponent,
            GroupManagementDialogResult | undefined
        >
    );
    readonly data = inject<GroupManagementDialogData>(MAT_DIALOG_DATA);

    readonly searchTerm = signal('');
    readonly groups = signal<GroupWithSelection[]>(
        this.data.groups.map((group) => ({
            ...group,
            selected: !this.data.hiddenGroupTitles.includes(group.key),
        }))
    );

    readonly filteredGroups = computed(() => {
        const term = foldSearchText(this.searchTerm().trim());

        if (!term) {
            return this.groups();
        }

        return this.groups().filter((group) =>
            foldSearchText(group.key).includes(term)
        );
    });
    readonly firstRows = checkListFirstRows(
        computed(() => this.filteredGroups().length)
    );
    /** The rows built now. */
    readonly drawn = computed(() =>
        this.filteredGroups().slice(0, this.firstRows.built())
    );

    readonly selectedCount = computed(
        () => this.groups().filter((group) => group.selected).length
    );
    readonly totalCount = computed(() => this.groups().length);
    // « Tout » and « Rien » act on the rows on screen: what a search leaves
    // out keeps its tick, as in « Catégories à afficher ».
    readonly canSelect = computed(() =>
        this.filteredGroups().some((group) => !group.selected)
    );
    readonly canDeselect = computed(() =>
        this.filteredGroups().some((group) => group.selected)
    );

    clearSearch(): void {
        this.searchTerm.set('');
    }

    toggleGroup(group: GroupWithSelection): void {
        this.groups.update((groups) =>
            groups.map((current) =>
                current.key === group.key
                    ? { ...current, selected: !current.selected }
                    : current
            )
        );
    }

    selectAll(): void {
        this.setFiltered(true);
    }

    deselectAll(): void {
        this.setFiltered(false);
    }

    save(): void {
        const hiddenGroupTitles = this.groups()
            .filter((group) => !group.selected)
            .map((group) => group.key);

        this.dialogRef.close({ hiddenGroupTitles });
    }

    cancel(): void {
        this.dialogRef.close(undefined);
    }

    private setFiltered(selected: boolean): void {
        const shown = new Set(this.filteredGroups().map((group) => group.key));
        this.groups.update((groups) =>
            groups.map((group) =>
                shown.has(group.key) ? { ...group, selected } : group
            )
        );
    }
}
