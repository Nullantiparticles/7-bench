# 7Protox benchmark (7-bench)

Measures how 7Protox affects frame rate in a simulated Protox match, on GitHub's 4-core Linux machines. The results show in the Performance table on the 7Protox home page.

The test match runs in Chromium: an uncapped game loop at about 3,000 FPS, the mouse locked, the HUD counters updating, a 1,000 Hz mouse, and a chat message with emotes, mentions, painted names and a clan tag every 0.7 seconds. Each version takes turns with runs without 7Protox, so both see the same conditions.

## How it runs

- **New version:** replace `src/7protox.user.js` (and `src/changelog.js`) and push. The **Benchmark** workflow runs, then commits the new row to `results/perf.json`.
- **Re-test older versions:** Actions → Benchmark → Run workflow, and type the versions, for example `3.6.7,3.6.8`. They must be in `bench/versions/`.

A run takes about 3 minutes per version. Results change a little from run to run: a couple of percent in average FPS, and up to about 10 points in the 1% and 0.1% lows.

## Files

- `bench/bench.mjs` — the benchmark
- `bench/pick-versions.mjs` — picks what each run tests: the current script plus any of the 3 newest versions without results
- `bench/versions/` — every tested version of the script
- `src/7protox.user.js` — the script to test
- `src/perf.js`, `results/perf.json` — results (written by the workflow)
