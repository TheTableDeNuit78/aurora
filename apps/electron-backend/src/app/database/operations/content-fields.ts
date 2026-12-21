import * as schema from '@iptvnator/shared/database/schema';

export function selectContentFields() {
    return {
        id: schema.content.id,
        category_id: schema.content.categoryId,
        title: schema.content.title,
        rating: schema.content.rating,
        added: schema.content.added,
        poster_url: schema.content.posterUrl,
        epg_channel_id: schema.content.epgChannelId,
        tv_archive: schema.content.tvArchive,
        tv_archive_duration: schema.content.tvArchiveDuration,
        direct_source: schema.content.directSource,
        xtream_id: schema.content.xtreamId,
        type: schema.content.type,
    };
}

/**
 * H26 4-8 (27 Nov 2026): one row read on its own (`getContentByXtreamId`)
 * also carries what a sheet's head shows before the provider's detail: the
 * backdrop (a series' list sends one; a detail opened before kept one) and
 * the provider's year a detail kept. Never the lists' fields
 * (`selectContentFields`): a catalog read whole would carry them for every
 * row — up to 25,435 series of one account, about 2.1 MB a visit (a copy of
 * a real base, `h26/4-8/volume.cjs`).
 */
export function selectContentRowFields() {
    return {
        ...selectContentFields(),
        backdrop_url: schema.content.backdropUrl,
        release_year: schema.content.releaseYear,
    };
}
