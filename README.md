# Character Dossier

A spec-driven character sheet engine for tabletop RPGs. A **system spec** describes a game's rules. A **character file** holds one character's data. The **engine** reads both and renders an interactive sheet.

**Live:** https://tools.tuley.name/character-dossier/ (pick a system, fill in a blank sheet; characters are saved in your browser and can be exported as JSON).

Character files are user data, not part of the project. Keep your own in `local/`, which is gitignored, and load them with **Import**.

## What's here

| Path | What it is |
|---|---|
| `docs/DESIGN.md` | Architecture, spec format, formula rules, widgets, milestones |
| `systems/<id>/system.toml` | System specs, written in TOML. Each one shows up in the system picker. Currently: Edge of the Empire, Deadlands: The Weird West, Fifth Edition Fantasy (SRD 5.2) |
| `src/engine/` | Game-agnostic engine (formulas, derived values, dice pools). No DOM |
| `src/` | Browser app: widgets, system picker, saving, import/export |
| `tests/` | Engine tests; `tests/fixtures/sample-character.json` is a made-up character |
| `tools/` | Build, dev server, formula checker, JSON formatter |
| `local/` | Gitignored. Your own characters and hand-built reference sheets |

## Develop

```sh
npm ci
npm test          # engine tests
npm run dev       # build to dist/ and serve at http://localhost:8080/
```

Check a spec against a character from the command line:

```sh
node tools/check-formulas.mjs systems/eote/system.toml tests/fixtures/sample-character.json
```

Expected for the sample character:

| Value | Expected |
|---|---|
| Soak | 4 |
| Encumbrance | 8 / 7, over by 1 |
| Computers | 1 proficiency, 3 ability |
| Ranged (Heavy) | 2 proficiency, 1 ability |
| Astrogation | 2 proficiency, 2 ability |
| Deception (untrained) | 0 proficiency, 2 ability |

Specs are TOML so they can carry comments and be edited by hand. The build converts each one to the JSON the app loads; a plain `system.json` is still accepted.

## CI

- **Pages:** every push to `main` runs the tests, builds, and deploys `dist/`. Assets go in a folder named after the commit SHA for cache busting; the footer badge shows the SHA and links here.
- **Test:** pull requests run the tests and build.
- **zizmor:** audits the workflows on every push and pull request; findings appear under Security → Code scanning. Run it locally with `zizmor --persona pedantic .github/`.
- **Dependabot:** weekly updates for the pinned action SHAs and npm packages. Patch and minor updates merge on their own (as merge commits) once "Test and build" passes, which a ruleset on `main` requires (`.github/workflows/dependabot-automerge.yml`); major updates wait for a person. A merge the Actions token makes doesn't start other workflows, so an auto-merged update reaches the site with the next deploy.

## License

- **Software** (engine, app, tools, tests): © 2026 James Tuley, under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). Free to use, change and share for any noncommercial purpose; commercial use needs separate permission.
- **System specs** (`systems/`): dedicated to the public domain under [CC0 1.0](systems/LICENSE.md). Write and share specs freely.
- **The games themselves**: rules, names and trademarks belong to their owners. Each spec carries its own disclaimer, shown in the app.
- **Your characters**: belong to you. Nothing here claims them.

### File formats

The character file each game exports, and the events Broadcast JSON sends, are documented as JSON Schemas on the site, generated from the specs on every deploy: [tools.tuley.name/character-dossier/schemas/](https://tools.tuley.name/character-dossier/schemas/).

### Third-party software and fonts

The app includes [three.js](https://threejs.org) (the 3D dice), [Filtrex](https://github.com/m93a/filtrex) (spec formulas) and [QR Code Generator](https://github.com/kazuhikoarase/qrcode-generator) (the Share app QR code), each under the MIT License. Its themes load fonts from [Google Fonts](https://fonts.google.com), all under the [SIL Open Font License 1.1](https://openfontlicense.org): Alegreya, Alegreya SC, Chakra Petch, Cinzel, Cinzel Decorative, Courier Prime, EB Garamond, Fraunces, IBM Plex Mono, IBM Plex Sans, Inter, Josefin Sans, Old Standard TT, Oxanium, Pirata One, Rye, Share Tech Mono, Source Serif 4 and VT323. The dice sounds are made in code, so there are no recordings to credit.

Every build writes `THIRD-PARTY-NOTICES.txt` beside the app, with each library's license in full and the font list; the footer links to it.

## Working on this with Claude Code

Develop against your own character in `local/` (import it in the dev server), and compare against the hand-built reference sheet in `local/`. Keep the engine free of game-specific code: anything game-specific must come from the spec. Tests use `tests/fixtures/sample-character.json`. Keep actions pinned to commit SHAs and `zizmor --persona pedantic .github/` clean. Never commit anything from `local/`.
