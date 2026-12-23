<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/banner-light.svg" />
    <img src="docs/assets/banner-dark.svg" alt="antigravity-research-kit — Доказательное мультиагентное глубокое исследование для Google Antigravity" width="100%" />
  </picture>
</p>

<p align="center">
  <a href="https://antigravity.google"><img alt="Google Antigravity 1.5.18+" src="https://img.shields.io/badge/Google%20Antigravity-agy%201.5.18%2B-4285F4?style=flat-square&logo=google&logoColor=white" /></a>
  <img alt="Платформы: CLI · App · IDE · Cloud" src="https://img.shields.io/badge/Surfaces-CLI%20%C2%B7%20App%20%C2%B7%20IDE%20%C2%B7%20Cloud-6366F1?style=flat-square" />
  <a href="https://github.com/sipki-tech/antigravity-research-kit/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/sipki-tech/antigravity-research-kit/ci.yml?style=flat-square&label=CI" /></a>
  <img alt="Node.js 20+" src="https://img.shields.io/badge/Node-%3E%3D20-339933?style=flat-square&logo=nodedotjs&logoColor=white" />
  <img alt="0 зависимостей" src="https://img.shields.io/badge/dependencies-0-0EA5E9?style=flat-square" />
  <img alt="0 обязательных API-ключей" src="https://img.shields.io/badge/API%20keys-0%20required-10B981?style=flat-square" />
  <a href="LICENSE"><img alt="Лицензия MIT" src="https://img.shields.io/badge/license-MIT-475569?style=flat-square" /></a>
</p>

<p align="center">
  <strong>Доказательное мультиагентное глубокое исследование для Google Antigravity.</strong><br />
  Заменяет чисто промптовые скиллы на изолированные нативные субагенты, Red-Team верификатора, скоупированный <code>PreToolUse</code>-гард, редакторский синтез, субтрактивные визуализации HTML/SVG + Nano Banana 3 и CLI проверки цитат без единой внешней зависимости.<br />
  <sub><a href="README.md">English</a> · <strong>Русский</strong></sub>
</p>

---

## Зачем нужен `antigravity-research-kit`

Универсальные промпты «сделай глубокое исследование» ломаются в реальных сессиях Google Antigravity по трём конкретным причинам:

1. **В Antigravity нет встроенного `WebFetch`, а `search_web` возвращает Google grounding redirects** (`vertexaisearch.cloud.google.com/grounding-api-redirect/...`) — из-за чего наивные агенты пересказывают короткие сниппеты и вставляют нечитаемые редиректы в итоговый отчёт.
2. **Поиск одним агентом страдает от деградации контекста и предвзятости подтверждения** — десятки сырых результатов забивают основное окно, тихо теряя противоречия, устаревшие даты релизов и оговорки вендорских бенчмарков.
3. **Ссылки не проверяются механически** — генератор выдумывает или искажает URL, оставляет битые 404-ссылки и смешивает проверенные первоисточники с догадками.

`antigravity-research-kit` решает все три проблемы с помощью **чистого Координатора + 4 изолированных нативных субагентов**, **CLI на чистом Node 20+ (`research-cli.mjs`)** и **скоупированного `PreToolUse`-гарда (`research-guard.mjs`)** — без обязательных API-ключей, без вмешательства в основную сессию пользователя, без `always_on`-правил и без MCP-процессов.

```mermaid
flowchart TD
  User["/deep-research · /research-compare · /research-verify · /research-visuals"] --> Coord["Скилл-Координатор\nask_question · update_steps · параллельный invoke_subagent\n(сам не ищет и не пишет прозу)"]
  Coord --> Init["research-cli init\nНеразрушающее Unicode-досье + общий _cache/ + visuals/"]
  Init --> Scouts["Параллельные research-scout (1..6)\nsearch_web + research-cli fetch (HTML/PDF) / source + _cache\nPreToolUse research-guard · бюджет 10-15 вызовов · уровни T1/T2/T3"]
  Coord -. "Внутренние MCP-базы\n(только по запросу)" .-> Internal["Встроенный self (1 ветка)"]
  Coord -. "Опциональный hybrid\n(если настроен gemini-api)" .-> Gemini["gemini-api\nуправляемый Deep Research"]
  Scouts --> Notes["research_notes/<title>/*.md\nTakeaway · Cited Findings · Inferences · Gaps"]
  Notes --> Verifier["research-verifier (deep и /research-verify)\nRed-Team контрдоказательства + audit --check-urls\n-> _verification.md"]
  Notes --> Writer["research-writer (policy: off · офлайн)\nBLUF · нумерованные заголовки · жёсткое правило цитирования"]
  Verifier --> Writer
  Writer --> Visualizer["research-visualizer (auto / on и /research-visuals)\nHTML/SVG 2x + Nano Banana 3 · vision QA через read_file · export-html\nPreToolUse research-guard · -> visuals/<slug>/*.png + report.html"]
  Visualizer --> Audit["research-cli audit --notes --check-urls\n0 grounding redirects · 0 выдуманных URL · 0 битых картинок · 0 битых ссылок"]
  Audit --> Deliver["Выдача reports/<title>.md + reports/<title>.html + выжимка на 3-5 предложений"]
```

