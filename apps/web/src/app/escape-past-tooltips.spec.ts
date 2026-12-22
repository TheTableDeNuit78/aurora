import { OverlayKeyboardDispatcher } from '@angular/cdk/overlay';
import { Component, viewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltip, MatTooltipModule } from '@angular/material/tooltip';
import { EscapePastTooltipsDispatcher } from './escape-past-tooltips';

@Component({
    imports: [MatTooltipModule],
    template: `<button type="button" matTooltip="Play">play</button>`,
})
class EpisodesDialogComponent {
    readonly tooltip = viewChild.required(MatTooltip);
}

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

const shownTooltips = () =>
    document.querySelectorAll('.mat-mdc-tooltip-panel .mat-mdc-tooltip').length;

/** Shows it as a pointer would, and waits for it to be there. */
async function show(tooltip: MatTooltip): Promise<void> {
    tooltip.show(0);
    await wait(10);
    expect(tooltip._isTooltipVisible()).toBe(true);
    expect(shownTooltips()).toBe(1);
}

function pressEscape(): KeyboardEvent {
    const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        keyCode: 27,
        bubbles: true,
        cancelable: true,
    });
    document.body.dispatchEvent(event);
    return event;
}

describe('EscapePastTooltipsDispatcher', () => {
    let page: ComponentFixture<PageComponent>;
    let pageKeys: jest.Mock;

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: OverlayKeyboardDispatcher,
                    useClass: EscapePastTooltipsDispatcher,
                },
            ],
        });
        page = TestBed.createComponent(PageComponent);
        page.detectChanges();
        pageKeys = jest.fn();
        document.addEventListener('keydown', pageKeys);
    });

    afterEach(() => {
        document.removeEventListener('keydown', pageKeys);
        TestBed.inject(MatDialog).closeAll();
    });

    const openDialog = (
        disableClose = false
    ): MatDialogRef<EpisodesDialogComponent> => {
        const ref = TestBed.inject(MatDialog).open(EpisodesDialogComponent, {
            disableClose,
        });
        ref.componentRef?.changeDetectorRef.detectChanges();
        return ref;
    };

    it('closes a dialog with the first Escape, one of its tooltips shown', async () => {
        const ref = openDialog();
        const closed = jest.fn();
        ref.afterClosed().subscribe(closed);
        await show(ref.componentInstance.tooltip());

        pressEscape();
        await wait(300);

        expect(closed).toHaveBeenCalledTimes(1);
        expect(shownTooltips()).toBe(0);
    });

    it('closes a menu with the first Escape, a tooltip of the page shown over it', async () => {
        page.componentInstance.menu().openMenu();
        page.detectChanges();
        await show(page.componentInstance.tooltip());

        pressEscape();

        // Its button, focused again, may show its tooltip anew (Material).
        expect(page.componentInstance.menu().menuOpen).toBe(false);
    });

    it('still hides the tooltip of a dialog that Escape must not close', async () => {
        const ref = openDialog(true);
        await show(ref.componentInstance.tooltip());

        pressEscape();
        await wait(300);

        expect(shownTooltips()).toBe(0);
        expect(TestBed.inject(MatDialog).openDialogs).toEqual([ref]);
    });

    it('leaves a tooltip alone on the page its Escape, as Material does', async () => {
        const tooltip = page.componentInstance.tooltip();
        await show(tooltip);

        const event = pressEscape();
        await wait(10);

        expect(event.defaultPrevented).toBe(true);
        // The page never hears it: what must close there anyway (the player's
        // panels, the guide) asks for it with `onEscapeUnderTooltip`.
        expect(pageKeys).not.toHaveBeenCalled();
        expect(tooltip._isTooltipVisible()).toBe(false);
    });

    it('is the dispatcher of the app', async () => {
        const { appConfig } = await import('./app.config');

        expect(appConfig.providers).toContainEqual({
            provide: OverlayKeyboardDispatcher,
            useClass: EscapePastTooltipsDispatcher,
        });
    });
});
