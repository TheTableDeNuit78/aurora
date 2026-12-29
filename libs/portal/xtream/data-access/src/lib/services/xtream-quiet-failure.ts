import type { DataService, XtreamRequestFailure } from '@iptvnator/services';

/**
 * DEFAUT-FICHE-D-AVANCE-MESSAGE-ERREUR-F3: says the failure of a request sent
 * quietly (`suppressErrorLog`), once a sheet waited for it. Never throws: the
 * sheet's own line says why it did not come, toast or not.
 */
export function quietFailureSayer(
    data: Pick<DataService, 'sayXtreamFailure'>,
    logger: { warn(message: string, cause: unknown): void }
) {
    return async (error: unknown): Promise<void> => {
        try {
            await data.sayXtreamFailure(error as XtreamRequestFailure);
        } catch (cause) {
            logger.warn('Failure not said', cause);
        }
    };
}