---

## Быстрый старт (30 секунд)

### 1. Нативная установка в Google Antigravity

```bash
agy plugin install https://github.com/sipki-tech/antigravity-research-kit
```

Проверка установки:

```bash
agy plugin list
# antigravity-research-kit (enabled, 0.3.0) — 4 skills, 4 agents, 1 hook
```

Опциональные алиасы для шелла (добавить в `~/.zshrc` или `~/.bashrc`):

```bash
# Запуск встроенного CLI без зависимостей из любой папки
alias research-cli='node "$HOME/.gemini/config/plugins/antigravity-research-kit/scripts/research-cli.mjs"'

# Опционально: хранить все research_notes/ и reports/ в едином хранилище вместо cwd
export DEEP_RESEARCH_DIR="$HOME/Research"
```

### 2. Запуск пайплайна исследования в любой сессии Antigravity

```text
/deep-research Проанализируй внедрение WebAssembly Component Model в продакшене (2025-2026)

/research-compare Сравни Valkey, Dragonfly и Redis для высоконагруженного кэша и подготовь ADR

/research-verify reports/my-report.md

/research-visuals reports/my-report.md
```

### 3. Совместимость со средами

| Среда | Поддержка | Примечания |
|---|---|---|
| **Antigravity CLI (`agy 1.5.18+`)** | Нативная | Глобально в `~/.gemini/config/plugins/antigravity-research-kit/` |
| **Antigravity App (2.0)** и **IDE** | Нативная | Автосинхронизация с CLI; отображает `logo.svg`, README и 3 стартовых промпта |
| **Remote Control (`antigravity.google.com`)** | Нативная | Управляет локальной установкой из любого десктопного или мобильного браузера |
| **Cloud Remote Agents (`agy --remote-agent`)** | Workspace | Скопируйте `plugins/antigravity-research-kit/` в `.agents/plugins/antigravity-research-kit/` подключённого GitHub-репозитория — `npm install` не нужен |
| **Корпоративный прокси (`HTTP_PROXY`/`HTTPS_PROXY`)** | Нативная | Поддерживает `HTTP_PROXY`, `HTTPS_PROXY` и `NO_PROXY` (`CONNECT` TLS-туннель с SNI) с сохранением SSRF-проверок |
| **Режим Terminal Sandbox** | Плавный fallback | Если исходящий HTTP из терминала закрыт, скауты автоматически переходят на `search_web` и фиксируют ограничение в `Gaps` |

---

## Скиллы и субагенты

### Скиллы (`skills/`)

| Скилл | Вызов | Что делает |
|---|---|---|
| **`deep-research`** | Авто + `/deep-research` | Чистый Координатор: уточняет только существенные развилки (`ask_question`), ведёт историю досье (`research-cli list/init` + общий `_cache/`), делает MECE-декомпозицию (`1 / 3 / 4 / 5 / 6+`), запускает параллельных `research-scout`, ограничивает добор пробелов максимум **1** раундом, подключает `research-verifier` (`deep`/`hybrid`) + `research-writer` + опционального `research-visualizer` и пропускает финал через `research-cli audit --notes --check-urls`. |
| **`research-compare`** | Авто + `/research-compare` | Пресет технического due diligence и архитектурного сравнения (`comparison-adr`): собирает твёрдые метрики через `research-cli source github/npm/pypi/hn`, ищет продакшен-проблемы и постмортемы, выдаёт взвешенную **Decision Matrix** и готовый **ADR** (+ опциональные графики бенчмарков и схемы архитектуры). |
| **`research-verify`** | Авто + `/research-verify` | Независимый аудит правдивости и ссылок для **любого готового отчёта** (своего, Gemini Deep Research, ChatGPT, RFC): запускает `research-cli audit --check-urls` + Red-Team `research-verifier` и выдаёт Trust & Citation Scorecard без правки исходного файла без подтверждения. |
| **`research-visuals`** | Авто + `/research-visuals` | Автономный скилл субтрактивной визуализации для **любого проверенного отчёта**: строит графики, таймлайны и схемы в HTML/SVG (2x PNG), а иллюстрации, разрезы и карты — через Gemini Nano Banana 3 (с автоматическим fallback на встроенный `generate_image` и чистый HTML/SVG), проверяет каждый PNG через `read_file`, встраивает иллюстрации с `*Sources:*` и собирает автономный `reports/<title>.html` с base64-картинками. |

