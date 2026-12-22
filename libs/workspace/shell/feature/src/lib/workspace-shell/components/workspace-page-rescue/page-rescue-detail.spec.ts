import { pageRescueDetail } from './page-rescue-detail';

// 4-30: the « Détail technique » of a page that crashed.
describe('pageRescueDetail (4-30)', () => {
    it('says nothing without an error', () => {
        expect(pageRescueDetail(null)).toBe('');
        expect(pageRescueDetail(undefined)).toBe('');
    });

    it("gives an error's stack", () => {
        const error = new Error('the view broke');
        error.stack = 'Error: the view broke\n    at Page.template';
        expect(pageRescueDetail(error)).toBe(
            'Error: the view broke\n    at Page.template'
        );
    });

    it('gives the name and the message of an error without a stack', () => {
        expect(
            pageRescueDetail({ name: 'TypeError', message: 'x is undefined' })
        ).toBe('TypeError: x is undefined');
        expect(pageRescueDetail({ message: 'no name', stack: '  ' })).toBe(
            'Error: no name'
        );
    });

    it('gives a thrown value that is not an error as it is', () => {
        expect(pageRescueDetail('a string')).toBe('a string');
        expect(pageRescueDetail(42)).toBe('42');
        expect(pageRescueDetail({ code: 7 })).toBe('{"code":7}');
    });

    it('never fails on a value JSON cannot write', () => {
        const loop: Record<string, unknown> = {};
        loop['self'] = loop;
        expect(pageRescueDetail(loop)).toBe('[object Object]');
        expect(pageRescueDetail(BigInt(9))).toBe('9');
    });

    it('puts each cause under its error, as Angular wraps a thrown value', () => {
        const wrapped = Object.assign(
            new Error('Error boundary caught a value'),
            { cause: 'the thrown value' }
        );
        wrapped.stack =
            'ErrorBoundaryWrappedError: Error boundary caught a value';
        expect(pageRescueDetail(wrapped)).toBe(
            'ErrorBoundaryWrappedError: Error boundary caught a value' +
                '\n\n[cause] the thrown value'
        );
    });

    it('stops on a cause that loops, and after four causes', () => {
        const a: { name: string; message: string; cause?: unknown } = {
            name: 'A',
            message: 'a',
        };
        a.cause = a;
        expect(pageRescueDetail(a)).toBe('A: a');

        let deep: unknown = 'root';
        for (let i = 9; i >= 1; i -= 1) {
            deep = { name: `E${i}`, message: String(i), cause: deep };
        }
        expect(pageRescueDetail(deep).split('[cause]')).toHaveLength(5);
    });
});
