/** The inputs that show no caret. */
const WITHOUT_CARET =
    /^(button|checkbox|color|file|image|radio|range|reset|submit)$/;

const isTextField = (
    target: EventTarget | null
): target is HTMLInputElement | HTMLTextAreaElement =>
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && !WITHOUT_CARET.test(target.type));

/**
 * Takes a text field's caret away with the focus that leaves it.
 *
 * Chrome leaves it there. When the field then goes with its dialog, the caret
 * moves to where the dialog was, in the empty overlay container. Nobody sees
 * it, and Chrome looks for its place again at every frame that moves, through
 * the whole page, until a reload. On the phone, after the categories of Films,
 * the worst frame of a scroll in Live went from 17 to 67 ms
 * (5-TEL-PAGE-LOURDE-APRES-BOITE-F6, 1 Jan 2027).
 *
 * The field remembers its own place: back in it, the caret is where it was.
 */
export function dropForgottenCaret(page: Document): void {
    page.addEventListener(
        'focusout',
        ({ target }) => {
            // Still the active one: he left the window, not the field.
            if (!isTextField(target) || page.activeElement === target) return;
            const selection = page.getSelection();
            // Chrome places what is selected in a field on the field's parent:
            // anywhere else, it is a text of the page, and it stays.
            const pageText =
                selection?.type === 'Range' &&
                selection.anchorNode !== target.parentNode;
            if (!pageText) selection?.removeAllRanges();
        },
        { capture: true, passive: true }
    );
}
