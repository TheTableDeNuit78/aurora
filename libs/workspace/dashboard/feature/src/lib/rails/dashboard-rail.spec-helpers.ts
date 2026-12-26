import { TestBed } from '@angular/core/testing';

/** The device loses its network, then has it back, as the browser says it. */
export function cutThenBack(): void {
    const onLine = jest.spyOn(navigator, 'onLine', 'get');
    for (const there of [false, true]) {
        onLine.mockReturnValue(there);
        window.dispatchEvent(new Event(there ? 'online' : 'offline'));
        TestBed.tick();
    }
    onLine.mockRestore();
}

/** The browser's `ResizeObserver` for a test that says when it lays out. */
export interface FakeResizeObserver {
    readonly ResizeObserver: unknown;
    /** The browser's layout, before its paint: the notices then due. */
    layOut(): void;
    /** The window's size changed: every element observed is told. */
    resize(): void;
}

/** As Chromium's: only an element not observed yet gets a notice. */
export function fakeResizeObserver(): FakeResizeObserver {
    const notices = new Set<() => void>();
    const due = new Set<() => void>();
    return {
        ResizeObserver: class {
            private readonly observed = new Set<Element>();
            constructor(private readonly notify: () => void) {
                notices.add(notify);
            }
            observe(element: Element): void {
                if (this.observed.has(element)) return;
                this.observed.add(element);
                due.add(this.notify);
            }
            unobserve(element: Element): void {
                this.observed.delete(element);
            }
            disconnect(): void {
                this.observed.clear();
            }
        },
        layOut() {
            const told = [...due];
            due.clear();
            told.forEach((notify) => notify());
        },
        resize() {
            notices.forEach((notify) => notify());
        },
    };
}
