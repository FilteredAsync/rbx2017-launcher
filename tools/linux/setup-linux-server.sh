#!/usr/bin/env bash
# The always-on server on a Linux machine (Debian 13 or 12, Ubuntu 24.04 or
# 22.04; headless is fine): the Node web server and the game servers, with
# RCCService run under Wine. It takes the Windows server PC's place behind the
# VPS relay (tools/vps/setup-vps.sh): players still reach https://<domain> on
# the VPS, which forwards the web server and the game ports to this machine
# over the WireGuard tunnel. This machine is not the VPS.
#
# As root:
#   bash setup-linux-server.sh --from SERVER [--tunnel FILE]   install (or update)
#   bash setup-linux-server.sh                                  update what is installed
#   bash setup-linux-server.sh --check                          is everything working?
# The one-file installer (tools/build-linux-installer.py) runs this with
# --package and passes its own options on.
#
#   --from SERVER   the server files: a folder or .zip with Server/ (the 2017
#                   RCCService) and Webserver/: share/RobloxServer.zip
#                   (tools/build-server-package.py), or a Windows server's whole
#                   folder (C:\RobloxServer, zipped) to move it here with its
#                   games, accounts and saves (stop that server first). Its
#                   files are copied to --dir; ones already there are replaced.
#   --package DIR   the same from the one-file installer: settings that are
#                   already there stay as they are
#   --data OLD      the old server's folder or .zip: its games, accounts, saves
#                   and settings are copied in (stop that server first)
#   --fresh         start with no accounts and no games
#   --tunnel FILE   the VPS's tunnel file for the server PC
#                   (/root/rbx-relay/server-pc.conf on the VPS). Only one
#                   machine can use it at a time: turn the tunnel off on the
#                   Windows server PC first. Not needed when the tunnel is
#                   already up here, under any name.
#   --dir DIR       where the server lives (default /opt/rbx2017)
#
# The code (Webserver/node) comes from the checkout or package this script is
# in when that is newer than the one in SERVER (see tools/linux/README.md).
# What it does: installs WineHQ (with 32-bit support), Node.js 22 (NodeSource)
# and WireGuard; adds a "rbx2017" user that runs the server, with its Wine
# prefix in /var/lib/rbx2017/wine; points the *.localhost names RCC uses at
# 127.0.0.1 in /etc/hosts; brings up the tunnel; and runs the server as the
# systemd service rbx2017 (tools/linux/rbx2017.service).

set -euo pipefail

FROM=""
PACKAGE=""
DATA=""
FRESH=0
TUNNEL=""
DIR=/opt/rbx2017
CHECK=0
while [ $# -gt 0 ]; do
  case "$1" in
    --from) FROM="${2:-}"; shift 2 ;;
    --package) PACKAGE="${2:-}"; shift 2 ;;
    --data) DATA="${2:-}"; shift 2 ;;
    --fresh) FRESH=1; shift ;;
    --tunnel) TUNNEL="${2:-}"; shift 2 ;;
    --dir) DIR="${2:-}"; shift 2 ;;
    --check) CHECK=1; shift ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
done
[ "$(id -u)" = 0 ] || { echo "Run this as root (sudo bash setup-linux-server.sh)."; exit 1; }

HERE=$(cd "$(dirname "$0")/../.." && pwd)
USER_NAME=rbx2017
HOME_DIR=/var/lib/rbx2017
SERVICE=rbx2017
WG=wg-rbx
OWN=10.66.0.2
RELAY=10.66.0.1
ACCOUNTS=Webserver/node/data/accounts.json
# Every name RCC builds from its base address (add-hosts-entries.ps1 on Windows).
NAMES="localhost www.localhost api.localhost data.localhost assetgame.localhost
versioncompatibility.api.localhost clientsettings.api.localhost
ephemeralcounters.api.localhost gamepersistence.api.localhost setup.localhost
chat.localhost avatar.localhost thumbnails.localhost gameinstances.api.localhost
games.api.localhost"
# The public names it uses instead on this server (lib/hosting.js siteDomain).
SITE_NAMES="m.rbx2017.com api.rbx2017.com assetgame.rbx2017.com
versioncompatibility.api.rbx2017.com clientsettings.api.rbx2017.com
ephemeralcounters.api.rbx2017.com gamepersistence.rbx2017.com data.rbx2017.com"
SITE_HOSTS=/etc/rbx2017-hosts

as_server() { runuser -u "$USER_NAME" -- env HOME="$HOME_DIR" WINEPREFIX="$HOME_DIR/wine" WINEDEBUG=-all "$@"; }

