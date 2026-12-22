export {
    type SearchTitleVariant,
    buildSearchTitleVariants,
    buildSearchLookupKey,
    buildDetailsLookupKey,
    buildBadProviderIdLookupKey,
    parseProviderTmdbId,
    type ProviderIdVerdict,
    assessProviderId,
    detailsMatchProviderTitle,
    pickConfidentMatch,
    extractYear,
    normalizeTitle,
} from '@iptvnator/shared/tmdb/matcher';
