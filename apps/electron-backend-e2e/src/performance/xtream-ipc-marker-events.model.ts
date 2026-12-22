/**
 * How far the renderer's clock runs ahead of the main process's, measured
 * when a capture starts (m3u-refresh-main-capture.ts). Both stamp
 * `performance.timeOrigin + performance.now()`, but each process anchors its
 * own time origin: under Windows the two anchors were seen more than a
 * millisecond apart for a whole launch (the smokes of 30 Nov 2026), so a
 * preload marker looked « sent after it was received » with nothing
 * reversed. `uncertaintyMs` is half the round trip of the best sample.
 */
export interface XtreamRendererClockLead {
    readonly leadMs: number;
    readonly uncertaintyMs: number;
}

export interface XtreamIpcMarkerCaptureOptions {
    readonly actions: readonly string[];
    readonly mainPhases: readonly string[];
    readonly methods: readonly string[];
    readonly schemaVersion: number;
}

export interface XtreamIpcRequestIdentity {
    ipcCallId: number | null;
    operationId: string | null;
    operationIdUnavailableReason: string | null;
    sourceEpochMs: number | null;
}

export interface XtreamIpcCallState {
    completionOutcome: 'error' | 'success' | null;
    downstreamMatched: boolean;
    ended: boolean;
    key: string;
    marker: import('./xtream-ipc-marker-protocol').SafeXtreamPreloadMarker;
    quarantined: boolean;
    receivedEpochMs: number;
}

export interface XtreamMainPhaseState {
    endEpochMs: number | null;
    startEpochMs: number;
}

export interface XtreamIpcTimelineRecord {
    readonly action?: string | null;
    readonly boundary: 'end' | 'start';
    readonly categoryType?: string | null;
    readonly contentType?: string | null;
    readonly durationMs?: number | null;
    readonly epochMs: number;
    readonly ipcCallId?: number;
    readonly itemCount?: number | null;
    readonly method?: string;
    readonly operationId?: string | null;
    readonly outcome?: 'error' | 'success' | null;
    readonly phase?: string;
    readonly playlistId?: string | null;
    readonly requestId?: string;
    readonly sessionId?: string | null;
    readonly sourceEpochMs?: number;
    readonly type: 'xtream-main-phase' | 'xtream-preload-marker';
}

export interface XtreamIpcMarkerCaptureSnapshot {
    readonly invalidReasons: readonly string[];
    readonly quarantinedKeyCount: number;
    /**
     * The clock this capture judged its markers with (start()): the renderer
     * source of a database request is checked against the worker's receipt
     * later, on the same bound (xtream-worker-request-identity.ts). The worker
     * shares the main clock: over 118 real runs (30 Nov 2026) the main never
     * saw a worker response before the worker posted it.
     */
    readonly rendererClock: XtreamRendererClockLead;
    readonly timeline: readonly XtreamIpcTimelineRecord[];
}

export interface XtreamIpcMarkerCapture {
    acceptMainPhase(input: unknown): boolean;
    acceptPreload(
        senderWebContentsId: number,
        receivedEpochMs: number,
        input: unknown
    ): boolean;
    matchDatabaseCancel(input: unknown): XtreamIpcRequestIdentity | null;
    matchDatabaseRequest(input: unknown): XtreamIpcRequestIdentity | null;
    start(
        expectedWebContentsId: number,
        captureStartedEpochMs: number,
        rendererClock?: XtreamRendererClockLead
    ): void;
    stop(): XtreamIpcMarkerCaptureSnapshot;
}
