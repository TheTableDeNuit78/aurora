import { app } from 'electron';
import {
    getElectronUserDataPath,
    IPTVNATOR_DATA_DIR_ENV,
} from '@iptvnator/shared/database/path-utils';
import { resolveAuroraProfile } from './aurora-profile';
import { keepCompiledCode } from './keep-compiled-code';
import { keepSeenImages } from './seen-images-cache';

// Aurora's own folders, before anything creates the data root.
const profile = resolveAuroraProfile(app.getPath('appData'));
if (!process.env[IPTVNATOR_DATA_DIR_ENV]?.trim())
    process.env[IPTVNATOR_DATA_DIR_ENV] = profile.dataRoot;

getElectronUserDataPath(); // E2E: creates <dir>/user-data, as before
app.setPath('userData', profile.userData);
keepSeenImages(app.commandLine, profile.userData);
keepCompiledCode(app.commandLine);
app.commandLine.appendSwitch('enable-aggressive-domstorage-flushing');
