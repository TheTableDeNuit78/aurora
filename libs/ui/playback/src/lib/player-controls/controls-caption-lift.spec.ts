import {
    ElementRef,
    EnvironmentInjector,
    createEnvironmentInjector,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    CAPTIONS_LIFT_PROPERTY,
    dockClearance,
    liftCaptionsAboveDock,
} from './controls-caption-lift';

/**
 * A ResizeObserver jsdom lacks. It speaks once an element is observed, as the
 * browser does as soon as the page is laid out; `late`: not yet.
 */
class FakeResizeObserver {
    static last: FakeResizeObserver | null = null;
    static late = false;
    observed: Element[] = [];
    disconnected = false;
    constructor(readonly callback: () => void) {
        FakeResizeObserver.last = this;
    }
    observe(target: Element): void {
        this.observed.push(target);
        if (!FakeResizeObserver.late) this.callback();
    }
    disconnect(): void {
        this.disconnected = true;
    }
}

function makeDock(height: number, bottom: string): HTMLElement {
    const dock = document.createElement('div');
    Object.defineProperty(dock, 'offsetHeight', {
        configurable: true,
        get: () => height,
    });
    dock.style.bottom = bottom;
    return dock;
}

describe('dockClearance — the room the dock takes (3R-ST-SOUS-LA-BARRE)', () => {
    it('reads no gap when the dock has none, and never goes below 0', () => {
        expect(dockClearance(makeDock(64, ''))).toBe(64);
        expect(dockClearance(makeDock(0, '-40px'))).toBe(0);
    });

    it('adds the dock height and its gap to the bottom edge, whatever the slide-in transform: layout values only', () => {
        const dock = makeDock(96, '22px');
        expect(dockClearance(dock)).toBe(118);

        dock.style.transform = 'translateY(8px)';
        expect(dockClearance(dock)).toBe(118);
    });
});

describe('liftCaptionsAboveDock (3R-ST-SOUS-LA-BARRE)', () => {
    const injectors: EnvironmentInjector[] = [];
    const originalResizeObserver = globalThis.ResizeObserver;

    beforeEach(() => {
        FakeResizeObserver.last = null;
        FakeResizeObserver.late = false;
        globalThis.ResizeObserver =
            FakeResizeObserver as unknown as typeof ResizeObserver;
    });

    afterEach(() => {
        for (const injector of injectors.splice(0)) {
            injector.destroy();
        }
        globalThis.ResizeObserver = originalResizeObserver;
    });

    function lift(options: { visible?: boolean; withDock?: boolean } = {}) {
        const surface = document.createElement('div');
        const dock = makeDock(96, '22px');
        const playerSurface = signal<HTMLElement | null>(surface);
        const controlsAreVisible = signal(options.visible ?? true);
        const dockRef = signal<ElementRef<HTMLElement> | undefined>(
            options.withDock === false ? undefined : new ElementRef(dock)
        );
        const injector = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        injectors.push(injector);
        injector.runInContext(() =>
            liftCaptionsAboveDock({
                playerSurface,
                controlsAreVisible,
                dock: dockRef,
            })
        );
        TestBed.tick();
        return {
            surface,
            dock,
            playerSurface,
            controlsAreVisible,
            dockRef,
            injector,
        };
    }

    /** The lift the stylesheet reads; '' when the lines sit at the bottom. */
    const amount = (surface: HTMLElement) =>
        surface.style.getPropertyValue(CAPTIONS_LIFT_PROPERTY);

    it('lifts the lines by the dock room while the dock shows', () => {
        const { surface } = lift();
        expect(amount(surface)).toBe('118px');
    });

    // The lock of the cause (5-DIRECT-PROGRAMME-AUTRE-CHAINE-DEUX-IMAGES-F8):
    // read while a channel is being drawn, the dock had the page laid out twice.
    it('reads the dock once the page is laid out, not before', () => {
        FakeResizeObserver.late = true;
        const { surface } = lift();
        expect(amount(surface)).toBe('');
        FakeResizeObserver.last?.callback();
        expect(amount(surface)).toBe('118px');
    });

    it('puts them back down when the dock hides, and up again when it returns', () => {
        const { surface, controlsAreVisible } = lift();
        controlsAreVisible.set(false);
        TestBed.tick();
        expect(amount(surface)).toBe('');
        expect(FakeResizeObserver.last?.disconnected).toBe(true);

        controlsAreVisible.set(true);
        TestBed.tick();
        expect(amount(surface)).toBe('118px');
    });

    it('lifts nothing while the dock is hidden from the start', () => {
        const { surface } = lift({ visible: false });
        expect(amount(surface)).toBe('');
    });

    it('lifts nothing without a dock (the controls turned off)', () => {
        const { surface } = lift({ withDock: false });
        expect(amount(surface)).toBe('');
    });

    it('follows the dock when it grows (compact dock, fullscreen)', () => {
        const { surface, dock } = lift();
        expect(FakeResizeObserver.last?.observed).toEqual([dock]);
        Object.defineProperty(dock, 'offsetHeight', {
            configurable: true,
            get: () => 140,
        });
        FakeResizeObserver.last?.callback();
        expect(amount(surface)).toBe('162px');
    });

    it('leaves a replaced surface clean and lifts the new one', () => {
        const { surface, playerSurface } = lift();
        const next = document.createElement('div');
        playerSurface.set(next);
        TestBed.tick();
        expect(amount(surface)).toBe('');
        expect(amount(next)).toBe('118px');
    });

    it('leaves the surface clean when the controls go away', () => {
        const { surface, injector } = lift();
        injectors.splice(injectors.indexOf(injector), 1);
        injector.destroy();
        expect(amount(surface)).toBe('');
    });

    it('keeps the other inline styles of the surface', () => {
        const { surface, controlsAreVisible } = lift();
        surface.style.setProperty('--player-other', '1');
        controlsAreVisible.set(false);
        TestBed.tick();
        expect(surface.style.getPropertyValue('--player-other')).toBe('1');
    });

    it('still lifts, measured once, where ResizeObserver is missing', () => {
        globalThis.ResizeObserver =
            undefined as unknown as typeof ResizeObserver;
        const { surface } = lift();
        expect(amount(surface)).toBe('118px');
    });
});
