import type { Injector } from '@angular/core';

/**
 * Hears where a film is in the other player of his PC (VLC). What writes it
 * is loaded with the first place said: opening a sheet costs nothing more.
 */
export function hearPcOtherPlayer(
    hear: NonNullable<Window['electron']['onOtherPlayerPlace']>,
    injector: Injector
): void {
    hear(async (place) => {
        const { keepPcPlace } = await import('./phone-other-player-return');
        await keepPcPlace(injector, place);
    });
}
