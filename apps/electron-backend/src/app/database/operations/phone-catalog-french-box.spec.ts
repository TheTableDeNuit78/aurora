import { MessageChannel, receiveMessageOnPort } from 'node:worker_threads';
import {
    isFrenchContentOnlyFilterActive,
    setFrenchContentOnlyFilter,
} from '../content-language-filter';
import { alsoInFrenchCategory } from './also-in-french';
import { getGlobalRecentlyAdded } from './content.operations';
import {
    handedOver,
    phoneCatalogText,
    type PhoneCatalogText,
} from './phone-catalog-text';
import {
    getPhoneCatalogCategories,
    getPhoneRecentlyAdded,
} from './phone-catalog.operations';

jest.mock('./content.operations', () => ({
    getGlobalRecentlyAdded: jest.fn(),
}));
jest.mock('./also-in-french', () => ({ alsoInFrenchCategory: jest.fn() }));

// 3R-TEL-ACCUEIL-NOUVEAUTES-F5: the PC's rule as if « French only » were ticked
// or not, whatever its box — read here, in the test's own process (the SQLite
// essays, `phone-recently-added.sqlite.spec.ts`, run in a child one).
afterEach(() => setFrenchContentOnlyFilter(false));

describe('the phone catalog under the rule asked, whatever the PC box', () => {
    it.each([
        [false, true],
        [true, false],
    ])(
        'box %s, rule asked %s: the newest read under the rule, the box back after',
        (box, french) => {
            setFrenchContentOnlyFilter(box);
            const rows = [{ id: 1 }];
            const seen: boolean[] = [];
            (getGlobalRecentlyAdded as jest.Mock).mockImplementation(() => {
                seen.push(isFrenchContentOnlyFilterActive());
                return rows;
            });
            const db = {} as never;
            expect(getPhoneRecentlyAdded(db, 'series', 48, french)).toBe(rows);
            expect(getGlobalRecentlyAdded).toHaveBeenCalledWith(
                db,
                'series',
                48,
                'xtream'
            );
            expect(seen).toEqual([french]);
            expect(isFrenchContentOnlyFilterActive()).toBe(box);
        }
    );

    it('marks the categories as with the box ticked, the box back after', async () => {
        setFrenchContentOnlyFilter(false);
        const seen: boolean[] = [];
        (alsoInFrenchCategory as jest.Mock).mockImplementation(() => {
            seen.push(isFrenchContentOnlyFilterActive());
            return Promise.resolve(null);
        });
        const query = {
            from: () => query,
            where: () => query,
            orderBy: async () => [],
        };
        const db = { select: () => query } as never;
        await expect(
            getPhoneCatalogCategories(db, 'playlist-1', 'movies')
        ).resolves.toEqual([]);
        expect(seen).toEqual([true]);
        expect(isFrenchContentOnlyFilterActive()).toBe(false);
    });
});

// 5-CATALOGUE-TELEPHONE-BLOQUE-MOTEUR-F5: through the real channel of two
// threads, the text of a catalog of several pieces.
it('hands the text of a catalog over to the other thread, whole, nothing copied', () => {
    const items = Array.from({ length: 4_500 }, (_, id) => ({
        id,
        title: `Film ${id} « été »`,
    }));
    const text = phoneCatalogText('movie', [{ id: 7 }], items);
    const pieces = text.parts.length;
    const { port1, port2 } = new MessageChannel();
    try {
        port1.postMessage(text, handedOver(text));
        const { message } = receiveMessageOnPort(port2) as {
            message: PhoneCatalogText;
        };
        // Its memory went with it: the sender holds none of it any more.
        expect(text.parts.map((part) => part.byteLength)).toEqual(
            Array.from({ length: pieces }, () => 0)
        );
        expect(message.parts).toHaveLength(pieces);
        expect(JSON.parse(Buffer.concat(message.parts).toString())).toEqual({
            version: message.version,
            type: 'movie',
            count: 4_500,
            categories: [{ id: 7 }],
            items,
        });
    } finally {
        port1.close();
    }
});
