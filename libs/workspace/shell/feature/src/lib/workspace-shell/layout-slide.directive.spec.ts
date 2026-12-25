import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
    LAYOUT_SLIDE_ACTIVE_CLASS,
    LAYOUT_SLIDE_DURATION_MS,
    LayoutSlideDirective,
    translateX,
} from './layout-slide.directive';

@Component({
    imports: [LayoutSlideDirective],
    template: `
        <div
            [appLayoutSlide]="slideKey()"
            [layoutSlideRecordOn]="recordKey()"
            layoutSlideTargets=".target"
        >
            <span class="target"></span>
        </div>
    `,
})
class HostComponent {
    readonly slideKey = signal('panel');
    readonly recordKey = signal(0);
}

interface FakeAnimation {
    readonly keyframes: Keyframe[];
    readonly options: KeyframeAnimationOptions;
    cancelled: boolean;
    finish(): void;
}

describe('LayoutSlideDirective', () => {
    let fixture: ComponentFixture<HostComponent>;
    let target: HTMLElement;
    let left: number;
    let animations: FakeAnimation[];
    let reducedMotion: boolean;
    /** How many times a position was read: each read may lay the page out. */
    let reads: number;
    const originalMatchMedia = window.matchMedia;

    beforeEach(() => {
        left = 60;
        animations = [];
        reducedMotion = false;
        reads = 0;
        window.matchMedia = ((query: string) => ({
            matches: reducedMotion && query.includes('reduce'),
        })) as unknown as typeof window.matchMedia;

        create();
        render();
    });

    afterEach(() => {
        window.matchMedia = originalMatchMedia;
    });

    function create(): void {
        fixture = TestBed.createComponent(HostComponent);
        target = fixture.nativeElement.querySelector('.target');
        Object.defineProperty(target, 'offsetLeft', {
            configurable: true,
            get: () => {
                reads++;
                return left;
            },
        });
        target.animate = ((
            keyframes: Keyframe[],
            options: KeyframeAnimationOptions
        ) => {
            const listeners: (() => void)[] = [];
            const animation = {
                keyframes,
                options,
                cancelled: false,
                addEventListener: (_type: string, listener: () => void) =>
                    listeners.push(listener),
                finish: () => listeners.forEach((listener) => listener()),
                cancel: () => {
                    animation.cancelled = true;
                    animation.finish();
                },
            };
            animations.push(animation);
            return animation;
        }) as unknown as HTMLElement['animate'];
    }

    function render(): void {
        fixture.detectChanges();
        TestBed.tick();
    }

    it('slides a target from its previous position when the key changes', () => {
        left = 383;
        fixture.componentInstance.slideKey.set('single-pane');
        render();

        expect(animations).toHaveLength(1);
        expect(animations[0].keyframes).toEqual([
            { transform: 'translateX(-323px)' },
            { transform: 'none' },
        ]);
        expect(animations[0].options.duration).toBe(LAYOUT_SLIDE_DURATION_MS);
        expect(target.classList).toContain(LAYOUT_SLIDE_ACTIVE_CLASS);
        expect(target.style.getPropertyValue('--layout-slide-start')).toBe(
            '0px'
        );
        expect(target.style.getPropertyValue('--layout-slide-end')).toBe(
            '323px'
        );

        animations[0].finish();
        expect(target.classList).not.toContain(LAYOUT_SLIDE_ACTIVE_CLASS);
        expect(target.style.getPropertyValue('--layout-slide-end')).toBe('');
    });

    it('does not animate the first render, and records moves of other changes instead of sliding them', () => {
        expect(animations).toEqual([]);
        left = 120;
        fixture.componentInstance.recordKey.set(1);
        render();
        expect(animations).toEqual([]);

        left = 80;
        fixture.componentInstance.slideKey.set('single-pane');
        render();
        expect(animations[0].keyframes[0]).toEqual({
            transform: 'translateX(40px)',
        });
    });

    // 5-LANCEMENT-MISES-EN-PAGE-FORCEES-F4: the shell's first render laid the
    // whole page out to read where its header stood.
    // 5-COQUILLE-GLISSE-SANS-FORCER-F5: nor to slide them, at each click that
    // shows or hides the context panel.
    it('has the browser say where the targets are, and lays nothing out to record or slide them', () => {
        const original = globalThis.ResizeObserver;
        const observed = new Set<Element>();
        /** A frame: what was observed anew since the last one is reported. */
        let frame: () => void = () => undefined;
        globalThis.ResizeObserver = class implements ResizeObserver {
            constructor(callback: ResizeObserverCallback) {
                frame = () => {
                    if (observed.size === 0) return;
                    observed.clear();
                    callback([], this);
                };
            }
            observe(element: Element): void {
                observed.add(element);
            }
            unobserve(element: Element): void {
                observed.delete(element);
            }
            disconnect(): void {
                observed.clear();
            }
        };
        try {
            create();
            reads = 0;
            render();
            expect(reads).toBe(0);
            frame();
            expect(reads).toBe(1);

            // Moved by something else than the slide: recorded the same way.
            left = 120;
            reads = 0;
            fixture.componentInstance.recordKey.set(1);
            render();
            expect(reads).toBe(0);
            frame();

            left = 80;
            reads = 0;
            fixture.componentInstance.slideKey.set('single-pane');
            render();
            // Another render before the frame: the slide is still due.
            fixture.componentInstance.recordKey.set(2);
            render();
            expect(reads).toBe(0);
            frame();
            expect(animations).toHaveLength(1);
            expect(animations[0].keyframes[0]).toEqual({
                transform: 'translateX(40px)',
            });

            // Resized afterwards: a record again, never a second slide.
            left = 90;
            observed.add(target);
            frame();
            expect(animations).toHaveLength(1);
        } finally {
            globalThis.ResizeObserver = original;
        }
    });

    it('keeps a finished slide from clearing a newer one', () => {
        left = 383;
        fixture.componentInstance.slideKey.set('single-pane');
        render();
        left = 60;
        fixture.componentInstance.slideKey.set('panel');
        render();

        animations[0].finish();
        expect(target.classList).toContain(LAYOUT_SLIDE_ACTIVE_CLASS);
        expect(target.style.getPropertyValue('--layout-slide-start')).toBe(
            '323px'
        );
    });

    it('starts an interrupted slide from where the target is drawn', () => {
        left = 383;
        fixture.componentInstance.slideKey.set('single-pane');
        render();
        // 40 ms in, the first slide draws the target at 172 px.
        target.style.transform = 'matrix(1, 0, 0, 1, -211, 0)';
        left = 60;
        fixture.componentInstance.slideKey.set('panel');
        render();

        expect(animations).toHaveLength(2);
        expect(animations[0].cancelled).toBe(true);
        expect(animations[1].keyframes[0]).toEqual({
            transform: 'translateX(112px)',
        });
        expect(target.classList).toContain(LAYOUT_SLIDE_ACTIVE_CLASS);
    });

    it('reads the x translation of computed transforms', () => {
        expect(translateX('none')).toBe(0);
        expect(translateX('matrix(1, 0, 0, 1, -211.5, 0)')).toBe(-211.5);
        expect(
            translateX(
                'matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 44, 0, 0, 1)'
            )
        ).toBe(44);
    });

    it('does not animate when the target did not move', () => {
        fixture.componentInstance.slideKey.set('single-pane');
        render();
        expect(animations).toEqual([]);
    });

    it('jumps under prefers-reduced-motion', () => {
        reducedMotion = true;
        left = 383;
        fixture.componentInstance.slideKey.set('single-pane');
        render();
        expect(animations).toEqual([]);
        expect(target.classList).not.toContain(LAYOUT_SLIDE_ACTIVE_CLASS);
    });
});
