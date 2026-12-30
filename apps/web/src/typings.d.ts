import type { ElectronBridgeApi } from '@iptvnator/shared/interfaces';

declare global {
    interface Window {
        electron: ElectronBridgeApi;
    }
}
