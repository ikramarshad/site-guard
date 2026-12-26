# Site Guard (Chrome extension)

[![Sponsor](https://img.shields.io/badge/Sponsor-%E2%9D%A4-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/ikramarshad)

A Chrome extension (Manifest V3) that watches what websites try to do inside your browser. It **blocks risky things first**, shows a card asking whether to allow them, and remembers your answer for that site.

- **Download:** green **Code** button → **Download ZIP** (the repository root is the extension folder).
- **Try it on:** the harmless fake "malicious" test page https://ikramarshad.github.io/site-guard-test/ ([source](https://github.com/ikramarshad/site-guard-test))
- **Version:** 1.2.0 · built 2026-12-12 (1.2 adds the pop-up tab blocker and the redirect blocker; 1.1.1 stops false alarms for big sites' own script servers, like GitHub's githubassets.com; 1.1 adds MIDI, pointer lock, keyboard lock, NFC, and a separate card for folder access)

![Prompt card](screenshot-prompt.jpg)

## Be honest about what this is

- **A web page cannot "access your system".** Chrome runs every website in a sandbox. A page cannot read your files, install programs or see your other apps unless Chrome has a security bug, and no extension can protect you from that kind of bug. What a bad page *can* do is misuse what Chrome lets pages do: use your CPU for mining, read what you type, send your password somewhere else, read your clipboard, ask for your camera, location or notifications, or push a download. That is what Site Guard watches.
- **It is a heuristic helper, not an antivirus.** It looks for known patterns. A determined attacker can hide from it (for example by running code in a way it does not wrap). It will also sometimes ask about harmless things. Keep Windows Defender (or your antivirus) on, keep Chrome updated, and do not run `.exe` files from websites you do not trust.

## What it blocks and asks about

| Card | What triggers it | How it is held |
|---|---|---|
| ⛏️ **Known crypto-miner blocked** | A request to one of 56 known browser-mining services (Coinhive, CryptoLoot, CoinImp, WebMinePool, JSEcoin, …) | Blocked by Chrome's network rules before it loads. "Allow on this site" reloads the page with it allowed. |
| ⛏️ **Crypto-miner code** | WebAssembly with mining functions (`cryptonight`, `randomx`, …); worker code that contains miner code; a page starting more background workers than half your CPU cores (at least 5); WebSocket messages in the mining-pool (Stratum) format | The module or worker is held, and starts only if you allow it. Pool messages are held until you answer. |
| 🔑 **Script read your password field** | A script **from another website** reads what you typed in a password box | The script gets an empty value until you allow it. The site's own login form is not affected. |
| ⌨️ **Script listening to your typing** | A script from another website listens to keys typed into text or password boxes (keyloggers, some "session recording" tools) | Your keys are not passed to that script until you allow it. Keyboard shortcuts outside text boxes still work. |
| 📤 **Password sent to another website** | Anything you typed in a password or card-number box is about to be sent to a **different** website: by fetch, XHR, beacon, WebSocket, a hidden image URL, or a login form that posts to another site | The request or form is held. "Block" means it is never sent. Logging in to the site you are on is not affected. |
| 📋 **Read / change your clipboard** | `navigator.clipboard` read or write (scam sites swap copied crypto wallet addresses) | Held until you answer. |
| 🎥 🖥️ 📍 🔔 | Camera / microphone, screen recording, location, notifications (and push subscriptions) | Held until you answer. Chrome still shows its own permission prompt after you allow. |
| ⬇️ **Download a file by itself** | A script starts a download without you clicking anything | Held until you answer. Downloads from your own clicks are not touched. |
| 📁 🗂️ | File pickers, and a separate card when a page asks for a **whole folder** (`showDirectoryPicker`) | Held until you answer. You still pick the file or folder in Chrome's own window. |
| 🔌 🎹 📶 | USB / Bluetooth / serial / HID devices, **MIDI** devices (including "sysex" access that can reprogram them), **NFC** tags | Held until you answer. Chrome on Windows has no NFC support, so that card only matters where Chrome offers NFC (Android). |
| 🖱️ **Lock and hide your mouse pointer** | Pointer lock (games use it; scam pages use it so you cannot click away) | Held until you answer. Esc always gives the pointer back. |
| 🪟 **Pop-up tab blocked** | The page opens **another website** in a new tab or window (`window.open`, a hidden link clicked by code, a script-submitted form, "click anywhere" ad traps, pop-ups from ad frames). Same-site pop-ups are only asked about when you did not just click something. | The tab is not opened (or is closed at once). **Allow once** opens it for you. Links you click yourself (left, middle, Ctrl+click, right-click → new tab) are never touched. |
| ↪️ **Redirect to another website blocked** | The page tries to move you to **another website by itself**, without you clicking: `location.href = …`, `location.replace`, a meta refresh tag | You stay on the page. **Allow once** takes you there. A redirect right after you click a button on the site (like "Log in with Google") is allowed. |
| ⌨️ **Capture system keys** | Keyboard lock (catching Esc, Alt+Tab, the Windows key in full screen; used by "your PC is infected" scam pages) | Held until you answer. Hold Esc to leave full screen. |

### The four answers

- **Block**: blocked for this page visit. You will be asked again next time.
- **Always block**: blocked on this site from now on, no more questions.
- **Allow once**: allowed for this page visit.
- **Always allow here**: allowed on this site from now on.

"Always" answers are saved per site (and per script source, for example "scripts from `cdn.example.com` on `shop.com`"). If you ignore a card, the thing stays blocked.

## The popup and settings

![Popup](screenshot-popup.jpg)

- Click the toolbar icon to see what was blocked on the current page, answer open questions (useful if the page hides the card), see and remove your saved choices for this site, or switch protection **off for this site only**.
- The badge shows how many things were blocked on the page; it turns red while a question is waiting.
- **Settings** (right-click the icon → Options): turn protection on or off everywhere, choose per behaviour whether to *Block and ask me* (default), *Always block*, or *Allow*, and forget saved choices.

![Settings](screenshot-settings.jpg)

## Install (load unpacked)

1. Click **Code → Download ZIP** on this page and unzip it to a folder you will keep (or clone this repository).
2. Open Chrome and go to `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the folder that has `manifest.json` in it.
5. Pin it: puzzle icon in the toolbar, then the pin next to **Site Guard**.
6. Reload any tabs that were already open, so Site Guard can start watching them.

It must stay loaded as an unpacked extension: the "known miner blocked" card uses a Chrome feature that only works for unpacked extensions. (The block itself works either way.)

## Limits

- Site Guard decides "another website" by comparing the script's file address with the site you are on. It knows that about 25 big sites (GitHub, Google/YouTube, Facebook/Instagram/WhatsApp, X, Microsoft, Amazon, Reddit, Wikipedia, ChatGPT and others) use their own differently named script servers. Other sites that load their own scripts from a CDN may get a card once; answer "Always allow here" and it stops.
- In the first few milliseconds of a page load, before your saved choices are loaded, a password read by another site's script is blocked quietly even if you allowed it before. Later reads work.
- Not covered: code running inside web workers or service workers (only how workers are *started* is checked), miners that use plain JavaScript on the main page, `window.open` / `location` downloads, `img.setAttribute('src', …)` leaks, and pages that grab untouched browser functions from a fresh iframe. Allowing camera, screen or USB from a card inside an embedded frame may fail, because Chrome wants the click to come from that frame; reload and allow it again if so.
- Redirects done by the website's server (HTTP 301/302, for example link shorteners) happen before the page loads and are not stopped. A page that redirects within a few seconds of your click on it is treated as your choice.
- A pop-up that the page opens in a way Site Guard does not wrap may appear for a split second before the backstop closes it.
- It does not work on `chrome://` pages or the Chrome Web Store (Chrome blocks extensions there).
- Everything stays on your computer. Nothing is sent anywhere.

## Files

| File | Job |
|---|---|
| `manifest.json` | Extension settings and permissions |
| `src/guard.js` | Runs inside each page before the page's own scripts: wraps the risky browser functions and holds or blocks them |
| `src/bridge.js` | Connects the page to the extension, sends your saved choices to the page, draws the cards |
| `src/background.js` | Per-tab log and open questions, saves choices, handles the known-miner block list, closes pop-up tabs you did not click |
| `src/party.js` | Which domains belong to the same owner (shared by the page guard and the background) |
| `rules/miners.json` | Known crypto-mining addresses (blocked by Chrome's network rules) |
| `ui/popup.*`, `ui/options.*` | The popup and the settings page |

## Tested

Tested in Chromium with a local fake shop whose "evil" scripts come from a second address. 37 of 37 checks passed:

- Known miner (`coinhive.com` script) blocked; "Allow on this site" adds an allow rule and the script loads after reload; "Forget" removes it.
- A third-party script read an empty password; after a real mouse click on **Always allow here** it got the value, and the choice still applied after a reload. The site's own script always read it.
- A third-party keylogger got no keys while the site's own key listener did; after **Allow once** it got them.
- A password sent to the other site by fetch, by image URL and by a login form posting there was blocked; the server log shows the password never arrived. A normal same-site login post went through untouched.
- Clipboard read and write, location, notifications, MIDI (sysex), pointer lock, keyboard lock and the folder picker were all held and then blocked when answered **Block**; camera worked after **Allow once**. NFC could not be tested because desktop Chrome has no NFC.
- Pop-ups: `window.open` to another site and a code-clicked hidden link were blocked and **Allow once** opened the tab; a pop-up started from a fresh iframe was blocked; a new tab from a script-submitted form was closed by the backstop and a card shown; a real click and a middle-click on a normal link still opened their tabs.
- Redirects: a `location.href` redirect and a meta-refresh redirect to another site were stopped and **Allow once** went there; a redirect right after a real button click went through.
- A WebAssembly miner was blocked; a blob worker with miner code was held and ran after **Allow once**; 12 workers at once and a Stratum mining-pool message were flagged; a download started by a script without a click was held.
- GitHub's and PyPI's login pages loaded and showed no cards while typing a password (most other real sites could not be reached from the test machine, so try it on the sites you use).


## License

MIT

## Support

This extension is free and open source. If it helped you, you can support my work on [GitHub Sponsors](https://github.com/sponsors/ikramarshad) ❤ (one-time from $3 or monthly from $2).
