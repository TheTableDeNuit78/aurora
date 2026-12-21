/**
 * A timezone where it is about noon, for `launchElectronApp`'s `env.TZ`: the
 * TV guide shows one day, so near midnight it cannot scroll past « now » and
 * the middle of the next programme, which runs past midnight, lies out of it
 * — no edge to bring a programme to, no place to click it.
 */
export function noonTimezone(): string {
    const offset = 12 - new Date().getUTCHours();
    return `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
}
