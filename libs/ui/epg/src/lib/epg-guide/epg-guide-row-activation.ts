import type { EpgGuideChannel, EpgGuideSource } from './epg-guide-source';

/** Coordinates preview clicks and commits from the keyboard or a double-click. */
export function createEpgGuideRowActivation(
    source: EpgGuideSource,
    rows: () => readonly EpgGuideChannel[],
    notify: (id: string) => void,
    close: () => void
) {
    /** Counts the guide's closings (`leave`). */
    let closings = 0;
    /** Closes this opening of the guide, not the next one of a guide kept. */
    const closeThisOpening = () => {
        const mine = closings;
        return () => {
            if (mine === closings) close();
        };
    };
    let pointerTune:
        | {
              channel: EpgGuideChannel;
              started: boolean;
              confirmed: boolean;
              committed: boolean;
          }
        | undefined;
    const activate = (
        channel: EpgGuideChannel | undefined,
        confirmed?: () => void,
        skipActive = !confirmed
    ): boolean => {
        if (!channel) return false;
        if (
            skipActive &&
            channel.id === source.activeChannelId() &&
            (source.livePlayback?.() ?? true) &&
            !source.canRetuneActive?.() &&
            source.channels().find((row) => row.id === channel.id)?.epgKey ===
                channel.epgKey
        )
            return false;
        if (confirmed)
            source.activate(channel.id, channel.epgKey, rows(), confirmed);
        else source.activate(channel.id, channel.epgKey, rows());
        notify(channel.id);
        return true;
    };

    // Committing the playing row does not ask the host to replay it: every
    // host plays in the app, whose own controls retry.
    const commit = (channel: EpgGuideChannel | undefined): void => {
        pointerTune = undefined;
        if (!channel) return;
        const confirmed = source.closeOnPlaybackConfirmation
            ? closeThisOpening()
            : undefined;
        if (!activate(channel, confirmed)) return close();
        if (!confirmed) close();
    };

    return {
        activate(
            channel: EpgGuideChannel | undefined,
            watchLive = false
        ): void {
            pointerTune = undefined;
            activate(
                channel,
                undefined,
                !watchLive || !source.canRetuneActive?.(true)
            );
        },
        commit,
        /** The guide closed: a channel still starting closes it no more. */
        leave(): void {
            closings++;
            pointerTune = undefined;
        },
        /** The double-click that ends a pointer gesture started by `pointer`. */
        pointerCommit(channel: EpgGuideChannel): void {
            const tune = pointerTune;
            if (
                !tune?.started ||
                tune.channel.id !== channel.id ||
                tune.channel.epgKey !== channel.epgKey
            )
                return commit(channel);
            tune.committed = true;
            if (tune.confirmed) close();
        },
        pointer(channel: EpgGuideChannel): void {
            if (!source.closeOnPlaybackConfirmation) {
                activate(channel);
                return;
            }
            const tune = {
                channel,
                started: false,
                confirmed: false,
                committed: false,
            };
            pointerTune = tune;
            tune.started = activate(
                channel,
                () => {
                    tune.confirmed = true;
                    if (pointerTune === tune && tune.committed) close();
                },
                true
            );
        },
    };
}
