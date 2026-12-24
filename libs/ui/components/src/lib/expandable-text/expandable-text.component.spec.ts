import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { ExpandableTextComponent } from './expandable-text.component';

describe('ExpandableTextComponent', () => {
    let fixture: ComponentFixture<ExpandableTextComponent>;
    const originalResizeObserver = globalThis.ResizeObserver;

    afterEach(() => {
        Object.defineProperty(globalThis, 'ResizeObserver', {
            configurable: true,
            writable: true,
            value: originalResizeObserver,
        });
        jest.restoreAllMocks();
    });

    beforeEach(async () => {
        Object.defineProperty(globalThis, 'ResizeObserver', {
            configurable: true,
            writable: true,
            value: undefined,
        });

        await TestBed.configureTestingModule({
            imports: [ExpandableTextComponent, TranslateModule.forRoot()],
        }).compileComponents();

        fixture = TestBed.createComponent(ExpandableTextComponent);
        fixture.componentRef.setInput('text', 'Some long description');
    });

    it('renders the text without a toggle when it does not overflow', () => {
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(host.textContent).toContain('Some long description');
        // JSDOM reports zero heights, so no overflow is detected
        expect(host.querySelector('.expandable-text__toggle')).toBeNull();
    });

    // 5-FICHES-LIRE-LA-SUITE-1RE-IMAGE-F4: one render each time, and no
    // observer to put it right afterwards.
    it('shows the toggle in the very render that draws a long text, drops it with a short one, and expands on click', () => {
        // Simulate clamped overflow (JSDOM reports zero heights by default):
        // only the text already drawn has a height.
        jest.spyOn(
            Element.prototype,
            'scrollHeight',
            'get'
        ).mockImplementation(function (this: Element) {
            return this.textContent?.includes('long') ? 120 : 48;
        });
        jest.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(
            48
        );
        const host = fixture.nativeElement as HTMLElement;
        const toggle = () =>
            host.querySelector<HTMLButtonElement>('.expandable-text__toggle');

        fixture.detectChanges();
        expect(toggle()?.textContent).toContain('SHOW_MORE');

        fixture.componentRef.setInput('text', 'Short');
        fixture.detectChanges();
        expect(toggle()).toBeNull();

        fixture.componentRef.setInput('text', 'Some even longer description');
        fixture.detectChanges();
        expect(toggle()?.textContent).toContain('SHOW_MORE');

        toggle()?.click();
        fixture.detectChanges();

        expect(fixture.componentInstance.isExpanded()).toBe(true);
        expect(host.textContent).toContain('SHOW_LESS');
    });
});
