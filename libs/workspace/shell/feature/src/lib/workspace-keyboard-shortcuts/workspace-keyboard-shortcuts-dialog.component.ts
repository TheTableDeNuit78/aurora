import {
    Component,
    computed,
    inject,
    ChangeDetectionStrategy,
} from '@angular/core';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { KeyboardShortcutDisplayGroup } from '@iptvnator/portal/shared/util';
import {
    DialogHeaderEndDirective,
    DialogShellComponent,
} from '@iptvnator/ui/components';

export interface WorkspaceKeyboardShortcutsDialogData {
    groups: readonly KeyboardShortcutDisplayGroup[];
    /** The groups again, read live: the player keys can change while open. */
    liveGroups?: () => readonly KeyboardShortcutDisplayGroup[];
    /** Opens « Tes touches » over the help (idea 6). */
    chooseKeys?: () => void;
    platformIcon: string;
    platformLabelKey: string;
}

@Component({
    selector: 'app-workspace-keyboard-shortcuts-dialog',
    imports: [
        DialogHeaderEndDirective,
        DialogShellComponent,
        MatIconModule,
        TranslatePipe,
    ],
    templateUrl: './workspace-keyboard-shortcuts-dialog.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrl: './workspace-keyboard-shortcuts-dialog.component.scss',
})
export class WorkspaceKeyboardShortcutsDialogComponent {
    readonly data =
        inject<WorkspaceKeyboardShortcutsDialogData>(MAT_DIALOG_DATA);

    readonly groups = computed(
        () => this.data.liveGroups?.() ?? this.data.groups
    );
}
