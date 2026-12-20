#!/usr/bin/env bash
# Lets the developer's PC log in to this Linux machine, to install the server
# and look after it. Run it on the machine that runs the games, not on the VPS.
#
# As root:
#   bash allow-remote.sh --key "ssh-ed25519 AAAA..." [--tunnel FILE]   allow it
#   bash allow-remote.sh --remove                                      take it back
#   bash allow-remote.sh --check                                       is it on?
#
#   --key KEY       the developer's public key (the .pub line)
#   --tunnel FILE   the VPS's tunnel file for the server PC
#                   (/root/rbx-relay/server-pc.conf on the VPS); not needed
#                   when the tunnel is already up here
#
# The key gives full control of this machine (root), but only over the tunnel:
# it is refused from any other address than the VPS's end of it (10.66.0.1).
# Nothing is opened to the internet and no router port is forwarded. The other
# half is one line on the VPS (tools/linux/README.md, "Remote access").

set -euo pipefail

KEY=""
TUNNEL=""
MODE=add
while [ $# -gt 0 ]; do
  case "$1" in
    --key) KEY="${2:-}"; shift 2 ;;
    --tunnel) TUNNEL="${2:-}"; shift 2 ;;
    --remove) MODE=remove; shift ;;
    --check) MODE=check; shift ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
done
[ "$(id -u)" = 0 ] || { echo "Run this as root (sudo bash allow-remote.sh)."; exit 1; }

WG=wg-rbx
OWN=10.66.0.2
RELAY=10.66.0.1
MARK=rbx2017-remote
KEYS=/root/.ssh/authorized_keys

# The interface that has the tunnel's address: ours, or one set up by hand
# under another name.
tunnel_interface() { ip -4 -o addr show | awk -v own="$OWN" '{split($4, a, "/"); if (a[1] == own) {print $2; exit}}'; }

report() {
  local dev last
  dev=$(tunnel_interface)
  if [ -z "$dev" ]; then
    echo "Tunnel:  not set up here (no $OWN): run this again with --tunnel server-pc.conf"
  elif ! ping -c 2 -W 3 "$RELAY" >/dev/null 2>&1; then
    last=$(wg show "$dev" latest-handshakes 2>/dev/null | awk 'NR == 1 {print $2}')
    echo "Tunnel:  $dev is up, but the VPS does not answer (last handshake: $([ -n "$last" ] && [ "$last" != 0 ] && echo "$(( $(date +%s) - last )) s ago" || echo never))"
  else
    echo "Tunnel:  connected to the VPS ($dev)"
  fi
  if grep -q " $MARK\$" "$KEYS" 2>/dev/null; then echo "Key:     allowed, only from $RELAY"; else echo "Key:     not allowed"; fi
  if ss -Hltn 2>/dev/null | awk '{print $4}' | grep -q ':22$'; then echo "SSH:     listening on port 22"; else echo "SSH:     not listening on port 22"; fi
}

if [ "$MODE" = check ]; then report; exit 0; fi

if [ "$MODE" = remove ]; then
  [ -f "$KEYS" ] && sed -i "/ $MARK\$/d" "$KEYS"
  if command -v ufw >/dev/null 2>&1 && dev=$(tunnel_interface) && [ -n "$dev" ]; then
    ufw delete allow in on "$dev" from "$RELAY" to any port 22 proto tcp >/dev/null 2>&1 || true
  fi
  echo "Done: the developer's key no longer works here. The tunnel and the server are untouched."
  exit 0
fi

# One plain public key and nothing else: no options, no second line.
[[ "$KEY" =~ ^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp256)\ [A-Za-z0-9+/=]+(\ [^[:cntrl:]]*)?$ ]] || { echo "--key takes one public key line, such as: --key \"ssh-ed25519 AAAA...\""; exit 1; }
KEY=$(awk '{print $1 " " $2}' <<<"$KEY")

. /etc/os-release
case " $ID ${ID_LIKE:-} " in
  *" debian "*|*" ubuntu "*) ;;
  *) echo "This script knows Debian and Ubuntu; this is $PRETTY_NAME."; exit 1 ;;
esac

echo "== SSH and WireGuard"
export DEBIAN_FRONTEND=noninteractive
if ! command -v sshd >/dev/null 2>&1 && [ ! -x /usr/sbin/sshd ]; then
  # New here, so nobody logs in with a password yet: keep it that way.
  mkdir -p /etc/ssh/sshd_config.d
  printf '# allow-remote.sh: SSH was installed for the key only.\nPasswordAuthentication no\nKbdInteractiveAuthentication no\n' > /etc/ssh/sshd_config.d/10-rbx2017.conf
  NEED="openssh-server"
fi
apt-get update -q
apt-get install -y -q ${NEED:-} wireguard-tools iproute2 iputils-ping
ssh-keygen -l -f /dev/stdin <<<"$KEY" >/dev/null 2>&1 || { echo "That is not a working public key."; exit 1; }
systemctl enable --now ssh >/dev/null 2>&1 || systemctl enable --now ssh.socket

if [ -n "$TUNNEL" ]; then
  [ -f "$TUNNEL" ] || { echo "No tunnel file at $TUNNEL."; exit 1; }
  grep -q '^Address *= *10\.66\.0\.2' "$TUNNEL" || { echo "$TUNNEL is not the server PC's tunnel file (it has no Address = $OWN)."; exit 1; }
  dev=$(tunnel_interface)
  if [ -n "$dev" ] && [ "$dev" != "$WG" ]; then
    echo "The tunnel is already up as $dev: keeping that one."
  else
    install -m 600 "$TUNNEL" "/etc/wireguard/$WG.conf"
    systemctl enable "wg-quick@$WG" >/dev/null 2>&1
    systemctl restart "wg-quick@$WG"
  fi
fi

echo "== The key"
mkdir -p /root/.ssh
chmod 700 /root/.ssh
touch "$KEYS"
chmod 600 "$KEYS"
sed -i "/ $MARK\$/d" "$KEYS"
[ -s "$KEYS" ] && [ -n "$(tail -c1 "$KEYS")" ] && echo >> "$KEYS"
echo "from=\"$RELAY\" $KEY $MARK" >> "$KEYS"
case "$(sshd -T 2>/dev/null | awk '$1 == "permitrootlogin" {print $2}')" in
  no|forced-commands-only) echo "Note: this machine's SSH refuses root (PermitRootLogin in /etc/ssh/sshd_config). Set it to prohibit-password, then: systemctl reload ssh" ;;
esac
dev=$(tunnel_interface)
if [ -n "$dev" ] && command -v ufw >/dev/null 2>&1 && grep -q "Status: active" <<<"$(ufw status)"; then
  ufw allow in on "$dev" from "$RELAY" to any port 22 proto tcp >/dev/null
  echo "ufw: allowed the VPS ($RELAY) to port 22 on $dev"
fi

echo
report
echo "To take it back later: bash allow-remote.sh --remove"
