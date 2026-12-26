#!/usr/bin/env bash
# Intel runners use the MacPorts archives for the native player and its dependencies.
set -euo pipefail
test "$(uname -m)" = x86_64
test "$(sw_vers -productVersion | cut -d. -f1)" = 15
pkg=MacPorts-2.12.7-15-Sequoia.pkg
curl --retry 4 -fsSL "https://github.com/macports/macports-base/releases/download/v2.12.7/$pkg" -o "$RUNNER_TEMP/$pkg"
echo "87b2e87ed7adc4aca947b42eb7ff991614cc0edfccb486237f2bbc75f28aae63  $RUNNER_TEMP/$pkg" | shasum -a 256 -c -
sudo installer -pkg "$RUNNER_TEMP/$pkg" -target /
# Hosted runners can reach the signed ports index over HTTPS even when rsync is unavailable.
sudo sed -i '' 's|^rsync://.*\[default\]|https://distfiles.macports.org/ports.tar.gz [default]|' /opt/local/etc/macports/sources.conf
# MacPorts 2.12.7 only initializes its archive extraction flags with verbose output in CI.
sudo /opt/local/bin/port -Nv sync > "$RUNNER_TEMP/macports-sync.log" 2>&1 || {
  tail -n 30 "$RUNNER_TEMP/macports-sync.log"
  exit 1
}
sudo /opt/local/bin/port -N install pkgconfig mpv
export PATH="/opt/local/bin:$PATH"
export PKG_CONFIG_PATH=/opt/local/lib/pkgconfig:/opt/local/share/pkgconfig
test "$(pkg-config --variable=prefix mpv)" = /opt/local
test "$(pkg-config --variable=prefix libavformat)" = /opt/local
for file in /opt/local/lib/libmpv.dylib /opt/local/bin/{mpv,ffmpeg,ffprobe}; do
  lipo "$file" -verify_arch x86_64
done
/opt/local/bin/mpv --no-config --version
echo /opt/local/bin >> "$GITHUB_PATH"
echo "PKG_CONFIG_PATH=$PKG_CONFIG_PATH" >> "$GITHUB_ENV"
# fetch-binaries keeps already staged sidecars. The bundle step then relinks them.
mkdir -p src-tauri/binaries
for tool in ffmpeg ffprobe; do
  cp -L "/opt/local/bin/$tool" "src-tauri/binaries/$tool-x86_64-apple-darwin"
done
