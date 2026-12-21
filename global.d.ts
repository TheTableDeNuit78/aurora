import 'jest-extended';
import type {
    ElectronBridgeApi,
    ElectronBridgeDbOperationEvent,
    ElectronDownloadItem,
} from './libs/shared/interfaces/src/lib/electron-api.interface';

declare global {
    type ElectronDbOperationEvent = ElectronBridgeDbOperationEvent;

    interface Window {
        __IPTVNATOR_CONFIG__?: {
            BACKEND_URL?: string;
            /** A page the PC's own server serves (the phone); not the dev server. */
            SERVED_BY_PC?: boolean;
        };
        electron: ElectronBridgeApi;
        process: NodeJS.Process;
        require: NodeRequire;
    }

    /** Download item from the database */
    type DownloadItem = ElectronDownloadItem;
}

// SystemJS module definition
declare const nodeModule: NodeModule;
interface NodeModule {
    id: string;
}
