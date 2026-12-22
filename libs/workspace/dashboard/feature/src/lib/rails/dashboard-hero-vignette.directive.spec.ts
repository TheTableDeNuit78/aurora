import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DashboardHeroVignetteDirective } from './dashboard-hero-vignette.directive';

const tmdb = (size: string, file = '/3zVHaUphvyc3O5dDEkzJe9Faf3P.jpg') =>
    `https://image.tmdb.org/t/p/${size}${file}`;

@Component({
    imports: [DashboardHeroVignetteDirective],
    template: `
        <img
            [libHeroVignette]="picture()"
            [libHeroVignetteWide]="wide()"
            alt=""
            (libHeroVignetteFailed)="failed()"
        />
    `,
})
class VignetteHostComponent {
    readonly picture = signal(tmdb('original'));
    readonly wide = signal(true);
    readonly failed = jest.fn();
}

// The showcase's thumbnails drew TMDB's 2880- to 3840-px originals at 116 px
// at most (`notes/fenetre-5-travail/s2-14/sonde-2.json`, 29 Nov 2026).
describe('DashboardHeroVignetteDirective', () => {
    function render(picture: string, wide: boolean) {
        const fixture = TestBed.createComponent(VignetteHostComponent);
        fixture.componentInstance.picture.set(picture);
        fixture.componentInstance.wide.set(wide);
        fixture.detectChanges();
        const img = (fixture.nativeElement as HTMLElement).querySelector(
            'img'
        ) as HTMLImageElement;
        return { fixture, img, failed: fixture.componentInstance.failed };
    }

    it("asks for a wide TMDB picture's small rendition", () => {
        const { img } = render(tmdb('original'), true);

        expect(img.getAttribute('src')).toBe(tmdb('w300'));
    });

    it('draws a picture that is not wide as it is, and reports it when it fails', () => {
        const { img, failed } = render(tmdb('w500'), false);

        expect(img.getAttribute('src')).toBe(tmdb('w500'));
        img.dispatchEvent(new Event('error'));
        expect(failed).toHaveBeenCalledTimes(1);
    });

    it('falls back on the picture when the small one fails, and reports a failure only when the picture fails too', () => {
        const { fixture, img, failed } = render(tmdb('original'), true);

        img.dispatchEvent(new Event('error'));
        expect(failed).not.toHaveBeenCalled();
        fixture.detectChanges();
        expect(img.getAttribute('src')).toBe(tmdb('original'));
        img.dispatchEvent(new Event('error'));
        expect(failed).toHaveBeenCalledTimes(1);
    });

    it("asks for a new picture's small rendition, the earlier failure forgotten", () => {
        const { fixture, img } = render(tmdb('original'), true);
        img.dispatchEvent(new Event('error'));
        fixture.detectChanges();

        fixture.componentInstance.picture.set(tmdb('original', '/autre.jpg'));
        fixture.detectChanges();
        expect(img.getAttribute('src')).toBe(tmdb('w300', '/autre.jpg'));
    });

    it('asks for the larger rendition on a screen denser than 300 / 116 ≈ 2.586×', () => {
        const before = window.devicePixelRatio;
        Object.defineProperty(window, 'devicePixelRatio', {
            configurable: true,
            value: 3,
        });
        try {
            const { img } = render(tmdb('original'), true);
            expect(img.getAttribute('src')).toBe(tmdb('w780'));
        } finally {
            Object.defineProperty(window, 'devicePixelRatio', {
                configurable: true,
                value: before,
            });
        }
    });

    // The app zooms live (`webFrame.setZoomLevel`, main.preload.ts), without
    // recreating the Accueil: the density read at creation went stale.
    it('follows the density while shown, until the thumbnail is gone', () => {
        const before = window.devicePixelRatio;
        const realMatchMedia = window.matchMedia;
        const setRatio = (value: number) =>
            Object.defineProperty(window, 'devicePixelRatio', {
                configurable: true,
                value,
            });
        // Only what the directive calls (jsdom has no matchMedia).
        const queries: { media: string; listeners: Set<() => void> }[] = [];
        window.matchMedia = ((media: string) => {
            const listeners = new Set<() => void>();
            queries.push({ media, listeners });
            return {
                media,
                matches: true,
                addEventListener: (_type: string, listener: () => void) =>
                    listeners.add(listener),
                removeEventListener: (_type: string, listener: () => void) =>
                    listeners.delete(listener),
            } as unknown as MediaQueryList;
        }) as typeof window.matchMedia;
        const change = (index: number) =>
            Array.from(queries[index].listeners).forEach((listener) =>
                listener()
            );
        try {
            setRatio(2);
            const { fixture, img } = render(tmdb('original'), true);
            expect(img.getAttribute('src')).toBe(tmdb('w300'));
            expect(queries.map((query) => query.media)).toEqual([
                '(resolution: 2dppx)',
            ]);

            setRatio(3);
            change(0);
            fixture.detectChanges();
            expect(img.getAttribute('src')).toBe(tmdb('w780'));
            expect(queries[0].listeners.size).toBe(0);
            expect(queries[1].media).toBe('(resolution: 3dppx)');

            setRatio(2);
            change(1);
            fixture.detectChanges();
            expect(img.getAttribute('src')).toBe(tmdb('w300'));
            expect(queries[2].listeners.size).toBe(1);

            fixture.destroy();
            expect(queries[2].listeners.size).toBe(0);
            expect(queries).toHaveLength(3);
        } finally {
            window.matchMedia = realMatchMedia;
            setRatio(before);
        }
    });

    it('reports a wide picture off TMDB at its first failure', () => {
        const { img, failed } = render('https://cdn.example/b.jpg', true);

        expect(img.getAttribute('src')).toBe('https://cdn.example/b.jpg');
        img.dispatchEvent(new Event('error'));
        expect(failed).toHaveBeenCalledTimes(1);
    });

    it('reports a wide picture already at the small size at its first failure', () => {
        const { img, failed } = render(tmdb('w300'), true);

        expect(img.getAttribute('src')).toBe(tmdb('w300'));
        img.dispatchEvent(new Event('error'));
        expect(failed).toHaveBeenCalledTimes(1);
    });

    it('keeps drawing the picture once its small rendition failed, turn after turn', () => {
        const { fixture, img, failed } = render(tmdb('original'), true);
        img.dispatchEvent(new Event('error'));
        fixture.detectChanges();

        // The same address again (only spaces around it): the binding re-gives it,
        // its trimmed value is equal, so the small rendition's failure is kept.
        fixture.componentInstance.picture.set(` ${tmdb('original')} `);
        fixture.componentInstance.wide.set(false);
        fixture.detectChanges();
        fixture.componentInstance.wide.set(true);
        fixture.detectChanges();

        expect(img.getAttribute('src')).toBe(tmdb('original'));
        expect(failed).not.toHaveBeenCalled();
    });

    it('draws a picture with spaces around it trimmed, and reports its first failure', () => {
        const { img, failed } = render(' https://cdn.example/b.jpg ', true);

        expect(img.getAttribute('src')).toBe('https://cdn.example/b.jpg');
        img.dispatchEvent(new Event('error'));
        expect(failed).toHaveBeenCalledTimes(1);
    });
});
