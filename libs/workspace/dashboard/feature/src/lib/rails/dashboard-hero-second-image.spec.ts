import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TmdbEnrichmentService, tmdbBackdropUrl } from '@iptvnator/services';
import {
    provideStartupIntro,
    TOUCH_PHONE_MEDIA,
} from '@iptvnator/workspace/shell/util';
import { DashboardHeroComponent } from './dashboard-hero.component';
import { DASHBOARD_HERO_IMAGE_DECODER } from './dashboard-hero-image-decoder';
import { DASHBOARD_HERO_CLOCK } from './dashboard-hero-rotation-clock';
import {
    dashboardHeroSecondImages,
    HERO_SECOND_IMAGE_IDLE_MS,
} from './dashboard-hero-second-image';
import { HERO_THUMBNAILS_ALL_SHOWN } from './dashboard-hero-places';
import { DashboardHeroSlidesPresenter } from './dashboard-hero-slides.presenter';
import { HERO_ROTATION_MS } from './dashboard-hero-slides.utils';
import { DashboardHeroTmdbService } from './dashboard-hero-tmdb.service';
import type { DashboardHeroSlide } from './dashboard-hero.utils';

// C261 (Hugo, 1 Dec 2026 at 03:36, on « La 2e image du titre à mi-temps dans
// la vitrine de Films et Séries »: « Et la deuxième image, oui »).

const readSibling = (file: string) =>
    readFileSync(resolve(__dirname, file), 'utf8').replace(/\r\n/g, '\n');

// The hero spec's slide (dashboard-hero.component.spec.ts), with a 16:9
// backdrop: the only kind of slide Films gives a second image.
const slide = (id: string, backdropUrl: string): DashboardHeroSlide => ({
    id,
    kind: 'continue',
    contentType: 'movie',
    title: `Title ${id}`,
    language: null,
    newThisWeek: false,
    technical: '4K',
    favorite: null,
    typeLabelKey: 'WORKSPACE.DASHBOARD.TYPE_MOVIE',
    reasonLabelKey: 'WORKSPACE.DASHBOARD.CONTINUE_WATCHING',
    episodeBadge: null,
    rating: null,
    genres: [],
    year: null,
    source: 'Source',
    programmeTitle: null,
    category: null,
    timeRange: null,
    description: null,
    progress: null,
    accentHue: 200,
    backdropSource: 'backdrop',
    backdropUrl,
    hasBackdrop: true,
    primaryAction: {
        labelKey: 'WORKSPACE.DASHBOARD.HERO_CONTINUE',
        icon: 'play_arrow',
        link: ['/workspace', id],
        testId: 'dashboard-hero-primary-action',
    },
    secondaryAction: null,
    detailLink: null,
    download: null,
});

describe('dashboardHeroSecondImages', () => {
    const shown = (
        id: string,
        backdropUrl: string | undefined,
        backdropSource: DashboardHeroSlide['backdropSource'] = 'backdrop'
    ) => ({ id, backdropUrl, backdropSource });

    it('gives each slide its own second image, by slide id', () => {
        const images = dashboardHeroSecondImages(
            [
                shown('a', 'https://tmdb/a-1.jpg'),
                shown('b', 'https://tmdb/b-1.jpg'),
            ],
            ['https://tmdb/a-2.jpg', 'https://tmdb/b-2.jpg']
        );

        expect([...images]).toEqual([
            ['a', 'https://tmdb/a-2.jpg'],
            ['b', 'https://tmdb/b-2.jpg'],
        ]);
    });

    it('gives none when the title has no second image, or it is the first one', () => {
        const images = dashboardHeroSecondImages(
            [
                shown('none', 'https://tmdb/none-1.jpg'),
                shown('undefined', 'https://tmdb/undefined-1.jpg'),
                shown('same', 'https://tmdb/same.jpg'),
            ],
            [null, undefined, 'https://tmdb/same.jpg']
        );

        expect(images.size).toBe(0);
    });

    it('gives none to a slide that shows no 16:9 backdrop', () => {
        const images = dashboardHeroSecondImages(
            [
                shown('poster', 'https://img/poster.jpg', 'poster'),
                shown('ground', undefined, 'fallback'),
            ],
            ['https://tmdb/p-2.jpg', 'https://tmdb/g-2.jpg']
        );

        expect(images.size).toBe(0);
    });
});

