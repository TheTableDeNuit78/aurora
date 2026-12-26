import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ChangeDetectorRef, Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ColumnDrag } from './column-drag';
import { ResizableDirective } from './resizable.directive';

@Component({
    imports: [ResizableDirective],
    template: `
        <aside
            appResizable
            [minWidth]="minWidth"
            [maxWidth]="maxWidth"
            [defaultWidth]="defaultWidth"
            [storageKey]="storageKey"
            [handlePosition]="handlePosition"
            [resetOnDoubleClick]="resetOnDoubleClick"
            [handleTitle]="handleTitle"
        ></aside>
    `,
})
class Host {
    minWidth = 200;
    maxWidth = 600;
    defaultWidth = 300;
    storageKey = 'sidebar-width';
    handlePosition: 'right' | 'left' = 'right';
    resetOnDoubleClick = false;
    handleTitle = '';
}

/** A content-box element's border box: its width plus padding and border. */
function borderBoxWidth(el: HTMLElement): number {
    const style = getComputedStyle(el);
    return [
        style.width,
        style.paddingLeft,
        style.paddingRight,
        style.borderLeftWidth,
        style.borderRightWidth,
    ].reduce((sum, value) => sum + (parseFloat(value) || 0), 0);
}

describe('ResizableDirective', () => {
    const fixtures: ComponentFixture<Host>[] = [];

    function render(host: Partial<Host> = {}): HTMLElement {
        const fixture = TestBed.createComponent(Host);
        Object.assign(fixture.componentInstance, host);
        fixture.detectChanges();
        fixtures.push(fixture);

        const aside: HTMLElement = fixture.nativeElement.querySelector('aside');
        // jsdom has no layout. Give offsetWidth the border box a browser
        // reports, so a drag that starts from it is caught widening.
        Object.defineProperty(aside, 'offsetWidth', {
            configurable: true,
            get: () => borderBoxWidth(aside),
        });
        return aside;
    }

    function drag(aside: HTMLElement, fromX: number, toX: number): void {
        const handle = aside.querySelector('.resize-handle') as HTMLElement;
        handle.dispatchEvent(
            new MouseEvent('mousedown', { clientX: fromX, bubbles: true })
        );
        if (toX !== fromX) {
            document.dispatchEvent(
                new MouseEvent('mousemove', { clientX: toX, bubbles: true })
            );
        }
        document.dispatchEvent(
            new MouseEvent('mouseup', { clientX: toX, bubbles: true })
        );
    }

    beforeEach(() => {
        localStorage.clear();
    });

    afterEach(() => {
        fixtures.splice(0).forEach((fixture) => fixture.destroy());
        localStorage.clear();
        jest.restoreAllMocks();
    });

    it('clamps a shared width for rendering without writing it back', () => {
        localStorage.setItem('sidebar-width', '520');

        const settings = render({ minWidth: 200, maxWidth: 400 });

        expect(settings.style.width).toBe('400px');
        expect(localStorage.getItem('sidebar-width')).toBe('520');

        const categories = render({ minWidth: 240, maxWidth: 560 });

        expect(categories.style.width).toBe('520px');
        expect(localStorage.getItem('sidebar-width')).toBe('520');
    });

    it('does not raise a shared width a wider minimum clamps up', () => {
        localStorage.setItem('sidebar-width', '210');

        const favorites = render({ minWidth: 250, maxWidth: 600 });

        expect(favorites.style.width).toBe('250px');
        expect(localStorage.getItem('sidebar-width')).toBe('210');
    });

    it('reads an alias key from the shared width without writing it', () => {
        localStorage.setItem('sidebar-width', '520');

        const panel = render({
            maxWidth: 400,
            storageKey: 'workspace-settings-panel-width',
        });

        expect(panel.style.width).toBe('400px');
        expect(localStorage.getItem('sidebar-width')).toBe('520');
        expect(
            localStorage.getItem('workspace-settings-panel-width')
        ).toBeNull();
    });

    it('migrates the raw legacy width, not the clamped one', () => {
        localStorage.setItem('downloads-sidebar-width', '520');

        const downloads = render({
            maxWidth: 400,
            storageKey: 'downloads-sidebar-width',
        });

        expect(downloads.style.width).toBe('400px');
        expect(localStorage.getItem('sidebar-width')).toBe('520');
        expect(localStorage.getItem('downloads-sidebar-width')).toBeNull();
    });

    it('persists the width a user drags to', () => {
        localStorage.setItem('sidebar-width', '300');
        const aside = render({ maxWidth: 560 });

        expect(aside.style.getPropertyValue('--resizable-width')).toBe('300px');
        const { active } = TestBed.inject(ColumnDrag);
        const laidOut: [string, boolean][] = [];
        const real = window.getComputedStyle.bind(window);
        jest.spyOn(window, 'getComputedStyle').mockImplementation(
            (el, pseudo) => {
                if (el === aside) laidOut.push([aside.style.width, active()]);
                return real(el, pseudo);
            }
        );
        drag(aside, 100, 180);

        // Let go as it moves: the last width is laid out while still held.
        // Once let go, the column would slide to it.
        expect(laidOut).toEqual([
            ['300px', true],
            ['380px', true],
        ]);
        expect(aside.style.width).toBe('380px');
        // What the element holds lays itself out by it while it slides.
        expect(aside.style.getPropertyValue('--resizable-width')).toBe('380px');
        expect(localStorage.getItem('sidebar-width')).toBe('380');
    });

    // Inherited, the width restyled every row of the list at each step of a
    // drag, which cost nearly twice as much. The cursor said by every element
    // restyled the whole page when a column was taken, and when it was let go.
    it('hands its width to the blocks that ask for it alone, its cursor to one box', () => {
        const styles = readFileSync(
            resolve(
                process.cwd(),
                'libs/ui/components/src/lib/resizable/resizable.scss'
            ),
            'utf8'
        );

        expect(
            styles.match(/@property --resizable-width \{([^}]*)\}/)?.[1]
        ).toContain('inherits: false;');
        const rules = styles.replace(/\/\/.*/g, '');
        expect(rules.match(/.*resizing-active.*/g)).toEqual([
            'body.resizing-active::after {',
        ]);
        // Over the slide each column names for its fold: it follows the mouse.
        expect(rules.match(/&\.is-resizing \{([^}]*)\}/)?.[1].trim()).toBe(
            'transition: none !important;'
        );
    });

    it('tells the page it is dragged, and covers it once it is no click', () => {
        const aside = render();
        const { active } = TestBed.inject(ColumnDrag);
        const covered = () =>
            document.body.classList.contains('resizing-active');
        const mouse = (type: string, clientX: number) =>
            (type === 'mousedown'
                ? (aside.querySelector('.resize-handle') as HTMLElement)
                : document
            ).dispatchEvent(new MouseEvent(type, { clientX, bubbles: true }));

        // A hand that slips a little: its click stays on the handle.
        mouse('mousedown', 100);
        expect([active(), covered()]).toEqual([true, false]);
        mouse('mousemove', 97);
        expect([active(), covered()]).toEqual([true, false]);
        mouse('mousemove', 104);
        expect([active(), covered()]).toEqual([true, true]);
        mouse('mousemove', 101);
        expect([active(), covered()]).toEqual([true, true]);
        mouse('mouseup', 101);
        expect([active(), covered()]).toEqual([false, false]);

        // Its page left meanwhile: nothing stays over the next one.
        mouse('mousedown', 100);
        mouse('mousemove', 150);
        expect([active(), covered()]).toEqual([true, true]);
        fixtures.splice(0).forEach((fixture) => fixture.destroy());
        expect([active(), covered()]).toEqual([false, false]);
    });

    it('persists a left-handle drag on a key of its own', () => {
        localStorage.setItem('live-channels-sidebar-width', '400');
        const aside = render({
            storageKey: 'live-channels-sidebar-width',
            handlePosition: 'left',
        });

        drag(aside, 400, 350);

        expect(aside.style.width).toBe('450px');
        expect(localStorage.getItem('live-channels-sidebar-width')).toBe('450');
        expect(localStorage.getItem('sidebar-width')).toBeNull();
    });

    it('drags a padded host from its CSS width, not its border box', () => {
        localStorage.setItem('sidebar-width', '300');
        const panel = render({ maxWidth: 560 });
        panel.style.padding = '0 10px 0 12px';
        panel.style.borderRight = '1px solid';
        expect(panel.offsetWidth).toBe(323);

        drag(panel, 100, 140);

        expect(panel.style.width).toBe('340px');
        expect(localStorage.getItem('sidebar-width')).toBe('340');
    });

    it('drags from the width it set when the CSS width is not a length', () => {
        localStorage.setItem('sidebar-width', '300');
        const aside = render();
        jest.spyOn(window, 'getComputedStyle').mockReturnValue({
            width: 'auto',
        } as CSSStyleDeclaration);

        drag(aside, 100, 140);

        expect(aside.style.width).toBe('340px');
        expect(localStorage.getItem('sidebar-width')).toBe('340');
    });

    it('does not persist the clamped width when the handle is only clicked', () => {
        localStorage.setItem('sidebar-width', '520');
        const settings = render({ maxWidth: 400 });

        drag(settings, 100, 100);

        expect(settings.style.width).toBe('400px');
        expect(localStorage.getItem('sidebar-width')).toBe('520');
    });

    it('falls back to the default without writing an unparseable width', () => {
        localStorage.setItem('sidebar-width', 'wide');

        const aside = render({ defaultWidth: 290 });

        expect(aside.style.width).toBe('290px');
        expect(localStorage.getItem('sidebar-width')).toBe('wide');
    });

    it('keeps an unparseable legacy width instead of migrating it', () => {
        localStorage.setItem('downloads-sidebar-width', 'wide');

        const aside = render({
            defaultWidth: 290,
            storageKey: 'downloads-sidebar-width',
        });

        expect(aside.style.width).toBe('290px');
        expect(localStorage.getItem('sidebar-width')).toBeNull();
        expect(localStorage.getItem('downloads-sidebar-width')).toBe('wide');
    });

    it('renders the default without writing when nothing is stored', () => {
        const aside = render({ defaultWidth: 290 });

        expect(aside.style.width).toBe('290px');
        expect(localStorage.getItem('sidebar-width')).toBeNull();
    });

    // V (18 Nov 2026): reading the host's computed style while its view is
    // being created made the browser style the whole page there, mid-render,
    // then again before painting — 4.5 to 5.9 ms at each tab that makes a
    // column. Read once the view is rendered, the styles are computed once.
    // V (18 Nov 2026): the Films column changes mode in place — its key and
    // limits change, and its width is read again, as when it was made,
    // instead of the whole column (and its category list) being rebuilt.
    it('reads its width again when its key or limits change in place', () => {
        localStorage.setItem('sidebar-width', '350');
        localStorage.setItem('catalog-categories-width', '700');
        const aside = render({ storageKey: 'sidebar-width' });
        const fixture = fixtures[fixtures.length - 1];
        const handle = aside.querySelector('.resize-handle');
        const change = (host: Partial<Host>) => {
            Object.assign(fixture.componentInstance, host);
            // The host's own view (OnPush by default), not the fixture's root.
            fixture.debugElement.injector.get(ChangeDetectorRef).markForCheck();
            fixture.detectChanges();
        };
        expect(aside.style.width).toBe('350px');

        change({
            storageKey: 'catalog-categories-width',
            minWidth: 180,
            maxWidth: 640,
            defaultWidth: 260,
        });

        // Its own width, clamped to its own limits, never written back; at
        // once, as a new column would (no width or padding transition).
        expect(aside.style.width).toBe('640px');
        expect(aside.style.transition).toBe('none');
        expect(aside.querySelector('.resize-handle')).toBe(handle);
        expect(localStorage.getItem('catalog-categories-width')).toBe('700');

        change({
            storageKey: 'sidebar-width',
            minWidth: 240,
            maxWidth: 560,
            defaultWidth: 300,
        });

        expect(aside.style.width).toBe('350px');
        expect(localStorage.getItem('sidebar-width')).toBe('350');
    });

    /** The two clicks of a double-click, then the double-click itself. */
    function doubleClick(aside: HTMLElement): void {
        drag(aside, 100, 100);
        drag(aside, 100, 100);
        aside
            .querySelector('.resize-handle')
            ?.dispatchEvent(
                new MouseEvent('dblclick', { clientX: 100, bubbles: true })
            );
    }

    // C110 1 (Hugo, 24 Nov 2026 at 13:47): the categories column's handle
    // takes it back to its first width on a double-click, as the old
    // Aurora's did (CatalogBrowser.tsx:1446-1455: 260 px, and kept).
    it('takes its default width back on a double-click, and keeps it', () => {
        localStorage.setItem('sidebar-width', '520');
        const aside = render({ maxWidth: 560, resetOnDoubleClick: true });
        expect(aside.style.width).toBe('520px');

        doubleClick(aside);

        expect(aside.style.width).toBe('300px');
        expect(localStorage.getItem('sidebar-width')).toBe('300');
    });

    it('resets the Films column on its own key, to its own default', () => {
        localStorage.setItem('sidebar-width', '350');
        localStorage.setItem('catalog-categories-width', '600');
        const aside = render({
            storageKey: 'catalog-categories-width',
            minWidth: 180,
            maxWidth: 640,
            defaultWidth: 260,
            resetOnDoubleClick: true,
        });

        doubleClick(aside);

        expect(aside.style.width).toBe('260px');
        expect(localStorage.getItem('catalog-categories-width')).toBe('260');
        expect(localStorage.getItem('sidebar-width')).toBe('350');
    });

    it('does nothing on a double-click unless it is asked to', () => {
        localStorage.setItem('sidebar-width', '520');
        const aside = render({ maxWidth: 560 });

        doubleClick(aside);

        expect(aside.style.width).toBe('520px');
        expect(localStorage.getItem('sidebar-width')).toBe('520');
    });

    it('says what its handle does, in the words it is given', () => {
        const aside = render({ handleTitle: 'Drag · double-click' });
        const fixture = fixtures[fixtures.length - 1];
        const handle = aside.querySelector('.resize-handle') as HTMLElement;
        expect(handle.getAttribute('title')).toBe('Drag · double-click');

        // A language that arrives late (the translate pipe) is followed.
        fixture.componentInstance.handleTitle = 'Glisser · double-clic';
        fixture.debugElement.injector.get(ChangeDetectorRef).markForCheck();
        fixture.detectChanges();
        expect(handle.getAttribute('title')).toBe('Glisser · double-clic');

        const plain = render();
        expect(
            plain.querySelector('.resize-handle')?.hasAttribute('title')
        ).toBe(false);
    });

    /** Runs `body` with `css` in the page (jsdom computes no position alone). */
    function withStyle(css: string, body: () => void): void {
        const style = document.createElement('style');
        style.textContent = css;
        document.head.append(style);
        try {
            body();
        } finally {
            style.remove();
        }
    }

    it('reads its position once the view is rendered, not while it is made', () => {
        const reads: boolean[] = [];
        const real = window.getComputedStyle.bind(window);
        jest.spyOn(window, 'getComputedStyle').mockImplementation(
            (el, pseudo) => {
                if (el instanceof HTMLElement && el.matches('aside')) {
                    reads.push(!!el.querySelector('.resize-handle'));
                }
                return real(el, pseudo);
            }
        );

        withStyle('aside { position: static; }', () => {
            const aside = render();

            expect(reads).toEqual([true]);
            // A static host is made relative for its handle, as before.
            expect(aside.style.position).toBe('relative');
            expect(aside.classList).toContain('resizable-element');
        });
    });

    it('leaves a host its stylesheet already positions', () => {
        withStyle('aside { position: sticky; }', () => {
            const aside = render();

            expect(getComputedStyle(aside).position).toBe('sticky');
            expect(aside.style.position).toBe('');
        });
    });
});
