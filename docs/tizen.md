# Harbor for Samsung TVs

This experimental widget targets [Tizen 7.0 and newer](https://developer.samsung.com/smarttv/develop/specifications/web-engine-specifications.html) (2023 or newer TV models). It opens in Big Picture and uses the TV’s HTML5 player. Playback depends on the TV’s codecs and whether the stream allows browser access. The LG discovery service and LG updater do not run on Samsung TVs.

## Install on a development TV

**The release download is unsigned.** Samsung requires a certificate profile covering the target TV’s device ID (DUID). You need a computer for signing and installation. Keep the author certificate for updates, and keep certificates and passwords out of the app directory.

1. Install the Samsung TV SDK and the Samsung Certificate Extension. Follow [Samsung’s certificate guide](https://developer.samsung.com/smarttv/develop/tools/additional-tools/vscode/creating-certificates.html) to create a TV signing profile with your TV’s DUID. Enable Developer Mode and connect the TV to your computer.
2. Download `Harbor-<version>-tizen-unsigned.wgt` from the release. Extract it as a ZIP into an empty folder named `Harbor`. Check that `Harbor/config.xml` and `Harbor/index.html` are directly inside that folder.
3. Run the [Tizen CLI](https://developer.samsung.com/smarttv/develop/getting-started/using-sdk/command-line-interface.html) from the parent directory. Replace `MyTVProfile` with the certificate profile name and `MyTV` with the target name listed by `sdb devices`. Use the signed filename and directory printed by the package command if they differ from this example.

```sh
tizen package -t wgt -s MyTVProfile -- Harbor
sdb devices
tizen install -t MyTV --name Harbor.wgt -- Harbor
tizen run -t MyTV -p HarborTv01.Harbor
```

For updates, extract the new download into an empty folder, sign with the same author certificate and repeat the installation. The unsigned widget is about 150 MiB compressed and 270 MiB unpacked. Leave additional space for installation.

## Build from source

With dependencies installed via `pnpm install --frozen-lockfile`, run `pnpm run build:tizen`. The unpacked project is in `dist-tizen/app`. Point the signing command there to skip extraction. The unsigned widget is in `dist-tizen/`.

Release tags build this widget alongside the other packages. To build only the Samsung artifact without publishing, run `gh workflow run tauri-build.yml --ref <branch> -f targets=tizen`. No signing material is required by CI.

## Testing

On a TV, check that a fresh launch reaches the language screen, arrows move focus, OK activates the focused control, and Return goes back. Test a text field and both a direct video and an HLS stream. Check the [remote playback keys](https://developer.samsung.com/smarttv/develop/guides/user-interaction/remote-control.html) your TV reports, then put the app in the background and reopen it.
