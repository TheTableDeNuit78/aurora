import { DOCUMENT } from '@angular/common';
import {
    ApplicationRef,
    type ComponentRef,
    createComponent,
    createEnvironmentInjector,
    EnvironmentInjector,
    type Injector,
} from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { NavigationStart, Router } from '@angular/router';
import {
    XTREAM_DATA_SOURCE,
    type XtreamPcCategory,
} from '@iptvnator/portal/xtream/data-access';
import {
    CategoryManagementDialogComponent,
    type CategoryManagementDialogData,
} from './category-management-dialog.component';
import { phoneCategoryRows } from './category-rows';

/**
 * The box nobody sees, as the grid's (`grid-rehearsal.ts`): laid out by the
 * browser, never drawn, out of reach of the keyboard and of a voice.
 */
const BOX =
    'position:fixed;top:0;left:0;width:360px;height:560px;overflow:hidden;visibility:hidden;contain:strict;pointer-events:none;z-index:-1';

/** Any dialog of his, this one or another. */
const HIS_DIALOG = 'mat-dialog-container';

/** Made-up categories, each kind of row: shown, hidden, another language's. */
const CATEGORIES: readonly XtreamPcCategory[] = Array.from(
    { length: 9 },
    (_, at) => ({
        xtreamId: at + 1,
        name: `${['FR', 'FR', 'EN'][at % 3]} | Aurora ${at}`,
        hidden: at % 3 === 1,
    })
);

const nothing = () => undefined;

/**
 * 5-TEL-FILMS-BOITE-CATEGORIES-177MS-F6: on a phone, the first « Catégories à
 * afficher » of a session took twice the time of the next ones. Its code was
 * there already, but none of it had run. So the dialog's content is drawn once
 * while nobody waits, on made-up categories: nothing is asked of anyone, and
 * nothing of it can be saved. Whatever goes wrong here is dropped: the click
 * draws the dialog as before.
 */
export async function rehearseCategoryDialog(
    injector: Injector,
    idle: () => Promise<void>
): Promise<void> {
    const app = injector.get(ApplicationRef);
    const page = injector.get(DOCUMENT);
    const data: CategoryManagementDialogData = {
        playlistId: 'rehearsal',
        contentType: 'vod',
        itemCounts: new Map(),
        phoneList: { pc: CATEGORIES.slice(0, 1), all: [] },
    };
    const environmentInjector = createEnvironmentInjector(
        [
            { provide: MAT_DIALOG_DATA, useValue: data },
            { provide: MatDialogRef, useValue: { close: nothing } },
            { provide: XTREAM_DATA_SOURCE, useValue: {} },
        ],
        injector.get(EnvironmentInjector)
    );
    const box = page.createElement('div');
    box.style.cssText = BOX;
    box.setAttribute('inert', '');
    box.dataset['rehearsal'] = '';
    box.setAttribute('aria-hidden', 'true');

    let dialog: ComponentRef<CategoryManagementDialogComponent> | undefined;
    // He goes elsewhere: the page he asked for has the phone to itself.
    let clicked = false;
    const clicks = injector.get(Router).events.subscribe((event) => {
        if (event instanceof NavigationStart) {
            clicked = true;
            box.remove();
        }
    });
    try {
        const steps = [
            () => {
                dialog = createComponent(CategoryManagementDialogComponent, {
                    environmentInjector,
                    hostElement: box,
                });
                page.body.append(box);
            },
            () => {
                if (dialog) app.attachView(dialog.hostView);
            },
            () =>
                dialog?.instance.categories.set(
                    phoneCategoryRows(
                        { pc: CATEGORIES, all: [] },
                        data.playlistId,
                        'movies',
                        true
                    )
                ),
            // Laid out by the browser meanwhile, then thrown away.
            nothing,
        ];
        for (const step of steps) {
            await idle();
            if (clicked || page.querySelector(HIS_DIALOG)) break;
            step();
            app.tick();
        }
    } catch {
        // Nobody waits for it.
    }
    clicks.unsubscribe();
    dialog?.destroy();
    // A dialog never attached would leave its box behind.
    box.remove();
    environmentInjector.destroy();
}
