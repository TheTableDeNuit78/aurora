import {
    Component,
    computed,
    inject,
    ChangeDetectionStrategy,
} from '@angular/core';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    KeyboardShortcutDisplayChord,
    KeyboardShortcutDisplayGroup,
    KeyboardShortcutDisplayKey,
} from '@iptvnator/portal/shared/util';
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

    private readonly translate = inject(TranslateService);

    /**
     * 3R-AIDE-TOUCHES-FR: a key in the app's language (« Entrée »,
     * « Échap »), as « Tes touches » writes it; read on every check, so a
     * language switch follows with the pipes. A missing translation keeps
     * the untranslated keycap.
     */
    keyLabel(key: KeyboardShortcutDisplayKey): string {
        return this.translated(key.labelKey) ?? key.label;
    }

    keyAriaLabel(key: KeyboardShortcutDisplayKey): string {
        return this.translated(key.ariaLabelKey) ?? key.ariaLabel;
    }

    chordAriaLabel(chord: KeyboardShortcutDisplayChord): string {
        return chord.keys.map((key) => this.keyAriaLabel(key)).join(' + ');
    }

    private translated(translationKey: string | undefined): string | null {
        if (!translationKey) {
            return null;
        }
        const text = this.translate.instant(translationKey);
        return typeof text === 'string' && text && text !== translationKey
            ? text
            : null;
    }
}
