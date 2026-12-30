import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { TranslatePipe } from '@ngx-translate/core';
import { TitleListsService } from '@iptvnator/portal/shared/data-access/title-lists';
import {
    AURORA_LISTED_TITLES_CAP,
    AURORA_TITLE_LIST_NAME_LENGTH,
    AURORA_TITLE_LISTS_CAP,
    type AuroraTitleList,
} from '@iptvnator/shared/interfaces/aurora-sync';
import {
    DialogFooterDirective,
    DialogShellComponent,
} from '@iptvnator/ui/components';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import {
    type TitleListChoice,
    TitleListGesturesService,
} from './title-list-gestures.service';

/**
 * Idea 122: which of his lists a title is in — a box each, kept at the click,
 * and a new list, which takes the title at once. Nothing to save: « Terminé »,
 * Escape and the cross leave alike.
 */
@Component({
    selector: 'app-title-list-choice',
    imports: [
        DialogFooterDirective,
        DialogShellComponent,
        MatButtonModule,
        MatCheckboxModule,
        MatDialogModule,
        MatFormFieldModule,
        MatInputModule,
        TranslatePipe,
    ],
    providers: [provideFormFieldDefaults()],
    templateUrl: './title-list-choice.component.html',
    styleUrl: './title-list-choice.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TitleListChoiceComponent {
    private readonly choice = inject<TitleListChoice>(MAT_DIALOG_DATA);
    protected readonly shown = this.choice.shown;
    private readonly title = this.choice.title;
    protected readonly lists = inject(TitleListsService);
    protected readonly gestures = inject(TitleListGesturesService);
    protected readonly chosen = computed(() => this.lists.listsOf(this.title));
    protected readonly newName = signal('');
    protected readonly nameLength = AURORA_TITLE_LIST_NAME_LENGTH;
    /** Why the field is grey; null while there is room. */
    protected readonly full = computed(() => {
        if (this.lists.titlesFull())
            return {
                key: 'TITLE_LISTS.TITLES_FULL',
                count: AURORA_LISTED_TITLES_CAP,
            };
        if (this.lists.listsFull())
            return {
                key: 'TITLE_LISTS.LISTS_FULL',
                count: AURORA_TITLE_LISTS_CAP,
            };
        return null;
    });

    protected isGrey(list: AuroraTitleList): boolean {
        return this.lists.titlesFull() && !this.chosen().has(list.id);
    }

    protected toggle(list: AuroraTitleList): void {
        this.lists.set(list.id, this.title, !this.chosen().has(list.id));
    }

    protected create(event: Event): void {
        event.preventDefault();
        const id = this.gestures.create(this.newName());
        if (id === null) return;
        this.lists.set(id, this.title, true);
        this.newName.set('');
    }
}
