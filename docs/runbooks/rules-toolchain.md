# Reproducible rules checks

## When

Before publishing a candidate. CI uses this same credentialless wrapper for its mandatory rules lane; the actual `scripts/check.sh --rules` and CI Gate remain unchanged. Other build, test and review requirements still apply.

## Preconditions

- Supported profiles: Apple Silicon macOS and Linux x86_64 with compatible glibc. Trusted bootstrap Python 3.12+ and standard OS Bash, Git, jq and core utilities are required. CI selects the explicit [Ubuntu 26.04 runner label](https://github.com/actions/runner-images/blob/8faf3b715938201a1f0c4dbacac8f4d5a848b875/README.md). Host OS/utility versions and dynamic libraries still vary; this is not an immutable OS image or sandbox.
- Reviewed committed `.github/rules-toolchain.lock.json` specifies exact platform artifacts and SHA-256 digests. Python 3.14.11 from [Astral's relocatable CPython distribution, release 20261215](https://github.com/astral-sh/python-build-standalone/releases/tag/20261215) (not a python.org binary), [PyYAML 6.0.5](https://pypi.org/project/PyYAML/6.0.5/), [Node 22.24.0](https://nodejs.org/dist/v22.24.0/SHASUMS256.txt), [ShellCheck 0.12.0](https://github.com/koalaman/shellcheck/releases/tag/v0.12.0). Use official publisher HTTPS hashes/release asset digests reviewed before enrollment; no claim of independently signature-verified publisher identity. Updates require a fresh provenance/advisory review and actual gates.
- Exact source checkout, reviewed lock, private cache outside the checkout. No secrets, private tokens, npm/pip install, global toolchain changes or production access are required. Use a genuinely isolated trusted workspace for tests; the wrapper is not a hostile-code sandbox.

## Steps

From the checkout, set an absolute cache location outside the repository, on trusted durable storage when available:

```sh
RULES_CACHE="$HOME/.cache/career-os/rules-tools"
BASE="$(git merge-base HEAD origin/main)"
python3 .github/scripts/rules-toolchain.py --cache "$RULES_CACHE" --base "$BASE"
```

If the verified cache is absent, explicitly permit retrieval of the four reviewed public artifacts:

```sh
python3 .github/scripts/rules-toolchain.py --cache "$RULES_CACHE" --base "$BASE" --fetch
```

The cache uses `sha256/<artifact digest>`. Every use rehashes the files; missing or corrupt cache blocks verification before execution, never selecting an incidental PATH tool or silently replacing corrupt data. Recover a corrupt entry only by reviewing and removing that exact private cache file, then running the explicit fetch. CI uses its ephemeral runner cache; resetting a worker also resets its cache unless materialized from durable storage. Use the normal approved network route; denial is a blocker, not an invitation to switch endpoints.

Fresh private scratch extracts the verified relocatable Python, wheel, Node and ShellCheck without running an installer; only the child process receives a private PATH and HOME. The wrapper does not inherit auth/token environment variables into rules execution and reports actual versions, archive/executable hashes, lock/source hashes, head/base, dirty state, and OS utility versions. Ordinary OS/proxy/CA trust and same-UID mutation remain outside this contract.

## Verify

`RULES_TOOLCHAIN_RESULT pass` means the actual existing rule suite passed using the verified tools. Exit 1 means not verified. The original ShellCheck warning was a real pipefail/early-consumer race: the producer exit and exact environment-name membership are now tested without a pipeline. Hermetic negative controls for lock, cache hash, paths, redirects, archive types and wheel startup hooks run in the same mandatory rules suite. They do not substitute for actual tool execution. Do not suppress advisories, relax gates or remove existing check steps to obtain green.

Keep the receipt with the local task evidence, not in Git. Reproduce on the same reviewed base/head when comparing results. CI still decides merge eligibility and protected-file review remains required.

## Rollback

Stop using the optional local wrapper; remove only the private cache/scratch outputs if no longer needed. No default tools or runtime data were changed. CI rollback must go through the existing owner-reviewed PR path.
