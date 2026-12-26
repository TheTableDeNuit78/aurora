import {
    Directive,
    ElementRef,
    Injector,
    Renderer2,
    RendererStyleFlags2,
    afterNextRender,
    inject,
    input,
    output,
    OnChanges,
    OnInit,
    OnDestroy,
    SimpleChanges,
    effect,
    signal,
    AfterViewInit,
} from '@angular/core';
import { ColumnDrag } from './column-drag';

const SHARED_SIDEBAR_WIDTH_KEY = 'sidebar-width';
const SIDEBAR_WIDTH_KEY_ALIASES = new Set([
    SHARED_SIDEBAR_WIDTH_KEY,
    'downloads-sidebar-width',
    'workspace-sources-panel-width',
    'workspace-context-panel-width',
    'workspace-settings-panel-width',
    'workspace-favorites-panel-width',
    'iptvnator_video_sidebar_width',
]);
/** A click slips by less than this: two of them still make a double-click. */
const DRAGGED_PX = 4;

function parseStoredWidth(value: string): number | null {
    const width = parseInt(value, 10);
    return Number.isNaN(width) ? null : width;
}

/**
 * ResizableDirective - Makes an element horizontally resizable by dragging its edge.
 *
 * Usage:
 * ```html
 * <div appResizable [minWidth]="200" [maxWidth]="600" [storageKey]="'sidebar-width'">
 *   Content here
 * </div>
 * ```
 *
 * Features:
 * - Smooth drag handle with visual feedback
 * - Persists width to localStorage
 * - Respects min/max width constraints
 * - Emits width changes for reactive updates
 * - Gives its content the same width in `--resizable-width`: a host that
 *   slides open or shut keeps it laid out (`live-layout`'s sidebar)
 */
