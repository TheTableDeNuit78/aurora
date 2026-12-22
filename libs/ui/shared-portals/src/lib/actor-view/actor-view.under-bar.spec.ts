import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { SheetUnderBarService } from '@iptvnator/portal/shared/util';
import { PHONE_UPRIGHT_MEDIA } from '@iptvnator/ui/components';
import { ActorViewComponent } from './actor-view.component';

// 3R-TEL-FICHE-ACTEUR-F5 (the mock-up `fiche-acteur.html`, `.entete.sur-image`;
// Hugo, 7 Dec 2026 at 19:53, #2170: « fait les autres ecrans de telephone »):
// on a phone held upright, an actor's page runs under the top bar, laid on the
// image of the sheet the viewer came from, and tells the bar when the portrait
// reaches it — as a film's sheet does. Not on the PC, nor on a phone turned
// sideways: their page starts below the bar, as before.

/** A `matchMedia` for the phone query alone, turned by `turn()`. */
function fakeMedia(upright: boolean) {
    const listeners = new Set<() => void>();
    const query = {
        matches: upright,
        media: PHONE_UPRIGHT_MEDIA,
        addEventListener: (_: string, listener: () => void) =>
            listeners.add(listener),
        removeEventListener: (_: string, listener: () => void) =>
            listeners.delete(listener),
    };
    const matchMedia = jest.fn((media: string) => {
        expect(media).toBe(PHONE_UPRIGHT_MEDIA);
        return query;
    });
    return {
        matchMedia,
        listeners,
        turn(to: boolean) {
            query.matches = to;
            listeners.forEach((listener) => listener());
        },
    };
}

describe('ActorViewComponent — under the top bar on a phone held upright', () => {
    const original = globalThis.matchMedia;
    const stops: jest.Mock[] = [];
    const watch = jest.fn<() => void, [object, Element]>(() => {
        const stop = jest.fn();
        stops.push(stop);
        return stop;
    });
    let fixture: ComponentFixture<ActorViewComponent>;

    async function open(upright: boolean) {
        const media = fakeMedia(upright);
        globalThis.matchMedia =
            media.matchMedia as unknown as typeof globalThis.matchMedia;
        await TestBed.configureTestingModule({
            imports: [ActorViewComponent, TranslateModule.forRoot()],
            providers: [{ provide: SheetUnderBarService, useValue: { watch } }],
        }).compileComponents();
        fixture = TestBed.createComponent(ActorViewComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        return media;
    }

    const root = () => fixture.nativeElement as HTMLElement;

    beforeEach(() => {
        watch.mockClear();
        stops.length = 0;
    });

    afterEach(() => {
        globalThis.matchMedia = original;
    });

    it('reports itself with its mark, a silent pixel at the page’s top', async () => {
        await open(true);
        expect(watch).toHaveBeenCalledTimes(1);
        const [owner, mark] = watch.mock.calls[0];
        expect(owner).toBe(fixture.componentInstance);
        expect(mark).toBe(root().querySelector('.actor-view__bar-mark'));
        // A child of the page itself (its sheet places it from the page's
        // top), there while the profile still loads, silent.
        expect(mark.parentElement).toBe(root().querySelector('.actor-view'));
        expect(mark.getAttribute('aria-hidden')).toBe('true');
        expect(mark.childNodes.length).toBe(0);
    });

    it('leaves the bar alone on the PC', async () => {
        await open(false);
        expect(watch).not.toHaveBeenCalled();
        // The mark is there all the same: only the phone's sheet places it.
        expect(root().querySelector('.actor-view__bar-mark')).not.toBeNull();
    });

    it('lets the bar go when the phone turns sideways, and takes it back upright', async () => {
        const media = await open(true);
        media.turn(false);
        fixture.detectChanges();
        await fixture.whenStable();
        expect(stops[0]).toHaveBeenCalledTimes(1);
        expect(watch).toHaveBeenCalledTimes(1);

        media.turn(true);
        fixture.detectChanges();
        await fixture.whenStable();
        expect(watch).toHaveBeenCalledTimes(2);
        expect(stops[1]).not.toHaveBeenCalled();
    });

    it('lets the bar go when the page closes, and stops listening to the phone', async () => {
        const media = await open(true);
        expect(media.listeners.size).toBe(1);
        fixture.destroy();
        expect(stops[0]).toHaveBeenCalledTimes(1);
        expect(media.listeners.size).toBe(0);
    });
});
