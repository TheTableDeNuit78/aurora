import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
    MiniPlayerKeepClearDirective,
    MiniPlayerObstacles,
} from './mini-player-keep-clear.directive';

@Component({
    imports: [MiniPlayerKeepClearDirective],
    template: `
        @if (bar()) {
            <footer appMiniPlayerKeepClear="bar"></footer>
        }
        <p class="card" appMiniPlayerKeepClear></p>
        <div class="row" appMiniPlayerKeepClear="parts">
            <button class="play">Play</button>
            @if (trailer()) {
                <button class="trailer">Trailer</button>
            }
        </div>
    `,
})
class PageComponent {
    readonly bar = signal(true);
    readonly trailer = signal(false);
}

describe('MiniPlayerKeepClearDirective (4b-1, the PC mini stands clear of it)', () => {
    let fixture: ComponentFixture<PageComponent>;
    let obstacles: MiniPlayerObstacles;

    beforeEach(() => {
        TestBed.configureTestingModule({ imports: [PageComponent] });
        obstacles = TestBed.inject(MiniPlayerObstacles);
        fixture = TestBed.createComponent(PageComponent);
        fixture.detectChanges();
    });

    // Sorted: a mark inside an `@if` is drawn after those of its page.
    const names = () =>
        obstacles
            .elements()
            .map((element) => element.className || element.localName)
            .sort();

    it('marks the element, or what it holds with `parts`, read at the moment it is asked', () => {
        expect(names()).toEqual(['card', 'footer', 'play']);
        expect(obstacles.rows().map((row) => row.className)).toEqual(['row']);

        fixture.componentInstance.trailer.set(true);
        fixture.detectChanges();
        expect(names()).toEqual(['card', 'footer', 'play', 'trailer']);
    });

    it('gives a phone the bars alone, whatever else is marked', () => {
        const { bars } = obstacles;
        expect(bars.elements().map((bar) => bar.localName)).toEqual(['footer']);
        expect(bars.rows()).toEqual([]);

        fixture.componentInstance.bar.set(false);
        fixture.detectChanges();
        expect(bars.elements()).toEqual([]);
    });

    it('forgets it once it is gone, and the whole page with it', () => {
        fixture.componentInstance.bar.set(false);
        fixture.detectChanges();
        expect(names()).toEqual(['card', 'play']);

        fixture.destroy();
        expect(obstacles.elements()).toEqual([]);
        expect(obstacles.rows()).toEqual([]);
    });

    it('tells who watches once for all the marks of a moment, after the drawing, and no more once it stopped', async () => {
        const changed = jest.fn();
        const stop = obstacles.watch(changed);
        const releases = ['a', 'b'].map(() =>
            obstacles.add(document.createElement('div'))
        );
        expect(changed).not.toHaveBeenCalled();
        await Promise.resolve();
        expect(changed).toHaveBeenCalledTimes(1);

        releases[0]();
        await Promise.resolve();
        expect(changed).toHaveBeenCalledTimes(2);

        stop();
        releases[1]();
        await Promise.resolve();
        expect(changed).toHaveBeenCalledTimes(2);
    });
});
