# PoB2 test performance

The first experiment loaded the initial, startup, and legacy builds in one
LuaJIT process. After the other builds load, the same process reloads the
startup XML and compares item count, numeric stats, socket groups, and warnings
against its first result. The gem scan puts up to five supported gems in a
Spark link and still checks each socket. Expected missing gems retain separate
groups for warning attribution. Labels are unique across batches so a stale or
misordered result fails the scan.

## Initial experiment with two Vitest workers

The baseline was an archive of `941c005` and the candidate was this checkout,
both using the same `npm ci` installation. Measurements ran sequentially on
an Apple M5 Pro with Node 26.13.1, LuaJIT 2.1.1795877850, and two Vitest workers.
The focused run includes the XML codec and listing integration tests. All runs
used the real pinned bundle.

```sh
export LUAJIT=/opt/homebrew/bin/luajit
/usr/bin/time -p npm test -- --maxWorkers=2 \
  tests/pob2XmlCodecEngine.test.ts tests/listingPobIntegration.test.ts
/usr/bin/time -p npm test -- --maxWorkers=2
```

| Scope | Baseline wall time (s) | Candidate wall time (s) | Baseline median (s) | Candidate median (s) |
| --- | --- | --- | ---: | ---: |
| Focused | 63.99, 27.65, 18.68 | 21.13, 14.23, 15.56 | 27.65 | 15.56 |
| Full suite | 94.60, 41.63, 35.87 | 88.84, 47.23, 39.91 | 41.63 | 47.23 |

The focused median fell 43.7%. In the fastest baseline pair it fell 16.7%
(18.68 s to 15.56 s). Focused median user CPU time fell from 29.51 s to 16.55 s.
The full-suite median rose 13.5%. Its median user CPU time was 76.91 s on the
baseline and 76.59 s on the candidate. Other jobs were active on the machine
and wall time varied substantially across runs. These results establish a
focused improvement. The full-suite runs did not establish an improvement or
reach the 50% target.

All six focused invocations passed six tests each. The six full-suite
invocations each reported 1,064 passed and 50 skipped across 102 files.

## Parallel XML sequences and Titan replay

The second experiment ran the three independent XML sequences concurrently.
Each sequence has its own temporary directory and pinned LuaJIT process.
The Titan transition test now loads the four before/after scenarios in one
VM and replays the first one to check player stats and passive ownership.
The transport checks the method and the full XML of every actual request
before returning its corresponding engine reply. The separate Witchhunter
fixture still starts its own VM.

The baseline was `941c005`. The measured code was `87d6761`, before moving
one import into its test and adding a per-socket check that PoB returned
the expected support name. Both archives
used Node 24.22.3, LuaJIT 2.1.1795877850, the same dependencies and Vitest's
default worker count. We timed the npm process with a monotonic clock.
Each pair ran sequentially, alternating which revision went first. Other
builds were active, so timings include variable contention. During the first
attempt at pair 9, the baseline's existing
PoB2 readiness check exceeded five seconds while another full build ran.
The comparison stopped before running the candidate. We repeated the pair
without changing any timeouts. All 20 runs in the 10 completed pairs
passed 1,064 tests and skipped 50. The candidate finished sooner in every
completed pair. The median reduction was below the 50% target.
The per-file times use Vitest's
`endTime - startTime` and overlap across files.

```sh
LUAJIT=/opt/homebrew/bin/luajit /usr/bin/time -p npm test -- --reporter=json --outputFile=/tmp/pob2-suite.json
```

| Metric | Baseline median | Candidate median | Reduction |
| --- | ---: | ---: | ---: |
| Full suite wall time | 33.74 s | 21.20 s | 37.2% |
| Slowest file · XML codec | 32.53 s | 19.88 s | 38.9% |
| Weapon set planner | 14.03 s | 12.22 s | 12.8% |

| Pair | Baseline wall (s) | Candidate wall (s) | Baseline XML (s) | Candidate XML (s) |
| --- | ---: | ---: | ---: | ---: |
| 1 | 32.80 | 13.53 | 31.26 | 12.78 |
| 2 | 24.96 | 23.72 | 24.12 | 22.53 |
| 3 | 22.22 | 13.54 | 21.53 | 12.85 |
| 4 | 23.79 | 21.26 | 23.13 | 19.88 |
| 5 | 36.42 | 16.35 | 35.71 | 15.00 |
| 6 | 28.02 | 13.33 | 27.18 | 12.60 |
| 7 | 53.73 | 36.67 | 52.75 | 35.43 |
| 8 | 40.91 | 23.97 | 39.08 | 22.16 |
| 9 | 34.68 | 21.14 | 33.80 | 19.89 |
| 10 | 43.69 | 28.79 | 42.71 | 27.00 |