# The interface that has the tunnel's address: ours, or one set up by hand
# under another name.
tunnel_interface() { ip -4 -o addr show | awk -v own="$OWN" '{split($4, a, "/"); if (a[1] == own) {print $2; exit}}'; }

# The server folder in $1 (a folder or .zip) that has the file $2 -> FOUND.
UNPACKED=""
trap '[ -z "$UNPACKED" ] || rm -rf "$UNPACKED"' EXIT
find_server() {
  local at="$1" hit
  FOUND=""
  [ -e "$at" ] || { echo "Not found: $at"; exit 1; }
  if [ -f "$at" ]; then
    [ -n "$UNPACKED" ] || UNPACKED=$(mktemp -d /var/tmp/rbx2017.XXXXXX)
    at=$(mktemp -d "$UNPACKED/zip.XXXXXX")
    unzip -q "$1" -d "$at"
  fi
  hit=$(find "$at" -maxdepth 6 -path "*/$2" -print -quit 2>/dev/null || true)
  [ -n "$hit" ] || { echo "No $2 in $1."; exit 1; }
  FOUND="${hit%"/$2"}"
}

stop_server() {
  if systemctl is-active --quiet "$SERVICE"; then echo "Stopping the server (players are saved)..."; systemctl stop "$SERVICE"; fi
}

game_ports() {
  node -e '
    let c = {};
    try { c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8").trim()); } catch (e) {}
    const first = Number(c.gamePortFirst) || 53640, count = Number(c.gamePortCount) || 20;
    console.log(`${first}:${first + count - 1}`);
  ' "$DIR/config/dedicated.json" 2>/dev/null || echo 53640:53659
}

if [ "$CHECK" = 1 ]; then
  echo "Service:      $(systemctl is-active "$SERVICE" 2>/dev/null || true)"
  if curl -fsS --max-time 8 http://127.0.0.1/api/games >/dev/null; then echo "Web server:   answering on 127.0.0.1:80"; else echo "Web server:   no answer on 127.0.0.1:80 (journalctl -u $SERVICE)"; fi
  echo "Wine:         $(as_server wine --version 2>/dev/null || echo 'not working')"
  missing=""
  for name in $NAMES; do
    for n in "$name" "$name."; do grep -q '^127\.0\.0\.1' <<<"$(getent ahostsv4 "$n")" || missing="$missing $n"; done
  done
  if [ -z "$missing" ]; then echo "Hosts names:  all point at 127.0.0.1"; else echo "Hosts names:  missing$missing (run this script again)"; fi
  dev=$(tunnel_interface)
  if [ -n "$dev" ] && wg show "$dev" >/dev/null 2>&1; then
    last=$(wg show "$dev" latest-handshakes | awk 'NR == 1 {print $2}')
    if [ -n "$last" ] && [ "$last" != 0 ]; then echo "Tunnel:       last handshake $(( $(date +%s) - last )) s ago"; else echo "Tunnel:       up, but the VPS has not answered yet"; fi
    if curl -fsS --max-time 8 "http://10.66.0.2/api/games" >/dev/null; then echo "On the tunnel: web server answering on 10.66.0.2"; else echo "On the tunnel: no answer on 10.66.0.2:80 (restart the service once the tunnel is up)"; fi
  else
    echo "Tunnel:       not set up (--tunnel FILE)"
  fi
  # Not the one that draws avatars (lib/painter.js): it hosts place 0.
  echo "Game servers: $(pgrep -a -f 'RCCService\.exe' | grep -vc -e '-PlaceId:0' || true) running"
  exit 0
fi

. /etc/os-release
case "$ID" in
  debian|ubuntu) ;;
  *) echo "This script knows Debian and Ubuntu; this is $PRETTY_NAME."; exit 1 ;;
esac

# Things that would stop it later, before anything is installed.
if [ -n "$TUNNEL" ] && [ ! -f "$TUNNEL" ]; then echo "No tunnel file at $TUNNEL."; exit 1; fi
if [ -n "$DATA" ] && [ ! -e "$DATA" ]; then echo "Not found: $DATA"; exit 1; fi
if [ -z "$FROM$PACKAGE" ] && [ ! -f "$DIR/Server/RCCService.exe" ]; then echo "No server in $DIR yet: give --from SERVER."; exit 1; fi
if [ -z "$FROM$DATA" ] && [ "$FRESH" = 0 ] && [ ! -f "$DIR/$ACCOUNTS" ]; then
  echo "This would start a server with no accounts, games or saves. Nothing was changed."
  echo "  --data OLD   brings them over from the old server's folder (RobloxServer)"
  echo "  --fresh      starts empty"
  old=$(timeout 60 find /mnt /media /home /root /srv /opt -maxdepth 8 -path "*/$ACCOUNTS" 2>/dev/null || true)
  [ -z "$old" ] || { echo "Old server folders found here:"; while IFS= read -r file; do echo "  ${file%"/$ACCOUNTS"}   (last used $(date -r "$file" '+%Y-%m-%d %H:%M'))"; done <<<"$old"; }
  disks=$(lsblk -rpno NAME,FSTYPE,SIZE,MOUNTPOINT 2>/dev/null | awk '$2 == "ntfs" && $4 == "" {print "  " $1 "   (" $3 ")"}' || true)
  [ -z "$disks" ] || { echo "Windows disks that are not mounted (look at one with: mkdir -p /mnt/old && mount -o ro DISK /mnt/old):"; echo "$disks"; }
  exit 1
