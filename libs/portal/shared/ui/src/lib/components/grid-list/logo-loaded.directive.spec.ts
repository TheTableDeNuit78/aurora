import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LogoLoadedDirective } from './logo-loaded.directive';

@Component({
    imports: [LogoLoadedDirective],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `@if (shown()) {
        <img appLogoLoaded [src]="'logo.png'" alt="" />
    }`,
})
class HostComponent {
    readonly shown = signal(true);
}

describe('LogoLoadedDirective', () => {
    it('marks the logo loaded once it has painted, and only then', () => {
        const fixture = TestBed.createComponent(HostComponent);
        fixture.detectChanges();
        const image = (fixture.nativeElement as HTMLElement).querySelector(
            'img'
        ) as HTMLImageElement;
        expect(image.classList.contains('is-loaded')).toBe(false);

        image.dispatchEvent(new Event('error'));
        expect(image.classList.contains('is-loaded')).toBe(false);

        image.dispatchEvent(new Event('load'));
        expect(image.classList.contains('is-loaded')).toBe(true);
    });

    // 5-SERIES-F3: back on Films, the first frame had no poster at all, though
    // the page still held them. Read once the address is bound, never before.
    it.each([
        { picture: 'still held', done: true, width: 342, marked: true },
        { picture: 'still arriving', done: false, width: 342, marked: false },
        { picture: 'broken', done: true, width: 0, marked: false },
    ])('at once, a picture $picture: $marked', ({ done, width, marked }) => {
        const complete = jest
            .spyOn(HTMLImageElement.prototype, 'complete', 'get')
            .mockImplementation(function (this: HTMLImageElement) {
                return done && this.hasAttribute('src');
            });
        const natural = jest
            .spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get')
            .mockReturnValue(width);
        try {
            const fixture = TestBed.createComponent(HostComponent);
            fixture.detectChanges();
            const image = (fixture.nativeElement as HTMLElement).querySelector(
                'img'
            );
            expect(image?.classList.contains('is-loaded')).toBe(marked);
        } finally {
            complete.mockRestore();
            natural.mockRestore();
        }
    });

    it('lets go of the logo when the tile goes', () => {
        const fixture = TestBed.createComponent(HostComponent);
        fixture.detectChanges();
        const image = (fixture.nativeElement as HTMLElement).querySelector(
            'img'
        ) as HTMLImageElement;
        const removed = jest.spyOn(image, 'removeEventListener');

        fixture.componentInstance.shown.set(false);
        fixture.detectChanges();

        expect(removed).toHaveBeenCalledWith('load', expect.any(Function));
        image.dispatchEvent(new Event('load'));
        expect(image.classList.contains('is-loaded')).toBe(false);
    });
});
