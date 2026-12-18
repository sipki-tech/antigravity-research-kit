# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[SemVer](https://semver.org/).

## [0.1.1] — 2026-12-18

Production hardening from 9 real multi-agent research runs (`140–285` citations
per report) and `agy 1.6.0` compatibility.

### Fixed

- **Markdown link parser in `scripts/lib/audit.mjs`:** masked already-parsed
  inline `[label](url)`, image `![alt](src)`, reference `[id]: url`, and
  `<url>` autolink spans before running bare-URL extraction, and added iterative
  trailing emphasis/wrapper stripping (`*_~»"'`) so links wrapped in bold or
  italic (`**([Source](https://...))**`, `*([#259](https://...))*`) no longer
  emit phantom `https://...)**` URLs.
- **Live URL check burst failures (`scripts/lib/fetch.mjs`, `audit.mjs`,
  `research-cli.mjs`):**
  - Replaced unthrottled `runPool` with `runHostThrottledPool` (default
    `concurrency=5`, `perHostConcurrency=2`, `hostDelayMs=150`) to prevent
    `HTTP 503` storms on GitHub-heavy technical reports while interleaving
    distinct hosts.
  - Added bounded retries (`retries=2`, capped `Retry-After` / exponential
    backoff) in `resolveUrl()` for transient HTTP (`429`, `502`, `503`, `504`)
    and network/timeout errors while keeping deterministic `404`/`410`/`ENOTFOUND`/SSRF
    failures unretried and hard-failing as `dead_link`.
  - Classified exhausted transient `502`/`503`/`504` and network timeouts as
    explicit `url_check_transient` warnings (`stats.liveTransient`, failing
    `--strict`) instead of false `dead_link` errors.
  - Exposed `--concurrency`, `--per-host`, `--retries`, and `--host-delay` CLI
    flags on `research-cli audit`.
- **`agy 1.6.0` manifest test (`test/manifest.test.mjs`):** validated expected
  component counts while allowing zero-count keys added by newer `agy` versions
  (such as `themes: 0`), plus asserted `plugin.json` / `package.json` version
  sync.

### Changed

- **Coordinator & subagent prompt hardening:**
  - `skills/deep-research/SKILL.md`: explicitly forbids dropping `--check-urls`
    on re-audit rounds.
  - `agents/research-scout.md` & `agents/research-verifier.md`: reserve 1 call
    inside the 15/10 hard cap for `write_file`.
  - `agents/research-writer.md`: explicitly forbids normalizing GitHub branch
    names (`/blob/master/` vs `/blob/main/`) or guessing release tags.
- **CI (`.github/workflows/ci.yml`):** upgraded offline check to
  `meta-kit.mjs ship --strict --skip-agy .`.

### Backlog

- Optional within-dossier HTTP/DNS cache across parallel `research-scout` runs.
- Russian documentation mirror (`README.ru.md`) in strict EN/RU lockstep.
- Optional `--check-urls` summary grouped by host for very large (`200+` URL)
  audits.

## [0.1.0] — 2026-11-27

Initial public release of `antigravity-research-kit`: Coordinator skills
(`deep-research`, `research-compare`, `research-verify`), 3 isolated native
subagents (`research-scout`, `research-verifier`, `research-writer`), and
zero-dependency Node 20+ CLI (`research-cli.mjs`) with SSRF-safe fetching,
6 zero-key primary-source collectors, non-destructive Unicode dossiers, and
deterministic citation auditing.