@Directive({
    selector: '[appResizable]',
    standalone: true,
})
export class ResizableDirective
    implements OnChanges, OnInit, AfterViewInit, OnDestroy
{
    /** Minimum width in pixels */
    readonly minWidth = input<number>(200);

    /** Maximum width in pixels */
    readonly maxWidth = input<number>(600);

    /** LocalStorage key for persisting width. Defaults to shared sidebar key when omitted. */
    readonly storageKey = input<string>('');

    /** Default width to use when no stored value exists */
    readonly defaultWidth = input<number>(400);

    /** Position of the resize handle: 'right' or 'left' */
    readonly handlePosition = input<'right' | 'left'>('right');

    /**
     * A double-click on the handle takes the default width back and keeps it
     * (C110 1, Hugo, 24 Nov 2026 at 13:47: the categories column only).
     */
    readonly resetOnDoubleClick = input(false);

    /** The handle's tooltip; none when empty. */
    readonly handleTitle = input('');

    /** Emits when width changes during resize */
    readonly widthChange = output<number>();

    /** Emits when resize starts */
    readonly resizeStart = output<void>();

    /** Emits when resize ends */
    readonly resizeEnd = output<number>();

    private handleElement: HTMLElement | null = null;
    private isResizing = signal(false);
    private startX = 0;
    private startWidth = 0;
    private widthBeforeResize = 0;
    private currentWidth = signal(0);

    // Event listener references for cleanup
    private boundMouseMove: ((e: MouseEvent) => void) | null = null;
    private boundMouseUp: ((e: MouseEvent) => void) | null = null;
    private boundTouchMove: ((e: TouchEvent) => void) | null = null;
    private boundTouchEnd: ((e: TouchEvent) => void) | null = null;
    private readonly el = inject(ElementRef<HTMLElement>);
    private readonly renderer = inject(Renderer2);
    private readonly injector = inject(Injector);
    private readonly columnDrag = inject(ColumnDrag);

    constructor() {
        // Apply resizing class when dragging
        effect(() => {
            if (this.isResizing()) {
                this.renderer.addClass(this.el.nativeElement, 'is-resizing');
            } else {
                this.renderer.removeClass(this.el.nativeElement, 'is-resizing');
            }
        });
    }

    ngOnInit(): void {
        // Load persisted width FIRST to avoid flash of default width
        this.loadPersistedWidth();
        this.setupStyles();
    }

    /**
     * A host that changes role in place (the categories column, plain or
     * the Films showcase's, V) changes its key or limits: its width is read
     * again, as when it was made — before this render, so it never shows the
     * other role's width.
     */
    ngOnChanges(changes: SimpleChanges): void {
        const sizing = ['storageKey', 'minWidth', 'maxWidth', 'defaultWidth'];
        if (
            sizing.some((name) => changes[name] && !changes[name].firstChange)
        ) {
            this.loadPersistedWidth();
        }
        // The translate pipe can hand the words over after the handle is made.
        if (changes['handleTitle'] && this.handleElement) {
            this.applyHandleTitle(this.handleElement);
        }
    }

    ngAfterViewInit(): void {
        this.createResizeHandle();
    }

    ngOnDestroy(): void {
        // Gone while it is dragged: the page is not left under its cursor.
        if (this.isResizing()) this.letGo();
        if (this.handleElement) {
            this.handleElement.remove();
        }
    }

    private setupStyles(): void {
        const el = this.el.nativeElement;

        // Add transition for smooth width changes (only when not dragging)
        this.renderer.addClass(el, 'resizable-element');

        // Ensure the element has position relative for handle positioning.
        // Read once the view is rendered, before the frame is painted: read
        // here, while the view is being made, the browser styled the whole
        // page mid-render, then again to paint (4.5 to 5.9 ms at each tab
        // that makes a column, V).
        afterNextRender(
            {
                earlyRead: () => window.getComputedStyle(el).position,
                write: (position) => {
                    if (position === 'static') {
                        this.renderer.setStyle(el, 'position', 'relative');
                    }
                },
            },
            { injector: this.injector }
        );
    }

    private createResizeHandle(): void {
        const handle = this.renderer.createElement('div');
        this.handleElement = handle;

        // Set up handle classes based on position
        this.renderer.addClass(handle, 'resize-handle');
        this.renderer.addClass(
            handle,
            `resize-handle--${this.handlePosition()}`
        );

        // Create inner visual elements for the handle
        const handleLine = this.renderer.createElement('div');
        this.renderer.addClass(handleLine, 'resize-handle__line');
        this.renderer.appendChild(handle, handleLine);

        // Create grip dots
        const gripDots = this.renderer.createElement('div');
        this.renderer.addClass(gripDots, 'resize-handle__grip');
        for (let i = 0; i < 3; i++) {
            const dot = this.renderer.createElement('span');
            this.renderer.appendChild(gripDots, dot);
        }
        this.renderer.appendChild(handle, gripDots);

        // Mouse events
        this.renderer.listen(handle, 'mousedown', (e: MouseEvent) =>
            this.onMouseDown(e)
        );

        // Touch events for mobile support
        this.renderer.listen(handle, 'touchstart', (e: TouchEvent) =>
            this.onTouchStart(e)
        );

        this.renderer.listen(handle, 'dblclick', (e: MouseEvent) =>
            this.onDoubleClick(e)
        );
        this.applyHandleTitle(handle);

        // Append handle to element
        this.renderer.appendChild(this.el.nativeElement, handle);
    }

    private applyHandleTitle(handle: HTMLElement): void {
        const title = this.handleTitle().trim();
        if (title) {
            this.renderer.setAttribute(handle, 'title', title);
        } else {
            this.renderer.removeAttribute(handle, 'title');
        }
    }

    /**
     * Its two clicks were not resizes (nothing moved, nothing kept); the
     * double-click is one, to the default width, so it is kept like a drag
     * — on the key it shares, as a drag to that width would be.
     */
    private onDoubleClick(e: MouseEvent): void {
        if (!this.resetOnDoubleClick()) return;
        e.preventDefault();
        e.stopPropagation();

        const width = this.clampWidth(this.defaultWidth());
        this.setWidth(width);
        this.widthChange.emit(width);
        this.persistWidth();
    }

    /**
     * Sidebars sharing a key have different limits, so the stored width is
     * clamped for rendering only: writing it back would hand every other
     * sidebar the narrowest (or widest) limit. Only a user resize persists.
     */
    private loadPersistedWidth(): void {
        const storedWidth = this.readStoredWidth();
        this.setWidthImmediate(
            storedWidth === null
                ? this.defaultWidth()
                : this.clampWidth(storedWidth)
        );
    }

    /** The unclamped stored width, migrating a legacy key's raw value. */
    private readStoredWidth(): number | null {
        const { key, legacyKeys } = this.resolveStorageKey();
        const stored = localStorage.getItem(key);
        if (stored) {
            return parseStoredWidth(stored);
        }

        for (const legacyKey of legacyKeys) {
            const legacyValue = localStorage.getItem(legacyKey);
            if (!legacyValue) continue;

            const width = parseStoredWidth(legacyValue);
            if (width !== null) {
                localStorage.setItem(key, legacyValue);
                localStorage.removeItem(legacyKey);
            }
            return width;
        }

        return null;
    }

    /** Set width immediately without CSS transition */
    private setWidthImmediate(width: number): void {
        // Temporarily disable transition for immediate application
        this.renderer.setStyle(this.el.nativeElement, 'transition', 'none');
        this.setWidth(width);

        // Re-enable transition after a frame
        requestAnimationFrame(() => {
            this.renderer.removeStyle(this.el.nativeElement, 'transition');
        });
    }

    private onMouseDown(e: MouseEvent): void {
        e.preventDefault();
        e.stopPropagation();

        this.startResize(e.clientX);

        this.boundMouseMove = (event: MouseEvent) => this.onMouseMove(event);
        this.boundMouseUp = () => this.onMouseUp();

        document.addEventListener('mousemove', this.boundMouseMove);
        document.addEventListener('mouseup', this.boundMouseUp);
    }

    private onTouchStart(e: TouchEvent): void {
        if (e.touches.length !== 1) return;

        e.preventDefault();
        e.stopPropagation();

        this.startResize(e.touches[0].clientX);

        this.boundTouchMove = (event: TouchEvent) => this.onTouchMove(event);
        this.boundTouchEnd = () => this.onTouchEnd();

        document.addEventListener('touchmove', this.boundTouchMove, {
            passive: false,
        });
        document.addEventListener('touchend', this.boundTouchEnd);
    }

    private startResize(clientX: number): void {
        this.isResizing.set(true);
        this.columnDrag.active.set(true);
        this.startX = clientX;
        this.startWidth = this.renderedWidth();
        this.widthBeforeResize = this.currentWidth();
        this.resizeStart.emit();
    }

    /**
     * The rendered width in the box `style.width` sizes: the content box for
     * a content-box host, the border box for a border-box one. `offsetWidth`
     * always includes padding and border, so starting from it widened padded
     * hosts by that amount on the first move.
     */
    private renderedWidth(): number {
        const width = parseFloat(
            window.getComputedStyle(this.el.nativeElement).width
        );
        return Number.isFinite(width) ? width : this.currentWidth();
    }

    private onMouseMove(e: MouseEvent): void {
        if (!this.isResizing()) return;
        this.resize(e.clientX);
    }

    private onTouchMove(e: TouchEvent): void {
        if (!this.isResizing() || e.touches.length !== 1) return;
        e.preventDefault();
        this.resize(e.touches[0].clientX);
    }

    private resize(clientX: number): void {
        // The cursor, wherever the mouse goes from here (`resizable.scss`).
        // Not from the press: the click would then end on that box, and the
        // double-click never reach the handle.
        if (Math.abs(clientX - this.startX) >= DRAGGED_PX) {
            this.renderer.addClass(document.body, 'resizing-active');
        }
        const delta =
            this.handlePosition() === 'right'
                ? clientX - this.startX
                : this.startX - clientX;

        const newWidth = this.clampWidth(this.startWidth + delta);
        this.setWidth(newWidth);
        this.widthChange.emit(newWidth);
    }

    private onMouseUp(): void {
        this.endResize();
    }

    private onTouchEnd(): void {
        this.endResize();
    }

    private endResize(): void {
        if (!this.isResizing()) return;

        // Let go while the mouse still moves, the last width comes in the same
        // frame: laid out here, still held. After, the column would slide to it.
        this.renderedWidth();
        this.letGo();
        // A click on the handle is not a resize: persisting would save the
        // width this sidebar clamped instead of the shared one.
        if (this.currentWidth() !== this.widthBeforeResize) {
            this.persistWidth();
        }
        this.resizeEnd.emit(this.currentWidth());
    }

    private letGo(): void {
        this.isResizing.set(false);
        this.columnDrag.active.set(false);
        this.renderer.removeClass(document.body, 'resizing-active');
        this.removeGlobalListeners();
    }

    private removeGlobalListeners(): void {
        if (this.boundMouseMove) {
            document.removeEventListener('mousemove', this.boundMouseMove);
            this.boundMouseMove = null;
        }
        if (this.boundMouseUp) {
            document.removeEventListener('mouseup', this.boundMouseUp);
            this.boundMouseUp = null;
        }
        if (this.boundTouchMove) {
            document.removeEventListener('touchmove', this.boundTouchMove);
            this.boundTouchMove = null;
        }
        if (this.boundTouchEnd) {
            document.removeEventListener('touchend', this.boundTouchEnd);
            this.boundTouchEnd = null;
        }
    }

    private clampWidth(width: number): number {
        return Math.max(this.minWidth(), Math.min(this.maxWidth(), width));
    }

    private setWidth(width: number): void {
        const el = this.el.nativeElement;
        this.currentWidth.set(width);
        this.renderer.setStyle(el, 'width', `${width}px`);
        this.renderer.setStyle(
            el,
            '--resizable-width',
            `${width}px`,
            RendererStyleFlags2.DashCase
        );
    }

    private persistWidth(): void {
        const { key } = this.resolveStorageKey();
        if (key) {
            localStorage.setItem(key, this.currentWidth().toString());
        }
    }

    private resolveStorageKey(): { key: string; legacyKeys: string[] } {
        const rawKey = this.storageKey().trim();
        if (!rawKey) {
            return { key: SHARED_SIDEBAR_WIDTH_KEY, legacyKeys: [] };
        }

        if (SIDEBAR_WIDTH_KEY_ALIASES.has(rawKey)) {
            return {
                key: SHARED_SIDEBAR_WIDTH_KEY,
                legacyKeys: rawKey === SHARED_SIDEBAR_WIDTH_KEY ? [] : [rawKey],
            };
        }

        return { key: rawKey, legacyKeys: [] };
    }
}
