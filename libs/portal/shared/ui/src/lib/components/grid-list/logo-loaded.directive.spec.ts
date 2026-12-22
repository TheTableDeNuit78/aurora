import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LogoLoadedDirective } from './logo-loaded.directive';

@Component({
    imports: [LogoLoadedDirective],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `@if (shown()) {
        <img appLogoLoaded src="logo.png" alt="" />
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
