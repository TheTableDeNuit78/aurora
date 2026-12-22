import type {
    XtreamApiService,
    XtreamCredentials,
} from '../services/xtream-api.service';

/**
 * 3R-FICHE-HORS-LIGNE-F5: a sheet's own retry, by itself (offline, the PC or
 * the provider silent) — its failure has no toast; the sheet's line says why.
 */
export const QUIET_DETAIL_REQUEST = { suppressErrorLog: true } as const;

type DetailApi = Pick<XtreamApiService, 'getVodInfo' | 'getSeriesInfo'>;

/** A film's detail: asked quietly for the sheet's own retry, else as always. */
export function askVodInfo(
    api: DetailApi,
    credentials: XtreamCredentials,
    params: { readonly vodId: string; readonly quiet?: boolean }
) {
    return params.quiet
        ? api.getVodInfo(credentials, params.vodId, QUIET_DETAIL_REQUEST)
        : api.getVodInfo(credentials, params.vodId);
}

/** A series' detail: asked quietly for the sheet's own retry, else as always. */
export function askSeriesInfo(
    api: DetailApi,
    credentials: XtreamCredentials,
    params: { readonly serialId: string; readonly quiet?: boolean }
) {
    return params.quiet
        ? api.getSeriesInfo(credentials, params.serialId, QUIET_DETAIL_REQUEST)
        : api.getSeriesInfo(credentials, params.serialId);
}