### Изолированные нативные субагенты (`agents/`)

Все четыре субагента строго соответствуют контрактам `agy 1.5.18+`: `subagent: true`, `mainAgent: false`, `model: inherit` (никогда не понижают модель родительской сессии Neon/Carbon/Claude), `inheritMcp: false` (без раздувания контекста MCP-инструментами) и явный список нативных `tools:`.

| Субагент | `commandExecutionPolicy` | Нативные `tools:` | Роль и дисциплина |
|---|---|---|---|
| **`research-scout`** | `auto` *(под защитой `PreToolUse`)* | `search_web`, `run_command`, `read_file`, `write_file` | Закрывает ОДНУ узкую MECE-ветку (лимит 10–15 вызовов). Разворачивает grounding redirects и читает полные HTML/PDF-страницы через `research-cli fetch/source` с общим `_cache/`. Пишет заметки строго в формате `Takeaway / Cited Findings / Inferences / Gaps` с уровнями `[T1]/[T2]/[T3]` и датами `YYYY-MM-DD`. |
| **`research-verifier`** | `auto` *(под защитой `PreToolUse`)* | `search_web`, `run_command`, `read_file`, `write_file` | Адверсарный Red-Team фактчекер (лимит 6–10 вызовов). Переиспользует или запускает `research-cli audit --check-urls`, ищет контрдоказательства, депрекейшены и огрехи бенчмарков, записывая `_verification.md` с метками `[VERIFIED]`, `[DISPUTED]`, `[STALE]`, `[UNVERIFIED]`, `[DEAD_LINK]`. |
| **`research-writer`** | `off` *(офлайн, 0 шелла)* | `read_file`, `write_file`, `edit_file` | Чисто офлайновый редактор: синтезирует заметки + `_verification.md` (+ опциональные прошлые прогоны, где свежие данные побеждают). Применяет редакторские стандарты (активный заголовок, плотный BLUF, нумерованные заголовки, steelmanning, жёсткий отброс неподтверждённых цифр) по 4 профилям. |
| **`research-visualizer`** | `auto` *(под защитой `PreToolUse`)* | `read_file`, `write_file`, `edit_file`, `run_command`, `generate_image` | Субтрактивный дизайнер визуализаций (бюджет 8–20 вызовов, без выхода в веб). Превращает проверенный отчёт и заметки в 0–4 разнородные иллюстрации через HTML/SVG 2x (`render-html`) и Nano Banana 3 (`nb3` / `generate_image` + `copy-visual`), проверяет каждый PNG глазами через `read_file`, встраивает проверенные графики и экспортирует автономный `reports/<title>.html` (`export-html`). |

---

## Режимы глубины и профили отчётов

| Глубина | Пайплайн | Для чего лучше всего |
|---|---|---|
| **`quick`** | 1–2 `research-scout` → `research-writer` → `audit --check-urls` | Сфокусированные фактические справки с проверенными ссылками |
| **`standard`** *(по умолчанию)* | 3–4 параллельных `research-scout` → (макс. 1 раунд добора) → `research-writer` → `audit --check-urls` | Повседневные исследования, обзоры рынков и литературы |
| **`deep`** | 4–6 параллельных `research-scout` → (макс. 1 раунд добора) → **`research-verifier`** → `research-writer` → `audit --check-urls` | Ответственные архитектурные ставки, due diligence, спорные темы |
| **`hybrid`** *(опционально)* | Локальные скауты первоисточников + управляемый `gemini-api` Deep Research параллельно → `research-verifier` → `research-writer` → `audit --check-urls` | Максимальный охват веба со сверкой против жёстких первичных API |

