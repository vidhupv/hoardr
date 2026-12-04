# Hoardr

**Tinder for cleaning your Mac.** Clear space as fast as possible, with the context you need to decide what stays and what goes.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/hoardr.png">
  <img src="docs/review.gif" alt="File cards drop into the Trash bin or Keep folder.">
</picture>

## Install

Requires macOS 13+, Node.js 20+, and Apple Command Line Tools (`xcode-select --install`).

```sh
npm install --global --foreground-scripts https://codeload.github.com/vidhupv/hoardr/tar.gz/refs/heads/main
hoardr
```

Hoardr opens in your browser and automatically scans Downloads, Desktop, Documents, Pictures, Movies, and Music. Click **Scan** to refresh. Run `hoardr --demo` to try sample files or `hoardr --root "$HOME/Downloads"` to review one folder. Keep Terminal running until you're done. Update with `hoardr update`.

## Review

- **←** queues a file for Trash, **→** keeps it, and **Z** undoes the last decision.
- Pick a location under **Folders** to review its loose files or a visible subfolder. Hoardr skips recognized code repositories, app bundles, and Library folders.
- Start with **Large files** to find files of 50 MiB and up. The Images collection includes screenshots.
- Open **Trash queue** to confirm the move to macOS Trash. Use **Restore last move** to recover a file during the session. Empty Trash in Finder to reclaim space.
- **Motion** defaults to **Full** for the complete landing. Choose **System** to follow macOS Reduce Motion or **Slow** to watch each step.

Files and previews stay on your Mac. [MIT license](LICENSE)
