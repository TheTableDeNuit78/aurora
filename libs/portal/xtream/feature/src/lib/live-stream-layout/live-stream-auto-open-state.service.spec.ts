import { LiveStreamAutoOpenStateService } from './live-stream-auto-open-state.service';

describe('LiveStreamAutoOpenStateService', () => {
    let service: LiveStreamAutoOpenStateService;

    beforeEach(() => {
        service = new LiveStreamAutoOpenStateService();
        window.history.replaceState({}, document.title);
    });

    afterEach(() => {
        window.history.replaceState({}, document.title);
    });

    it('captures a positive live item id from history state', () => {
        window.history.replaceState(
            { openXtreamLiveItemId: 101 },
            document.title
        );

        service.captureFromHistoryState();

        expect(service.pendingItemId()).toBe(101);
        expect(service.pendingPlaylistId()).toBeNull();
    });

    it('captures the owning playlist id beside the item id', () => {
        window.history.replaceState(
            { openXtreamLiveItemId: 101, openXtreamLivePlaylistId: ' pl-2 ' },
            document.title
        );

        service.captureFromHistoryState();

        expect(service.pendingItemId()).toBe(101);
        expect(service.pendingPlaylistId()).toBe('pl-2');
    });

    // Idea 57: from « À la télé », a programme still to come.
    it('captures the programme the guide opens on, for that arrival only', () => {
        const programme = { title: 'Koh-Lanta', start: '2026-12-24T19:55:00Z' };
        window.history.replaceState(
            { openXtreamLiveItemId: 101, openXtreamLiveProgramme: programme },
            document.title
        );
        service.captureFromHistoryState();
        expect(service.pendingProgramme()).toEqual(programme);

        window.history.replaceState(
            { openXtreamLiveItemId: 102 },
            document.title
        );
        service.captureFromHistoryState();
        expect(service.pendingProgramme()).toBeNull();
    });

    it('drops both keys and the playlist id when the item is consumed', () => {
        window.history.replaceState(
            {
                openXtreamLiveItemId: 101,
                openXtreamLivePlaylistId: 'pl-2',
                openXtreamLiveTitle: 'T',
                openXtreamLivePoster: 'p.png',
                openXtreamLiveProgramme: { start: '2026-12-24T19:55:00Z' },
                keep: true,
            },
            document.title
        );
        service.captureFromHistoryState();

        service.clearPendingItem();
        service.clearHistoryState();

        expect(service.pendingPlaylistId()).toBeNull();
        expect(service.pendingProgramme()).toBeNull();
        expect(window.history.state).toEqual({ keep: true });
    });

    it('clears the pending item id when history state has no live item id', () => {
        window.history.replaceState(
            { openXtreamLiveItemId: 101 },
            document.title
        );
        service.captureFromHistoryState();

        window.history.replaceState({}, document.title);
        service.captureFromHistoryState();

        expect(service.pendingItemId()).toBeNull();
    });
});
