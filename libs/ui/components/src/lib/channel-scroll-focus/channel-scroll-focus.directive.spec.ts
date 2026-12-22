import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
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
        category.focus();
        expect(key(category, 'ArrowRight').defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(pane);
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

    it('keeps pointer selection in the scroll owner but preserves keyboard activation and row actions', () => {
        action.focus();
        action.dispatchEvent(
            new MouseEvent('click', { bubbles: true, detail: 1 })
        );
        expect(document.activeElement).toBe(pane);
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

    it('does not refocus when rows update asynchronously', () => {
        category.focus();
        pane.append(document.createElement('button'));
        fixture.detectChanges();
        expect(document.activeElement).toBe(category);
    });
});
