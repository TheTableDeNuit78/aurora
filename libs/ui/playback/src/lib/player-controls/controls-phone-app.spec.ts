import { signal, type WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { SEEK_BAR_ROOM } from './controls-phone-app';
import {
    DEFAULT_PLAYER_CAPABILITIES,
    createEmptyControlsState,
} from './player-controls-defaults';
import { PlayerControlsComponent } from './player-controls.component';
import type {
    PlayerControlsCommands,
    PlayerControlsState,
} from './player-controls.model';

/** The browser's, which says a size only when the test does. */
class FakeResizeObserver {
    static live = new Set<FakeResizeObserver>();
    private readonly targets: Element[] = [];

    constructor(private readonly callback: ResizeObserverCallback) {
        FakeResizeObserver.live.add(this);
    }

    observe(target: Element): void {
        this.targets.push(target);
    }

    unobserve(): void {
        /* noop */
    }

    disconnect(): void {
        FakeResizeObserver.live.delete(this);
    }

    /** What the browser does once the element has its size, or a new one. */
    static sized(target: Element): void {
        for (const observer of [...FakeResizeObserver.live]) {
            if (observer.targets.includes(target)) {
                observer.callback([], observer);
            }
        }
    }
}

describe('PlayerControlsComponent in the phone app', () => {
    const page = globalThis as { AuroraPhone?: unknown };
    const originalResizeObserver = globalThis.ResizeObserver;
    let tell: jest.Mock;
    let fixture: ComponentFixture<PlayerControlsComponent>;
    let state: WritableSignal<PlayerControlsState>;

    const query = (selector: string) =>
        fixture.nativeElement.querySelector(selector) as HTMLElement;
    const told = (order: string) =>
        tell.mock.calls.filter(([name]) => name === order);
    const settled = async () => {
        fixture.detectChanges();
        await Promise.resolve();
    };
    /** Android's Back (`phone.js`); true: the page took it. */
    const back = async () => {
        const free = window.dispatchEvent(
            new CustomEvent('aurora:app', {
                cancelable: true,
                detail: { order: 'takeBack', args: [] },
            })
        );
        await settled();
        return !free;
    };

    /** The bar takes its place on the screen, its top there. */
    const placeBar = (top: number) => {
        jest.spyOn(
            query('.player-controls__slider--timeline'),
            'getBoundingClientRect'
        ).mockReturnValue({ top, bottom: top + 28, height: 28 } as DOMRect);
        FakeResizeObserver.sized(query('.player-controls__bar'));
    };

    const render = async () => {
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
        }).compileComponents();
        state = signal({
            ...createEmptyControlsState(),
            status: 'paused',
            canSeek: true,
            durationSeconds: 5400,
        });
        fixture = TestBed.createComponent(PlayerControlsComponent);
        fixture.componentRef.setInput('controller', {
            capabilities: signal({
                ...DEFAULT_PLAYER_CAPABILITIES,
                seek: true,
                playbackSpeed: true,
            }),
            state,
            commands: {} as PlayerControlsCommands,
        });
        await settled();
    };

    beforeEach(() => {
        FakeResizeObserver.live.clear();
        globalThis.ResizeObserver =
            FakeResizeObserver as unknown as typeof ResizeObserver;
        tell = jest.fn();
        page.AuroraPhone = { tell };
    });

    afterEach(async () => {
        fixture.destroy();
        await Promise.resolve();
        globalThis.ResizeObserver = originalResizeObserver;
        delete page.AuroraPhone;
    });

    it('keeps the seek bar both its ends while the controls show', async () => {
        await render();
        placeBar(700);
        // The phone turned.
        placeBar(300);
        expect(told('keepEdges')).toEqual([
            ['keepEdges', 700 - SEEK_BAR_ROOM, 728 + SEEK_BAR_ROOM],
            ['keepEdges', 300 - SEEK_BAR_ROOM, 328 + SEEK_BAR_ROOM],
        ]);

        // Gone, both edges are Android's again.
        fixture.componentRef.setInput('showControls', false);
        await settled();
        expect(told('keepEdges').slice(2)).toEqual([['keepEdges']]);
    });

    it('leaves the edges to Android when there is nowhere to seek (a channel)', async () => {
        await render();
        state.update((before) => ({ ...before, canSeek: false }));
        await settled();
        tell.mockClear();
        placeBar(700);
        expect(told('keepEdges')).toEqual([]);
    });

    it('closes the settings on Android’s Back, and nothing else', async () => {
        await render();
        expect(await back()).toBe(false);

        query('[data-test-id="player-controls-settings-button"]').click();
        await settled();
        expect(told('takesBack')).toEqual([['takesBack', true]]);

        expect(await back()).toBe(true);
        expect(
            query('[data-test-id="player-controls-settings-panel"]')
        ).toBeNull();
        expect(told('takesBack').slice(1)).toEqual([['takesBack', false]]);
        expect(await back()).toBe(false);
    });

    it('asks for nothing in a browser', async () => {
        delete page.AuroraPhone;
        await render();
        placeBar(700);
        query('[data-test-id="player-controls-settings-button"]').click();
        await settled();
        expect(await back()).toBe(false);
        expect(tell).not.toHaveBeenCalled();
    });
});
