import { Component, CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
    ChannelScrollFocusDirective,
    focusLiveChannels,
} from './channel-scroll-focus.directive';

@Component({
    imports: [ChannelScrollFocusDirective],
    template: `
        <div id="portal-categories">
            <button aria-current="true" (keydown)="enter($event)">News</button>
            <button (keydown)="enter($event)">Sport</button>
        </div>
        <div appChannelScrollFocus id="live-channels" aria-label="Channels">
            <div class="channel-list-item">
                <button class="channel-content">Channel</button>
                <button class="favorite-button">Favorite</button>
            </div>
            <input />
        </div>
    `,
})
class Host {
    readonly enter = focusLiveChannels;
}

@Component({
    imports: [ChannelScrollFocusDirective],
    schemas: [CUSTOM_ELEMENTS_SCHEMA],
    template: `
        <cdk-virtual-scroll-viewport appChannelScrollFocus>
            <div class="channel-list-item">
                <button class="channel-content">Channel 1</button>
                <button class="favorite-button">Favorite</button>
            </div>
            <div class="channel-list-item">
                <button class="channel-content">Channel 2</button>
            </div>
        </cdk-virtual-scroll-viewport>
    `,
})
class VirtualHost {}

describe('Channel scroll focus', () => {
    let fixture: ComponentFixture<Host>;
    let pane: HTMLElement;
    let category: HTMLButtonElement;
    let action: HTMLButtonElement;
    const key = (element: HTMLElement, key: string, modifiers = {}) => {
        const event = new KeyboardEvent('keydown', {
            key,
            bubbles: true,
            cancelable: true,
            ...modifiers,
        });
        element.dispatchEvent(event);
        return event;
    };
    const matches = Element.prototype.matches;
    /** Chromium's: any focus shows as the keyboard's once a key came last. */
    const lastInput = (input: 'key' | 'press') =>
        jest.spyOn(Element.prototype, 'matches').mockImplementation(function (
            this: Element,
            selector: string
        ) {
            return selector === ':focus-visible'
                ? input === 'key' && this === document.activeElement
                : matches.call(this, selector);
        });
    const ringed = (list: HTMLElement, shown: ComponentFixture<unknown>) => {
        shown.detectChanges();
        return !list.classList.contains('channel-scroll-focus--pointer');
    };

    afterEach(() => jest.restoreAllMocks());

    beforeEach(() => {
        fixture = TestBed.createComponent(Host);
        fixture.detectChanges();
        pane = fixture.nativeElement.querySelector('#live-channels');
        category = fixture.nativeElement.querySelector(
            '#portal-categories button'
        );
        action = pane.querySelector('.channel-content')!;
        pane.checkVisibility = () => true;
        category.checkVisibility = () => true;
    });

    it('falls back to the captured main landmark after its pane is destroyed', async () => {
        const main = document.createElement('main');
        main.tabIndex = -1;
        document.body.append(main);
        main.append(fixture.nativeElement);
        pane.querySelector<HTMLElement>('.favorite-button')!.focus();
        fixture.destroy();
        pane.remove();
        await Promise.resolve();
        expect(document.activeElement).toBe(main);
        main.remove();
    });

    it('moves focus to the next row, then the pane when the last row disappears', async () => {
        const first = pane.querySelector('.channel-list-item')!;
        const second = first.cloneNode(true) as HTMLElement;
        pane.append(second);
        pane.querySelector<HTMLElement>('.favorite-button')!.focus();
        first.remove();
        await new Promise((resolve) => setTimeout(resolve));
        expect(document.activeElement).toBe(
            second.querySelector('.channel-content')
        );
        second.remove();
        await new Promise((resolve) => setTimeout(resolve));
        expect(document.activeElement).toBe(pane);
    });

    // Scrolled away by the wheel, a row whose star has the focus is dropped
    // (Xtream), or handed at once to another channel, elements and all (M3U,
    // where the focus was lost: the arrows went to the player). Never to a
    // neighbour: Space or Enter would play it.
    it.each(['dropped', 'handed to another channel'])(
        'gives the focus of a scrolled row, %s, to the virtual list itself',
        async (fate) => {
            const list = TestBed.createComponent(VirtualHost);
            list.detectChanges();
            const owner: HTMLElement = list.nativeElement.firstElementChild;
            const row = owner.querySelector('.channel-list-item')!;
            lastInput('press');
            row.querySelector<HTMLElement>('.favorite-button')!.focus();
            lastInput('key');
            row.remove();
            if (fate !== 'dropped') owner.append(row);
            await new Promise((resolve) => setTimeout(resolve));
            expect(document.activeElement).toBe(owner);
            // Pressed, not reached by a key: the list it leaves is not ringed.
            expect(ringed(owner, list)).toBe(false);
        }
    );

    it('follows the focused row when it moves', async () => {
        const row = pane.querySelector('.channel-list-item')!;
        const favorite = row.querySelector<HTMLElement>('.favorite-button')!;
        pane.prepend(row.cloneNode(true));
        favorite.focus();
        row.remove();
        pane.append(row);
        await new Promise((resolve) => setTimeout(resolve));
        expect(document.activeElement).toBe(favorite);
    });

    it('does not take back a focus given up by a press elsewhere', async () => {
        const favorite = pane.querySelector<HTMLElement>('.favorite-button')!;
        favorite.focus();
        document.body.dispatchEvent(new Event('pointerdown'));
        favorite.blur();
        pane.querySelector('.channel-list-item')!.remove();
        await new Promise((resolve) => setTimeout(resolve));
        expect(document.activeElement).toBe(document.body);
    });

    it('does not steal input focus after an asynchronous row removal', async () => {
        const row = pane.querySelector('.channel-list-item')!;
        pane.querySelector<HTMLElement>('.favorite-button')!.focus();
        const input = pane.querySelector('input')!;
        input.focus();
        row.remove();
        await Promise.resolve();
        expect(document.activeElement).toBe(input);
    });

    it('transfers focus both ways without clicks or scroll resets', () => {
        const click = jest.fn();
        pane.addEventListener('click', click);
        pane.scrollTop = 400;
        lastInput('key');
        category.focus();
        expect(key(category, 'ArrowRight').defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(pane);
        expect(ringed(pane, fixture)).toBe(true);
        expect(pane.scrollTop).toBe(400);
        expect(key(pane, 'ArrowLeft').defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(category);
        expect(click).not.toHaveBeenCalled();
    });

    it('does not transfer from unselected categories, modified keys or into hidden/inert panes', () => {
        const other = category.nextElementSibling as HTMLElement;
        other.focus();
        key(other, 'ArrowRight');
        expect(document.activeElement).toBe(other);
        category.focus();
        key(category, 'ArrowRight', { ctrlKey: true });
        expect(document.activeElement).toBe(category);
        pane.checkVisibility = () => false;
        key(category, 'ArrowRight');
        expect(document.activeElement).toBe(category);
        pane.checkVisibility = () => true;
        pane.classList.add('sidebar-collapsed');
        key(category, 'ArrowRight');
        expect(document.activeElement).toBe(category);
        pane.classList.remove('sidebar-collapsed');
        pane.setAttribute('inert', '');
        key(category, 'ArrowRight');
        expect(document.activeElement).toBe(category);
    });

    // The ring: DEFAUT-LISTE-CADRE-MAUVE-APRES-RETOUR-F8.
    it('keeps pointer selection in the scroll owner, ringed by its own keys only, but preserves keyboard activation and row actions', () => {
        const press = () =>
            action.dispatchEvent(
                new MouseEvent('click', { bubbles: true, detail: 1 })
            );
        lastInput('press');
        action.focus();
        press();
        expect(document.activeElement).toBe(pane);
        lastInput('key');
        key(pane, 'Backspace');
        expect(ringed(pane, fixture)).toBe(false);
        // The window left, then back: the list hears its focus again.
        pane.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        pane.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
        expect(ringed(pane, fixture)).toBe(false);
        key(pane, 'ArrowDown');
        expect(ringed(pane, fixture)).toBe(true);
        press();
        expect(ringed(pane, fixture)).toBe(false);
        action.focus();
        action.click();
        expect(document.activeElement).toBe(action);
        const favorite =
            pane.querySelector<HTMLButtonElement>('.favorite-button')!;
        favorite.focus();
        favorite.dispatchEvent(
            new MouseEvent('click', { bubbles: true, detail: 1 })
        );
        expect(document.activeElement).toBe(favorite);
    });

    it.each(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'])(
        'retains native %s scrolling when a virtual row is recycled',
        (name) => {
            const globalKey = jest.fn();
            document.addEventListener('keydown', globalKey);
            try {
                action.focus();
                const event = key(action, name);
                expect(event.defaultPrevented).toBe(false);
                expect(document.activeElement).toBe(pane);
                action.remove();
                expect(document.activeElement).toBe(pane);
                expect(globalKey).not.toHaveBeenCalled();
            } finally {
                document.removeEventListener('keydown', globalKey);
            }
        }
    );

    it('leaves Tab, Shift+Tab, Enter, Space on buttons and input keys alone', () => {
        for (const name of ['Tab', 'Enter', ' ']) {
            action.focus();
            expect(key(action, name).defaultPrevented).toBe(false);
            expect(document.activeElement).toBe(action);
        }
        expect(key(action, 'Tab', { shiftKey: true }).defaultPrevented).toBe(
            false
        );
        const input = pane.querySelector('input')!;
        input.focus();
        key(input, 'ArrowLeft');
        key(input, 'ArrowDown');
        expect(document.activeElement).toBe(input);
    });

    // C63 A: a category shows tiles until a channel plays; the list wins
    // whenever it is there.
    it('enters the first tile on screen when the category has no list yet', () => {
        const grid = document.createElement('div');
        grid.id = 'live-channel-tiles';
        const tiles = [0, 1, 2].map((index) => {
            const tile = document.createElement('div');
            tile.setAttribute('role', 'button');
            tile.tabIndex = 0;
            tile.getBoundingClientRect = () =>
                ({ top: index * 100, bottom: index * 100 + 90 }) as DOMRect;
            grid.append(tile);
            return tile;
        });
        grid.getBoundingClientRect = () => ({ top: 120 }) as DOMRect;
        grid.checkVisibility = () => true;
        fixture.nativeElement.append(grid);
        try {
            category.focus();
            key(category, 'ArrowRight');
            expect(document.activeElement).toBe(pane);

            pane.checkVisibility = () => false;
            category.focus();
            const event = key(category, 'ArrowRight');
            expect(event.defaultPrevented).toBe(true);
            // The first tile ends above the grid's top edge: off screen.
            expect(document.activeElement).toBe(tiles[1]);

            grid.checkVisibility = () => false;
            category.focus();
            expect(key(category, 'ArrowRight').defaultPrevented).toBe(false);
            expect(document.activeElement).toBe(category);
        } finally {
            grid.remove();
        }
    });

    // DEFAUT-LISTE-CHAINES-PERDUE-AU-RETOUR (24 Dec 2026): the page the
    // mini-player keeps aside is taken out of the document, then put back:
    // the same elements, their scroll lost, told to a `ResizeObserver` alone.
    it('is back where it was left when its page comes back, or where it is asked to be meanwhile', () => {
        let report: (() => void)[] = [];
        Reflect.set(
            globalThis,
            'ResizeObserver',
            class {
                constructor(private readonly callback: () => void) {}
                observe = () => report.push(this.callback);
                disconnect = () =>
                    (report = report.filter((each) => each !== this.callback));
            }
        );
        const list = TestBed.createComponent(Host);
        const page: HTMLElement = list.nativeElement;
        const place = page.parentElement;
        const owner = page.querySelector('#live-channels') as HTMLElement;
        const move = (away: boolean) => {
            if (away) page.remove();
            else place?.append(page);
            owner.scrollTop = 0;
        };
        const tell = () => report.forEach((callback) => callback());
        const { detour } = list.debugElement
            .query(By.directive(ChannelScrollFocusDirective))
            .injector.get(ChannelScrollFocusDirective);
        try {
            TestBed.tick();
            list.detectChanges();
            owner.scrollTop = 680;
            owner.dispatchEvent(new Event('scroll'));
            // A resize inside the page is no return.
            owner.scrollTop = 700;
            tell();
            expect(owner.scrollTop).toBe(700);
            expect(detour.asideTop()).toBeNull();
            owner.scrollTop = 680;

            move(true);
            expect(detour.asideTop()).toBe(680);
            owner.dispatchEvent(new Event('scroll'));
            tell();
            move(false);
            expect(detour.asideTop()).toBe(680);
            tell();
            expect(owner.scrollTop).toBe(680);
            expect(detour.asideTop()).toBeNull();

            move(true);
            tell();
            detour.comeBackAt(1360);
            move(false);
            tell();
            expect(owner.scrollTop).toBe(1360);

            list.destroy();
            expect(report).toHaveLength(0);
        } finally {
            Reflect.deleteProperty(globalThis, 'ResizeObserver');
        }
    });

    it('does not refocus when rows update asynchronously', () => {
        category.focus();
        pane.append(document.createElement('button'));
        fixture.detectChanges();
        expect(document.activeElement).toBe(category);
    });
});
