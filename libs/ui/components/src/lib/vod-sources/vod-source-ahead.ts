import { InjectionToken } from '@angular/core';

/**
 * 5-FICHES-AUTRE-VERSION-AVANT-LE-CLIC-F4: asks a version of the film of its
 * account before the click that plays it. The page that plays the versions
 * gives it; their rows read it wherever they are drawn (the sheet's « … »
 * menu, the player, the error screen). Without it, the click asks, as before.
 */
export interface VodSourceAhead {
    askAhead(sourceId: string): void;
    /**
     * False: this device cannot ask a server whether a version answers (a
     * phone's browser; the PC and the phone app can), so « Vérifier », « Tout
     * vérifier » and « Disponibles » would lead nowhere: they are not drawn.
     */
    readonly canCheck?: boolean;
}

export const VOD_SOURCE_AHEAD = new InjectionToken<VodSourceAhead>(
    'VOD_SOURCE_AHEAD'
);
