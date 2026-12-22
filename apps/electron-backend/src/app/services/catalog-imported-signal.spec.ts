import {
    onCatalogImported,
    signalCatalogImported,
} from './catalog-imported-signal';

// C142 a and C144 a: the French-sound listening and the cards' French names
// both hear an import's end; one never takes it from the other.
describe('catalog-imported-signal', () => {
    it('tells every listener, until each leaves', () => {
        const listening = jest.fn();
        const cardTitles = jest.fn();
        const leaveListening = onCatalogImported(listening);
        const leaveCardTitles = onCatalogImported(cardTitles);

        signalCatalogImported();
        expect(listening).toHaveBeenCalledTimes(1);
        expect(cardTitles).toHaveBeenCalledTimes(1);

        leaveListening();
        signalCatalogImported();
        expect(listening).toHaveBeenCalledTimes(1);
        expect(cardTitles).toHaveBeenCalledTimes(2);
        leaveCardTitles();
        signalCatalogImported();
        expect(cardTitles).toHaveBeenCalledTimes(2);
    });

    it('goes on to the next listener when one throws', () => {
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        const next = jest.fn();
        const leaveBroken = onCatalogImported(() => {
            throw new Error('synthetic listener failure');
        });
        const leaveNext = onCatalogImported(next);
        try {
            signalCatalogImported();
            expect(next).toHaveBeenCalledTimes(1);
            expect(warn).toHaveBeenCalledTimes(1);
        } finally {
            leaveBroken();
            leaveNext();
            warn.mockRestore();
        }
    });
});
