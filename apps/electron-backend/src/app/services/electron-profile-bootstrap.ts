import { app } from 'electron';
import {
    getElectronUserDataPath,
    IPTVNATOR_DATA_DIR_ENV,
} from '@iptvnator/shared/database';
import { resolveAuroraProfile } from './aurora-profile';
import { activateSourceServerProfile } from './source-server-config';

// Aurora's own folders, before the source profile below creates the data root.
const profile = resolveAuroraProfile(app.getPath('appData'));
if (!process.env[IPTVNATOR_DATA_DIR_ENV]?.trim())
    process.env[IPTVNATOR_DATA_DIR_ENV] = profile.dataRoot;

activateSourceServerProfile();

getElectronUserDataPath(); // E2E: creates <dir>/user-data, as before
app.setPath('userData', profile.userData);
