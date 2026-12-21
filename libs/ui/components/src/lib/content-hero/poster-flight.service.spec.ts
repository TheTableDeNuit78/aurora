import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { POSTER_HANDOVER_WAIT_MS, PosterFlight } from './poster-flight.service';

/** The grid: one film card. */
@Component({
    standalone: true,
    template: `<div data-poster-flight="7">
        <div class="card-thumbnail-container"></div>
    </div>`,
})
class GridPage {}

/** The sheet: its poster box. */
@Component({
    selector: 'app-content-hero',
    standalone: true,
    template: `<div class="poster">
        <img class="poster__image" src="sheet.jpg" alt="" />
    </div>`,
})
class SheetHero {}

@Component({
    standalone: true,
    imports: [SheetHero],
    template: `<app-content-hero />`,
})
class SheetPage {}

@Component({ standalone: true, template: `<p>elsewhere</p>` })
class OtherPage {}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const frames = async (count: number) => {
    for (let i = 0; i < count; i++)
        await new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve())
        );
};
/** Anything laid over the page for a flight, the old copy's mark or its class. */
const copies = () =>
    Array.from(
        document.querySelectorAll(
            '[data-test-id="poster-flight"], .poster-flight'
        )
    );

describe('PosterFlight — a host that never opens a film from a card', () => {
    it('is left alone: no router followed, nothing handed (a sheet spec with a stub router)', () => {
        TestBed.configureTestingModule({
            providers: [{ provide: Router, useValue: { navigate: jest.fn() } }],
        });
        const flight = TestBed.inject(PosterFlight);
        flight.handOver('card.jpg');
        expect(copies()).toEqual([]);
        expect(flight.arrival()).toBeNull();
    });
});

describe('PosterFlight (D604 without its flight, C150 c: the card hands its poster to its sheet)', () => {
    let harness: RouterTestingHarness;
    let flight: PosterFlight;
    let animate: jest.SpyInstance;
    let reduced = false;
    const originalMatchMedia = window.matchMedia;
    const originalAnimate = HTMLElement.prototype.animate;

    beforeEach(async () => {
        reduced = false;
        // jsdom has no Web Animations: a stub, so any call can be counted.
        HTMLElement.prototype.animate = (() => ({
            finished: Promise.resolve(),
        })) as unknown as typeof originalAnimate;
        animate = jest.spyOn(HTMLElement.prototype, 'animate');
        window.matchMedia = ((query: string) => ({
            matches: reduced && query.includes('reduce'),
        })) as unknown as typeof window.matchMedia;
        TestBed.configureTestingModule({
            providers: [
                provideRouter([
                    { path: 'films', component: GridPage },
                    { path: 'films/:id', component: SheetPage },
                    {
                        path: 'closed/:id',
                        component: SheetPage,
                        canActivate: [() => false],
                    },
                    { path: 'other', component: OtherPage },
                ]),
            ],
        });
        harness = await RouterTestingHarness.create('/films?sort=az');
        flight = TestBed.inject(PosterFlight);
    });

    afterEach(() => {
        window.matchMedia = originalMatchMedia;
        jest.restoreAllMocks();
        HTMLElement.prototype.animate = originalAnimate;
    });

    const card = () =>
        document.querySelector<HTMLElement>(
            '[data-poster-flight="7"] .card-thumbnail-container'
        ) as HTMLElement;
    const openSheet = async (url = '/films/7') => {
        flight.handOver('card.jpg');
        await harness.navigateByUrl(url);
        await frames(3);
        await pause(0);
    };

    it('hands the card’s poster over at the click, and lays no copy over the page (C150 c)', () => {
        flight.handOver('card.jpg');
        expect(flight.arrival()).toEqual({ src: 'card.jpg' });
        expect(copies()).toEqual([]);
        expect(animate).not.toHaveBeenCalled();
    });

    it('hands « no poster » over when the card had none painted: the sheet keeps its shimmer', () => {
        flight.handOver(null);
        expect(flight.arrival()).toEqual({ src: null });
    });

    it('keeps it while the sheet is shown, and moves nothing to it', async () => {
        await openSheet();
        expect(flight.arrival()).toEqual({ src: 'card.jpg' });
        expect(copies()).toEqual([]);
        expect(animate).not.toHaveBeenCalled();
        const poster = document.querySelector<HTMLElement>(
            'app-content-hero .poster'
        );
        expect(poster?.style.visibility).toBe('');
        await pause(POSTER_HANDOVER_WAIT_MS + 20);
        expect(flight.arrival()).toEqual({ src: 'card.jpg' });
    });

    it('hands it over under « reduce motion » too: nothing moves, the poster is there', async () => {
        reduced = true;
        await openSheet();
        expect(flight.arrival()).toEqual({ src: 'card.jpg' });
        expect(copies()).toEqual([]);
    });

    it('back on the page it came from: nothing flies back, the card is shown as it is', async () => {
        await openSheet();
        await harness.navigateByUrl('/films?sort=az');
        await frames(3);
        await pause(0);
        expect(flight.arrival()).toBeNull();
        expect(copies()).toEqual([]);
        expect(animate).not.toHaveBeenCalled();
        expect(card().style.visibility).toBe('');
    });

    it('forgets it when the sheet is left for another page', async () => {
        await openSheet();
        await harness.navigateByUrl('/other');
        expect(flight.arrival()).toBeNull();
        expect(copies()).toEqual([]);
    });

    it('hands nothing over when the click opened no page', async () => {
        flight.handOver('card.jpg');
        await pause(POSTER_HANDOVER_WAIT_MS + 20);
        expect(flight.arrival()).toBeNull();
        // A sheet opened later, from a search, keeps its own loading look.
        await harness.navigateByUrl('/films/8');
        expect(flight.arrival()).toBeNull();
    });

    it('hands nothing over when the card’s page is refused', async () => {
        flight.handOver('card.jpg');
        await harness.navigateByUrl('/closed/7');
        expect(flight.arrival()).toBeNull();
    });

    it('takes the last card’s poster when another card is opened first', () => {
        flight.handOver('card.jpg');
        flight.handOver('other.jpg');
        expect(flight.arrival()).toEqual({ src: 'other.jpg' });
        expect(copies()).toEqual([]);
    });
});
