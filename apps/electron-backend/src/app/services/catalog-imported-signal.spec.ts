import {
    onCatalogChanged,
    onCatalogImported,
    signalCatalogChanged,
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

    it("3R-TEL-CATALOGUE: a catalog changed tells its own listeners, apart from an import's, and goes past a broken one", () => {
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        const imported = jest.fn();
        const changed = jest.fn();
        const leaveImported = onCatalogImported(imported);
        const leaveBroken = onCatalogChanged(() => {
            throw new Error('synthetic listener failure');
        });
        const leaveChanged = onCatalogChanged(changed);
        try {
            signalCatalogChanged();
            expect(changed).toHaveBeenCalledTimes(1);
            expect(imported).not.toHaveBeenCalled();
            expect(warn).toHaveBeenCalledWith(
                '[catalog-changed] listener failed:',
                expect.any(Error)
            );
            signalCatalogImported();
            expect(changed).toHaveBeenCalledTimes(1);
            leaveChanged();
            signalCatalogChanged();
            expect(changed).toHaveBeenCalledTimes(1);
        } finally {
            leaveImported();
            leaveBroken();
            leaveChanged();
            warn.mockRestore();
        }
    });
});
