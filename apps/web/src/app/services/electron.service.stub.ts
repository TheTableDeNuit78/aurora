export class ElectronServiceStub {
    isElectron = true;

    sendIpcEvent<T = unknown>(_type: string, _payload?: unknown): T {
        void _type;
        void _payload;
        return undefined as T;
    }
}
