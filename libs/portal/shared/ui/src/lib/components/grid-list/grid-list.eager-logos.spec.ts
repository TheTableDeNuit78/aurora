import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { EAGER_TILE_LOGOS, GridListComponent } from './grid-list.component';

// A 6 a (28 Nov 2026): the logos of Direct's first screen load at once — a
// lazy image waits for the layout before it asks — and the others stay lazy.
// The place is the tile's in the grid, never the logo's in its own one-item
// loop (always 0: every logo would then load at once).
describe('GridListComponent — the first tiles’ logos load at once (A 6 a)', () => {
    let fixture: ComponentFixture<GridListComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [GridListComponent],
        })
            .overrideComponent(GridListComponent, {
                remove: { imports: [TranslatePipe] },
                add: {
                    imports: [
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                    ],
                },
            })
            .compileComponents();
        fixture = TestBed.createComponent(GridListComponent);
    });

    const MORE = 5;
    const channels = (count: number) =>
        Array.from({ length: count }, (_, n) => ({
            stream_id: n + 1,
            title: `FR: CHAINE ${n + 1}`,
            stream_icon: `https://logos.example/${n + 1}.png`,
        }));
    const logos = (items: readonly object[]) => {
        fixture.componentRef.setInput('items', items);
        fixture.componentRef.setInput('type', 'live');
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('auroraTiles', true);
        fixture.detectChanges();
        return Array.from(
            (
                fixture.nativeElement as HTMLElement
            ).querySelectorAll<HTMLImageElement>('.channel-tile-logo img')
        );
    };
    const loadings = (images: readonly HTMLImageElement[]) =>
        images.map((image) => image.getAttribute('loading'));

    it('loads at least the startup window’s tiles at once (15 at 1280×720)', () => {
        expect(EAGER_TILE_LOGOS).toBeGreaterThanOrEqual(15);
    });

    it('loads the first screen’s logos at once and leaves the rest lazy', () => {
        const images = logos(channels(EAGER_TILE_LOGOS + MORE));
        expect(images).toHaveLength(EAGER_TILE_LOGOS + MORE);
        expect(loadings(images.slice(0, EAGER_TILE_LOGOS))).toEqual(
            Array(EAGER_TILE_LOGOS).fill(null)
        );
        expect(loadings(images.slice(EAGER_TILE_LOGOS))).toEqual(
            Array(MORE).fill('lazy')
        );
    });

    it('marks a lazy logo before giving it its address', () => {
        const images = logos(channels(EAGER_TILE_LOGOS + 1));
        const names = images[EAGER_TILE_LOGOS].getAttributeNames();
        expect(names.indexOf('loading')).toBeGreaterThanOrEqual(0);
        expect(names.indexOf('loading')).toBeLessThan(names.indexOf('src'));
    });

    it('follows the tile’s place when the channels move', () => {
        const list = channels(EAGER_TILE_LOGOS + MORE);
        logos(list);
        const images = logos([...list].reverse());
        expect(images[0].getAttribute('src')).toBe(
            `https://logos.example/${EAGER_TILE_LOGOS + MORE}.png`
        );
        expect(loadings(images.slice(0, EAGER_TILE_LOGOS))).toEqual(
            Array(EAGER_TILE_LOGOS).fill(null)
        );
        expect(loadings(images.slice(EAGER_TILE_LOGOS))).toEqual(
            Array(MORE).fill('lazy')
        );
    });
});
