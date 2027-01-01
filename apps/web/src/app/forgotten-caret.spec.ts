import { dropForgottenCaret } from './forgotten-caret';

describe('dropForgottenCaret', () => {
    const selection = () => document.getSelection() as Selection;
    const at = (id: string) => document.getElementById(id) as HTMLElement;

    beforeAll(() => dropForgottenCaret(document));

    beforeEach(() => {
        document.body.innerHTML = `
            <p id="text">A synopsis</p>
            <section id="dialog">
                <input id="search" type="search" />
                <textarea id="notes"></textarea>
                <input id="check" type="checkbox" />
                <button id="cancel">Cancel</button>
            </section>`;
        selection().removeAllRanges();
    });

    /** In the field, its caret where Chrome says it is: on the field's parent. */
    const typeIn = (id: string) => {
        at(id).focus();
        selection().collapse(at('dialog'), 0);
    };

    /**
     * What is left as the focus leaves, the listener passed: right after,
     * jsdom empties the selection by itself, Chrome does not.
     */
    const leave = (id: string) => {
        let left = '';
        at(id).addEventListener(
            'focusout',
            () => (left = `${selection().type} ${selection()}`.trim()),
            { once: true }
        );
        at(id).blur();
        return left;
    };

    it.each(['search', 'notes'])(
        'leaves no caret behind once the focus leaves « %s »',
        (id) => {
            typeIn(id);

            expect(leave(id)).toBe('None');
        }
    );

    it('leaves nothing of what was selected in the field', () => {
        at('search').focus();
        selection().selectAllChildren(at('dialog'));

        expect(leave('search')).toBe('None');
    });

    it('keeps the caret of a field he leaves with its window', () => {
        typeIn('search');

        at('search').dispatchEvent(
            new FocusEvent('focusout', { bubbles: true })
        );

        expect(document.activeElement).toBe(at('search'));
        expect(selection().type).toBe('Caret');
    });

    it('keeps a text of the page he selected', () => {
        at('search').focus();
        selection().selectAllChildren(at('text'));

        expect(leave('search')).toBe('Range A synopsis');
    });

    it.each(['cancel', 'check'])('does nothing when « %s » is left', (id) => {
        typeIn(id);

        expect(leave(id)).toBe('Caret');
    });
});
