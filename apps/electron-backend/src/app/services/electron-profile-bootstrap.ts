import { app } from 'electron';
import {
    getElectronUserDataPath,
    IPTVNATOR_DATA_DIR_ENV,
} from '@iptvnator/shared/database';
import { resolveAuroraProfile } from './aurora-profile';
import { openPicturePlaces } from './picture-places';
import { keepSeenImages } from './seen-images-cache';

// Aurora's own folders, before anything creates the data root.
const profile = resolveAuroraProfile(app.getPath('appData'));
if (!process.env[IPTVNATOR_DATA_DIR_ENV]?.trim())
    process.env[IPTVNATOR_DATA_DIR_ENV] = profile.dataRoot;

getElectronUserDataPath(); // E2E: creates <dir>/user-data, as before
app.setPath('userData', profile.userData);
keepSeenImages(app.commandLine, profile.userData);
openPicturePlaces(app.commandLine);
