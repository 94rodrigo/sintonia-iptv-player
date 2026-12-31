# Sintonia

An IPTV player for LG TVs with webOS. It plays the Xtream and M3U lists **you already have**. It does not include, distribute or suggest any content, lists or providers.

| | |
|---|---|
| ![Live TV, with categories, channels and a preview](docs/images/live-tv.jpg) | ![Grid of movies](docs/images/movies.jpg) |
| ![Seasons and episodes of a series](docs/images/series.jpg) | ![Search across channels, movies and series](docs/images/search.jpg) |
| ![Setup with a QR code and a PIN](docs/images/phone-setup.jpg) | ![Size, color and background of the subtitles](docs/images/subtitles.jpg) |

The names in these screenshots are made up by the test server.

## Features

- Live TV with a preview, a program guide, favorites and channel zapping
- Movies and series that resume where you stopped
- Search across the whole list, ignoring accents
- Setup from your phone or computer with a QR code, or with the remote
- Subtitles from SubDL and OpenSubtitles.com, with timing, size, color and background ([a key is needed](#subtitles))
- English and Brazilian Portuguese

## Compatibility

| webOS TV | Status |
|---|---|
| 5.6.2 (LG 50UN7310PSC) | Used on a real TV during development |
| 6.0, 22, 23, 24, 25 and 26 | Opened and navigated in LG's Simulators only, not on real TVs |
| Older than 5.6.2 | Not supported |

**Not finished yet:** a 4-hour playback test on the TV. On the tested TV, some key presses also take longer than the 100 ms goal, and changing channels takes about 5 seconds.

## Install on your TV

You need Developer Mode, LG's free way to run apps from outside its store. Rooting the TV is not necessary.

### 1. Turn on Developer Mode

1. Create an account at [webostv.developer.lge.com](https://webostv.developer.lge.com).
2. On the TV, open the LG store, search for **Developer Mode** and install it.
3. Open it, sign in with that account and turn on **Dev Mode Status**. The TV restarts.
4. Open it again and turn on **Key Server**. Leave this screen open: it shows the IP address of the TV and the **Passphrase**.

> [!IMPORTANT]
> Developer Mode expires after a limited time. When it does, the TV removes the app **together with your lists and history**. Extend it in the Developer Mode app before that.

The TV and the computer must be on the same network. Then choose one of the options below.

### 2. Option A: Device Manager, without a terminal

[Device Manager for webOS](https://github.com/webosbrew/dev-manager-desktop) is a community app for Windows, macOS and Linux.

1. Download the `.ipk` file from the [latest release of Sintonia](https://github.com/94rodrigo/sintonia-iptv-player/releases/latest).
2. Install and open Device Manager, and add your TV with the IP address and the Passphrase.
3. In **Apps**, press **Install** and choose the `.ipk` file.
4. Back on the TV, turn off **Key Server**.

### 2. Option B: Homebrew Channel

[Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel) is a community store that runs on the TV. It is unrelated to Homebrew for macOS. Sintonia is not in its official catalog, so you add its repository once.

1. Install Homebrew Channel. TVs with root usually have it. On the others, download its `.ipk` from its [releases](https://github.com/webosbrew/webos-homebrew-channel/releases/latest) and install it as in option A.
2. On the TV, open Homebrew Channel, press the **gear**, and then **Add repository**.
3. Type this address:

   ```text
   https://raw.githubusercontent.com/94rodrigo/sintonia-iptv-player/main/homebrew/apps.json
   ```

4. Go back, open **Sintonia** in the list and press **Install**. New versions show up in the same place.

> [!NOTE]
> The repository follows the format that Homebrew Channel reads, but installing this way has not been tested on a TV yet. If it fails, use option A or C and please open an issue.

### 2. Option C: LG's command line

With [Node.js](https://nodejs.org) 22.12 or later, install the tools of LG:

```bash
npm install -g @webos-tools/cli
```

Add the TV, replacing `TV_IP` with its address:

```bash
ares-setup-device -a tv -i "username=prisoner" -i "host=TV_IP" -i "port=9922"
```

Type the Passphrase when this command asks for it:

```bash
ares-novacom --device tv --getkey
```

Download the `.ipk` from the [latest release](https://github.com/94rodrigo/sintonia-iptv-player/releases/latest) and install it:

```bash
ares-install --device tv com.sintonia.tv_1.0.0_all.ipk
```

Then turn off **Key Server** on the TV.

### 3. Add your list

Open Sintonia and choose **Use your phone or computer**. Point the camera at the code and fill in the list there. The phone and the TV must be on the same network. You can also type everything with the remote.

## Subtitles

The app in the releases **has no OpenSubtitles.com key**, because anyone could extract it from the file. You have two ways to search for subtitles:

- **SubDL, with any version of the app.** Create a free key at [subdl.com/panel/api](https://subdl.com/panel/api) and save it in **Settings → Subtitles**, on the TV or from your phone.
- **OpenSubtitles.com, with an app that you build.** Create an account at [opensubtitles.com](https://www.opensubtitles.com), open **API consumers** in your profile and create one. Copy the template below, paste the key after the `=`, and [build the app](#build-it-yourself). Git ignores this file. Do not share a package built this way.

```bash
cp app/.env.example app/.env.local
```

**What leaves the TV:** when you open the subtitles of a movie or episode, the app sends its title, year, TMDB number and sometimes a code of the file to OpenSubtitles.com. SubDL gets the title, year and TMDB number. Your list and its account are never sent.

Subtitles embedded in MKV files do not show up, because the TV does not hand them to the app.

## Known limitations

- Files that only have DTS audio play without sound, or do not open, on the tested TV.
- Lists that need their own User-Agent work, but the video goes through the service of the app on the TV.
- Passwords stay in the storage of the app, which is not an encrypted vault. Anyone with developer access to the TV can read them.
- With an `http://` list, your account travels unprotected. The app warns you.
- Images come from the servers that your list points to, and whoever runs them sees what was requested.
- Setup from the phone uses HTTP with encrypted content. This protects against someone listening to the network, but not against someone able to change the page. Use a network you trust.
- The TV may close the app in the background. It reopens where you were.

## Build it yourself

You need Node.js 22.12 or later and `unzip`. Development happens on Ubuntu.

```bash
git clone https://github.com/94rodrigo/sintonia-iptv-player.git
```

```bash
cd sintonia-iptv-player
```

```bash
npm install
```

```bash
npm run package
```

The `.ipk` file goes to `build/`. Install it as in option A or C.

## Development

The tests need about 115 MB more: Chromium 68 and Node 8.12, the versions in the TV.

```bash
npm run tools
```

| Task | Command |
|---|---|
| Run in the browser, with live reload | `npm run dev` |
| Check everything | `npm run verify` |
| Build the `.ipk` in `build/` | `npm run package` |
| Build the public `.ipk`, without any key, in `build/release/` | `npm run release` |
| Start a test provider with made-up channels and movies | `npm run provider` |
| Rehearse channels and movies with H.264, in an installed Chrome | `npm run build && npm run live:rehearse` |
| Walk through the app in [LG's Simulators](docs/TV_SETUP.md#simulators-e-emulador) | `npm run build && npm run simulators` |
| Look for memory leaks in Chromium 68 | `npm run build && npm run endurance` |
| Measure the app while someone uses the TV | `npm run tv:measure` |

The documents in `docs/` are in Portuguese: [requirements](docs/SPEC.md), [architecture](docs/ARCHITECTURE.md), [design system](docs/DESIGN_SYSTEM.md), [TV setup and test scripts](docs/TV_SETUP.md) and [results](docs/POC_RESULTS.md).

**Common problems**

- `Cannot find module '../rolldown-binding...'`: npm skipped an optional package. Run `npm install` again.
- Warnings from `npm audit`: today they all come from LG's command line (`@webos-tools/cli`), which is not part of the app.

## Security

Never commit credentials, real list addresses or keys. `npm install` turns on a hook that looks for the most common ones before each commit. The known risks are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#segurança).

Found a vulnerability? Please report it privately, in the **Security** tab of the repository. If there is no such option, open an issue asking for a private contact, without the details.

## License

[MIT](LICENSE). The Barlow font has the [OFL-1.1](app/public/barlow-license.txt) license. Independent project, not affiliated with LG, webosbrew, OpenSubtitles.com or SubDL.
