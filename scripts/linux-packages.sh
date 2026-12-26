#!/usr/bin/env bash
# Reuse the tag's executable and resources for every x86_64 package.
set -euo pipefail
deb=$(realpath "$1")
version=$(dpkg-deb -f "$deb" Version)
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$(dpkg-deb -f "$deb" Architecture)" == amd64 ]]
test "$version" = "$(node -p 'require("./src-tauri/tauri.conf.json").version')"
work=$(mktemp -d)
mkdir -p dist
dpkg-deb -x "$deb" "$work/payload"
test -x "$work/payload/usr/bin/harbor"

# Use the distribution's ffmpeg and yt-dlp so the RPM does not take over /usr/bin.
rpmbuild -bb --define "_topdir $work/rpm" --define "payload $work/payload" \
  --define "harbor_version $version" scripts/harbor.spec
rpm="dist/Harbor-$version-1.x86_64.rpm"
cp "$work/rpm/RPMS/x86_64/harbor-$version-1.x86_64.rpm" "$rpm"
rpm -K "$rpm"
rpm -qpR "$rpm" | grep -F 'libmpv.so.2'
rpm -qpR "$rpm" | grep -F 'libwebkit2gtk-4.1.so.0'
mkdir "$work/check"
rpm2cpio "$rpm" | (cd "$work/check" && cpio -id --quiet)
cmp "$work/payload/usr/bin/harbor" "$work/check/usr/bin/harbor"
if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
  docker run --rm -v "$PWD/dist:/packages:ro" fedora:44 bash -ec '
    dnf -y --setopt=install_weak_deps=False install /packages/*.rpm
    ldd /usr/bin/harbor > /tmp/harbor-libs
    if grep "not found" /tmp/harbor-libs; then exit 1; fi
    test -x /usr/lib/Harbor/resources/capstan/runtime/bin/java
    command -v ffmpeg ffprobe yt-dlp
  '
fi

# Keep the source build's permissions and native dependencies. The release
# already includes the sidecars, so it needs neither Rust nor Node in the SDK.
cp -a flatpak/shared-modules "$work/"
cp flatpak/site.harbor.Harbor.{desktop,metainfo.xml} "$work/payload/"
for size in 32x32 128x128 512x512; do
  icon="src-tauri/icons/$size.png"
  if [[ "$size" == 512x512 ]]; then icon=src-tauri/icons/icon.png; fi
  install -Dm644 "$icon" "$work/payload/icons/$size/apps/site.harbor.Harbor.png"
done
python3 - "$work" <<'PY'
import sys
from pathlib import Path
import yaml

manifest = yaml.safe_load(Path("flatpak/site.harbor.Harbor.yml").read_text())
del manifest["sdk-extensions"], manifest["build-options"]
modules = manifest["modules"]
assert [item["name"] for item in modules[-2:]] == ["yt-dlp", "harbor"]
modules[-2:] = [{
    "name": "harbor",
    "buildsystem": "simple",
    "build-commands": [
        "cp -a usr/bin/. /app/bin/",
        "cp -a usr/lib/Harbor /app/lib/",
        "cp -a icons/. /app/share/icons/hicolor/",
        "install -Dm644 site.harbor.Harbor.desktop /app/share/applications/site.harbor.Harbor.desktop",
        "install -Dm644 site.harbor.Harbor.metainfo.xml /app/share/metainfo/site.harbor.Harbor.metainfo.xml",
    ],
    "sources": [{"type": "dir", "path": "payload"}],
}]
Path(sys.argv[1], "release.yml").write_text(yaml.safe_dump(manifest))
PY
flatpak-builder --user --disable-rofiles-fuse --state-dir="$work/state" --repo="$work/repo" \
  "$work/build" "$work/release.yml"
bundle="dist/Harbor_${version}_x86_64.flatpak"
flatpak build-bundle "$work/repo" "$bundle" site.harbor.Harbor \
  --runtime-repo=https://flathub.org/repo/flathub.flatpakrepo
flatpak install --user --noninteractive --no-deps --bundle "$bundle"
flatpak run --command=sh site.harbor.Harbor -ec '
  ldd /app/bin/harbor > /tmp/harbor-libs
  if grep "not found" /tmp/harbor-libs; then exit 1; fi
  /app/bin/ffmpeg -version | head -1
  /app/bin/mpv --version
  test -d /app/lib/Harbor/resources
'
