/**
 * 5-EMISSION-SUIVANTE-A-L-HEURE-F8: programmes change on the minute. A screen
 * that looked at the time a period after it opened showed the one that had
 * ended for up to that period. This calls `tick` each time the clock reaches
 * a whole `periodMs` (…:00 and …:30 for 30 s): no more often, but as the next
 * programme starts. Armed again from the clock each time, it never drifts,
 * and a tick that came early is followed by the right one.
 *
 * Returns what stops it.
 */
export function onWallClock(periodMs: number, tick: () => void): () => void {
    let timer: ReturnType<typeof setTimeout>;
    const arm = (): void => {
        timer = setTimeout(
            () => {
                arm();
                tick();
            },
            periodMs - (Date.now() % periodMs)
        );
    };
    arm();
    return () => clearTimeout(timer);
}