fi
if command -v ss >/dev/null 2>&1 && ! systemctl is-active --quiet "$SERVICE"; then
  # The web server takes port 80 on 127.0.0.1 and on the tunnel: RCC asks there.
  busy=$(ss -Hltnp 2>/dev/null | awk '$4 ~ /^(0\.0\.0\.0|\*|\[::\]|127\.0\.0\.1|10\.66\.0\.2):80$/ {print $4 " " $6; exit}' || true)
  [ -z "$busy" ] || { echo "Port 80 is taken here by another program: $busy"; echo "The server needs it. Move that program to another port (or stop it), then run this again."; exit 1; }
fi
mkdir -p "$DIR"
free=$(df -Pm "$DIR" | awk 'NR == 2 {print $4}')
[ "$free" -ge 6000 ] || [ -f "$DIR/Server/RCCService.exe" ] || { echo "Only $free MB free on the disk with $DIR; it needs about 6 GB."; exit 1; }

echo "== Packages: Wine (WineHQ), Node.js 22 (NodeSource), WireGuard"
export DEBIAN_FRONTEND=noninteractive
dpkg --add-architecture i386
apt-get update -q
apt-get install -y -q ca-certificates curl gnupg unzip rsync procps wireguard-tools
mkdir -pm755 /etc/apt/keyrings
if [ ! -f "/etc/apt/sources.list.d/winehq-$VERSION_CODENAME.sources" ]; then
  curl -fsSL https://dl.winehq.org/wine-builds/winehq.key -o /etc/apt/keyrings/winehq-archive.key
  curl -fsSL "https://dl.winehq.org/wine-builds/$ID/dists/$VERSION_CODENAME/winehq-$VERSION_CODENAME.sources" \
    -o "/etc/apt/sources.list.d/winehq-$VERSION_CODENAME.sources"
fi
if [ ! -f /etc/apt/sources.list.d/nodesource.list ]; then
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
fi
apt-get update -q
apt-get install -y -q --install-recommends winehq-stable
apt-get install -y -q nodejs
echo "$(wine --version), Node.js $(node --version)"

echo "== User $USER_NAME"
id "$USER_NAME" >/dev/null 2>&1 || useradd --system --home-dir "$HOME_DIR" --create-home --shell /usr/sbin/nologin "$USER_NAME"
mkdir -p "$HOME_DIR"
chown "$USER_NAME:$USER_NAME" "$HOME_DIR"

if [ -n "$FROM$PACKAGE" ]; then
  echo "== Server files: ${PACKAGE:-$FROM} -> $DIR"
  find_server "${PACKAGE:-$FROM}" Server/RCCService.exe
  SRC="$FOUND"
  stop_server
  # Windows-only parts and leftovers stay behind.
  SKIP=(--exclude '/Launcher/dist/' --exclude '/Webserver/UwAmp*' --exclude '/Webserver/utils/' --exclude '/Webserver/phpapps/'
    --include '/Webserver/bin/apache/' --include '/Webserver/bin/apache/certificats/***' --exclude '/Webserver/bin/apache/*' --exclude '/Webserver/bin/*'
    --exclude '/Server/Regshot-1.9.0/' --exclude '/Server/roblox-auto-patcher.exe'
    --exclude '/Webserver/www/v1/dump/' --exclude '/Webserver/www/Error/captures/'
    --exclude '/Webserver/node/logs/' --exclude '*.pid' --exclude '*.dmp' --exclude '/updates/' --exclude '/.git/')
  if [ -n "$PACKAGE" ]; then
    rsync -a "${SKIP[@]}" --exclude '/config/' "$SRC/" "$DIR/"
    rsync -a --ignore-existing "$SRC/config" "$DIR/"
  else
    rsync -a "${SKIP[@]}" "$SRC/" "$DIR/"
  fi
