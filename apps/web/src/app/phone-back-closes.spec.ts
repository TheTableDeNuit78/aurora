import { OverlayKeyboardDispatcher } from '@angular/cdk/overlay';
import { Component, viewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltip, MatTooltipModule } from '@angular/material/tooltip';
import { provideRouter } from '@angular/router';
import {
    WorkspaceModalCoverService,
    WorkspaceShellContextDrawerService,
} from '@iptvnator/workspace/shell/util';
import { TranslateModule } from '@ngx-translate/core';
import { EscapePastTooltipsDispatcher } from './escape-past-tooltips';
import { PhoneTurnBackComponent } from './phone-turn-back.component';

/** The browser's, reduced to what Android's back does to it. */
class FakeCloseWatcher {
    static waiting: FakeCloseWatcher[] = [];
    onclose: (() => void) | null = null;

    constructor() {
        FakeCloseWatcher.waiting.push(this);
    }

    destroy(): void {
        FakeCloseWatcher.waiting = FakeCloseWatcher.waiting.filter(
            (one) => one !== this
        );
    }
}

@Component({ template: 'sheet' })
class SheetComponent {}

@Component({
    imports: [MatMenuModule, MatTooltipModule],
    template: `
        <button type="button" matTooltip="More" [matMenuTriggerFor]="menu">
            more
        </button>
        <mat-menu #menu="matMenu">
            <button mat-menu-item type="button">one</button>
        </mat-menu>
    `,
})
class PageComponent {
    readonly tooltip = viewChild.required(MatTooltip);
    readonly menu = viewChild.required(MatMenuTrigger);
}

const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/** Longer than a dialog's way out. */
const LEAVES = 300;

const waiting = () => FakeCloseWatcher.waiting.length;

/** Android's back: to the watcher if one waits, to the history otherwise. */
async function back(): Promise<'closes' | 'leaves the page'> {
    const watcher = FakeCloseWatcher.waiting.at(-1);
    if (!watcher) return 'leaves the page';
    watcher.destroy();
    watcher.onclose?.();
    await wait(LEAVES);
    return 'closes';
}

