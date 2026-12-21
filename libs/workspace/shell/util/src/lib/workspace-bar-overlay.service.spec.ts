import { TestBed } from '@angular/core/testing';
import {
    SHOWCASE_UNDER_BAR_MIN,
    WORKSPACE_BAR_HEIGHT,
    WorkspaceBarOverlayService,
} from './workspace-bar-overlay.service';

type Callback = (entries: Partial<IntersectionObserverEntry>[]) => void;

class FakeIntersectionObserver {
    static all: FakeIntersectionObserver[] = [];
    readonly targets: Element[] = [];
    disconnected = false;

    constructor(
        readonly callback: Callback,
        readonly options: IntersectionObserverInit
    ) {
        FakeIntersectionObserver.all.push(this);
    }

    observe(target: Element): void {
        this.targets.push(target);
    }

    disconnect(): void {
        this.disconnected = true;
    }

    fire(entry: Partial<IntersectionObserverEntry>): void {
        this.callback([entry]);
    }
}

describe('WorkspaceBarOverlayService', () => {
    let service: WorkspaceBarOverlayService;
    const original = (globalThis as { IntersectionObserver?: unknown })
        .IntersectionObserver;

    beforeEach(() => {
        FakeIntersectionObserver.all = [];
        (
            globalThis as { IntersectionObserver?: unknown }
        ).IntersectionObserver = FakeIntersectionObserver;
        service = TestBed.inject(WorkspaceBarOverlayService);
    });

    afterEach(() => {
        (
            globalThis as { IntersectionObserver?: unknown }
        ).IntersectionObserver = original;
    });

    it('is under the bar while any owner says so', () => {
        const a = {};
        const b = {};
        expect(service.showcaseUnderBar()).toBe(false);
        service.setShowcaseUnderBar(a, true);
        service.setShowcaseUnderBar(b, true);
        service.setShowcaseUnderBar(a, false);
        expect(service.showcaseUnderBar()).toBe(true);
        service.setShowcaseUnderBar(b, false);
        expect(service.showcaseUnderBar()).toBe(false);
    });

    it("keeps the old app's thresholds: a 90px bar, 144px of showcase", () => {
        expect(WORKSPACE_BAR_HEIGHT).toBe(90);
        expect(SHOWCASE_UNDER_BAR_MIN).toBe(144);
    });

    it('needs both enough showcase left and its top edge behind the bar', () => {
        const showcase = document.createElement('section');
        const mark = document.createElement('span');
        const stop = service.watch({}, showcase, mark);
        const [onShowcase, onMark] = FakeIntersectionObserver.all;
        expect(onShowcase.targets).toEqual([showcase]);
        expect(onShowcase.options.rootMargin).toBe('-144px 0px 0px 0px');
        expect(onMark.targets).toEqual([mark]);
        expect(onMark.options.rootMargin).toBe('-90px 0px 0px 0px');

        // At the window's top, under the bar.
        onShowcase.fire({ isIntersecting: true });
        expect(service.showcaseUnderBar()).toBe(false);
        onMark.fire({
            isIntersecting: false,
            boundingClientRect: { top: 0 } as DOMRectReadOnly,
        });
        expect(service.showcaseUnderBar()).toBe(true);

        // Scrolled until less than 144px of it is left: the rows pass under.
        onShowcase.fire({ isIntersecting: false });
        expect(service.showcaseUnderBar()).toBe(false);
        onShowcase.fire({ isIntersecting: true });
        expect(service.showcaseUnderBar()).toBe(true);

        // Pushed below the bar (a banner above it): its top is in sight.
        onMark.fire({
            isIntersecting: true,
            boundingClientRect: { top: 120 } as DOMRectReadOnly,
        });
        expect(service.showcaseUnderBar()).toBe(false);
        // Out of the band but BELOW the window: not behind the bar.
        onMark.fire({
            isIntersecting: false,
            boundingClientRect: { top: 2000 } as DOMRectReadOnly,
        });
        expect(service.showcaseUnderBar()).toBe(false);

        onMark.fire({
            isIntersecting: false,
            boundingClientRect: { top: 0 } as DOMRectReadOnly,
        });
        expect(service.showcaseUnderBar()).toBe(true);
        stop();
        expect(onShowcase.disconnected).toBe(true);
        expect(onMark.disconnected).toBe(true);
        expect(service.showcaseUnderBar()).toBe(false);
    });

    it('does nothing without IntersectionObserver', () => {
        (
            globalThis as { IntersectionObserver?: unknown }
        ).IntersectionObserver = undefined;
        const stop = service.watch(
            {},
            document.createElement('section'),
            document.createElement('span')
        );
        expect(FakeIntersectionObserver.all).toHaveLength(0);
        expect(() => stop()).not.toThrow();
        expect(service.showcaseUnderBar()).toBe(false);
    });
});
