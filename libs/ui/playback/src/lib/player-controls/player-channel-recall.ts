import { InjectionToken, type Signal } from '@angular/core';

/**
 * Idea 34 (`notes/comparaison-aurora/CHOISIES.md:161-164`, C44 n° 5):
 * « Revenir à la chaîne précédente — les 12 dernières chaînes retenues ; la
 * touche ⌫ ou un bouton du lecteur bascule entre les deux dernières ».
 *
 * A live host provides it to get the player's « previous channel » button,
 * the way it provides its fullscreen channel list
 * (`FULLSCREEN_CHANNEL_PANEL`): the controls inject it optionally, so a
 * film, an episode or a host without a channel memory shows nothing.
 */
export interface PlayerChannelRecallHost {
    /**
     * The channel the button goes back to, display-ready (« TF1 HD »); null
     * while there is none.
     */
    readonly previousName: Signal<string | null>;
    /**
     * Its number, written on the button for a host that asks its list as the
     * button goes down (5-CHAINE-PRECEDENTE-DES-L-APPUI-F5).
     */
    readonly previousId?: Signal<number | null>;
    /**
     * Tunes it. The channel left becomes the previous one, so a second press
     * comes back.
     */
    readonly goBack: () => void;
}

export const PLAYER_CHANNEL_RECALL =
    new InjectionToken<PlayerChannelRecallHost>('PLAYER_CHANNEL_RECALL');