**Профили (`skills/deep-research/references/profiles.md`):** `narrative` (аналитическое эссе по умолчанию) · `comparison-adr` (таблица метрик + Decision Matrix + ADR) · `market-brief` · `strategic-decision`.

---

## Встроенный CLI без зависимостей (`research-cli.mjs`)

Чистый Node.js `>= 20` (`node:http`, `node:https`, `node:tls`, `node:zlib`, `node:dns/promises`, `node:crypto`, `node:util`, ноль `node_modules`).

| Подкоманда | Что делает |
|---|---|
| `init <title> [--dir <path>] [--json]` | Неразрушающе создаёт Unicode-папку `research_notes/<title>/` (с общим `cacheDir = research_notes/<title>/_cache`) и `reports/`, возвращает `visualsDir` / `visualsRelDir` / `htmlReportPath` и перечисляет прошлые досье |
| `list [--dir <path>] [--json]` | Показывает существующие досье, Markdown-отчёты и экспортированные HTML-отчёты для инкрементальных обновлений |
| `resolve <url...> [--cache-dir <dir>] [--no-cache] [--json]` | Разворачивает Google grounding redirects с троттлингом по хостам (`HEAD` → `Range` → обычный `GET`). `--json` всегда возвращает массив `[{...}]` |
| `fetch <url> [--max-chars 12000] [--cache-dir <dir>] [--no-cache] [--json]` | SSRF-безопасная загрузка HTML, Markdown и текстовых PDF (чистый Node.js) с поддержкой `HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY`, извлечением `<title>`, canonical URL, дат из `<meta>`/JSON-LD/PDF и честной детекцией `js_rendered_spa` / paywall / anti-bot / `pdf_encrypted` |
| `source github <owner/repo \| --search q>` | Метрики репозитория, 5 последних релизов, топ открытых issues (публичный API по умолчанию; опционально явный `GITHUB_TOKEN`/`GH_TOKEN` с анонимным откатом на `401`; никогда не вызывает `gh auth token`; поддерживает `--cache-dir`) |
| `source arxiv <query> [--limit 8] [--sort relevance\|submitted]` | Поиск по arXiv Atom API с `AND`-токенизацией, `https://` abs/PDF-ссылками, авторами, датами и аннотациями (поддерживает `--cache-dir`) |
| `source hn <query> [--limit 10] [--after YYYY-MM-DD]` | Поиск историй Hacker News через Algolia с точными датами, очками и числом комментариев (поддерживает `--cache-dir`) |
| `source npm <pkg>` / `source pypi <pkg>` | Лёгкий `/latest` npm + недельные загрузки (работает на гигантских пакетах вроде `typescript` и scoped `@types/node`) и метаданные PyPI (поддерживает `--cache-dir`) |
| `source rss <feed-url> [--limit 10]` | SSRF-безопасный парсер RSS 2.0 и Atom с распаковкой CDATA, декодированием HTML-сущностей и фильтрацией схем URL (поддерживает `--cache-dir`) |
| `render-html <input.html> --out <output.png> [--width 960] [--height 640] [--scale 2] [--json]` | Валидирует автономный офлайн-HTML/CSS/SVG (блокируя внешние URL, `<iframe>`, сетевые JS-вызовы и `../`-выход) и рендерит 2x Retina PNG через автонайденный headless Chrome/Chromium/Edge/Brave с изолированным временным профилем |
| `nb3 <generate\|transparent\|svg\|restyle\|upscale> --out <path> [--prompt ...] [--input ...] [--mask ...] [--ratio 3:2] [--size 2K] [--thinking high] [--previous-interaction-id ...] [--json]` | Чистый Node-клиент Gemini Nano Banana 3 (`Interactions API 2026-05-20`, поддержка прокси, 3 повтора) с автоматическим fallback на `gemini-api` CLI при отсутствии `GEMINI_API_KEY` (встроенные zero-key fallback-ветки на `generate_image` и HTML/SVG сохранены) |
| `copy-visual <srcImg> --out <destImg> [--json]` | Проверяет бинарные заголовки растра (`PNG`/`JPEG`/`WEBP`/`GIF`) и атомарно копирует сгенерированную картинку в `reports/visuals/<visualSlug>/` |
| `export-html <report.md> [--out <report.html>] [--json]` | Конвертирует `reports/<title>.md` в самодостаточный, XSS-безопасный и готовый к печати `reports/<title>.html` с base64-картинками (объединяя `![alt](src)` и `*Sources:*` в семантические `<figure>/<figcaption>`) |
| `audit <report.md> [--notes <dir>]... [--prior <path>]... [--check-urls] [--allow-zero-citations] [--strict] [--json]` | Детерминированный гейт цитат и визуальных ассетов по inline, reference, autolink, голым URL и Markdown-картинкам: валит на grounding redirects, отчётах без ссылок (`zero_citations`), выдуманных URL вне заметок, отсутствующих/пустых/выходящих за границы локальных иллюстрациях (`missing_visual_asset`), плейсхолдерах, опасных схемах и мёртвых 404/TLS/DNS; формирует сводку `hostSummary` |

