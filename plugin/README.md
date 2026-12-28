# Locale Guard

Lets Claude check your project's translation files for missing keys, broken
placeholders, plural forms and untranslated text, with the file and the line of
each issue. It runs the same checks as the
[Locale Guard](https://github.com/Mohamed-Almarag/locale-guard) GitHub Action
and [locale-guard-cli](https://www.npmjs.com/package/locale-guard-cli).

It works with **vue-i18n** (and Nuxt), **ICU** messages (next-intl, react-intl),
**plain JSON** (i18next, react-i18next) and **Rails** locale files, in JSON or
YAML.

## What it runs

The plugin starts the MCP server
[locale-guard-cli-mcp](https://www.npmjs.com/package/locale-guard-cli-mcp) 1.0.1
with `npx`, which downloads it from `registry.npmjs.org` the first time. It
needs Node.js 22.13 or later. The server only reads the translation files and
`.localeguard.yml` in your project: it writes no file and sends nothing over the
network.

## Tools

- `check_translations`: lists the issues added since the last commit, or every
  issue, with the file, the line and the base text.
- `suggest_ignore_values`: lists the values behind the untranslated warnings,
  such as brand names, to review and add to `ignore-values`.

## Ask Claude

> Are there any translation issues in this project?

The settings come from `.localeguard.yml`. Without it, Claude can send them with
the call, or you can run `npx locale-guard-cli --init` in a terminal to write
the file.

## License

[MIT](https://github.com/Mohamed-Almarag/locale-guard/blob/main/LICENSE)

<p align="center" dir="rtl">
  ﴿ مَا مَكَّنِّي فِيهِ رَبِّي خَيْرٌ ﴾
</p>

<p align="center">
  <em>"What my Lord has granted me is better."</em><br>
  <sub>Qur'an, Al-Kahf 18:95</sub>
</p>
