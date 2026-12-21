export class ElectronServiceStub {
    isElectron = true;

    removeAllListeners(_type: string): void {
        void _type;
        return undefined;
    }

    sendIpcEvent<T = unknown>(_type: string, _payload?: unknown): T {
        void _type;
        void _payload;
        return undefined as T;
    }

    listenOn(
        _command: string,
        _callback: (...args: unknown[]) => void
    ): void {
        void _command;
        void _callback;
        return undefined;
    }

    getAppEnvironment() {
        return 'electron';
    }
}
