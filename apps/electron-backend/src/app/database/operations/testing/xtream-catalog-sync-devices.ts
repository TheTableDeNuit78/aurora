import type { ListBody } from '../../../workers/phone/phone-list-reader';
import { updatePhoneCatalog } from '../../../workers/phone/phone-catalog-update';
import { syncXtreamCatalogAnswers as answersOnThePc } from '../xtream-catalog-answers';
import { syncXtreamCatalog as inMemory } from '../xtream-catalog-sync';

/**
 * The update the catalog-sync scenarios run: the PC's, both lists in memory,
 * or the phone's (4.13), its list waiting in the base — `phone` after the
 * scenario's name. The same scenarios, so the same rules.
 */
const OF_THE_PHONE = process.argv[3] === 'phone';

const PIECE = 777;

/** What the app's server answers, cut as a network cuts it. */
export function providerList(payload: string): ListBody {
    const bytes = new TextEncoder().encode(
        `{"action":"a list","payload":${payload}}`
    );
    let at = 0;
    return {
        getReader: () => ({
            read: async () => {
                if (at >= bytes.length) return { done: true };
                at += PIECE;
                return { done: false, value: bytes.subarray(at - PIECE, at) };
            },
            cancel: async () => undefined,
        }),
    };
}

const listed = (value: unknown) =>
    new TextEncoder().encode(JSON.stringify(value));

/** From the provider's own bytes, as each device gets them. */
export const onThePc: typeof inMemory = (
    db,
    playlistId,
    type,
    categories,
    streams,
    control,
    options
) =>
    answersOnThePc(
        db,
        playlistId,
        type,
        listed(categories),
        listed(streams),
        control,
        options?.acceptShrunk
    );

export const onThePhone: typeof inMemory = (
    db,
    playlistId,
    type,
    categories,
    streams,
    control,
    options
) =>
    updatePhoneCatalog(
        db,
        playlistId,
        type,
        async (list) =>
            providerList(
                JSON.stringify(list === 'categories' ? categories : streams)
            ),
        control,
        options
    );

export const syncXtreamCatalog = OF_THE_PHONE ? onThePhone : inMemory;

export const syncXtreamCatalogAnswers: typeof answersOnThePc = OF_THE_PHONE
    ? (db, playlistId, type, categories, streams, control, acceptShrunk) =>
          updatePhoneCatalog(
              db,
              playlistId,
              type,
              async (list) =>
                  providerList(
                      new TextDecoder().decode(
                          (list === 'categories'
                              ? categories
                              : streams) as Uint8Array
                      )
                  ),
              control,
              { acceptShrunk }
          )
    : answersOnThePc;
