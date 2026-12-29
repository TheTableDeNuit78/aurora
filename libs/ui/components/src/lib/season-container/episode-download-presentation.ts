export const EPISODE_DOWNLOAD_ACTIONS = {
    Blocked: 'blocked',
    Download: 'download',
    Pending: 'pending',
    Play: 'play',
    Resume: 'resume',
    Retry: 'retry',
} as const;

type EpisodeDownloadAction =
    (typeof EPISODE_DOWNLOAD_ACTIONS)[keyof typeof EPISODE_DOWNLOAD_ACTIONS];

export interface EpisodeDownloadPresentation {
    readonly action: EpisodeDownloadAction;
    readonly ariaKey: string;
    readonly disabled: boolean;
    readonly icon: string;
}

export const EPISODE_DOWNLOAD_STATES: Record<
    EpisodeDownloadAction,
    EpisodeDownloadPresentation
> = {
    blocked: {
        action: EPISODE_DOWNLOAD_ACTIONS.Blocked,
        ariaKey: 'DOWNLOADS.EPISODE_DOWNLOAD_ARIA',
        disabled: true,
        icon: 'block',
    },
    download: {
        action: EPISODE_DOWNLOAD_ACTIONS.Download,
        ariaKey: 'DOWNLOADS.EPISODE_DOWNLOAD_ARIA',
        disabled: false,
        icon: 'download',
    },
    pending: {
        action: EPISODE_DOWNLOAD_ACTIONS.Pending,
        ariaKey: 'DOWNLOADS.EPISODE_DOWNLOAD_PENDING_ARIA',
        disabled: true,
        icon: 'downloading',
    },
    play: {
        action: EPISODE_DOWNLOAD_ACTIONS.Play,
        ariaKey: 'DOWNLOADS.PLAY_LOCAL',
        disabled: false,
        icon: 'folder_open',
    },
    resume: {
        action: EPISODE_DOWNLOAD_ACTIONS.Resume,
        ariaKey: 'DOWNLOADS.ARIA.RESUME',
        disabled: false,
        icon: 'play_arrow',
    },
    // It failed: a press goes on from where it stopped. The film's arrow
    // too, never the round one, which plays an episode from its beginning.
    retry: {
        action: EPISODE_DOWNLOAD_ACTIONS.Retry,
        ariaKey: 'DOWNLOADS.ARIA.RETRY',
        disabled: false,
        icon: 'download',
    },
};
