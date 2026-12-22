# Godot 4.8 web build against Three.js

**Verdict (December 2026): stay on Three.js.** Numbers are from the closed evaluation PR #584.

| Build | `.wasm` raw | Whole download, brotli |
| --- | ---: | ---: |
| Stock 4.8 web template | 30.5 MiB | 6.83 MB |
| Size options only | 15.6 MiB | 3.88 MB |
| Size options and class profile | 14.7 MiB | 3.68 MB |
| Three.js bay at the time (gzip) | n/a | about 0.33 MB |

The smallest Godot download, 3.68 MB, is over the bar of about 3 MB. That PR did not test a real iPhone; CI frame times were software rendering and say nothing about a phone.
