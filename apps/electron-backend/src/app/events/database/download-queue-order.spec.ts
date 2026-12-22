import { isMovePlacement, placeInQueue } from './download-queue-order';

// 4-22, monter ou descendre un téléchargement (Hugo, 9 Dec 2026 at 20:29:
// « Ordonner la file des téléchargements, ouais. Et quand je mets un premier,
// il se télécharge avant le deuxième. »; C553 A, A, A).
describe('placeInQueue', () => {
    const waiting = [10, 20, 30, 40];

    it('puts a waiting download in front of every other', () => {
        expect(placeInQueue(waiting, 30, { position: 'first' })).toEqual([
            30, 10, 20, 40,
        ]);
    });

    it('moves a waiting download up, just before the line above', () => {
        expect(
            placeInQueue(waiting, 30, { position: 'before', targetId: 20 })
        ).toEqual([10, 30, 20, 40]);
    });

    it('moves a waiting download down, just after the line below', () => {
        expect(
            placeInQueue(waiting, 20, { position: 'after', targetId: 30 })
        ).toEqual([10, 30, 20, 40]);
    });

    it('moves past a neighbour that is not next to it (a filtered list)', () => {
        expect(
            placeInQueue(waiting, 10, { position: 'after', targetId: 40 })
        ).toEqual([20, 30, 40, 10]);
    });

    it('refuses a download that is not waiting', () => {
        expect(placeInQueue(waiting, 99, { position: 'first' })).toBeNull();
    });

    it('refuses a neighbour that is not waiting, or itself', () => {
        expect(
            placeInQueue(waiting, 20, { position: 'before', targetId: 99 })
        ).toBeNull();
        expect(
            placeInQueue(waiting, 20, { position: 'after', targetId: 20 })
        ).toBeNull();
    });

    it('never loses nor doubles a line', () => {
        for (const id of waiting) {
            for (const targetId of waiting) {
                for (const position of ['before', 'after'] as const) {
                    const order = placeInQueue(waiting, id, {
                        position,
                        targetId,
                    });
                    if (order) {
                        expect([...order].sort((a, b) => a - b)).toEqual(
                            waiting
                        );
                    }
                }
            }
        }
    });
});

describe('isMovePlacement', () => {
    it('accepts first, before and after another download', () => {
        expect(isMovePlacement({ position: 'first' })).toBe(true);
        expect(isMovePlacement({ position: 'before', targetId: 3 })).toBe(true);
        expect(isMovePlacement({ position: 'after', targetId: 3 })).toBe(true);
    });

    it('refuses anything the renderer should not send', () => {
        for (const value of [
            null,
            undefined,
            'first',
            {},
            { position: 'last' },
            { position: 'before' },
            { position: 'after', targetId: 0 },
            { position: 'after', targetId: -2 },
            { position: 'before', targetId: 1.5 },
            { position: 'before', targetId: '3' },
        ]) {
            expect(isMovePlacement(value)).toBe(false);
        }
    });
});
