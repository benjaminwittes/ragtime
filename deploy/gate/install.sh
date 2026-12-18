#!/usr/bin/env bash
# Install or upgrade the Google sign-in gate on the box. Run as root from a
# checkout of this repository:  sudo bash deploy/gate/install.sh
#
# It installs the pinned oauth2-proxy binary (checksum verified), the config
# and the systemd unit, and creates an empty emails file if none exists. It
# does not write the secrets file: that comes from the team vault, see
# deploy/README.md, "The Google sign-in gate". It does not touch Caddy.
set -euo pipefail

VERSION=7.15.6
case "$(uname -m)" in
  x86_64)  ARCH=amd64 SHA=91b3e86d9c2de679a516e6696704e3fd1acf67e8b8f7be77b618f086f72fb1f0 ;;
  aarch64) ARCH=arm64 SHA=3593e50daa517eaa8f8d0966b95786a61a4cdf491694dc9091b8cd32daa85d56 ;;
  *) echo "unsupported architecture: $(uname -m)" >&2; exit 1 ;;
esac

here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
name="oauth2-proxy-v${VERSION}.linux-${ARCH}"

curl -fsSL -o "$tmp/$name.tar.gz" \
  "https://github.com/oauth2-proxy/oauth2-proxy/releases/download/v${VERSION}/${name}.tar.gz"
echo "${SHA}  $tmp/$name.tar.gz" | sha256sum -c -
tar -xzf "$tmp/$name.tar.gz" -C "$tmp"
install -m 0755 "$tmp/$name/oauth2-proxy" /usr/local/bin/oauth2-proxy

install -d -m 0755 /etc/oauth2-proxy
install -m 0644 "$here/oauth2-proxy.cfg" /etc/oauth2-proxy/oauth2-proxy.cfg
[ -e /etc/oauth2-proxy/emails.txt ] || install -m 0644 /dev/null /etc/oauth2-proxy/emails.txt
install -m 0644 "$here/oauth2-proxy.service" /etc/systemd/system/oauth2-proxy.service
systemctl daemon-reload

if [ -s /etc/oauth2-proxy/oauth2-proxy.env ]; then
  systemctl enable --now oauth2-proxy
  systemctl restart oauth2-proxy
  sleep 1
  systemctl --no-pager --lines=5 status oauth2-proxy
  curl -fsS -o /dev/null -w 'gate /ping: %{http_code}\n' http://127.0.0.1:4180/ping
else
  echo "Installed. /etc/oauth2-proxy/oauth2-proxy.env is missing or empty:"
  echo "write it (deploy/README.md), then: systemctl enable --now oauth2-proxy"
fi