describe('Android’s back on a phone (3R-TEL-RETOUR-FEUILLE-QUITTE-LA-PAGE-F8)', () => {
    const scope = globalThis as {
        CloseWatcher?: unknown;
        AuroraPhone?: unknown;
    };
    let page: ComponentFixture<PageComponent>;

    const start = async (): Promise<void> => {
        TestBed.configureTestingModule({
            imports: [
                PhoneTurnBackComponent,
                TranslateModule.forRoot(),
                MatIconTestingModule,
            ],
            providers: [
                provideRouter([]),
                {
                    provide: OverlayKeyboardDispatcher,
                    useClass: EscapePastTooltipsDispatcher,
                },
            ],
        });
        // The part of the app a phone alone fetches starts it.
        TestBed.createComponent(PhoneTurnBackComponent).detectChanges();
        page = TestBed.createComponent(PageComponent);
        page.detectChanges();
        await wait();
    };

    const openSheet = async (
        disableClose = false
    ): Promise<MatDialogRef<SheetComponent>> => {
        const ref = TestBed.inject(MatDialog).open(SheetComponent, {
            disableClose,
        });
        await wait();
        return ref;
    };

    beforeEach(() => {
        FakeCloseWatcher.waiting = [];
        scope.CloseWatcher = FakeCloseWatcher;
    });

    afterEach(() => {
        TestBed.inject(MatDialog).closeAll();
        delete scope.CloseWatcher;
        delete scope.AuroraPhone;
    });

    it('closes the sheet, then is the page’s again', async () => {
        await start();
        expect(waiting()).toBe(0);

        await openSheet();
        expect(waiting()).toBe(1);

        expect(await back()).toBe('closes');
        expect(TestBed.inject(MatDialog).openDialogs).toEqual([]);
        expect(await back()).toBe('leaves the page');
    });

    it('is the page’s again once a choice closed the sheet', async () => {
        await start();
        const ref = await openSheet();

        ref.close('a choice');
        await wait(LEAVES);

        expect(await back()).toBe('leaves the page');
    });

    it('closes one at a time, the topmost first', async () => {
        await start();
        const under = await openSheet();
        await openSheet();
        expect(waiting()).toBe(1);

        await back();
        expect(TestBed.inject(MatDialog).openDialogs).toEqual([under]);
        await back();
        expect(TestBed.inject(MatDialog).openDialogs).toEqual([]);
        expect(await back()).toBe('leaves the page');
    });

    it('neither closes a sheet that is saving nor leaves the page under it', async () => {
        await start();
        const ref = await openSheet(true);
        // As Settings and a film's page, which have an Escape of their own.
        let heard = 0;
        const under = () => heard++;
        document.addEventListener('keydown', under);

        expect(await back()).toBe('closes');
        expect(TestBed.inject(MatDialog).openDialogs).toEqual([ref]);
        expect(waiting()).toBe(1);

        ref.disableClose = false;
        await back();
        document.removeEventListener('keydown', under);
        expect(TestBed.inject(MatDialog).openDialogs).toEqual([]);
        expect(heard).toBe(0);
    });

    it('closes a menu, and leaves a tooltip alone', async () => {
        await start();
        const { menu, tooltip } = page.componentInstance;
        tooltip().show(0);
        await wait(10);
        expect(tooltip()._isTooltipVisible()).toBe(true);
        expect(waiting()).toBe(0);
        tooltip().hide(0);

        menu().openMenu();
        page.detectChanges();
        await wait();
        expect(await back()).toBe('closes');
        expect(menu().menuOpen).toBe(false);
        expect(await back()).toBe('leaves the page');
    });

    it('closes the Catégories page', async () => {
        await start();
        const drawer = TestBed.inject(WorkspaceShellContextDrawerService);
        drawer.open();
        TestBed.tick();
        await wait();
        expect(await back()).toBe('closes');
        expect(drawer.isOpen()).toBe(false);
        TestBed.tick();
        await wait();
        expect(await back()).toBe('leaves the page');
    });

    // 4.63: the ring opens the loading screen over any page; back left that
    // page under it, the screen still up.
    it('closes the loading screen after a sheet over it, never the page under it', async () => {
        await start();
        const cover = TestBed.inject(WorkspaceModalCoverService);
        const settle = async () => {
            TestBed.tick();
            await wait();
        };
        // The backdrop first: its screen's chunk is on its way.
        const backdrop = cover.hold();
        await settle();
        expect(await back()).toBe('closes');
        expect(cover.held()).toBe(true);
        expect(waiting()).toBe(1);

        const closed = jest.fn(() => {
            screen();
            backdrop();
        });
        const screen = cover.hold(closed);
        const sheet = await openSheet();
        expect(await back()).toBe('closes');
        expect(TestBed.inject(MatDialog).openDialogs).not.toContain(sheet);
        expect(closed).not.toHaveBeenCalled();

        expect(await back()).toBe('closes');
        expect(closed).toHaveBeenCalledTimes(1);
        await settle();
        expect(await back()).toBe('leaves the page');
    });

    it('in the phone app, is asked of the app alone, until nothing is open', async () => {
        const tell = jest.fn();
        scope.AuroraPhone = { tell };
        /** The app's own back (`phone.js`); true: the page took it. */
        const appBack = async () => {
            const free = window.dispatchEvent(
                new CustomEvent('aurora:app', {
                    cancelable: true,
                    detail: { order: 'takeBack', args: [] },
                })
            );
            await wait(LEAVES);
            return !free;
        };
        await start();
        expect(tell).not.toHaveBeenCalled();

        const under = await openSheet();
        await openSheet();
        expect(waiting()).toBe(0);
        expect(tell.mock.calls).toEqual([['takesBack', true]]);

        // One closes, one stays: Android is not told « nothing » in between.
        expect(await appBack()).toBe(true);
        expect(TestBed.inject(MatDialog).openDialogs).toEqual([under]);
        expect(tell).toHaveBeenCalledTimes(1);

        expect(await appBack()).toBe(true);
        expect(TestBed.inject(MatDialog).openDialogs).toEqual([]);
        expect(tell.mock.calls.slice(1)).toEqual([['takesBack', false]]);
        expect(await appBack()).toBe(false);
    });

    it('does as before in a browser without CloseWatcher', async () => {
        delete scope.CloseWatcher;
        await start();
        await openSheet();
        expect(waiting()).toBe(0);
    });
});
