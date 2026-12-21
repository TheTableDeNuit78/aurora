import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import {
    ConfirmDialogComponent,
    laidOutWidth,
    leastItemWidth,
    oneLineDialogWidth,
} from './confirm-dialog.component';

function buttonsOf(root: HTMLElement) {
    return {
        confirm: root.querySelector(
            '[data-test-id="confirm-dialog-confirm"]'
        ) as HTMLButtonElement,
        cancel: root.querySelector(
            '[data-test-id="confirm-dialog-cancel"]'
        ) as HTMLButtonElement,
    };
}

describe('ConfirmDialogComponent actions', () => {
    it.each([false, true])(
        'keeps the action in place only when requested: %s',
        async (keepOpenOnConfirm) => {
            const onConfirm = jest.fn();
            const close = jest.fn();
            await TestBed.configureTestingModule({
                imports: [
                    ConfirmDialogComponent,
                    NoopAnimationsModule,
                    TranslateModule.forRoot(),
                ],
                providers: [
                    {
                        provide: MAT_DIALOG_DATA,
                        useValue: {
                            title: 'Recovery',
                            message: '/saved/entry',
                            confirmLabel: 'Copy',
                            cancelLabel: 'Close',
                            keepOpenOnConfirm,
                            onConfirm,
                        },
                    },
                    { provide: MatDialogRef, useValue: { close } },
                ],
            }).compileComponents();
            const fixture = TestBed.createComponent(ConfirmDialogComponent);
            fixture.detectChanges();
            const { confirm, cancel } = buttonsOf(fixture.nativeElement);
            confirm.click();
            if (keepOpenOnConfirm) {
                expect(onConfirm).toHaveBeenCalledTimes(1);
                expect(close).not.toHaveBeenCalled();
                expect(fixture.nativeElement.textContent).toContain(
                    '/saved/entry'
                );
            } else {
                expect(onConfirm).not.toHaveBeenCalled();
                expect(close).toHaveBeenCalledWith(true);
            }
            cancel.click();
            expect(close).toHaveBeenCalled();
        }
    );
});