describe('DashboardHeroTmdbService second image', () => {
    const details = {
        id: 1,
        name: 'Big Pharma',
        backdrop_path: '/titled.jpg',
        textless_backdrop_path: '/plain.jpg',
    };

    function extrasFor(found: Record<string, unknown>) {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TmdbEnrichmentService,
                    useValue: {
                        isEnabled: () => true,
                        language: () => 'en-US',
                        enrichTv: jest.fn().mockResolvedValue(found),
                        enrichMovie: jest.fn().mockResolvedValue(null),
                    },
                },
            ],
        });
        return TestBed.inject(DashboardHeroTmdbService).getExtras({
            title: 'Big Pharma',
            type: 'series',
        });
    }

    it('maps the second textless backdrop apart from the first', async () => {
        const extras = await extrasFor({
            ...details,
            textless_backdrop_path_2: '/second.jpg',
        });

        expect(extras?.secondBackdropUrl).toBe(tmdbBackdropUrl('/second.jpg'));
        expect(extras?.textlessBackdropUrl).toBe(tmdbBackdropUrl('/plain.jpg'));
    });

    it('leaves it out when TMDB has no second one', async () => {
        const extras = await extrasFor({
            ...details,
            textless_backdrop_path_2: null,
        });

        expect(extras).not.toHaveProperty('secondBackdropUrl');
    });
});