<details>
<summary><strong>Пример живого вывода <code>research-cli audit --notes --check-urls --strict</code> (реальный прогон <code>deep</code> + <code>comparison-adr</code>)</strong></summary>

```json
{
  "ok": true,
  "stats": {
    "totalLinks": 140,
    "uniqueExternalUrls": 76,
    "groundingRedirects": 0,
    "malformedLinks": 0,
    "unresolvedMarkers": 0,
    "noteFilesChecked": 4,
    "uncitedInNotes": 0,
    "liveChecked": 76,
    "liveOk": 76,
    "liveBlocked": 0,
    "liveTransient": 0,
    "liveDead": 0,
    "uniqueHosts": 18,
    "errorCount": 0,
    "warningCount": 0
  },
  "errors": [],
  "warnings": [],
  "hostSummary": [
    { "host": "github.com", "total": 24, "ok": 24, "blocked": 0, "transient": 0, "dead": 0 }
  ]
}
```

</details>

<details>
<summary><strong>Структура репозитория</strong></summary>

```text
antigravity-research-kit/
├── README.md                           # Английская документация (в lockstep с README.ru.md)
├── README.ru.md                        # Русское зеркало документации
├── SECURITY.md                         # Модель безопасности и политика раскрытия уязвимостей
├── CHANGELOG.md                        # История релизов (Keep a Changelog)
├── docs/assets/
│   ├── banner-dark.svg
│   └── banner-light.svg
├── plugins/antigravity-research-kit/
│   ├── plugin.json                     # строгий плоский JSON-манифест (agy 1.5.18+)
│   ├── hooks.json                      # скоупированный PreToolUse / PostToolUse гард
│   ├── README.md                       # карточка плагина для Marketplace
│   ├── assets/logo.svg                 # иконка 256×256 с безопасным отступом ~10%
│   ├── agents/
│   │   ├── research-scout.md           # параллельный исследователь (policy: auto, под гардом)
│   │   ├── research-verifier.md        # Red-Team фактчекер (policy: auto, под гардом)
│   │   ├── research-writer.md          # офлайновый редактор (policy: off)
│   │   └── research-visualizer.md      # субтрактивный HTML/SVG + NB3 дизайнер (policy: auto, под гардом)
│   ├── skills/
│   │   ├── deep-research/
│   │   │   ├── SKILL.md                # ранбук Координатора
│   │   │   └── references/profiles.md  # 4 профиля отчётов
│   │   ├── research-compare/SKILL.md   # пресет Tech DD + ADR
│   │   ├── research-verify/SKILL.md    # аудит готового отчёта
│   │   └── research-visuals/
│   │       ├── SKILL.md                # автономный Координатор визуализаций
│   │       └── references/
│   │           ├── visual-craft.md     # субтрактивный гайд и 10-пунктный QA
│   │           └── nano-banana-3.md    # 4-уровневый контракт Nano Banana 3
│   └── scripts/
│       ├── research-cli.mjs            # исполняемый роутер без зависимостей
│       ├── research-guard.mjs          # fail-open точка входа хука PreToolUse / PostToolUse
│       └── lib/
│           ├── guard.mjs               # движок политик команд/записи/чтения для субагентов
│           ├── ssrf.mjs                # IPv4 + 128-bit IPv6 защита, нормализатор URL
│           ├── html.mjs                # метаданные, JSON-LD даты, SPA-детектор, HTML->Markdown
│           ├── pdf.mjs                 # zero-dep FlateDecode/CMap экстрактор текста из PDF
│           ├── fetch.mjs               # запиненный HTTP/HTTPS + прокси-транспорт, лимиты
│           ├── cache.mjs               # атомарный межскаутный кэш досье (_cache/)
│           ├── sources.mjs             # github, arxiv, hn, npm, pypi, rss
│           ├── dossier.mjs             # Unicode init/list досье + visual slugs + DEEP_RESEARCH_DIR
│           ├── visuals.mjs             # HTML/SVG 2x Chrome-рендер, NB3-клиент, copy-visual, export-html
│           └── audit.mjs               # аудитор цитат и визуальных ассетов + hostSummary
└── test/                               # набор тестов node:test без зависимостей (8 файлов)
```

