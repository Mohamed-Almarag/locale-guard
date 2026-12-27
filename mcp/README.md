# locale-guard-cli-mcp

[![CI](https://github.com/Mohamed-Almarag/locale-guard/actions/workflows/ci.yml/badge.svg)](https://github.com/Mohamed-Almarag/locale-guard/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Mohamed-Almarag/locale-guard)](https://github.com/Mohamed-Almarag/locale-guard/releases)
[![npm](https://img.shields.io/npm/v/locale-guard-cli-mcp)](https://www.npmjs.com/package/locale-guard-cli-mcp)
[![node](https://img.shields.io/node/v/locale-guard-cli-mcp)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/Mohamed-Almarag/locale-guard/blob/main/LICENSE)

An MCP server that lets AI agents, such as Claude Code, check your translation
files for missing keys, broken placeholders, plural forms and untranslated text.
It runs the same checks as the
[Locale Guard](https://github.com/Mohamed-Almarag/locale-guard) GitHub Action
and [locale-guard-cli](https://www.npmjs.com/package/locale-guard-cli), so the
agent finds and fixes what the pull request would report.

It works with **vue-i18n** (and Nuxt), **ICU** messages (next-intl, react-intl),
**plain JSON** (i18next, react-i18next) and **Rails** locale files, in JSON or
YAML.

Listed in the official docs of
[i18next](https://www.i18next.com/overview/plugins-and-utils) and
[vue-i18n](https://github.com/intlify/vue-i18n/blob/master/docs/ecosystem/tools.md#locale-guard).

## Contents

- [Add it](#add-it)
- [Ask the agent](#ask-the-agent)
- [Tools](#tools)
- [Settings](#settings)
- [What it compares](#what-it-compares)
- [Links](#links)
- [License](#license)

## Add it

It needs Node.js 22.13 or later. `npx` runs it without installing anything.

### Claude Code

For this project only:

```bash
claude mcp add --transport stdio locale-guard -- npx -y locale-guard-cli-mcp
```

For every project on your machine:

```bash
claude mcp add --scope user --transport stdio locale-guard -- npx -y locale-guard-cli-mcp
```

For everyone who works on the project, it writes `.mcp.json` in the project
folder. Commit it with the code:

```bash
claude mcp add --scope project --transport stdio locale-guard -- npx -y locale-guard-cli-mcp
```

Then `/mcp` in Claude Code lists `locale-guard` with its two tools.

### Other clients

In other MCP clients, add the standard config:

```json
{
  "mcpServers": {
    "locale-guard": {
      "command": "npx",
      "args": ["-y", "locale-guard-cli-mcp"]
    }
  }
}
```

The server checks the folder it runs in. When the client starts it somewhere
else, name the project folder in your request, and the agent sends it as `path`.

## Ask the agent

Ask in your own words, for example:

```text
Are there any translation problems in this project?
```

The agent calls `check_translations`, reads each issue with its file, line and
the base text, and can fix them. After it changes a translation file, it can
check again.

## Tools

Both tools only read: no file is written.

### check_translations

Checks every locale against the base locale.

| Input      | What it does                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------------ |
| `path`     | The project folder. Default: the project folder Claude Code gives, else the folder the server runs in. |
| `all`      | List every issue, not only the new ones.                                                               |
| `base`     | Compare with where the branch started from this branch, such as `main`, as a pull request does.        |
| `settings` | The settings, when the project has no `.localeguard.yml`. See [Settings](#settings).                   |

It returns whether the run fails under `fail-on`, the number of errors and
warnings, notes such as files it skipped, and the issues. Each issue has its
severity, locale, check, file, line, key, message, the base text and, when there
is one, a hint such as ``Did you mean `title`?``. The first 100 issues are
listed, errors first, with the total, so a project with thousands of issues does
not fill the agent's context.

### suggest_ignore_values

Lists the values behind the untranslated warnings, such as brand names, as YAML
to review and add to `ignore-values` in `.localeguard.yml`. It is the same list
as `npx locale-guard-cli --suggest-ignore-values`. Its input is `path` and
`settings`, as above.

## Settings

The server reads `.localeguard.yml`, the
[settings file](https://www.npmjs.com/package/locale-guard-cli#settings-file) of
the GitHub Action and the CLI, so all three check the same files the same way.

Without that file, the agent sends the settings with the call, by the same
names, such as `files`, `format` and `base-locale`. When the project runs the
Action, it copies the settings under `with:` in the workflow. No file is
written, so it also works for agents that are told not to create files. When
both are there, `.localeguard.yml` wins.

To write the file:

```bash
npx locale-guard-cli --init
```

## What it compares

| Request                          | What it checks                                   |
| -------------------------------- | ------------------------------------------------ |
| `check_translations`             | The files on disk, compared with the last commit |
| `check_translations` with `base` | The files on disk, compared with that branch     |
| `check_translations` with `all`  | Every issue, without comparing                   |

The comparison works as in the
[CLI](https://www.npmjs.com/package/locale-guard-cli#what-it-compares): issues
that were already there are counted, not listed, and only new issues fail the
run unless `fail-on-existing` is set. Outside a git repository, every issue is
checked.

## Links

- Source code and the GitHub Action:
  [github.com/Mohamed-Almarag/locale-guard](https://github.com/Mohamed-Almarag/locale-guard)
- The CLI: [locale-guard-cli](https://www.npmjs.com/package/locale-guard-cli)
- Its page on Glama, with the tools and their quality score:
  [glama.ai/mcp/servers/Mohamed-Almarag/locale-guard](https://glama.ai/mcp/servers/Mohamed-Almarag/locale-guard)
- [Changelog](https://github.com/Mohamed-Almarag/locale-guard/blob/main/CHANGELOG.md)
- [Report a bug or a false positive](https://github.com/Mohamed-Almarag/locale-guard/issues)
- [Contributing](https://github.com/Mohamed-Almarag/locale-guard/blob/main/CONTRIBUTING.md)
  and
  [security issues](https://github.com/Mohamed-Almarag/locale-guard/blob/main/SECURITY.md)

## License

[MIT](https://github.com/Mohamed-Almarag/locale-guard/blob/main/LICENSE)

---

<p align="center" dir="rtl">
  ﴿ مَا مَكَّنِّي فِيهِ رَبِّي خَيْرٌ ﴾
</p>

<p align="center">
  <em>"What my Lord has granted me is better."</em><br>
  <sub>Qur'an, Al-Kahf 18:95</sub>
</p>
