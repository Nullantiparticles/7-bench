// Written by bench/bench.mjs. Do not edit by hand: run `node bench/bench.mjs`.
// The home page shows "No 7Protox" and the 3 newest versions; older rows are kept for reference.
export const PERF = {
  "rows": [
    {
      "version": "3.6.7",
      "note": "Lighter chat in matches",
      "date": "2026-12-27",
      "fps": 2652,
      "low1": 1635,
      "low01": 699,
      "slow2": 0.018,
      "msPerMsg": 0.9,
      "base": {
        "fps": 2660,
        "low1": 1952,
        "low01": 1207,
        "slow2": 0,
        "msPerMsg": 0
      }
    },
    {
      "version": "3.6.8",
      "note": "Clan paints",
      "date": "2026-12-27",
      "fps": 2645,
      "low1": 1482,
      "low01": 624,
      "slow2": 0.029,
      "msPerMsg": 1.09,
      "base": {
        "fps": 2655,
        "low1": 1822,
        "low01": 1076,
        "slow2": 0.001,
        "msPerMsg": 0
      }
    },
    {
      "version": "3.6.9",
      "note": "Class and weapon names",
      "date": "2026-12-27",
      "fps": 2647,
      "low1": 1540,
      "low01": 657,
      "slow2": 0.022,
      "msPerMsg": 0.99,
      "base": {
        "fps": 2655,
        "low1": 1829,
        "low01": 1090,
        "slow2": 0,
        "msPerMsg": 0
      }
    },
    {
      "version": "3.7.1",
      "note": "Small fixes",
      "date": "2026-12-27",
      "fps": 2650,
      "low1": 1646,
      "low01": 692,
      "slow2": 0.015,
      "msPerMsg": 0.95,
      "base": {
        "fps": 2657,
        "low1": 1953,
        "low01": 1136,
        "slow2": 0.002,
        "msPerMsg": 0
      }
    },
    {
      "version": "3.8.0",
      "note": "New cosmetics notice",
      "date": "2026-12-28",
      "fps": 2643,
      "low1": 1438,
      "low01": 641,
      "slow2": 0.026,
      "msPerMsg": 1.09,
      "base": {
        "fps": 2652,
        "low1": 1750,
        "low01": 1071,
        "slow2": 0,
        "msPerMsg": 0
      }
    },
    {
      "version": "3.9.0",
      "note": "The 1-month badge",
      "date": "2027-01-01",
      "fps": 2651,
      "low1": 1697,
      "low01": 708,
      "slow2": 0.013,
      "msPerMsg": 0.81,
      "base": {
        "fps": 2662,
        "low1": 2043,
        "low01": 1138,
        "slow2": 0,
        "msPerMsg": 0
      }
    }
  ],
  "baseline": {
    "fps": 2662,
    "low1": 2043,
    "low01": 1138,
    "slow2": 0,
    "msPerMsg": 0
  },
  "method": "Simulated Protox match in Chromium: uncapped game loop at about 3,000 FPS, mouse locked, FPS/ping/timer/network counters updating, a 1,000 Hz mouse, and a chat message with emotes, mentions and painted names every 0.7 seconds. Each version ran 5 times for 10 seconds, taking turns with runs without 7Protox so both see the same conditions; average FPS is the middle run; the 1% and 0.1% lows and slow frames are taken from all runs together.",
  "updated": "2027-01-01",
  "machine": {
    "cores": 4,
    "cpu": "AMD EPYC 9V45 96-Core Processor",
    "os": "linux"
  }
};