describe('ConfirmDialogComponent labels and tone', () => {
    async function render(data: Record<string, unknown>) {
        await TestBed.configureTestingModule({
            imports: [
                ConfirmDialogComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: {
                        title: 'Remove playlist',
                        message: 'Delete it?',
                        confirmLabel: 'Remove playlist',
                        onConfirm: jest.fn(),
                        ...data,
                    },
                },
                { provide: MatDialogRef, useValue: { close: jest.fn() } },
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(ConfirmDialogComponent);
        fixture.detectChanges();
        return buttonsOf(fixture.nativeElement);
    }

    it('names the action instead of answering "Yes", and cancels by default', async () => {
        const { cancel, confirm } = await render({});

        expect(confirm.textContent?.trim()).toBe('Remove playlist');
        // No translations are loaded, so the key is the rendered text.
        expect(cancel.textContent?.trim()).toBe('CANCEL');
        expect(confirm.classList).not.toContain('app-destructive-button');
    });

    it('styles destructive confirmations as destructive', async () => {
        const { confirm } = await render({ tone: 'destructive' });

        expect(confirm.classList).toContain('app-destructive-button');
    });

    // Hugo, 29 Nov 2026 at 19:29: « Retirer » to the left of « Annuler ».
    it.each([false, true])(
        'puts the action left of the dismiss, the focus on the dismiss (keep open: %s)',
        async (keepOpenOnConfirm) => {
            const { cancel, confirm } = await render({ keepOpenOnConfirm });

            expect(
                confirm.compareDocumentPosition(cancel) &
                    Node.DOCUMENT_POSITION_FOLLOWING
            ).toBeTruthy();
            expect(cancel.hasAttribute('cdkFocusInitial')).toBe(true);
            expect(confirm.hasAttribute('cdkFocusInitial')).toBe(false);
        }
    );
});

// Hugo, 29 Nov 2026 at 19:29 (his capture of 19:26): « Retirer du
// gestionnaire de téléchargements » went under « Annuler » in the 440 px
// confirmation. Two actions that wrap widen the dialog. Hugo, 29 Nov 2026 at
// 20:15: « j'avais trop de vide à gauche du bouton rouge » — the 560 px preset
// left 118 px empty before it; the dialog now takes the width they need.
describe('oneLineDialogWidth', () => {
    it('adds the pane edges, the paddings, the row’s items and their gaps', () => {
        // The footer's empty spacer, « Retirer du gestionnaire de
        // téléchargements » and « Annuler »: 450 px of boxes, one more for
        // the computed widths' last decimal.
        expect(
            oneLineDialogWidth({
                paneWidth: 440,
                footerWidth: 438,
                footerPaddingInline: 40,
                gap: 8,
                itemWidths: [0, 304, 88],
            })
        ).toBe(451);
    });

    // The e2e at 21:31 read the real boxes: the spacer before the red action
    // is one of the row's items, so its gap counts too — left out, the
    // dialog came out 8 px short (442 px) and « Annuler » went underneath.
    it('counts the gap after the footer’s spacer too', () => {
        expect(
            oneLineDialogWidth({
                paneWidth: 440,
                footerWidth: 438,
                footerPaddingInline: 40,
                gap: 8,
                itemWidths: [0, 312.984, 78.6406],
            })
        ).toBe(450);
    });

    it('rounds fractional boxes up, never down', () => {
        expect(
            oneLineDialogWidth({
                paneWidth: 440,
                footerWidth: 438,
                footerPaddingInline: 40,
                gap: 8,
                itemWidths: [0, 304.4, 88.2],
            })
        ).toBe(451);
    });

    it('keeps a hair of room for the computed widths’ last decimal', () => {
        expect(
            oneLineDialogWidth({
                paneWidth: 440,
                footerWidth: 438,
                footerPaddingInline: 40,
                gap: 8,
                itemWidths: [0, 303.999, 88],
            })
        ).toBe(451);
    });

    // The actions wrap at the pane's width: a smaller answer is a misreading
    // (the e2e at 21:17 left the dialog at 440 px, « Annuler » underneath).
    it('never answers the pane’s own width or less', () => {
        expect(
            oneLineDialogWidth({
                paneWidth: 440,
                footerWidth: 438,
                footerPaddingInline: 40,
                gap: 8,
                itemWidths: [0, 300, 70],
            })
        ).toBe(441);
    });
});

describe('leastItemWidth', () => {
    const item = {
        width: '79px',
        boxSizing: 'content-box',
        paddingLeft: '0px',
        paddingRight: '0px',
        borderLeftWidth: '0px',
        borderRightWidth: '0px',
        marginLeft: '0px',
        marginRight: '0px',
        minWidth: 'auto',
        flexGrow: '0',
    };

    // The spacer grows into what the actions leave: on a wrapped row it
    // reads 79 px, yet the actions need it at none.
    it('takes an item that grows at its min width, not at what it filled', () => {
        expect(leastItemWidth({ ...item, flexGrow: '1' })).toBe(0);
    });

    it('takes an action at its laid-out width and its margins', () => {
        expect(
            leastItemWidth({ ...item, marginLeft: '4px', marginRight: '2px' })
        ).toBe(85);
    });
});

describe('laidOutWidth', () => {
    const box = {
        width: '300px',
        paddingLeft: '12px',
        paddingRight: '12px',
        borderLeftWidth: '1px',
        borderRightWidth: '1px',
    };

    it('reads a border-box width as it is', () => {
        expect(laidOutWidth({ ...box, boxSizing: 'border-box' })).toBe(300);
    });

    it('adds the paddings and borders to a content-box width', () => {
        expect(laidOutWidth({ ...box, boxSizing: 'content-box' })).toBe(326);
    });
});

describe('ConfirmDialogComponent width', () => {
    afterEach(() => {
        jest.restoreAllMocks();
        document.body.innerHTML = '';
    });

    /** The boxes of a real dialog: the pane, its footer and the two actions. */
    interface Layout {
        readonly pane: number;
        readonly footer: number;
        readonly confirm: number;
        readonly cancel: number;
        readonly direction?: 'row' | 'column';
        /**
         * The open animation's scale on the surface at that moment: the boxes
         * on screen read smaller, the layout does not.
         */
        readonly scale?: number;
    }

    function measure(layout: Layout) {
        const scale = layout.scale ?? 1;
        const widthOf = (element: Element): number | null => {
            if (element.classList.contains('cdk-overlay-pane')) {
                return layout.pane;
            }
            if (element.classList.contains('app-dialog__footer')) {
                return layout.footer;
            }
            const id = (element as HTMLElement).dataset?.['testId'];
            if (id === 'confirm-dialog-confirm') return layout.confirm;
            if (id === 'confirm-dialog-cancel') return layout.cancel;
            return null;
        };
        // What the screen shows while the surface scales in.
        jest.spyOn(
            Element.prototype,
            'getBoundingClientRect'
        ).mockImplementation(function (this: Element) {
            const width = (widthOf(this) ?? 0) * scale;
            return { width, height: 0, x: 0, y: 0 } as DOMRect;
        });
        // What the layout holds, whatever the animation does — as the app
        // lays the footer out (the e2e at 21:31): the slot wrapper adds no
        // box, the empty spacer grows into what the wrapped row leaves.
        const computed = window.getComputedStyle.bind(window);
        const flat = {
            boxSizing: 'border-box',
            flexDirection: 'row',
            columnGap: 'normal',
            paddingLeft: '0px',
            paddingRight: '0px',
            borderLeftWidth: '0px',
            borderRightWidth: '0px',
            marginLeft: '0px',
            marginRight: '0px',
            minWidth: 'auto',
            flexGrow: '0',
        };
        jest.spyOn(window, 'getComputedStyle').mockImplementation(
            (element: Element, pseudo?: string | null) => {
                if (element.hasAttribute('appDialogFooter')) {
                    return {
                        ...flat,
                        display: 'contents',
                        width: 'auto',
                    } as CSSStyleDeclaration;
                }
                if (element.classList.contains('app-dialog__footer-spacer')) {
                    return {
                        ...flat,
                        display: 'block',
                        boxSizing: 'content-box',
                        width: '79px',
                        flexGrow: '1',
                    } as CSSStyleDeclaration;
                }
                const width = widthOf(element);
                if (width === null) return computed(element, pseudo);
                const footer = element.classList.contains('app-dialog__footer');
                return {
                    ...flat,
                    display: footer ? 'flex' : 'inline-flex',
                    width: `${width}px`,
                    flexDirection: footer ? (layout.direction ?? 'row') : 'row',
                    columnGap: footer ? '8px' : 'normal',
                    paddingLeft: footer ? '20px' : '0px',
                    paddingRight: footer ? '20px' : '0px',
                } as CSSStyleDeclaration;
            }
        );
    }

    async function open(cancelTop: number, width?: string, layout?: Layout) {
        jest.spyOn(
            HTMLElement.prototype,
            'offsetTop',
            'get'
        ).mockImplementation(function (this: HTMLElement) {
            return this.dataset['testId'] === 'confirm-dialog-cancel'
                ? cancelTop
                : 0;
        });
        if (layout) measure(layout);
        const updateSize = jest.fn();
        await TestBed.configureTestingModule({
            imports: [
                ConfirmDialogComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: {
                        title: 'Retirer le téléchargement partiel ?',
                        message: 'Il ne pourra plus être repris.',
                        confirmLabel:
                            'Retirer du gestionnaire de téléchargements',
                        tone: 'destructive',
                        width,
                        onConfirm: jest.fn(),
                    },
                },
                {
                    provide: MatDialogRef,
                    useValue: { close: jest.fn(), updateSize },
                },
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(ConfirmDialogComponent);
        if (layout) {
            const pane = document.createElement('div');
            pane.className = 'cdk-overlay-pane';
            pane.appendChild(fixture.nativeElement);
            document.body.appendChild(pane);
        }
        fixture.detectChanges();
        return updateSize;
    }

    const HIS_LABEL: Layout = {
        pane: 440,
        footer: 438,
        confirm: 304,
        cancel: 88,
    };

    it('grows to the width its two actions need, no more', async () => {
        const updateSize = await open(52, undefined, HIS_LABEL);

        expect(updateSize).toHaveBeenCalledTimes(1);
        expect(updateSize).toHaveBeenCalledWith('451px');
    });

    // Seen in the e2e at 21:10: measured on screen while the open animation
    // still scaled the surface, the dialog came out ~10 px too wide.
    it('reads the layout, not the boxes on screen, while the dialog scales in', async () => {
        const updateSize = await open(52, undefined, {
            ...HIS_LABEL,
            scale: 0.8,
        });

        expect(updateSize).toHaveBeenCalledWith('451px');
    });

    // The boxes the e2e read at 21:31 in the real app.
    it('fits the real boxes of « Retirer du gestionnaire de téléchargements »', async () => {
        const updateSize = await open(52, undefined, {
            pane: 440,
            footer: 438,
            confirm: 312.984,
            cancel: 78.6406,
        });

        expect(updateSize).toHaveBeenCalledWith('450px');
    });

    it('never grows past the md preset', async () => {
        const updateSize = await open(52, undefined, {
            ...HIS_LABEL,
            confirm: 480,
        });

        expect(updateSize).toHaveBeenCalledWith('560px');
    });

    it('leaves a stacked phone footer as it is', async () => {
        const updateSize = await open(52, undefined, {
            ...HIS_LABEL,
            direction: 'column',
        });

        expect(updateSize).not.toHaveBeenCalled();
    });

    it('without a pane to measure, widens to the md preset', async () => {
        const updateSize = await open(52);

        expect(updateSize).toHaveBeenCalledTimes(1);
        expect(updateSize).toHaveBeenCalledWith('560px');
    });

    it('keeps its width when the two actions share a line', async () => {
        const updateSize = await open(0);

        expect(updateSize).not.toHaveBeenCalled();
    });

    it("keeps a caller's own wider width", async () => {
        const updateSize = await open(52, '640px');

        expect(updateSize).not.toHaveBeenCalled();
    });

    it("still widens a caller's narrower width", async () => {
        const updateSize = await open(52, '480px');

        expect(updateSize).toHaveBeenCalledWith('560px');
    });
});
