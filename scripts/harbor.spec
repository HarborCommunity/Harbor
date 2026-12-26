%global debug_package %{nil}
%global __os_install_post %{nil}
# The bundled JRE has private executables with no distro debug packages.
%global _build_id_links none
# Capstan's private JRE must not advertise JVM libraries to system packages.
%global __provides_exclude_from ^/usr/lib/Harbor/.*
%global __requires_exclude_from ^/usr/lib/Harbor/.*

Name: harbor
Version: %{harbor_version}
Release: 1
Summary: Harbor media client
License: MIT
URL: https://github.com/HarborCommunity/Harbor
ExclusiveArch: x86_64
Requires: ca-certificates, libappindicator-gtk3, mesa-libGL, mesa-libEGL
Requires: (ffmpeg-free or ffmpeg), yt-dlp
Conflicts: harbor-beta

%description
Harbor desktop media client with libmpv playback.

%install
mkdir -p %{buildroot}/usr/bin %{buildroot}/usr/lib
install -m755 %{payload}/usr/bin/harbor %{buildroot}/usr/bin/
cp -a %{payload}/usr/lib/Harbor %{buildroot}/usr/lib/
cp -a %{payload}/usr/share %{buildroot}/usr/

%files
/usr/bin/harbor
/usr/lib/Harbor
/usr/share/applications/*.desktop
/usr/share/icons/hicolor/*/apps/*.png
