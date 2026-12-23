# Spike: does Chrome run replaced files after a reload?

The first build step of the unpacked updater ([install route](../../docs/design/chrome-install-route.md)). `v1/` and
`v2/` are the same extension; only the version and the `one` / `two` marker differ. The popup shows what is running.

Run it on Windows and on macOS, in branded Google Chrome. About 5 minutes each.

So far: both tests pass on Linux, in headless Chromium 159 with the extension loaded by `--load-extension`. That is
neither a target system nor "Load unpacked", so it settles nothing for the two runs.

## Setup

In this folder, on macOS:

```bash
rm -rf live && cp -R v1 live
```

In this folder, on Windows (PowerShell):

```powershell
Remove-Item -Recurse -Force live -ErrorAction Ignore; Copy-Item -Recurse v1 live
```

Open `chrome://extensions`, turn on Developer mode, choose "Load unpacked" and pick the `live` folder. The popup reads
`manifest 1.0.0`, `popup one`, `background one`.

## Test A: overwrite the files in place

In this folder, on macOS:

```bash
cp v2/* live/
```

On Windows:

```powershell
Copy-Item -Force v2\* live\
```

Press "Reload the extension", open the popup again and write down its three lines. Then run `git status --short` in
this folder: it shows nothing, because `live` is ignored.

## Test B: swap the folder, as the updater would

Run the setup again and press the circular reload arrow on the extension's card, so that `one` is running. Then, on
macOS:

```bash
cp -R v2 next && mv live old && mv next live && rm -rf old
```

On Windows:

```powershell
Copy-Item -Recurse v2 next; Rename-Item live old; Rename-Item next live; Remove-Item -Recurse -Force old
```

Press "Reload the extension", open the popup again and write down its three lines.

## Also write down

- The Chrome version (`chrome://version`).
- Whether the extension stayed enabled, or `chrome://extensions` shows an error or a warning.
- Whether the same popup reads new values after closing and reopening Chrome.

A pass is `manifest 1.0.1`, `popup two`, `background two` with the extension still enabled.
