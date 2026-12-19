# Server on Linux

The always-on server (web server + game servers) can run on a Linux machine
instead of the Windows server PC. RCCService runs under Wine; the rest is the
same Node code. Players still come in through the VPS relay
(`tools/vps/setup-vps.sh`): the Linux machine takes the Windows PC's place as
the tunnel's server end (10.66.0.2).

**This machine is not the VPS.** It is a separate box (a home server, a spare
PC, a bigger cloud machine) that runs the games. The VPS stays as it is.

Tested on Debian 13 (headless), Wine 11 (WineHQ stable), Node.js 22
(NodeSource), with the 2017 engine (RCC 0.300).

## Needs

- Debian 13 or 12, or Ubuntu 24.04 or 22.04, x86-64, root
- 2 GB RAM or more (more for many games at once)
- No screen or X server: RCC runs headless under Wine

## Move the server here

1. On the Windows server PC: stop the server (players are saved), then zip
   the whole server folder (`C:\RobloxServer`) and copy the zip to the Linux
   machine. Or use a fresh `RobloxServer.zip` (`tools/build-server-package.py`).
2. Copy this repo (or just `tools/linux/` and `Webserver/node/`) to the Linux
   machine, at a commit that has this port.
3. On the VPS, get the tunnel file: `/root/rbx-relay/server-pc.conf`.
4. On the Windows PC, turn the WireGuard tunnel off. Only one machine can use
   the tunnel file at a time.
5. On the Linux machine, as root:

   ```sh
   bash tools/linux/setup-linux-server.sh --from RobloxServer.zip --tunnel server-pc.conf
   bash tools/linux/setup-linux-server.sh --check
   ```

6. On the VPS: `bash setup-vps.sh --check`.

The script installs WineHQ, Node.js 22 and WireGuard, adds a `rbx2017` user,
copies the server to `/opt/rbx2017` (games, accounts and saves included),
adds the `*.localhost` names to `/etc/hosts`, brings up the tunnel and starts
the `rbx2017` service. Running it again is safe; without `--from` it only
updates the code and settings.

To move back: `systemctl disable --now rbx2017 wg-quick@wg-rbx`, then turn the
tunnel on again on the Windows PC.

## On a Windows PC, in WSL

Debian in WSL 2 runs it too, for testing: `wsl --install Debian`, then the
setup script without `--tunnel`. It is on the Windows side at
http://localhost/ and the game servers at the distro's own address
(`hostname -I`). WSL stops a distro nobody is using, so keep a window open in
it. The script turns off WSL's own `/etc/hosts` (`generateHosts=false` in
`/etc/wsl.conf`), which would drop the names RCC needs at every start.

## Running it

```sh
systemctl status rbx2017
journalctl -u rbx2017 -f              # also /opt/rbx2017/Webserver/node/logs/
systemctl restart rbx2017             # players are saved first
```

/manage works as on Windows. The Performance tab reads CPU temperature from
the kernel's sensors (none in most VMs) and has no GPU temperature.

## Updates

Released server updates don't include this port yet. Until one does:

- Setup turns `autoUpdate` off when the code comes from a git checkout.
- Don't press Install on /manage: it would put the Windows-only code back.
- To update, pull the repo and run the setup script again.

Once a release has the port, updates install as on Windows: the server stops,
systemd copies the files in before starting it again, and if the new version
doesn't come up (4 starts or 3 minutes) the old files go back.

## What differs from Windows

- RCC is started with `wine` (the `WINE` environment variable picks another).
- The RCC memory patches (place auth, http URLs, signature report) are written
  through `/proc/<pid>/mem` by the server that started RCC
  (`Webserver/node/lib/rccpatch.js`), same bytes as the `.ps1` scripts.
  `RCCService.exe` itself is not changed.
- `/etc/hosts` lists each name twice, with and without the final dot
  (`api.localhost.`): RCC asks for the dotted form and glibc only matches it
  to a dotted entry.
- Port 80 without root: the service has `CAP_NET_BIND_SERVICE`.
- The launcher, Studio and game clients are unchanged: they stay on Windows.