</details>

---

## Гарантии безопасности и минимального следа

- **Ноль вмешательства в основную сессию:** плагин не ставит **`always_on`-правил**, **`mcp_config.json`** и **npm-зависимостей**. Его `hooks.json` (`research-guard.mjs`) мгновенно завершается с `{}` (`< 1 мс`, без дискового I/O) на любом вызове в основной сессии (`conversationId === rootConversationId`) и во всех сторонних субагентах.
- **Детерминированная изоляция субагентов (`guard.mjs`):** `PostToolUse(invoke_subagent)` регистрирует `conversationId` каждого запущенного `research-scout`, `research-verifier` и `research-visualizer` и его область записи; `PreToolUse` ограничивает скаутов и верификаторов строго `node "<PLUGIN_ROOT>/scripts/research-cli.mjs" <fetch|resolve|source|audit|list>` и назначенными `.md`-заметками, ограничивает `research-visualizer` строго `<render-html|nb3|export-html|copy-visual|audit>` и назначенным отчётом/папкой `visuals/`, а также запрещает `read_file` по чувствительным путям (`~/.ssh`, `~/.aws`, `.env*`, `~/.gemini/antigravity-cli` и др.).
- **Безопасность офлайн-рендеринга и HTML-экспорта (`visuals.mjs` + `audit.mjs`):** `render-html` проверяет автономный HTML/CSS/SVG офлайн (блокирует внешние сетевые URL, `<iframe>` и выход через `../`) и запускает headless Chrome/Chromium/Edge/Brave со свежим временным `--user-data-dir`; `copy-visual` проверяет бинарные заголовки растра перед копированием; `export-html` экранирует сырой HTML/скрипты и отказывается встраивать в base64 файлы или симлинки за пределами `reports/`; `audit` валит на отсутствующих, пустых или выходящих за рамки локальных картинках (`missing_visual_asset`).
- **Многослойная защита от SSRF (`ssrf.mjs` + `fetch.mjs`):** блокирует `localhost`, приватные/зарезервированные диапазоны IPv4 и 128-битного IPv6 (включая loopback, RFC1918, облачные метаданные `169.254.169.254`, IPv4-mapped/compatible/translated, NAT64, 6to4, ORCHID, RFC 9637), не-HTTP протоколы и встроенные учётные данные; закрывает DNS-rebinding TOCTOU запиненными сокетами `node:http`/`node:https` с TLS SNI; поддерживает явные `HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY` без ослабления синхронных SSRF-проверок; перепроверяет каждый redirect hop; удаляет `Authorization`, `Cookie` и `Proxy-Authorization` при смене origin; ограничивает таймауты, сырой трафик и распаковку PDF.
- **Честность к anti-bot, SPA и PDF:** никогда не пытается обходить CAPTCHA, Turnstile или paywall — честно возвращает `403`/`429`/interstitial, `js_rendered_spa`, `pdf_encrypted` и `pdf_no_extractable_text`, чтобы скауты сразу переключались на `search_web` / первичные API и прозрачно фиксировали пробелы в `Gaps`.

---

## Разработка и верификация

Собрано, проверено линтером и проаудировано с помощью [`sipki-tech/antigravity-meta-plugin-kit`](https://github.com/sipki-tech/antigravity-meta-plugin-kit):

```bash
# 1. Юнит-, wire-хук, PDF, прокси и CLI e2e-тесты без зависимостей (Node >= 20)
npm test

# 2. Офлайн строгий линт и ship pre-flight для плагина Antigravity (0 предупреждений)
node "$HOME/.gemini/config/plugins/antigravity-meta-plugin-kit/scripts/meta-kit.mjs" lint --strict .
node "$HOME/.gemini/config/plugins/antigravity-meta-plugin-kit/scripts/meta-kit.mjs" ship --strict .

# 3. Официальный валидатор Google Antigravity (findings: [])
agy plugin validate --strict --json plugins/antigravity-research-kit
```

## Лицензия

[MIT](LICENSE) © sipki-tech
