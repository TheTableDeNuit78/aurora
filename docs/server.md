# The server built into the desktop app

The desktop app ships the `web-backend` server and the browser app (PWA). It
starts them itself so a phone, a tablet or another computer can open the
library. The self-hosted Docker image is gone: the server runs from the desktop
app.

## Run the server from the desktop app

Open **Settings → Server** in the desktop app. Under **Server on this
computer**, choose **Start server**. The server starts again the next time
the app opens until you choose **Stop server**. Minimizing the app leaves it
running. Quitting the app, shutting down the computer, or putting it to sleep
makes the server unavailable to other devices.
If the server fails to start automatically, choose **Disable automatic start**
to stop trying again when the app opens.

To use a tablet or another computer, enable **Allow devices on my home
network** before starting. Open the address shown in Settings on the other
device and enter the access code. Use this option only on a trusted network.
HTTP carries the code and library data without encryption.

Under **Connection on this device**, you can connect the desktop to its own
server or to another server. Connecting to your own server lets you preview
and import the desktop's original local sources into the shared library.

## What the browser app cannot do

The phone and other browsers run the PWA, not the desktop application:

- EPG/XMLTV panels and multi-EPG views are not available in the PWA.
- Source definitions are shared by connected clients. Each browser retains a
  local IndexedDB projection and its own Xtream user data. Progress and watched
  marks synchronize only after enabling **Settings → Server → Viewing activity
  synchronization** on each client. Favorites have a separate **Sync favorites
  with this server** opt-in, initially off. Everyone with server access shares
  the consented collections.
- A browser cannot launch local desktop players or Embedded MPV. If a stream
  does not play inline in the browser, use the in-app copy URL action and open
  the stream manually in an external player such as MPV or VLC.
- Desktop-only features such as the download manager, external-player process
  control, and remote-control integrations are outside the browser.

## Connect your clients

1. Start the server from the desktop app (above) and note the address shown in
   Settings. `localhost` means the device you are currently using, so it is not
   the server's address when entered on another computer or phone.
2. On a phone or another browser, open that address and enter the access code.
3. Another desktop opens **Settings → Server**, enters the address and code,
   then chooses **Connect**. The client adds `/api` automatically; an existing
   `/api` suffix is also accepted. Connection changes restart/reload the
   application.
4. After connecting, the page shows **Connected** and the last synchronization
   time. To copy the device's original sources, choose **Import local sources**,
   review the preview and confirm. Disconnecting returns to the retained local
   library; it does not delete the server's sources.

Connecting synchronizes source definitions: names, connection details and
uploaded M3U text. Enable **Viewing activity synchronization** separately on each
client to share Xtream and Stalker progress and watched marks within the same
source. Older local activity uploads only through the separate import preview;
enabling synchronization sends new actions and downloads server activity.
Enable **Sync favorites with this server** independently to share M3U, Xtream
and Stalker favorites. First enable downloads shared favorites; older local
entries upload only through preview/import. Offline changes stay queued, and
re-enabling requires a choice before sending an older queue. Turning it off
keeps local and server data. Recently viewed items, collection order, EPG and
device settings stay local. One server has one shared library, without separate
user accounts.

### If connecting fails

- **Invalid address:** enter a full `http://` or `https://` app address. Do not
  put credentials, query parameters or `#` fragments in the address field.
- **Server unavailable:** check that the desktop app is open and its server
  started, that **Allow devices on my home network** is on for another device,
  and that VPN or firewall rules allow the connection. The form keeps your
  address and code so you can retry.
- **Access code rejected:** copy the code shown in the desktop app's
  **Settings → Server** again.
- **Incompatible server:** an IPTV provider's portal is not a source-sync
  server; use the address the desktop app shows.

## IPv6, VPNs, And Connection Fallback

Node races IPv6 and IPv4 addresses when a provider hostname has both ("happy
eyeballs"), and its stock per-attempt budget of 250 ms is too short for many
VPN networks: the IPv6 route can be unreachable while the working IPv4
handshake needs more than 250 ms, and the provider fails with
`Bad Gateway (ETIMEDOUT)`.

The server therefore raises the per-attempt connection budget to 2500 ms at
startup. This keeps the IPv6→IPv4 fallback fully automatic in both
directions. Outbound provider failures are logged with the target hostname and
the underlying Node error codes (`ETIMEDOUT`, `ENETUNREACH`, `ENOTFOUND`, ...),
and the same code is returned to the app in the error message.
