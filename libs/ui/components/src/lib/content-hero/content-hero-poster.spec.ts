import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateModule } from '@ngx-translate/core';
import { ContentHeroComponent } from './content-hero.component';
import { PosterArrivalDirective } from './poster-arrival.directive';
import { PosterFlight } from './poster-flight.service';
import { posterInitials } from './poster-initials';
import { PosterTwins } from './poster-twins.service';

/**
 * 4.2 e — the sheet's poster as the old `Poster` drew it (`common.tsx:
 * 384-465`, `PosterFallback` :540-570; styles.css:2690-2720): the title's
 * avatar under it, the poster faded in over it once arrived, the card's
 * poster between the two while the sheet's own arrives (D1229).
 */

/** Makes jsdom's images say they are already in the browser's memory. */
function imagesAlreadyThere(): () => void {
    const proto = HTMLImageElement.prototype;
    const complete = Object.getOwnPropertyDescriptor(proto, 'complete');
    const natural = Object.getOwnPropertyDescriptor(proto, 'naturalWidth');
    Object.defineProperty(proto, 'complete', {
        configurable: true,
        get: () => true,
    });
    Object.defineProperty(proto, 'naturalWidth', {
        configurable: true,
        get: () => 300,
    });
    return () => {
        if (complete) Object.defineProperty(proto, 'complete', complete);
        if (natural) Object.defineProperty(proto, 'naturalWidth', natural);
    };
}

@Component({
    standalone: true,
    imports: [PosterArrivalDirective],
    template: `<img alt="" [appPosterArrival]="url()" />`,
})
class ArrivalHostComponent {
    readonly url = signal('first.jpg');
}

describe('PosterArrivalDirective (the old .posterImg)', () => {
    let restore: (() => void) | null = null;

    afterEach(() => {
        restore?.();
        restore = null;
    });

    function create(): ComponentFixture<ArrivalHostComponent> {
        TestBed.configureTestingModule({ imports: [ArrivalHostComponent] });
        const fixture = TestBed.createComponent(ArrivalHostComponent);
        fixture.detectChanges();
        return fixture;
    }

    function image(fixture: ComponentFixture<ArrivalHostComponent>) {
        return (fixture.nativeElement as HTMLElement).querySelector(
            'img'
        ) as HTMLImageElement;
    }

    it('sets the address, and shows the picture only once it has arrived', () => {
        const fixture = create();
        expect(image(fixture).getAttribute('src')).toBe('first.jpg');
        expect(image(fixture).classList).not.toContain('poster__image--shown');

        image(fixture).dispatchEvent(new Event('load'));
        fixture.detectChanges();
        expect(image(fixture).classList).toContain('poster__image--shown');
    });

    it('shows a picture already in the browser at once, before any load (D1200)', () => {
        restore = imagesAlreadyThere();
        const fixture = create();
        expect(image(fixture).classList).toContain('poster__image--shown');
    });

    it('keeps the shown picture up while a new address arrives (D1229)', () => {
        const fixture = create();
        image(fixture).dispatchEvent(new Event('load'));
        fixture.detectChanges();

        fixture.componentInstance.url.set('tmdb.jpg');
        fixture.detectChanges();
        expect(image(fixture).getAttribute('src')).toBe('tmdb.jpg');
        expect(image(fixture).classList).toContain('poster__image--shown');
    });

    function arrival(
        fixture: ComponentFixture<ArrivalHostComponent>
    ): PosterArrivalDirective {
        return fixture.debugElement
            .query(By.directive(PosterArrivalDirective))
            .injector.get(PosterArrivalDirective);
    }

    it('says which address has arrived — the old one until the new one is here (C145 d3)', () => {
        const fixture = create();
        expect(arrival(fixture).arrived()).toBeNull();
        image(fixture).dispatchEvent(new Event('load'));
        expect(arrival(fixture).arrived()).toBe('first.jpg');

        fixture.componentInstance.url.set('tmdb.jpg');
        fixture.detectChanges();
        expect(arrival(fixture).arrived()).toBe('first.jpg');
        image(fixture).dispatchEvent(new Event('load'));
        expect(arrival(fixture).arrived()).toBe('tmdb.jpg');
    });

    it('says an address already in the browser has arrived at once (C145 d3)', () => {
        restore = imagesAlreadyThere();
        const fixture = create();
        expect(arrival(fixture).arrived()).toBe('first.jpg');
    });
});

