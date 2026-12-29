import { inject, Injectable } from '@angular/core';
import type { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import {
    type ListedTitle,
    TitleListsService,
} from '@iptvnator/portal/shared/data-access/title-lists';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import type { AuroraTitleList } from '@iptvnator/shared/interfaces/aurora-sync';
import { LazyMatDialog } from '@iptvnator/ui/components';
import { dialogSize } from '@iptvnator/ui/components/dialog-size';
import { firstValueFrom } from 'rxjs';

/** How long « Changer » and « Annuler » stay, as the other undos do. */
export const TITLE_LISTS_TOAST_MS = 6000;

const TOAST = {
    duration: TITLE_LISTS_TOAST_MS,
    panelClass: ['app-toast', 'app-toast--success'],
};

/** What the choice opens on: a title as his lists keep it, and as he reads it. */
export interface TitleListChoice {
    readonly title: ListedTitle;
    /** « Ray Gunn (2026) » on its card, kept « FR - Ray Gunn (2026) ». */
    readonly shown: string;
}

/** Two names he would read as the same: case, accents and spaces aside. */
const sameName = (a: string, b: string): boolean => {
    const key = (name: string) =>
        name
            .normalize('NFD')
            .replace(/\p{M}/gu, '')
            .toLowerCase()
            .replace(/\s+/g, ' ')
            .trim();
    return key(a) === key(b);
};

/**
 * Idea 122: what the bookmark of a card, of a sheet and the Favourites page do
 * with his lists. A title in no list goes at one click to the list he last
 * used (« À voir plus tard » at first), « Changer » opening the choice; a
 * title already in one opens it: a second click never loses a title.
 *
 * The two small windows load at the first gesture that needs them.
 */
@Injectable({ providedIn: 'root' })
export class TitleListGesturesService {
    private readonly lists = inject(TitleListsService);
    private readonly translate = inject(TranslateService);
    private readonly snackBar = inject(LazySnackBar);
    private readonly dialog = inject(LazyMatDialog);

    /** The dynamic imports; fields so specs can substitute them. */
    loadChoice = () => import('./title-list-choice.component');
    loadName = () => import('./title-list-name.component');

    /** A list's name: his, or the app's words for « À voir plus tard ». */
    label(list: AuroraTitleList): string {
        return list.name || this.translate.instant('TITLE_LISTS.LATER');
    }

    /** The bookmark's click; `shown` is the name on the title's card. */
    mark(title: ListedTitle, shown = title.name): void {
        const list = this.lists.has(title) ? undefined : this.lists.last();
        if (list && this.lists.set(list.id, title, true)) {
            this.tell('TITLE_LISTS.ADDED', list, 'TITLE_LISTS.CHANGE', () =>
                this.choose(title, shown)
            );
        } else {
            // In a list already, no list left, or no room: the choice says it.
            this.choose(title, shown);
        }
    }

    /** Opens the choice: a box per list, and a new one. */
    choose(title: ListedTitle, shown = title.name): void {
        void this.open(this.loadChoice, (dialog, module) =>
            dialog.open<unknown, TitleListChoice, never>(
                module.TitleListChoiceComponent,
                { ...dialogSize('sm'), data: { title, shown } }
            )
        );
    }

    /**
     * Asks a name: a new list's, or another one for `list`. Settles with the
     * list's id, or null when he left it.
     */
    name(list?: AuroraTitleList): Promise<string | null> {
        return this.open(this.loadName, (dialog, module) =>
            dialog.open<unknown, AuroraTitleList | null, string>(
                module.TitleListNameComponent,
                { ...dialogSize('sm'), data: list ?? null }
            )
        );
    }

    /** The list that reads as this name, if he has one. */
    named(name: string): AuroraTitleList | undefined {
        return this.lists
            .lists()
            .find((list) => sameName(this.label(list), name));
    }

    /** The list of that name, made if he has none; null: no name, no room. */
    create(name: string): string | null {
        return this.named(name)?.id ?? this.lists.create(name);
    }

    /** Deletes a list, with « Annuler ». */
    remove(list: AuroraTitleList): void {
        const undo = this.lists.remove(list.id);
        if (undo)
            this.tell('TITLE_LISTS.REMOVED', list, 'TITLE_LISTS.UNDO', undo);
    }

    private tell(
        message: string,
        list: AuroraTitleList,
        action: string,
        run: () => void
    ): void {
        void this.snackBar
            .open(
                this.translate.instant(message, { list: this.label(list) }),
                this.translate.instant(action),
                TOAST
            )
            .then((toast) => toast?.onAction().subscribe(run));
    }

    private async open<T, R>(
        load: () => Promise<T>,
        show: (dialog: MatDialog, module: T) => MatDialogRef<unknown, R>
    ): Promise<R | null> {
        try {
            const [dialog, module] = await Promise.all([
                this.dialog.resolve(),
                load(),
            ]);
            const closed = show(dialog, module).afterClosed();
            return (await firstValueFrom(closed)) ?? null;
        } catch (error) {
            console.error('Could not open the lists of titles:', error);
            return null;
        }
    }
}