fi
[ -f "$DIR/Server/RCCService.exe" ] || { echo "No server in $DIR yet: give --from SERVER."; exit 1; }

# The code from this script's own checkout or package, when it is another copy.
if [ -f "$HERE/Webserver/node/dedicated.js" ] && [ "$(realpath "$HERE")" != "$(realpath "$DIR")" ]; then
  echo "== Code: $HERE/Webserver/node -> $DIR/Webserver/node"
  rsync -a --exclude '/data/' --exclude '/logs/' --exclude '*.pid' --exclude '/node_modules/' "$HERE/Webserver/node/" "$DIR/Webserver/node/"
  mkdir -p "$DIR/tools/linux"
  rsync -a "$HERE/tools/linux/" "$DIR/tools/linux/"
  if [ -e "$HERE/.git" ]; then
    # Code from a git checkout is newer than any published server update, which
    # would put the old code back: no automatic updates until one has it.
    node -e '
      const fs = require("fs"), file = process.argv[1];
      let c = {};
      try { c = JSON.parse(fs.readFileSync(file, "utf8").trim()); } catch (e) {}
      if (c.autoUpdate !== false) {
        c.autoUpdate = false;
        fs.writeFileSync(file, JSON.stringify(c, null, 4) + String.fromCharCode(10));
        console.log("Note: automatic server updates are off (config/dedicated.json autoUpdate), since the code comes from a git checkout.");
      }
    ' "$DIR/config/dedicated.json"
  fi
fi
mkdir -p "$DIR/Webserver/node/logs" "$DIR/Webserver/node/data" "$DIR/Server/content/places" "$DIR/config" "$DIR/updates"

if [ -n "$DATA" ]; then
  find_server "$DATA" "$ACCOUNTS"
  OLD="$FOUND"
  echo "== Games, accounts and saves: $OLD -> $DIR"
  stop_server
  if [ -f "$DIR/$ACCOUNTS" ]; then
    KEPT="$HOME_DIR/before-data-$(date +%Y%m%d-%H%M%S)"
    mkdir -p "$KEPT"
    chmod 700 "$KEPT"
    cp -a "$DIR/Webserver/node/data" "$DIR/config" "$DIR/Server/content/places" "$KEPT/"
    echo "What was here before is kept in $KEPT"
  fi
  # Leftovers of a running server, and the developer's own files, stay behind.
  rsync -a --delete --exclude 'control.json' --exclude 'runner-status.json' "$OLD/Webserver/node/data/" "$DIR/Webserver/node/data/"
  for part in config Server/content/places cache assets-override; do
    [ -d "$OLD/$part" ] || continue
    mkdir -p "$DIR/$part"
    rsync -a --exclude 'update-signing-key.pem' --exclude 'session.json' --exclude 'client.json' "$OLD/$part/" "$DIR/$part/"
  done
  node -e '
    const fs = require("fs"), path = require("path"), dir = process.argv[1];
    const read = (file) => { try { return JSON.parse(fs.readFileSync(path.join(dir, file), "utf8").replace(/^\uFEFF/, "")); } catch (e) { return null; } };
    const count = (value) => Array.isArray(value) ? value.length : value && typeof value === "object" ? Object.keys(value).length : 0;
    const accounts = read("Webserver/node/data/accounts.json"), places = read("Webserver/node/data/places.json");
    if (!accounts) { console.log("accounts.json can not be read: is the copy complete?"); process.exit(1); }
    const saves = fs.readdirSync(path.join(dir, "Webserver/node/data")).filter((name) => /^datastore-/.test(name)).length;
    console.log(`Copied: ${count(accounts.accounts || accounts.users || accounts)} accounts, ${count(places && (places.places || places))} games, ${saves} save files`);
  ' "$DIR"
fi
chown -R "$USER_NAME:$USER_NAME" "$DIR"

echo "== Wine prefix ($HOME_DIR/wine)"
if [ ! -f "$HOME_DIR/wine/system.reg" ]; then
  as_server env WINEDLLOVERRIDES="mscoree,mshtml=;winemenubuilder.exe=d" wineboot -i >/dev/null 2>&1 || true
  as_server wineserver -w || true
fi
[ -f "$HOME_DIR/wine/system.reg" ] || { echo "Wine could not make its prefix in $HOME_DIR/wine."; exit 1; }

echo "== /etc/hosts: the *.localhost names RCC uses -> 127.0.0.1"
# glibc matches a name with its final dot ("api.localhost.", as RCC asks) only
# to an entry with the dot, so both are listed.
sed -i '/^# rbx2017 begin/,/^# rbx2017 end/d' /etc/hosts
{
  echo "# rbx2017 begin (tools/linux/setup-linux-server.sh)"
  for name in $NAMES; do
    if [ "$name" = localhost ]; then printf '127.0.0.1\tlocalhost.\n'; else printf '127.0.0.1\t%s %s.\n' "$name" "$name"; fi
  done
  echo "# rbx2017 end"
} >> /etc/hosts