describe('ContentHeroComponent — the poster and its avatar', () => {
    let fixture: ComponentFixture<ContentHeroComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [ContentHeroComponent, TranslateModule.forRoot()],
        }).compileComponents();
        fixture = TestBed.createComponent(ContentHeroComponent);
    });

    function host(): HTMLElement {
        return fixture.nativeElement as HTMLElement;
    }

    function avatar(): HTMLElement {
        return host().querySelector('.poster__initials') as HTMLElement;
    }

    it('draws the title’s avatar, its letters at once, when there is no poster', () => {
        fixture.componentRef.setInput('title', 'FR - Dune (2021)');
        fixture.detectChanges();
        const expected = posterInitials('FR - Dune (2021)');
        expect(avatar().getAttribute('data-initials')).toBe(expected.letters);
        expect(avatar().style.getPropertyValue('--poster-hue')).toBe(
            String(expected.hue)
        );
        expect(avatar().getAttribute('aria-hidden')).toBe('true');
        expect(avatar().classList).not.toContain('poster__initials--waiting');
        expect(host().querySelector('.poster img')).toBeNull();
        // IPTVnator's film icon and written title are gone.
        expect(host().querySelector('.poster__placeholder')).toBeNull();
    });

    it('takes the provider’s name for the letters when TMDB’s title took its place', () => {
        fixture.componentRef.setInput('title', 'The Silent Harbor');
        fixture.componentRef.setInput('titleHint', 'Black Harbor');
        fixture.detectChanges();
        expect(avatar().getAttribute('data-initials')).toBe(
            posterInitials('Black Harbor').letters
        );
    });

    it('draws its card’s avatar, letters and colour, from the card’s name (e′)', () => {
        // The sheet's title has lost « FR - » (its chip says it) and the
        // closing year its detail states; the card drew its avatar from the
        // list's name, and so does the sheet.
        fixture.componentRef.setInput('title', 'The Silent Harbor');
        fixture.componentRef.setInput('titleHint', 'Black Harbor');
        fixture.componentRef.setInput('avatarName', 'FR - Black Harbor (2021)');
        fixture.detectChanges();
        const card = posterInitials('FR - Black Harbor (2021)');
        expect(card.hue).not.toBe(posterInitials('Black Harbor').hue);
        expect(avatar().getAttribute('data-initials')).toBe(card.letters);
        expect(avatar().style.getPropertyValue('--poster-hue')).toBe(
            String(card.hue)
        );

        // No card's name: the provider's, then the title, as before.
        fixture.componentRef.setInput('avatarName', null);
        fixture.detectChanges();
        expect(avatar().style.getPropertyValue('--poster-hue')).toBe(
            String(posterInitials('Black Harbor').hue)
        );
    });

    it('waits 300 ms for its letters while a poster is awaited, then fades the poster in over it', () => {
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.componentRef.setInput('posterUrl', 'poster.jpg');
        fixture.detectChanges();
        expect(avatar().classList).toContain('poster__initials--waiting');
        const poster = host().querySelector(
            '.poster img.poster__image'
        ) as HTMLImageElement;
        expect(poster.getAttribute('src')).toBe('poster.jpg');
        expect(poster.getAttribute('decoding')).toBe('async');
        expect(poster.classList).not.toContain('poster__image--shown');

        poster.dispatchEvent(new Event('load'));
        fixture.detectChanges();
        expect(poster.classList).toContain('poster__image--shown');
    });

    it('writes the letters at once when the poster breaks', () => {
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.componentRef.setInput('posterUrl', 'broken.jpg');
        fixture.detectChanges();
        host()
            .querySelector('.poster img.poster__image')
            ?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(host().querySelector('.poster img')).toBeNull();
        expect(avatar().classList).not.toContain('poster__initials--waiting');
    });

    it('keeps the card’s poster over the avatar while the sheet’s own arrives (D1229)', () => {
        TestBed.inject(PosterFlight).arrival.set({ src: 'card.jpg' });
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.componentRef.setInput('posterUrl', 'sheet.jpg');
        fixture.detectChanges();
        const handed = host().querySelector('.poster img.poster__handed');
        expect(handed?.getAttribute('src')).toBe('card.jpg');

        // The same poster: nothing between.
        fixture.componentRef.setInput('posterUrl', 'card.jpg');
        fixture.detectChanges();
        expect(host().querySelector('.poster__handed')).toBeNull();

        // A broken sheet poster: the avatar, not the card's.
        fixture.componentRef.setInput('posterUrl', 'broken.jpg');
        fixture.detectChanges();
        host()
            .querySelector('.poster img.poster__image')
            ?.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(host().querySelector('.poster__handed')).toBeNull();
    });

    it('fades the detail’s poster in over the one the list gave the pending head (C141 a)', () => {
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.componentRef.setInput('contentKey', 'vod:1');
        fixture.componentRef.setInput('pending', true);
        fixture.componentRef.setInput('posterUrl', 'list.jpg');
        fixture.detectChanges();
        const listPoster = host().querySelector(
            '.poster img.poster__image'
        ) as HTMLImageElement;
        listPoster.dispatchEvent(new Event('load'));
        fixture.detectChanges();
        expect(listPoster.classList).toContain('poster__image--shown');

        // The detail lands with its own poster: a new picture, hidden until
        // it has arrived, the list's one under it meanwhile — never the avatar.
        fixture.componentRef.setInput('pending', false);
        fixture.componentRef.setInput('posterUrl', 'detail.jpg');
        fixture.detectChanges();
        const own = host().querySelector(
            '.poster img.poster__image'
        ) as HTMLImageElement;
        expect(own.getAttribute('src')).toBe('detail.jpg');
        expect(own.classList).not.toContain('poster__image--shown');
        expect(
            host().querySelector('.poster__handed')?.getAttribute('src')
        ).toBe('list.jpg');

        own.dispatchEvent(new Event('load'));
        fixture.detectChanges();
        expect(own.classList).toContain('poster__image--shown');

        // Another title: nothing of this one under it.
        fixture.componentRef.setInput('contentKey', 'vod:2');
        fixture.componentRef.setInput('posterUrl', 'other.jpg');
        fixture.detectChanges();
        expect(host().querySelector('.poster__handed')).toBeNull();
    });

    it('keeps the list’s poster as it is when the detail sends the same one', () => {
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.componentRef.setInput('contentKey', 'vod:1');
        fixture.componentRef.setInput('pending', true);
        fixture.componentRef.setInput('posterUrl', 'same.jpg');
        fixture.detectChanges();
        const listPoster = host().querySelector(
            '.poster img.poster__image'
        ) as HTMLImageElement;
        listPoster.dispatchEvent(new Event('load'));
        fixture.detectChanges();

        fixture.componentRef.setInput('pending', false);
        fixture.detectChanges();
        const own = host().querySelector('.poster img.poster__image');
        expect(own).toBe(listPoster);
        expect(own?.classList).toContain('poster__image--shown');
        expect(host().querySelector('.poster__handed')).toBeNull();
    });

    it('shows the handed poster in the loading sheet as it is, not faded', () => {
        TestBed.inject(PosterFlight).arrival.set({ src: 'card.jpg' });
        fixture.componentRef.setInput('isLoading', true);
        fixture.detectChanges();
        const skeleton = host().querySelector('[data-test-id="hero-skeleton"]');
        // Still `.poster__image`, already shown: the sheet's own look, with
        // no fade (C150 c: nothing flies from it any more).
        const handed = skeleton?.querySelector('img.poster__image');
        expect(handed?.getAttribute('src')).toBe('card.jpg');
        expect(handed?.classList).toContain('poster__image--shown');
        expect(skeleton?.querySelector('.poster__initials')).toBeNull();
    });

    /** C145 d3: the sheet's own poster element. */
    function own(): HTMLImageElement {
        return host().querySelector(
            '.poster img.poster__image'
        ) as HTMLImageElement;
    }

    function leaving(): HTMLImageElement | null {
        return host().querySelector('[data-test-id="hero-poster-leaving"]');
    }

    it('fades the shown poster out over TMDB’s, once that one has arrived (C145 d3)', () => {
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.componentRef.setInput('contentKey', 'vod:1');
        fixture.componentRef.setInput('posterUrl', 'list.jpg');
        fixture.detectChanges();
        own().dispatchEvent(new Event('load'));
        fixture.detectChanges();
        expect(leaving()).toBeNull();

        // TMDB's poster replaces it: the same picture, a new address. The
        // shown one stays over it, as it was, while the new one arrives.
        const picture = own();
        fixture.componentRef.setInput('posterUrl', 'tmdb.jpg');
        fixture.detectChanges();
        expect(own()).toBe(picture);
        expect(own().getAttribute('src')).toBe('tmdb.jpg');
        expect(leaving()?.getAttribute('src')).toBe('list.jpg');
        expect(leaving()?.getAttribute('aria-hidden')).toBe('true');
        expect(leaving()?.classList).not.toContain('poster__leaving--gone');

        // Arrived: the old one fades out, then goes.
        own().dispatchEvent(new Event('load'));
        fixture.detectChanges();
        expect(leaving()?.classList).toContain('poster__leaving--gone');
        leaving()?.dispatchEvent(new Event('animationend'));
        fixture.detectChanges();
        expect(leaving()).toBeNull();
        expect(own().classList).toContain('poster__image--shown');
    });

    it('fades nothing out when no poster was shown yet, nor for another title (C145 d3)', () => {
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.componentRef.setInput('contentKey', 'vod:1');
        fixture.componentRef.setInput('posterUrl', 'list.jpg');
        fixture.detectChanges();
        // The list's poster never arrived: the avatar is what was seen.
        fixture.componentRef.setInput('posterUrl', 'tmdb.jpg');
        fixture.detectChanges();
        expect(leaving()).toBeNull();

        own().dispatchEvent(new Event('load'));
        fixture.detectChanges();
        fixture.componentRef.setInput('contentKey', 'vod:2');
        fixture.componentRef.setInput('posterUrl', 'other.jpg');
        fixture.detectChanges();
        expect(leaving()).toBeNull();
    });

    it('drops the fading poster when the new one breaks (C145 d3)', () => {
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.componentRef.setInput('contentKey', 'vod:1');
        fixture.componentRef.setInput('posterUrl', 'list.jpg');
        fixture.detectChanges();
        own().dispatchEvent(new Event('load'));
        fixture.detectChanges();
        fixture.componentRef.setInput('posterUrl', 'broken.jpg');
        fixture.detectChanges();
        expect(leaving()).not.toBeNull();

        own().dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(leaving()).toBeNull();
    });

    // Piste 3 (Hugo, 27 Nov 2026 at 12:52: « Piste 3, oui »): a broken film
    // poster tries the detail's other one, then the card's, before the avatar.
    it('tries the detail’s other poster, then the card’s, before the avatar (piste 3)', () => {
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.componentRef.setInput('contentKey', 'vod:1');
        fixture.componentRef.setInput('posterUrl', 'broken.jpg');
        fixture.componentRef.setInput('posterAlternates', [
            'cover-big.jpg',
            'card.jpg',
        ]);
        fixture.detectChanges();
        expect(own().getAttribute('src')).toBe('broken.jpg');

        own().dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(own().getAttribute('src')).toBe('cover-big.jpg');
        expect(avatar().classList).toContain('poster__initials--waiting');

        own().dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(own().getAttribute('src')).toBe('card.jpg');

        own().dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(host().querySelector('.poster img')).toBeNull();
        expect(avatar().classList).not.toContain('poster__initials--waiting');
    });

    // DEFAUT-IMAGES-PAS-REVENUES-AVEC-INTERNET-F7
    it('asks again, the network back, for the poster and the backdrop its absence broke', () => {
        const onLine = jest.spyOn(navigator, 'onLine', 'get');
        const network = (there: boolean) => {
            onLine.mockReturnValue(there);
            window.dispatchEvent(new Event(there ? 'online' : 'offline'));
            TestBed.tick();
            fixture.detectChanges();
        };
        const drawn = () =>
            ['.poster img.poster__image', 'img.hero__backdrop-image'].map(
                (image) => host().querySelector(image)?.getAttribute('src')
            );
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.componentRef.setInput('contentKey', 'vod:1');
        fixture.componentRef.setInput('posterUrl', 'poster.jpg');
        fixture.componentRef.setInput('posterAlternates', ['card.jpg']);
        fixture.componentRef.setInput('backdropUrl', 'wide.jpg');
        fixture.detectChanges();
        expect(drawn()).toEqual(['poster.jpg', 'wide.jpg']);

        network(false);
        for (let i = 0; i < 2; i++) {
            host()
                .querySelectorAll('img')
                .forEach((image) => image.dispatchEvent(new Event('error')));
            fixture.detectChanges();
        }
        expect(drawn()).toEqual([undefined, undefined]);

        network(true);
        expect(drawn()).toEqual(['poster.jpg', 'wide.jpg']);
        onLine.mockRestore();
    });

    it('keeps the first one that loads, and starts again for another title (piste 3)', () => {
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.componentRef.setInput('contentKey', 'vod:1');
        fixture.componentRef.setInput('posterUrl', 'broken.jpg');
        fixture.componentRef.setInput('posterAlternates', ['cover-big.jpg']);
        fixture.detectChanges();
        own().dispatchEvent(new Event('error'));
        fixture.detectChanges();
        own().dispatchEvent(new Event('load'));
        fixture.detectChanges();
        expect(own().getAttribute('src')).toBe('cover-big.jpg');
        expect(own().classList).toContain('poster__image--shown');
        expect(leaving()).toBeNull();

        fixture.componentRef.setInput('contentKey', 'vod:2');
        fixture.componentRef.setInput('posterUrl', 'other.jpg');
        fixture.componentRef.setInput('posterAlternates', ['other-big.jpg']);
        fixture.detectChanges();
        expect(own().getAttribute('src')).toBe('other.jpg');
    });

    // C160 b (Hugo, 27 Nov 2026 at 16:55: « C160 B »): a poster another site
    // serves under a TMDB file name tries that file on TMDB before the others.
    const DEAD =
        'http://dino.proxytx.cloud:80/images/movies//4eovOD3B1W4EpPGFdLezjYesVfz.jpg';
    const TWIN =
        'https://image.tmdb.org/t/p/w342/4eovOD3B1W4EpPGFdLezjYesVfz.jpg';

    it('tries the TMDB twin of a broken poster right after it, then the others (C160 b)', () => {
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.componentRef.setInput('contentKey', 'vod:1');
        fixture.componentRef.setInput('posterUrl', DEAD);
        fixture.componentRef.setInput('posterAlternates', ['card.jpg']);
        fixture.detectChanges();
        expect(own().getAttribute('src')).toBe(DEAD);

        own().dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(own().getAttribute('src')).toBe(TWIN);

        own().dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(own().getAttribute('src')).toBe('card.jpg');

        own().dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(host().querySelector('.poster img')).toBeNull();
    });

    // 3.23: on a phone, the poster its card has already loaded.
    it('asks for its poster as the cards do, and knows it in its backdrop', () => {
        jest.spyOn(
            TestBed.inject(PosterTwins),
            'cardAddresses'
        ).mockImplementation((url) => (url ? [`${url}?card`, url] : []));
        const poster = 'http://example.org/poster.jpg';
        fixture.componentRef.setInput('contentKey', 'sized');
        fixture.componentRef.setInput('posterUrl', poster);
        fixture.componentRef.setInput('backdropUrl', poster);
        fixture.detectChanges();
        expect(own().getAttribute('src')).toBe(`${poster}?card`);
        expect(fixture.componentInstance.layout()).toBe('compact');
        own().dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(own().getAttribute('src')).toBe(poster);
    });

    it('tries the twin first once its site is dead, its own address after (C160 b)', () => {
        const twins = TestBed.inject(PosterTwins);
        for (const file of [
            'r7YyenJwtDcl6pgnHrxadnuX6b',
            '2swHH3kVPxULb7A5pfM8qsVEt',
            'iLE2YOmeboeTDC7GlOp1dzh1VFo',
        ]) {
            twins.broke(
                `http://dino.proxytx.cloud:80/images/movies//${file}.jpg`
            );
        }
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.componentRef.setInput('posterUrl', DEAD);
        fixture.detectChanges();
        expect(own().getAttribute('src')).toBe(TWIN);

        own().dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(own().getAttribute('src')).toBe(DEAD);
    });

    it('tells the session which posters break and which are drawn (C160 b)', () => {
        const twins = TestBed.inject(PosterTwins);
        const broke = jest.spyOn(twins, 'broke');
        const drew = jest.spyOn(twins, 'drew');
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.componentRef.setInput('posterUrl', DEAD);
        fixture.detectChanges();
        own().dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(broke).toHaveBeenCalledWith(DEAD);
        own().dispatchEvent(new Event('load'));
        fixture.detectChanges();
        expect(drew).toHaveBeenCalledWith(TWIN);
    });

    it('tries each address once, and none that is blank (piste 3)', () => {
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.componentRef.setInput('posterUrl', 'same.jpg');
        fixture.componentRef.setInput('posterAlternates', [
            'same.jpg',
            '',
            '  ',
            null,
            undefined,
        ]);
        fixture.detectChanges();
        own().dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(host().querySelector('.poster img')).toBeNull();
        expect(avatar().classList).not.toContain('poster__initials--waiting');
    });

    // Série 1, 4.2: a title sent without a poster draws its letters at once.
    // The alternates are for a poster that breaks (piste 3), never for one
    // that was not sent (aurora-sheet-hero-backdrop.e2e.ts, « poster-none »).
    it.each([undefined, ''])(
        'draws the letters at once when no poster is sent (%p), whatever the alternates (piste 3)',
        (poster) => {
            fixture.componentRef.setInput('title', 'Black Harbor');
            fixture.componentRef.setInput('posterUrl', poster);
            fixture.componentRef.setInput('posterAlternates', [
                'cover-big.jpg',
                'card.jpg',
            ]);
            fixture.detectChanges();
            expect(host().querySelector('.poster img')).toBeNull();
            expect(avatar().classList).not.toContain(
                'poster__initials--waiting'
            );
        }
    );

    it('keeps the sheet’s own poster first in the frame, over the card’s', () => {
        TestBed.inject(PosterFlight).arrival.set({ src: 'card.jpg' });
        fixture.componentRef.setInput('title', 'Black Harbor');
        fixture.componentRef.setInput('posterUrl', 'sheet.jpg');
        fixture.detectChanges();
        const images = Array.from(host().querySelectorAll('.poster img'));
        expect(images.map((image) => image.className.split(' ')[0])).toEqual([
            'poster__image',
            'poster__handed',
        ]);
    });
});
