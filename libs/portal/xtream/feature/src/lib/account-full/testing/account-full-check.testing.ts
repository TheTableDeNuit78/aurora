import type { Provider } from '@angular/core';
import { AccountFullCheckService } from '../account-full-check.service';

/**
 * For a spec that mounts a fiche (a film, a series) or Direct but is not
 * about « Compte plein »: this app reads from the account already, so every
 * start goes at once — synchronously, as before the check existed — and the
 * provider is never asked, ahead of a click neither. The real check needs
 * `DataService`.
 */
export function provideAccountFullHeld(): Provider {
    return {
        provide: AccountFullCheckService,
        useValue: {
            holds: () => true,
            beforeStart: () => true,
            confirmStart: () => Promise.resolve(true),
            askAhead: () => undefined,
            askChannelAhead: () => false,
        } satisfies Pick<
            AccountFullCheckService,
            | 'holds'
            | 'beforeStart'
            | 'confirmStart'
            | 'askAhead'
            | 'askChannelAhead'
        >,
    };
}
