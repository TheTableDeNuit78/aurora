'use strict';
/* UNE MESURE JETABLE : la fenêtre à la taille des essais, et rien d'autre (ni intro coupée, ni langue, ni presse-papiers) : l'app comme l'exe. */
const { app, screen } = require('electron');
const { keepMainWindowSize } = require('./e2e-window-size.cjs');

app.once('ready', () => keepMainWindowSize(app, screen));
