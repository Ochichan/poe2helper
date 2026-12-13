# PoB2 test performance

The XML codec tests now load the initial, startup, and legacy builds in one
LuaJIT process. After the other builds load, the same process reloads the
startup XML and compares item count, numeric stats, socket groups, and warnings
against its first result. The gem scan puts up to five supported gems in a
Spark link and still checks each socket. Expected missing gems retain separate
groups for warning attribution. Labels are unique across batches so a stale or
misordered result fails the scan.

## Measurement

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
