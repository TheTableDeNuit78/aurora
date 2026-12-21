# Features

[Back to README](../README.md)

**Playlists & sources**

- M3U / M3U8 playlists from local files or remote URLs 📂, with automatic updates on startup
- Xtream Codes (XC) and Stalker / Ministra (STB) portal support
- Custom "User-Agent" header per playlist

**Playback**

- Built-in HTML5 player (hls.js, mpegts.js and Shaka Player for DASH) with one set of controls and a resizable, resumable inline view

**Live TV & EPG**

- EPG / XMLTV TV guide with a live timeline ribbon and multi-channel grid _(desktop)_
- TV archive / catch-up / timeshift _(desktop)_
- Group-based channel list, channel-number selection, and search 🔍

**Movies & series (VOD)**

- Redesigned two-state detail pages (browse ↔ watch) with season tabs and resume positions
- Download manager for offline movies & episodes ⬇️ _(desktop)_
- "Recently added" feeds and category grids with sorting & pagination

**Discovery & metadata**

- Search inside each Xtream or Stalker account from the header's search box; before typing, the last searches, what was begun and what starts tonight on the favourite channels
- TMDB enrichment (opt-in, requires your own TMDB API key) — plots, cast & crew, trailers, ratings, artwork, a "Similar" rail, clickable actor pages, and a trending dashboard rail _(trending rail: desktop)_
- Dashboard with recently watched & continue-watching

**Organization**

- Per-playlist and global favorites, aggregated across all playlists ⭐
- Recently viewed / watch history
- Settings search from the header search box on the Settings page, which
  finds and opens individual settings

**Platform**

- Windows desktop app (Electron), which can [serve the installable PWA](server.md) to a phone or another computer
- French and English ([translation files](../apps/web/src/assets/i18n/)), and [keyboard shortcuts](keyboard-shortcuts.md)

For platform differences, see [What the browser app cannot do](server.md#what-the-browser-app-cannot-do).
