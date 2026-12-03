# Hoardr

A free, local-first file cleaner for macOS. Flip through your files one preview at a time. Swipe left to queue a file for Trash, swipe right to keep it, and review the queue before anything moves.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/hoardr.png">
  <img src="docs/review.gif" alt="A file card arcs into the orange Trash bin on the left, then the next card slides into the purple Keep folder on the right.">
</picture>

## Install and run

You’ll need macOS 13 or newer, Node.js 20 or newer with npm, and the Apple Command Line Tools. If you don’t have the Command Line Tools yet, run `xcode-select --install` and finish the system installer.

Install directly from GitHub with npm.

```sh
npm install --global https://codeload.github.com/vidhupv/hoardr/tar.gz/refs/heads/main
```

Try the sample deck first. It includes images, a video, a PDF, and text. Your decisions stay in the demo.

```sh
hoardr --demo
```

Run `hoardr` to review your own files. Hoardr opens your browser and automatically scans Downloads, Desktop, Documents, Pictures, Movies, and Music. macOS may ask for permission to read those folders. Files appear as the scan progresses.

Keep the terminal running while you review. Press Control-C in the terminal to close the session.

| Command | What it opens |
| --- | --- |
| `hoardr --root "$HOME/Downloads"` | Just your Downloads. Repeat `--root` to add more folders. |
| `hoardr --no-open` | A session link in your terminal so you can choose the browser. |
| `hoardr --help` | All available options. |

## Reviewing files

Choose a category from Collections to switch decks. Each category shows its total size. Choose **Largest first** to review the biggest files in a deck. The **Motion** menu follows your system preference by default. Choose **Full** for the complete animation or **Slow** to see each step of the landing.

- **← or drag left** queues the current file for Trash.
- **→ or drag right** keeps the file and advances the deck.
- **Z** undoes the most recent review decision.
- **Trash queue** lets you remove individual selections and confirm the move to macOS Trash. Queued bytes are an estimate of file sizes. Storage is reclaimed when you empty Trash in Finder.

Cards show the filename, containing directory, size, and filesystem dates. “Modified” is the last recorded edit. When Spotlight has a date added or last opened, the card shows it. Creation dates can predate the file’s arrival on this Mac. Project hints come from a nearby project marker such as a Git directory, package.json, or Cargo.toml. Downloads can overlap with file-type collections.

Images, video frames, PDFs, and supported documents get local previews. Text is shown directly. Native document thumbnails depend on the Quick Look support installed on your Mac, and video playback depends on the browser’s codecs. An unavailable preview leaves the file available for review.

Hoardr skips hidden entries, symbolic links, common app and photo-library bundles, and common dependency and build folders. Running a new session starts a new deck. In the same session, use **Restore last move** in the Trash queue. You can also open Trash in Finder and choose **Put Back** where available.

## Run from a checkout

```sh
npm run build:native
npm start -- --demo
```

Use `npm start` for a real scan. Run `npm test` for the scan and changed-file regression check. To remove a global installation, run `npm uninstall --global hoardr-mac`.

## How it works

A dependency-free Node.js CLI handles discovery, the loopback HTTP server, and the browser launch. A small Swift helper uses Image I/O, AVFoundation, PDFKit, Quick Look, and Foundation’s Trash API. The web interface uses native browser APIs. Preview generation takes place on your Mac. No account or network service is required to review files.

The server gives the launching browser a session cookie, accepts file IDs from its scan, and checks file identity and metadata again before moving a file. A stale or changed file requires a fresh scan.

[MIT license](LICENSE)
