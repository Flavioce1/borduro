# Borduro for Grok Build

Analyze your own cycling `.fit` files from Grok Build, with the engine of [Borduro](https://github.com/Flavioce1/borduro):
ride figures, best efforts, power curve, critical power and W′. The plugin holds a skill, which tells Grok when and how to
use the tools, and a local server (one file of about 1.7 MiB), which computes the figures with the same code as the app.

## Install

You need Grok Build and [Node.js](https://nodejs.org) 22 or later: the plugin does not bring its own. There is nothing
else to install or download.

```bash
git clone https://github.com/Flavioce1/borduro.git
grok plugin install ./borduro/plugins/grok --trust
```

`--trust` lets the plugin start its server on your computer. To check the plugin first:
`grok plugin validate ./borduro/plugins/grok`. A plugin copied by hand into `~/.grok/plugins/` stays off until you enable
it.

Then ask, with the path of your files:

> Analyze /Users/me/rides/sunday.fit

> What is my critical power, from the rides of the last two months in /Users/me/rides?

## Tools

| Tool | Input | Answer |
| --- | --- | --- |
| `analyze_ride` | `path` | Start, elapsed and timer time, distance, average and normalized power, average heart rate, best 5 s, 1 min, 5 min, 20 min and 60 min |
| `power_curve` | `paths`, `durations` (optional, in seconds) | Best average power for each duration across the rides, and the ride it comes from |
| `estimate_critical_power` | `paths` | Critical power and W′ from the best 5 and 20 minutes, or `not_enough_data` |
| `compare_rides` | `paths` | One row per ride, with the figures of `analyze_ride` |

- A figure the file does not give is left out, never estimated. Distance and heart rate are only read in records with
  power.
- Critical power uses the app's default safety margin: both efforts are lowered by 5 % first. The plugin does not read
  the app's settings.
- Each path must be a regular `.fit` file of 32 MiB at most, not a symbolic link; 200 files at most per call. A file that
  cannot be read is reported and does not stop the others.

What the figures are worth, and the studies behind them: [PHYSIOLOGY.md](../../docs/PHYSIOLOGY.md). They are estimates for
pacing, not medical advice.

## Privacy

The server only reads the files whose paths it is given, on this computer. It uses no network, writes nothing, sends no
telemetry and reads no environment variable. It talks to Grok Build only, through its standard input and output.

The figures and the file paths it returns become part of your conversation with Grok, and are handled like the rest of
it. The content of the files is not returned.

## Check or rebuild the server

`server/borduro-mcp.mjs` is one readable file, not minified. It is built from [`src/`](src) and the app's
[`src/`](../../src), and CI checks that it matches them. To rebuild it, from the root of the repository:

```bash
npm ci
npm run build:grok-plugin
```

## License

[MIT](LICENSE), copyright (c) 2026 Flavien Hue. The licenses of the packages inside the server are in
[LICENSES.txt](server/LICENSES.txt). Borduro is an independent project, not affiliated with or endorsed by xAI.
