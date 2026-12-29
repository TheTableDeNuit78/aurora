import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import {
    PC_CATALOG_FRENCH,
    type PcCatalogFrench,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import {
    frenchCategoryCondition,
    frenchContentConditionOf,
    heardFrenchXtreamIds,
    isFrenchContentOnlyFilterActive,
    leftOutXtreamIds,
    movedToAlsoInFrenchCondition,
    setFrenchContentOnlyFilter,
    sqlIdList,
} from '../content-language-filter';
import { alsoInFrenchCategory } from './also-in-french';
import { categoryWireShape } from './category.operations';
import { selectContentFields } from './content-fields';
import { getGlobalRecentlyAdded } from './content.operations';
import { phoneCatalogText, type PhoneCatalogText } from './phone-catalog-text';
import { enabledXtreamCatalogCondition } from './xtream-content-selection';

/**
 * The catalog the PC puts on its server for the phone (3R-DIRECT-FR-TOUJOURS-F5
 * and 3R-FILMS-SERIES-FR-TOUT-F5, Hugo, 8 Dec 2026 at 14:35 and 14:50: « direct
 * peu importe si la case est coche ou non […] que du francais » ; « pour film et
 * serie la case francais coche j'ai quand même tout les langues »). It was the
 * PC's screens' own read, so filtered by the PC's « French only »: the phone's
 * box changed nothing, and its lists followed the PC's box of the last push.
 *
 * Now every row, whatever the PC's box, each one marked `fr` by the PC's own
 * rule (`PcCatalogFrench`) — with what only the PC knows: a category shown by
 * hand (C40 B), a title the listening heard in French and « Aussi en
 * français » (C142 a). The phone lists them under its own box
 * (`toPwaCatalogLists`).
 */

/**
 * The PC's rule as if « French only » were ticked (`on`) or not, whatever its
 * box: the conditions are built synchronously, so no other read of the worker
 * meets the box changed. Every call made here reads the box before its first
 * `await`.
 */
function asIfFrenchBox<T>(on: boolean, build: () => T): T {
    const before = isFrenchContentOnlyFilterActive();
    setFrenchContentOnlyFilter(on);
    try {
        return build();
    } finally {
        setFrenchContentOnlyFilter(before);
    }
}

const asIfFrenchOnly = <T>(build: () => T): T => asIfFrenchBox(true, build);

/**
 * 3R-TEL-ACCUEIL-NOUVEAUTES-F5: the newest Xtream titles of a kind as the
 * PC's Home reads them (`getGlobalRecentlyAdded`, the same rule), with
 * « French only » ticked (`french`) or not, whatever the PC's box — for the
 * phone, which lists them under its own box (`hosted-recent-push`).
 */
export function getPhoneRecentlyAdded(
    db: AppDatabase,
    kind: 'vod' | 'series',
    limit: number | undefined,
    french: boolean
) {
    return asIfFrenchBox(french, () =>
        getGlobalRecentlyAdded(db, kind, limit, 'xtream')
    );
}

const mark = (kept: SQL | undefined): SQL<PcCatalogFrench> =>
    kept
        ? sql<PcCatalogFrench>`CASE WHEN ${kept} THEN ${PC_CATALOG_FRENCH.kept} ELSE ${PC_CATALOG_FRENCH.hidden} END`
        : sql<PcCatalogFrench>`${PC_CATALOG_FRENCH.kept}`;

/**
 * Every category, each marked; « Aussi en français » first while it has a
 * title, marked `alsoInFrench`: the phone lists it only with its box ticked.
 * Hugo's own hidden ones come too, with `hidden` (3R-TEL-CATEGORIES-GERER-F5,
 * 8 Dec 2026: « impossible de cache ou montre une ou des categoris » on the
 * phone): its « Gérer les catégories » ticks them back; its lists never show
 * them, nor their titles (`toPwaCatalogLists`).
 */
export async function getPhoneCatalogCategories(
    db: AppDatabase,
    playlistId: string,
    type: 'live' | 'movies' | 'series'
) {
    const [kept, also] = asIfFrenchOnly(
        () =>
            [
                frenchCategoryCondition(),
                alsoInFrenchCategory(db, playlistId, type),
            ] as const
    );
    const rows = await db
        .select({ ...categoryWireShape, fr: mark(kept) })
        .from(schema.categories)
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.categories.type, type)
            )
        )
        .orderBy(schema.categories.id);
    const alsoInFrench = await also;
    return alsoInFrench
        ? [{ ...alsoInFrench, fr: PC_CATALOG_FRENCH.alsoInFrench }, ...rows]
        : rows;
}

/**
 * Every row of the type, in `getContent`'s order and shape, each marked: kept
 * or hidden by « French only », or kept under « Aussi en français » — its own
 * `category_id` stays, the phone moves it there with its box ticked. One left
 * out beside its French copy says so: its favorites still find it.
 */
export async function getPhoneCatalogContent(
    db: AppDatabase,
    playlistId: string,
    type: 'live' | 'movie' | 'series'
) {
    const fr = asIfFrenchOnly((): SQL<PcCatalogFrench> => {
        const kept = frenchContentConditionOf(playlistId, type);
        if (!kept || type === 'live') return mark(kept);
        const heard = sqlIdList(heardFrenchXtreamIds(playlistId, type));
        const leftOut = sqlIdList(leftOutXtreamIds(playlistId, type));
        if (!heard && !leftOut) return mark(kept);
        // As `contentFieldsWithAlsoInFrench`: a heard title of a category
        // hidden for its language, neither shown by hand nor hidden by Hugo.
        const also = heard
            ? sql`WHEN ${schema.content.xtreamId} IN (${sql.raw(heard)}) AND ${schema.categories.hidden} = 0 AND ${movedToAlsoInFrenchCondition()} THEN ${PC_CATALOG_FRENCH.alsoInFrench}`
            : sql``;
        const beside = leftOut
            ? sql`WHEN NOT (${kept}) AND ${schema.content.xtreamId} IN (${sql.raw(leftOut)}) THEN ${PC_CATALOG_FRENCH.leftOut}`
            : sql``;
        return sql<PcCatalogFrench>`CASE ${beside} WHEN NOT (${kept}) THEN ${PC_CATALOG_FRENCH.hidden} ${also} ELSE ${PC_CATALOG_FRENCH.kept} END`;
    });
    const query = db
        .select({ ...selectContentFields(), fr })
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.content.type, type),
                enabledXtreamCatalogCondition()
            )
        );
    return type === 'live'
        ? query.orderBy(asc(schema.content.id))
        : query.orderBy(desc(schema.content.added));
}

/** Both, as the text the PC's server takes: no row leaves the worker. */
export async function getPhoneCatalogText(
    db: AppDatabase,
    playlistId: string,
    type: 'live' | 'movie' | 'series'
): Promise<PhoneCatalogText> {
    const categories = await getPhoneCatalogCategories(
        db,
        playlistId,
        type === 'movie' ? 'movies' : type
    );
    const items = await getPhoneCatalogContent(db, playlistId, type);
    return phoneCatalogText(type, categories, items);
}