# WSL writes /etc/hosts anew at every start unless told not to.
if grep -qi microsoft /proc/version && ! grep -qiE '^ *generateHosts *= *false' /etc/wsl.conf 2>/dev/null; then
  if grep -qE '^\[network\]' /etc/wsl.conf 2>/dev/null; then
    sed -i -e '/^ *generateHosts/Id' -e 's/^\[network\].*/&\ngenerateHosts=false/' /etc/wsl.conf
  else
    printf '\n[network]\ngenerateHosts=false\n' >> /etc/wsl.conf
  fi
  echo "WSL: /etc/hosts is kept from now on (generateHosts=false in /etc/wsl.conf)"
fi

echo "== $SITE_HOSTS: the same with Radon's own names, for the service only"
# RCC then reaches this server by its public names without leaving the machine;
# for every other program here they go on leading to the VPS.
{
  cat /etc/hosts
  for name in $SITE_NAMES; do printf '127.0.0.1\t%s\n' "$name"; done
} > "$SITE_HOSTS"

PORTS=$(game_ports)
DEV=$(tunnel_interface)
if [ -n "$TUNNEL" ] && [ -n "$DEV" ] && [ "$DEV" != "$WG" ]; then
  echo "== WireGuard tunnel: already up as $DEV, keeping that one"
elif [ -n "$TUNNEL" ]; then
  echo "== WireGuard tunnel to the VPS ($WG)"
  grep -q '^Address *= *10\.66\.0\.2' "$TUNNEL" || echo "Note: $TUNNEL is not the server PC's tunnel file (Address 10.66.0.2); using it anyway."
  install -m 600 "$TUNNEL" "/etc/wireguard/$WG.conf"
  systemctl enable "wg-quick@$WG" >/dev/null 2>&1
  systemctl restart "wg-quick@$WG"
fi
DEV=$(tunnel_interface)
if [ -n "$DEV" ] && command -v ufw >/dev/null 2>&1 && grep -q "Status: active" <<<"$(ufw status)"; then
  ufw allow in on "$DEV" from "$RELAY" to any port 80 proto tcp >/dev/null
  ufw allow in on "$DEV" from "$RELAY" to any port "$PORTS" proto udp >/dev/null
  echo "ufw: allowed the VPS ($RELAY) to TCP 80 and UDP $PORTS on $DEV"
elif [ -n "$DEV" ] && command -v nft >/dev/null 2>&1 && grep -q 'hook input.*policy drop' <<<"$(nft list ruleset 2>/dev/null)"; then
  echo "Note: nftables drops incoming traffic here. Allow TCP 80 and UDP ${PORTS/:/-} from $RELAY on $DEV."
fi

# Players far away, or on a line that drops packets, get files several times
# faster with BBR than with the usual way of sending.
if modprobe tcp_bbr 2>/dev/null; then
  echo tcp_bbr > /etc/modules-load.d/rbx2017.conf
  printf 'net.core.default_qdisc = fq\nnet.ipv4.tcp_congestion_control = bbr\nnet.ipv4.tcp_slow_start_after_idle = 0\n' > /etc/sysctl.d/98-rbx2017.conf
  sysctl -q -p /etc/sysctl.d/98-rbx2017.conf || true
fi

echo "== Service $SERVICE"
sed -e "s#@DIR@#$DIR#g" -e "s#@HOME@#$HOME_DIR#g" -e "s#@USER@#$USER_NAME#g" -e "s#@TUNNEL@#${DEV:-$WG}#g" "$DIR/tools/linux/rbx2017.service" > "/etc/systemd/system/$SERVICE.service"
systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null 2>&1
systemctl restart "$SERVICE"
for i in $(seq 1 60); do
  curl -fsS --max-time 2 http://127.0.0.1/api/games >/dev/null 2>&1 && break
  sleep 2
done

echo
if curl -fsS --max-time 5 http://127.0.0.1/api/games >/dev/null 2>&1; then
  echo "Done: the server runs (systemctl status $SERVICE; log: journalctl -u $SERVICE -f)."
else
  echo "The service did not answer yet: journalctl -u $SERVICE -n 50"
fi
[ -n "$DEV" ] || echo "Players reach it once the VPS tunnel is set up: run this again with --tunnel FILE."
echo "Check everything with: bash $DIR/tools/linux/setup-linux-server.sh --check"