describe('DashboardHeroComponent second image', () => {
    let fixture: ComponentFixture<DashboardHeroComponent>;
    let slides: ReturnType<typeof signal<DashboardHeroSlide[]>>;
    let secondImages: ReturnType<typeof signal<ReadonlyMap<string, string>>>;
    let reducedMotion: boolean;
    /** A phone held upright (`TOUCH_PHONE_MEDIA`): its cards, not the stage. */
    let phone: boolean;
    let now: number;
    let decode: jest.Mock<Promise<void>, [string]>;
    let decodes: Record<string, { ok: () => void; fail: () => void }>;
    /** The page's idle time: at once, unless a test holds it. */
    let idleTasks: (() => void)[] | null;
    let requestIdle: jest.Mock;
    const realRequestIdle = (window as { requestIdleCallback?: unknown })
        .requestIdleCallback;

    const host = (): HTMLElement => fixture.nativeElement;
    const backdrops = () =>
        Array.from(host().querySelectorAll<HTMLElement>('.hero__backdrop'));
    const layerOf = (index: number) =>
        backdrops()[index]?.querySelector<HTMLElement>('.hero__second') ?? null;
    const frameOf = (index: number) =>
        layerOf(index)?.querySelector<HTMLElement>('.hero__second-frame') ??
        null;
    const imageOf = (index: number) =>
        layerOf(index)?.querySelector<HTMLImageElement>('img') ?? null;
    const settle = () => new Promise((done) => setTimeout(done, 0));

    beforeEach(() => {
        slides = signal([
            slide('added:a', 'https://tmdb/a-1.jpg'),
            slide('added:b', 'https://tmdb/b-1.jpg'),
        ]);
        // What Films' and Series' presenter gives (the home page's is empty).
        secondImages = signal<ReadonlyMap<string, string>>(
            new Map([
                ['added:a', 'https://tmdb/a-2.jpg'],
                ['added:b', 'https://tmdb/b-2.jpg'],
            ])
        );
        reducedMotion = false;
        phone = false;
        now = 0;
        decodes = {};
        idleTasks = null;
        requestIdle = jest.fn((task: () => void) => {
            if (idleTasks) {
                idleTasks.push(task);
            } else {
                task();
            }
            return 1;
        });
        Object.assign(window, { requestIdleCallback: requestIdle });
        decode = jest.fn(
            (url: string) =>
                new Promise<void>((ok, fail) => {
                    decodes[url] = {
                        ok: () => ok(),
                        fail: () => fail(new Error(`404 ${url}`)),
                    };
                })
        );
    });

    afterEach(() => {
        if (realRequestIdle === undefined) {
            delete (window as { requestIdleCallback?: unknown })
                .requestIdleCallback;
        } else {
            Object.assign(window, { requestIdleCallback: realRequestIdle });
        }
    });

    function render(introFinished?: Promise<unknown>): void {
        // Per query: reduced motion, and the phone held upright only when a
        // test asks for it.
        window.matchMedia = jest.fn((media: string) => ({
            matches:
                (media === '(prefers-reduced-motion: reduce)' &&
                    reducedMotion) ||
                (media === TOUCH_PHONE_MEDIA && phone),
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        })) as unknown as typeof window.matchMedia;
        TestBed.configureTestingModule({
            imports: [DashboardHeroComponent, TranslateModule.forRoot()],
            providers: [
                provideRouter([]),
                { provide: DASHBOARD_HERO_IMAGE_DECODER, useValue: decode },
                { provide: DASHBOARD_HERO_CLOCK, useValue: () => now },
                ...(introFinished ? [provideStartupIntro(introFinished)] : []),
            ],
        });
        TestBed.overrideComponent(DashboardHeroComponent, {
            set: {
                providers: [
                    {
                        provide: DashboardHeroSlidesPresenter,
                        useValue: {
                            slides,
                            loading: signal(false),
                            markImageFailed: jest.fn(),
                            toggleFavorite: jest.fn(),
                            secondImages,
                            thumbnails: signal(HERO_THUMBNAILS_ALL_SHOWN),
                        },
                    },
                ],
            },
        });
        fixture = TestBed.createComponent(DashboardHeroComponent);
        fixture.detectChanges();
    }

    it('lays a second layer over the first image of each title Films gives one', () => {
        render();

        expect(layerOf(0)).not.toBeNull();
        expect(layerOf(1)).not.toBeNull();
        // Inside the title's own backdrop, after its first image: it fades
        // out with it, and takes its framing and slow zoom.
        const first = backdrops()[0].querySelector('img');
        expect(first?.getAttribute('src')).toBe('https://tmdb/a-1.jpg');
        expect(frameOf(0)?.classList).toContain('hero__backdrop-image');
        expect(
            first!.compareDocumentPosition(layerOf(0)!) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
    });

    it('lays none on the home page, whose presenter gives no second image', () => {
        secondImages.set(new Map());
        render();

        expect(host().querySelector('.hero__second')).toBeNull();
        expect(decode).not.toHaveBeenCalled();
    });

    it('fetches none on a phone held upright, whose card shows one image', async () => {
        phone = true;
        render();
        await settle();
        fixture.detectChanges();
        await settle();

        // The phone's cards, not the stage: no second layer, and no second
        // image downloaded for nothing.
        expect(host().querySelector('lib-dashboard-hero-phone')).not.toBeNull();
        expect(host().querySelector('.hero__second')).toBeNull();
        expect(decode).not.toHaveBeenCalledWith('https://tmdb/a-2.jpg');
        expect(decode).not.toHaveBeenCalledWith('https://tmdb/b-2.jpg');
    });

    it('shows it only once decoded, and decodes the title on screen only', async () => {
        render();

        expect(decode.mock.calls).toEqual([['https://tmdb/a-2.jpg']]);
        // No `<img>` at all before: one waiting with no address got `src=""`
        // from the binding (seen at 11:40 on 1 Dec 2026).
        expect(frameOf(0)).not.toBeNull();
        expect(imageOf(0)).toBeNull();

        decodes['https://tmdb/a-2.jpg'].ok();
        await settle();
        fixture.detectChanges();

        expect(imageOf(0)?.getAttribute('src')).toBe('https://tmdb/a-2.jpg');
        expect(imageOf(0)?.classList).toContain('hero__second-image');
        expect(imageOf(1)).toBeNull();
    });

    it('waits for the page to be idle before asking for it, a second at most', () => {
        idleTasks = [];
        render();

        expect(decode).not.toHaveBeenCalled();
        expect(requestIdle).toHaveBeenCalledWith(expect.any(Function), {
            timeout: HERO_SECOND_IMAGE_IDLE_MS,
        });
        expect(HERO_SECOND_IMAGE_IDLE_MS).toBeLessThanOrEqual(
            HERO_ROTATION_MS / 2
        );
        idleTasks.forEach((task) => task());
        expect(decode).toHaveBeenCalledWith('https://tmdb/a-2.jpg');
    });

    it('asks for it at once where the page has no idle time to wait for', () => {
        delete (window as { requestIdleCallback?: unknown })
            .requestIdleCallback;
        render();

        expect(decode).toHaveBeenCalledWith('https://tmdb/a-2.jpg');
    });

    it('keeps the first image when the second one fails, with no error', async () => {
        const errors = jest.spyOn(console, 'error').mockImplementation();
        render();

        decodes['https://tmdb/a-2.jpg'].fail();
        await settle();
        fixture.detectChanges();

        expect(frameOf(0)).not.toBeNull();
        expect(imageOf(0)).toBeNull();
        expect(errors).not.toHaveBeenCalled();
        errors.mockRestore();
    });

    it('takes the image back out when the page cannot show it after all', async () => {
        render();
        decodes['https://tmdb/a-2.jpg'].ok();
        await settle();
        fixture.detectChanges();

        expect(imageOf(0)).not.toBeNull();
        imageOf(0)!.dispatchEvent(new Event('error'));
        fixture.detectChanges();

        expect(imageOf(0)).toBeNull();
        expect(frameOf(0)).not.toBeNull();
    });

    it('asks for nothing while the startup intro is over the page', async () => {
        let finish!: () => void;
        render(new Promise<void>((done) => (finish = done)));

        expect(decode).not.toHaveBeenCalled();

        finish();
        await settle();
        fixture.detectChanges();
        expect(decode).toHaveBeenCalledWith('https://tmdb/a-2.jpg');
    });

    it('keeps its first image with reduced motion, as it keeps still', () => {
        reducedMotion = true;
        render();

        expect(host().querySelector('.hero__second')).toBeNull();
        expect(decode).not.toHaveBeenCalled();
    });

    it('keeps its first image when it has a single title, which never turns', () => {
        slides.set([slide('added:a', 'https://tmdb/a-1.jpg')]);
        render();

        expect(host().querySelector('.hero__second')).toBeNull();
        expect(decode).not.toHaveBeenCalled();
    });

    it('starts the fade again at each new turn, and holds the one leaving', () => {
        render();
        const again = (index: number) =>
            layerOf(index)!.classList.contains('hero__second--again');
        const turnOf0 = again(0);
        const turnOf1 = again(1);

        fixture.componentInstance.show(1);
        fixture.detectChanges();
        // The title arriving starts again; the one leaving keeps its fade.
        expect(again(1)).toBe(!turnOf1);
        expect(again(0)).toBe(turnOf0);

        fixture.componentInstance.show(0);
        fixture.detectChanges();
        expect(again(0)).toBe(!turnOf0);
        expect(again(1)).toBe(!turnOf1);
        // A new title on screen asks for its own second image.
        expect(decode).toHaveBeenCalledWith('https://tmdb/b-2.jpg');
    });

    it('keeps the fade on the fill’s time when the guard finds them apart', () => {
        render();
        const animation = (currentTime: number) => ({
            currentTime,
            effect: {
                getComputedTiming: () => ({ endTime: HERO_ROTATION_MS }),
            },
        });
        const fill = host().querySelector<HTMLElement>(
            '.hero__dot--active .hero__dot-fill'
        )!;
        const layer = host().querySelector<HTMLElement>(
            '.hero__backdrop--active .hero__second'
        )!;
        const fillAnimation = animation(1_000);
        const fade = animation(1_000);
        Object.assign(fill, { getAnimations: () => [fillAnimation] });
        Object.assign(layer, { getAnimations: () => [fade] });

        // Frames stood still: the fill moves on to the time spent, the fade
        // with it, so the second image still comes at half time.
        now = 2_400;
        fixture.componentInstance.keepRotationClock();
        expect(fillAnimation.currentTime).toBe(2_400);
        expect(fade.currentTime).toBe(2_400);

        // A layer put on the page late catches up with the fill.
        fade.currentTime = 400;
        now = 2_500;
        fillAnimation.currentTime = 2_500;
        fixture.componentInstance.keepRotationClock();
        expect(fade.currentTime).toBe(2_500);

        // A frame or two apart is left alone.
        fade.currentTime = 2_400;
        fixture.componentInstance.keepRotationClock();
        expect(fade.currentTime).toBe(2_400);
    });

    it('fades at half the title’s time, from the rotation the host sets', () => {
        render();
        const source = readSibling('dashboard-hero.component.ts');

        expect(fixture.componentInstance.rotationMs).toBe(HERO_ROTATION_MS);
        expect(source).toContain(
            "'[style.--hero-rotation-ms]': 'rotationMs + \"ms\"'"
        );
        expect(readSibling('dashboard-hero-showcase.scss')).toMatch(
            /\n\.hero--rotating \.hero__second \{\n {4}animation: hero-second-in-a 0\.8s var\(--hero-ease\) both paused;\n {4}animation-delay: calc\(var\(--hero-rotation-ms\) \/ 2\);/
        );
    });
});

describe('DashboardHeroComponent second image stylesheet', () => {
    const styles = readSibling('dashboard-hero-showcase.scss');
    const rule = (selector: string) =>
        new RegExp(
            `\\n${selector.replace(/[.]/g, '\\.')} \\{([\\s\\S]*?)\\n\\}`
        ).exec(styles)?.[1] ?? '';
    const keyframes = (name: string) =>
        new RegExp(`@keyframes ${name}\\s*\\{([\\s\\S]*?)\\n\\}`).exec(
            styles
        )?.[1] ?? '';

    it('lays the layer over the whole stage, unseen until its fade', () => {
        const layer = rule('.hero__second');

        expect(layer).toMatch(/position: absolute;/);
        expect(layer).toMatch(/inset: 0;/);
        expect(layer).toMatch(/opacity: 0;/);
    });

    it('runs the fade only while its title is shown and the showcase turns', () => {
        expect(styles).toMatch(
            /\n\.hero--rotating:not\(\.hero--paused\) \.hero__backdrop--active \.hero__second \{\n {4}animation-play-state: running;\n\}/
        );
    });

    it('renames the fade at a new turn, with the very same frames', () => {
        expect(rule('.hero--rotating .hero__second')).toMatch(
            /&--again \{\s*animation-name: hero-second-in-b;\s*\}/
        );
        const frames = keyframes('hero-second-in-a');
        expect(frames).toMatch(/from \{\s*opacity: 0;\s*\}/);
        expect(frames).toMatch(/to \{\s*opacity: 1;\s*\}/);
        expect(keyframes('hero-second-in-b')).toBe(frames);
    });

    it('fades a late image in on its own, in 0.8s, never popping in', () => {
        const image = rule('.hero__second-image');

        expect(image).toMatch(
            /animation: hero-second-image-in 0\.8s var\(--hero-ease\) both;/
        );
        const frames = keyframes('hero-second-image-in');
        expect(frames).toMatch(/from \{\s*opacity: 0;\s*\}/);
        expect(frames).toMatch(/to \{\s*opacity: 1;\s*\}/);
    });

    it('frames it as the first one, filling its frame', () => {
        const image = rule('.hero__second-image');

        expect(image).toMatch(/width: 100%;/);
        expect(image).toMatch(/height: 100%;/);
        expect(image).toMatch(/object-fit: cover;/);
        expect(image).toMatch(/object-position: center 30%;/);
    });
});
