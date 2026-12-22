import { ExternalPlaybackService } from './external-playback.service';

describe('ExternalPlaybackService', () => {
    afterEach(() => {
        Reflect.deleteProperty(window, 'electron');
    });

    it('never has an external-player session, even on an old bridge that still reports them (P18f E2)', async () => {
        const onExternalPlayerSessionUpdate = jest.fn();
        const closeExternalPlayerSession = jest.fn();
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: {
                onExternalPlayerSessionUpdate,
                closeExternalPlayerSession,
            },
        });

        const service = new ExternalPlaybackService();
        service.dismissActiveSession();
        await service.closeSession();

        expect(onExternalPlayerSessionUpdate).not.toHaveBeenCalled();
        expect(closeExternalPlayerSession).not.toHaveBeenCalled();
        expect(service.activeSession()).toBeNull();
        expect(service.visibleSession()).toBeNull();
    });

    it('tells the TV send there is no session to close first, without any bridge (the browser)', async () => {
        const service = new ExternalPlaybackService();

        expect(service.activeSession()).toBeNull();
        await expect(service.closeSession()).resolves.toBeUndefined();
        expect(service.visibleSession()).toBeNull();
    });
});
