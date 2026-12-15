# Design

## Goal

One engine, many games. Adding a new game should mean writing a new `system.toml`, not changing engine code. Adding a character should mean writing a new character file.

## Three layers

1. **System spec** (`systems/<id>/system.toml`): the rules. Character fields, characteristics, skills and which characteristic each uses, derived values as formulas, the dice-pool rule, trackers, list definitions (weapons, talents, gear…), and the sheet layout. A spec can also carry a `disclaimer`: plain text with the game's trademark and affiliation notice, shown in the sheet footer and in the system picker, where the games are compact rows under "Choose one of 5 game systems" (so they're all in view) and every game's notice is in one "Copyright and trademark notices" disclosure under the list. Each game's owners differ, so the notice belongs to the spec, not the engine. Its `forUseWith` names the game descriptively, and the picker shows "For use with Deadlands: The Weird West" as the game's title: publishers' fan-content policies (R. Talsorian's, for one) allow their game names only that way, never as the title of a fan work.
2. **Character file** (any path, e.g. `local/<name>.json`): one character's data. Character files are user data and aren't stored in the repo, except the test fixture in `tests/fixtures/`. Refers to spec entries by id where the spec defines them (`"skill": "rangedHeavy"`); things the spec doesn't catalog (species, career) are plain text.
3. **Engine**: loads both, evaluates formulas, renders widgets, handles edits and saving.

### Spec format: TOML

Specs are written in TOML so people can read, comment and edit them by hand. The browser never parses TOML: the build converts each spec to JSON, so the engine and app only see plain objects. TOML dates become ISO strings in that conversion, and a folder with both `system.toml` and `system.json` is an error. Plain JSON specs still work.

Conventions that keep specs readable:

- Short records (characteristics, skills, list fields, top-level fields) are inline tables, one per line, aligned like a table.
- Formulas that contain double quotes use single-quoted literal strings: `formula = 'brawn + sumOf("gear", "wornSoak")'`.
- Explanations are `#` comments next to the section they describe.
- Top-level arrays come before the first `[table]`, which TOML requires; `layout` goes last as `[[layout]]` blocks.

### Code layout

| Path | Role |
|---|---|
| `src/engine/formula.js` | Filtrex wrapper: compile cache, error values to `{ value, error }`, identifier scan for dependency order |
| `src/engine/sheet.js` | Game-agnostic logic: blank characters, item formulas, derived values, tracker maximums, dice pools. No DOM; tested in Node |
| `src/engine/pdfform.js` | Reads a PDF's filled-in form fields (name → value): objects, compressed object streams, strings, incremental updates. No rendering, no encryption. Loaded only when a PDF is imported; tested in Node |
| `src/engine/pdfimport.js` | Turns those fields into a character with a spec's `[pdfImport]` rules. Game-agnostic; tested in Node |
| `tools/pdf-fields.mjs` | Lists a PDF's form fields (type, value, checkbox states, page, position) for writing a spec's `[pdfImport]` rules |
| `src/engine/dice.js` | Die faces, fair random rolls, exact outcome odds, chi-square goodness of fit. No DOM; tested in Node |
| `src/engine/rolllog.js` | The device's roll log: face counts per die, each character's recent rolls, per-die stats and verdicts. No DOM; tested in Node |
| `src/roller.js` | Markup for the dice roller dialog: tray, pool, results, history, stats |
| `src/broadcast.js` | Broadcast JSON: checks a webhook URL, builds the versioned roll and status events, and POSTs them one at a time. No DOM; tested in Node with a fake fetch |
| `src/discord.js` | Discord webhook posts: checks a pasted webhook URL, builds the status card and roll messages, and sends them one at a time (rate limits waited out). No DOM; tested in Node with a fake fetch |
| `src/dice3d/solids.js` | 3D dice as plain math: polyhedra, resting orientations, throw paths. No three.js; tested in Node |
| `src/dice3d/scene.js`, `sound.js` | The three.js dice tray and synthesized impact sounds. Bundled with three.js by the build, loaded on the first roll |
| `src/render.js` | One function per layout widget type, plus computed outputs (`data-out`) that refresh while typing |
| `src/app.js`, `src/storage.js` | System picker, saved characters, import/export, edit handling |
| `tools/build.mjs` | Builds `dist/`: copies `src/`, Filtrex (with a notice header) and the QR code module, bundles the 3D dice with three.js (esbuild, keeping its license comment), converts every `systems/<id>/system.toml` to `system.json`, writes `systems/index.json` for the picker, and writes `THIRD-PARTY-NOTICES.txt` (each library's license in full, from its package, and the Google Fonts families the page and themes load), linked from the footer |
| `tools/social-card.mjs` | Renders `src/social/card.jpg`, the 1200×630 link preview: a Fifth Edition wizard (with a portrait made in Image Playground, `design/social/wren-portrait.jpg`) in the Fantasy, Sci-fi (dark) and Frontier themes, cut into three slanted bands over a title bar (app icon, name and tagline). Card-only CSS pins the layout so every element sits in the same place in each theme, and words that cross a cut are redrawn shifted so they carry on in the next theme's font without a doubled or missing letter (`CARD_DEBUG=1` prints element positions per theme). Needs Chrome; run `npm run social-card` after changing the look. The JPEG is committed |
| `tools/spec-file.mjs` | Reads a spec file (TOML, or JSON for older specs) for the build, tools and tests |

Adding a game: add `systems/<id>/system.toml` (its `id` must match the folder). The build picks it up and it appears in the picker. No engine changes. A game's id can change: list the old ones in `formerIds = ["daggerheart"]`, and the app finds the game by any of them, opens or imports a character saved under one as the current id (saving it back that way), and moves the game's dice tallies over. Daggerheart's id is `daggerheart-compatible`, since its name is a mark that always takes "Compatible" beside it.

### Character fields

`fields` declares the character's top-level fields: `text`, `number` or `longtext`. Number fields are available in formulas by id (unset = 0).

Any field, list field or whole list can be marked `"private": true` for things other players shouldn't read over your shoulder (EotE: Motivation, Notes, Obligation type and story). Each private field gets an eye button beside its label, and a list with private parts gets one in its heading. Private sections start hidden: blurred and `inert` (no focus, no editing, hidden from screen readers). The eye reveals one section at a time, and pressing it again hides it. Which sections are revealed is remembered per browser. It guards against glances only; the data is still in the browser and in exports.

The spec doesn't carry catalogs of species, careers, talents or gear: the player types them in, as on a printed sheet. Values that a catalog would have supplied (like a species' wound base) are entered directly, e.g. the wound and strain thresholds are number fields.

A new character is blank: every field empty, characteristics unset, no ranks, no career skills, empty lists.

A character can also carry an optional `color` (`"#rrggbb"`), set in ⋯ → Style…. It is an engine-level field, not part of any spec: `src/color.js` turns it into the highlight tokens using WCAG contrast. The header band (`--lead-fill`) is the picked color exactly, and its text (`--on-lead`) is white or ink, whichever contrasts more. Accent text (`--lead`) is darkened (light mode) or lightened (dark mode) only as far as needed to reach 4.5:1 against the page and panel backgrounds; `--lead2` is a tint of it. Missing or invalid values fall back to the theme's own highlight, and a test checks that the stylesheet's default `--on-lead` follows the same rule.

### The character file

Export writes the character as JSON, and Import (and every browser save) reads it back. The layout, format 2:

```json
{
  "format": 2,
  "system": "deadlands",
  "systemVersion": 1,
  "fields": { "name": "Otto \"Pins\" Kessel", "pace": 6, "notes": "…" },
  "characteristics": { "agility": 6, "smarts": 10 },
  "skills": { "weirdScience": 4, "repair": 3 },
  "careerSkills": [],
  "trackers": { "wounds": 1, "bennies": 3 },
  "conditions": { "shaken": true },
  "lists": { "weapons": [{ "name": "Derringer (.41)", "damage": "2d4", "shots": "2" }] },
  "journal": [{ "id": "…", "text": "Met the sheriff", "t": 1765900000000 }],
  "portrait": "data:image/jpeg;base64,…",
  "color": "#8a2b1d", "theme": "fantasy", "mode": "dark"
}
```

- `format` is the app's layout. It changes only when the app changes how every character is arranged. A file without it is format 1, the old layout with the game's fields loose at the top level, and is upgraded on read.
- `system` names the game; `systemVersion` is the version of that game's spec the character was saved with (below).
- `fields` holds the spec's own fields, so a game can name a field anything, even `color` or `lists`, without clashing with the app's keys. Everything else at the top level belongs to the app.
- `characteristics`, `skills` (ranks above 0), `trackers` (counts from 0) and `conditions` (only the ones that are on) are keyed by the spec's ids. `lists` holds arrays of items keyed by list id, each item an object of the list's field ids.
- `journal` (game notes), `portrait`, `color`, `theme` and `mode` are optional.

Reading a file (`normalizeCharacter`, with `src/engine/character.js`) upgrades its layout, applies the spec's updates it hasn't had, fills in anything missing from a blank character, and makes every part the right shape before anything draws it: numbers stay numbers (or unset), text stays text, list entries that aren't items are dropped, values that aren't plain text, numbers or true/false go, and an invalid portrait, color, theme or mode is left out. Game fields and list fields the spec doesn't know are kept if they're plain values, so nothing typed is lost to a rename. A file that isn't an object at all is refused before anything is saved. A character opened from the browser in an older layout or spec version is saved back upgraded.

**Spec updates.** A spec's `version` is its own content version (separate from `specVersion`, the spec file's layout). When a field, skill, list or list field is renamed, bump `version` and add what changed:

```toml
version = 2

[[updates]]
version = 2
rename = { "fields.toughBonus" = "fields.toughnessBonus", "lists.gear.weight" = "lists.gear.wt" }
```

Names are `fields.x`, `characteristics.x`, `skills.x` (career skills follow), `trackers.x`, `conditions.x`, `lists.x` (a whole list) or `lists.x.y` (a field in every item of list x). A character saved at an older `systemVersion` gets each later update in order, once. A test checks every shipped spec's updates are well-formed.

Change history recorded before format 2 has paths like `["name"]`; it's read as `["fields", "name"]`, so its descriptions and Undo still work.

## Formulas: Filtrex 3

All game logic in a spec is written as [Filtrex](https://github.com/m93a/filtrex) expressions. Filtrex is safe: a spec can't run arbitrary code, so specs can be shared.

Syntax reminders (Filtrex 3):
- Arithmetic `+ - * / ^ mod`, comparisons `== != < <= > >=`, logic `and or not`.
- Conditionals are `if x then y else z` (there is no `?:`).
- Strings are **double-quoted**; single quotes are for symbol names.
- Built-ins include `min`, `max` (variadic), `abs`, `round`, `floor`, `ceil`.
- Dots are **not** property access by default. The engine must compile with `customProp: useDotAccessOperator` for nested values (e.g. `item.stats.soak`). The engine compiles this way.
- Compiled expressions don't throw at runtime; they return error values. The engine should detect and surface these (e.g. show the formula and error in a dev panel), not render them as numbers.

### Formula contexts

| Where | Context available |
|---|---|
| `derived.*.formula` | Every characteristic id and number field (unset = 0); every skill id as its rank (unless the id is already taken); every derived id computed so far; extra function `sumOf(listId, field)` |
| `skillRoll.*` | `characteristic` (the linked characteristic's value), `rank` |
| `characteristicRoll.*` | `value` (the characteristic's value) |
| `characteristicRollModifier` | Everything a derived formula sees, plus `value` and `modifier` (the characteristic's modifier, if the game has one) |
| `lists.*.itemFormulas.*` | The item's own fields (missing optional fields default to 0 / false) |
| tracker `max`, meter `value`/`max` | Same as derived, plus all derived values |

`sumOf(listId, field)` sums a field or item formula across a list, e.g. `sumOf("gear", "effectiveEnc")`.

**Evaluation order:** item formulas first, then derived values in dependency order. Cycles are reported.

A formula that fails shows “—” and is listed in a “Formula problems” panel on the sheet.

### Dice pools

`skillRoll` maps die ids (from `dice`) to formulas. For EotE:
- proficiency = `min(characteristic, rank)`
- ability = `max(characteristic, rank) - min(characteristic, rank)`

Shown next to every skill, and next to any list field of type `skillRef` with `showRoll: true` (weapons).

`characteristicRoll` does the same for rolling a characteristic on its own, with the characteristic's value as `value`, and `characteristicRollModifier` adds a flat modifier. Deadlands rolls an attribute's die plus the Wild Die (`d8 = "if value == 8 then 1 else 0"` … `wild = "1"`), with +1 per step past d12 (`max(0, value - 12)`); 5e rolls a d20 plus the ability's modifier (`modifier`). EotE has neither, since it rolls skills, not characteristics. In games that have it, the roller shows a button per characteristic above the tray, labelled with its `abbr` ("Agi", "Str") and its dice ("d8 d6", "d20 +3"); pressing one loads the pool and modifier, captioned with the characteristic's full name, like tapping a skill. The group is named after the sheet's characteristics section ("Attributes", "Abilities").

A list field with `roll = true` (Deadlands: weapon damage, power effects; 5e: attack damage, spell and feature effects) reads dice written in its text and shows a chip for each, under the field, that opens the roller with them loaded: "2d6+1" loads two d6 with +1 as the modifier, and "2d6 damage, 3d6 with a raise" gives two chips. `findDice` in `engine/dice.js` reads `NdX` terms joined by `+`, with an optional trailing `+ M` or `− M`; a `dX` is the spec's plain numbered die with X sides (preferring the one whose id is `dX`, never one with its own modifier like the unskilled d4−2), so systems without numbered dice (EotE) get no chips. Nothing else is read: "Str+d6" offers just the d6, since what "Str" means is the game's business. Dice the spec doesn't have, words that contain a "d" and pools over 50 dice are ignored. The chips update as the text is typed, still work in locked sections, are blurred with private lists, and don't print. The caption is the item's name and the field ("Colt Peacemaker: Damage").

A die with a `text` value (e.g. `text = "d8"`) is drawn as a labelled chip instead of a colored shape, and is left out of the skills key. That's how die-type systems work without engine code: Deadlands (Savage Worlds) defines one die per step (`unskilled`, `d4` … `d12`) plus `wild`, and its `skillRoll` picks the step from the rank, so Shooting at rank 4 shows "d10 d6".

A die's color comes from the spec, so it can nearly match a panel: EotE's black setback die and dark purple difficulty die in dark mode, its pale force die in light mode. A die icon whose color has less than 1.7:1 contrast with the theme's panel in a mode gets a thin outline in the muted ink color, in that mode only (`dieEdges` in `color.js`). The outline follows the die's shape, clipped hexagons and triangles included. Bright, saturated dice just above the line, like proficiency yellow on cream, stand out by hue and stay as they are.

### Conditions

`conditions = [{ id, label, note }]` lists on/off states such as Shaken or Distracted. They show as toggle buttons under the trackers; each active one lists its `note`, a one-line reminder. The character stores only the ones that are on (`character.conditions`). Deadlands has Shaken, Distracted, Vulnerable, Stunned and Conviction. Trackers can have a `note` too, shown while the tracker is above 0, with `{n}` replaced by the count; Deadlands uses it for the Wound and Fatigue penalties.

### Counters

A list field of type `counter` counts down from a maximum, e.g. shots left in a gun. `max` is a number or the id of another field in the same item; Deadlands weapons use `{ id = "loaded", type = "counter", max = "shots" }`, so the leading number in Shots sets the pips. Unset means full. Tapping the last full pip spends one, tapping another sets the count there, and the refill button (`refillLabel`, default "Reload") fills it up. A counter whose maximum isn't a number (a knife's empty Shots) isn't shown.

### Rolling dice

A die becomes rollable when it says what's on its faces:

- `sides = 6`: a numbered die, 1…6. `modifier = -2` is added to what it rolls (Deadlands' unskilled d4−2).
- `faces = ["", "success", "success advantage", …]`: one string per face, space-separated tokens. Whole numbers (`"+1"`, `"-1"`) add to the face's value; anything else is a symbol id from the spec's `[symbols]` table (`success = { label = "Success" }`). `""` is a blank face.

A roll applies no game rules: it reports each die's face, the sum of the numbers (only when some die in the pool carries numbers) and a tally of the symbols. Symbols don't cancel (EotE success vs failure), dice don't ace (Savage Worlds), and nothing keeps the highest die; the player reads the result as at the table. Dice that only appear in the roller (EotE difficulty, challenge, force) are ordinary `[dice]` entries; the skills key only shows dice used by `skillRoll`.

Randomness comes from `crypto.getRandomValues`. A 32-bit value becomes a face by rejection sampling: values at or above the largest multiple of the face count are drawn again, because `x % n` would favor low faces. `distribution(spec, pool)` gives the exact odds of every outcome by convolving one die at a time.

`tests/dice.test.js` checks fairness three ways:

1. **Exact:** every value of an 8-bit source maps to each face exactly equally often (for 1–100 faces), and pool odds match a brute-force listing of every face combination. These can't fail by chance.
2. **Deterministic:** rolls from a seeded generator and from scripted values check face mapping, totals, modifiers and symbol tallies.
3. **Statistical:** every die in every shipped spec, and a few mixed pools, are rolled with the real crypto source and compared with the exact odds by Pearson's chi-square test. A test fails when a fair generator would fit this badly less than one time in a million, so a false alarm is negligible. A seeded test confirms the same check catches a loaded d6 and plain `x % 6` on a small source.

**Game rules on dice.** A numbered die with `explode = true` rerolls on its top face and adds the new roll, as often as it keeps rolling top (Savage Worlds' Aces; a die's `modifier` counts once, up to 20 aces in a row). A spec's `keepHighestWith = "<die id>"` makes any roll that includes that die read as the highest numbered die (each after its aces) instead of the sum, shown as "Result" with that die marked and the others dimmed (Savage Worlds' Wild Die); rolls without it add up as usual. The 3D table throws aced dice again, once per ace, after a pause on the top face. While it does, each aced die's throws so far show under it as they land ("Ace 6 +", then "Ace 6 + 6 +"; "Critical failure 1 −"), in the room laid out for the full line, so it's clear what's being added; the total stays hidden until the dice stop. Every throw is logged: the fairness tally counts each one, and history stores a die as `[die, face, ace1, ace2…]`, so old logs still read. `roll(…, { rules: false })` gives plain faces, which the fairness tests use: aces and keep-highest are rules, not the random generator. A spec's `[[rollWarnings]]` show a line of text with a result whose dice match: `ones = "all"` (every numbered die's first throw is a 1) and `needs = "<die>"` (the roll includes that die). Deadlands warns of a critical failure on snake eyes. Rules tied to one skill or edge (a Weird Science malfunction on a 1) are left to the player: they only work when a roll comes from the right place, which is easy to get wrong. Warnings stay hidden until the dice stop, then scroll into view. A spec's `reroll = { tracker, needs, label }` puts a reroll button under results that include the `needs` die (Savage Worlds: a Benny, on trait rolls). It takes one from the tracker (greyed out at 0), rolls the same dice again and notes the result it replaced ("keep the better result"). A warning with `noReroll = true` (a Critical Failure) hides the button. `explode = "once"` adds one more roll on the top face and stops there (Cyberpunk RED's critical success); `implode = "once"` rolls once more on the lowest face and takes it away (a critical failure: 1 − 7 = −6). Both are logged like aces (`[die, face, extra]`); the sign comes back from the spec on replay, since only a first throw of 1 can implode. A die's `explodeLabel` and `implodeLabel` name them under the die ("Critical success 10 + 5"); the default is "Ace". A warning with `tops = 2` (and `of = "d6"`) matches when that many dice show their top face (two 6s on damage: a Critical Injury). Two dice can be compared: `higher = "hope", than = "fear"` matches when the first rolled higher, `same = ["hope", "fear"]` when they match (Daggerheart's Duality Dice). A warning's `icon` replaces the ⚠ (`""` for none); one with its own icon is a note, shown in the highlight color instead of red ("✦ With Hope: gain a Hope"). A spec's `spend = { tracker, needs, label }` puts a button in the modifier row while the pool has the `needs` die (Cyberpunk RED: "Spend LUCK +1"): each tap takes one from the tracker and adds 1 to the modifier. A spend counts for one roll: before a roll it's for that roll, with a result on show it's for that one, and the next roll takes it off again.

### Dice roller

The dice button beside ⋯ (in the header band and the compact bar) toggles the roller, a panel under the compact bar like the game notes (see Game notes: the bar stays in view, the button shows pressed, pressing it again closes; pressing the notes button switches straight to the notes and back). On a phone it has the screen to itself, so its dice table is taller. The roller is a tray of the system's rollable dice, the pool you're building (press a die to take it out), and Roll. The result shows each die's face, the total for numbered dice and the symbol tally. Tapping a skill's dice pool on the sheet (or a weapon's, for a `skillRef` with `showRoll`) opens the roller with that pool loaded and the skill's name as a caption; dice can still be added from the tray (EotE difficulty or setback) before rolling. A game with a `skillModifier` (5e: d20 +5) loads it as the modifier. In games with numbered dice, a Modifier stepper (− and +, from −99 to +99) right under the result, next to the total it changes and away from Clear and Roll, sets what's added to the total, shown as "Total 19 (14 + 5)". It can change after the roll too, since bonuses and penalties often come up then: the total on show follows it, and so does that roll's History entry (`setModifier` in `rolllog.js`); the faces never change, and the fairness stats count only faces. Pressed while the dice are still rolling, it applies when they stop. Loading a skill or written dice sets the modifier; Clear resets it to 0. With two or more numbered dice, the result also shows the highest and lowest die (many reads keep one: a trait die and Wild Die, advantage), as information only. Above the pool, an optional label box names the roll: loading a skill, attribute or written dice fills it in ("Shooting", "Agility", "Colt Peacemaker: Damage"), and it can be typed over or filled in by hand ("Initiative", "vs. the bandit"), up to 60 characters. It names the next roll (and stays for the rolls after it, until something else loads or Clear): unlike the modifier, which sits by the total, it's above the dice, so changing it after a roll would look like naming the next one. Rolls already made are named in History, where every roll has its own box under its time, empty ("Add label") until named, so any past roll can be labelled or renamed in place (`setLabel` in `rolllog.js`). Enter closes the keyboard. The label and modifier are logged with the roll; Clear drops them. The dialog keeps its size through a roll: the dice table is there from the start, the result area keeps room for a row of dice, and the result is laid out (hidden) as soon as Roll is pressed, then revealed when the dice stop, so nothing jumps. A symbol's optional `short` (`"S"`, `"Th"`) labels faces where space is tight.

Rolls animate as 3D dice. The result is decided first by `engine/dice.js`; the animation only shows it. `dice3d/solids.js` builds each die as a convex polyhedron (d4, d6, d8, d10, d12, d20; a die's shape comes from its number of faces), works out the orientation that rests the rolled face toward the camera with its label upright (tilted a little at random); a d4, like a real one, is read at its top point instead (`read: "vertex"`): it lies on a face with the rolled point straight up, and each face carries three numbers, one by each corner with its top toward that corner, so the three faces in view all show the result by the point, and it's turned so one of them faces the player. The camera looks down at the table from about 28° off vertical, so those faces read as well as faces turned up; and plans a throw of 2.1–2.8 seconds (each die its own length, spin, slow-down and angle of approach, so dice in one throw don't turn in lockstep; most tumble end over end and some roll with a twist, the spin axis drifting as they go; a die turns as far as it travels, so it stops turning when it stops moving): a fall and two small hops, then tumbling end over end across the table as the spin winds down, and a last small rock as it settles into exactly that orientation. Tests check every face of every shape lands correctly. Dice come to rest scattered, not in rows (`scatter`): a loose cluster sized to the number of dice, somewhere a little different each throw, each die at a random spot at least a die's width from the others; a throw too crowded for that shrinks the dice a little and finally falls back to a grid. Dice with other face counts show only in the result list.

`dice3d/scene.js` draws each die with three.js: one texture per die with every face's outline and label (the number printed on the die, before any modifier, or its symbols' `short` labels) in the die's spec color, ink chosen for contrast. Sounds are modelled, not recorded (no audio files), and fitted to a recording of a real d6 rolled onto a hollow plywood game board. There, a landing is a bright plastic clack (most of its energy at 2–5 kHz, at a few resonances of the die) over a short ~165 Hz thump from the hollow board (the "thock"), falling 20 dB in about 20 ms; the second contact (a corner, then a face) is nearly as loud as the first, and tumbling contacts are lighter (0.2–0.4) and more mid-range. `dice3d/sound.js` describes each kind of impact as a list of parts (`PARTS`: resonances and decaying band-passed noise) whose levels and decay times were fitted to the recording's energy per octave and fade, and renders a small bank of variations with an OfflineAudioContext when the roller opens. A throw plays a hit at each landing and a tick each time a tumbling die tips over an edge (`soundEvents` in `solids.js`), with slight pitch and loudness variation, stereo by where the die lands, through a short room reverb and a compressor. Smaller dice sound a little higher; big pools play each die a little quieter. A speaker button in the roller turns the sound off, remembered per browser, and it's the only control: on iOS the page asks for a "playback" audio session (`navigator.audioSession`, Safari 16.4+), so the ring/silent switch doesn't mute the dice. A playback session doesn't mix with other apps, so a roll may pause music playing elsewhere. With reduced motion the dice appear already at rest, silently.

The build bundles `scene.js` with the parts of three.js it uses into one minified module (about 135 KB gzipped). The app imports it on the first roll, so opening a sheet never loads it.

Every roll is logged on this device, under its own localStorage key so it never slows character saves. The log has two parts:

- **Face counts** per system and die, never trimmed. Stats has a "How is fairness checked?" section that explains, in plain words, where rolls come from, the chi-square test, what χ² and p mean and where each verdict's line is; it stays open while the stats redraw. They're the device check: Stats charts each die's faces against the even line a fair die tends to, with a chi-square verdict once every face is expected at least 5 times. "A little uneven" is p < 0.01 (a fair die does that 1 time in 100); "uneven" is p < 0.001. Reset clears a system's counts. A die whose number of faces changes in the spec starts counting again.
- **History**: each character's last 500 rolls, newest first, stored as die ids and face indexes and rebuilt from the spec when shown. Deleting a character deletes its history but not the device's counts.

While a die has too few rolls to judge, Stats offers to roll what's missing: "Roll N now" for one die, or one button for every die still short. The dice table pops over the roller on a bigger table, labelled with what's rolling ("Rolling 150 d12 · Throw 2 of 7"), and throws them together, the camera pulled back so the whole throw fits; its close button or Escape skips the rest of the show (dice drop onto their faces and the sounds stop), while every roll is still counted, in throws of up to 150 (a big throw plays sounds for a sample of 24 dice). Once a die has enough, it offers "Roll 150 more" instead (one full throw), and the top button becomes "Roll 150 of each die", a throw per die type: more rolls make the test sharper. These rolls count toward the device's face counts only, not any character's history.

Rolls aren't part of character files and aren't exported: they describe this device's dice, not the character.

Pressing Roll first scrolls the dice panel so the dice table, the result spot and the modifier are in view (on a phone they can sit below the Roll button), keeping the top of the table in view if both don't fit, and throws the dice once the scroll ends.

### Die-type traits

For games whose traits are die types rather than numbers:

- `characteristicValues = [{ value, label }, …]` turns each characteristic dial into a picker. Formulas still see the number (Deadlands stores the die size, with 13 and 14 for d12+1 and d12+2).
- `skillRankLabels = ["d4", "d6", …]` names the rank pips (tooltips and screen-reader labels).
- A characteristic's `start` and a skill's `startRank` set what a new character begins with (Savage Worlds: every attribute d4, core skills d4). Imported characters keep their own values.

### d20 modifiers

For games that roll a d20 and add a bonus (the SRD 5.2 spec):

- `characteristicModifier = "floor((value - 10) / 2)"` shows each characteristic's modifier under its dial (+2, −1). The formula sees the score as `value`. Formulas elsewhere see each modifier as `<id>Mod` (`dexterityMod`).
- `skillModifier = "modifier + rank * proficiency"` shows a flat bonus after each skill's dice (d20 +5). It sees the whole sheet (derived values like `proficiency`), plus `characteristic` (the linked score), `modifier` (its modifier) and `rank` (the pips).
- A skill's `maxRank` overrides `skillMaxRank` for that skill. Saving throws use 1 (proficient or not); skills use 2 (proficient, expertise).
- A tracker with `compact = false` stays off the compact bar. Death saves only matter at 0 HP.
- A tracker with `kind = "resource"` is something to spend (Deadlands' Bennies), not harm: its cells fill with the highlight instead of red, and its note is quiet text, not a red warning. The Frontier theme draws it as poker chips: fixed-size tokens, faded once spent. The Neon theme draws it as a battery (Cyberpunk RED's LUCK), Dusk & Dawn as rising suns (Daggerheart's Hope).

## Widgets

The `layout` array lists sections in order. Each `type` maps to a widget:

| Type | Renders |
|---|---|
| `header` | Name (large), labeled fields in a row (species, career, specialization, player), badges (XP, credits) |
| `characteristics` | Dials |
| `trackers` | Current / max bars with +/− buttons. A tracker's maximum is either `maxField` (a number field the player types in, editable on the tracker) or `max` (a formula). `extra` lists small stat boxes |
| `skills` | Grouped rows: rank pips (1–`skillMaxRank`) and dice pool; `careerSkills: true` adds a career checkbox per skill |
| `list` | Renders `lists[id]` as `cards` or `table` per its `display`. `extra` lists small stat boxes above the items (a spell list's save DC) |
| `notes` | The fields listed in `fields`: a large text area for each `longtext`, a full-width single line for a one-line field (Size, Armor) |

A small stat box (a section's `extra`, the header's `badges`) shows a derived value as plain text and a number field as a field you type in: an underline under the value, and a faint 0 when it's empty. So Parry (worked out) and Parry bonus (typed) don't look alike. In a locked section the underline goes, like any read-only field.

Each section takes `span`: `full` or `half` (two halves share a row). `label` overrides the section heading.

A section with `locked = true` holds what's set at character creation and changes only at certain times, like advancement (EotE: characteristics, skills, weapons, talents; Deadlands: attributes, skills, weapons, edges, hindrances, powers, advances; 5e: abilities, saves and skills, weapons and attacks, features). It shows as usual but can't be edited: text and numbers read as plain text (read-only, without underlines, borders, field tints, placeholders or caret, and skipped by Tab, though still selectable), checkboxes become marks rather than controls (a bold check in the accent color when ticked, a faint dot when not; native boxes in forced-colors mode) and pickers show as plain values, both ignoring taps, pips don't respond, and add and remove are hidden. Rolling a skill, the privacy eye, the portrait and counters still work: spending a weapon's shots or a feature's uses, and refilling them, is play rather than editing, so a locked weapon still counts down its ammo. A lock button in the section's heading unlocks just that section, which gets an accent outline while it's open; pressing it again locks it. Which sections are unlocked lasts only until the page reloads or another character opens, so the sheet always starts locked, except that a brand-new character starts with every locked section unlocked, since it's being built. Locks and the outline don't print.

Lists take `itemLabel` for the “Add …” button. List field `role` hints for cards: `title` (bold heading), `badge` (small inline label + value), `stat` (big boxed number), anything else full width. `longtext` wraps.

A list `meter` shows a bar of `value` against `max`, turning to a warning state over max, with `overNote` text (supports `{derivedId}` interpolation) and an always-shown `note`.

## Career skills

Stored on the character as `careerSkills: ["computers", …]`, ticked by the player. Without career data in the spec there's nothing to derive them from. The skills section's `careerLabel` renames the mark for games where it means something else (Cyberpunk 2020: `careerLabel = "chipped"`, a skill from a chip).

## Game notes

A running log of short notes made at the table ("Owes Marcus 20 credits"), per character, one tap from anywhere: a notes button sits beside the dice button in the header band and the compact bar, and it's a toggle. The notes and the dice roller are the two panels under the compact bar, one at a time: pressing the other's button switches straight across. Opening the notes pins the compact bar in view (status, and the notes button, now shown pressed) with the notes filling the screen below it on phones, or a column under it elsewhere with the rest of the sheet dimmed; the page behind doesn't scroll, and the section strip hides. Pressing the notes button again closes them, as do Escape (from anywhere, unless a dialog on top, like the roller, is open) and tapping the dimmed sheet; switching character closes them too. Opening focuses the panel, not the entry box, since it's often just to read and a focused box would bring up a phone's keyboard; closing returns focus to the notes button. The roller and the ⋯ menu still work over the notes. A search box beside the title filters the notes as you type: a note must contain every word, in any order, ignoring case and accents ("flustert" finds "flüstert"); matches are highlighted, a line says "3 of 12 notes", and Escape clears the search before it closes the notes. Type in the box at the top and press Enter (Shift+Enter for a new line) to add a note, stamped with the time. The box grows with the text, from two lines up to 40% of the screen, then scrolls; the edit box does the same. Pinned notes stay at the top; the rest are grouped by day ("Today", "Yesterday", "Sat, Dec 12"), newest first. Each note can be pinned, edited (in place; Enter saves, Escape cancels, emptying it deletes it) or deleted (after a confirmation).

Notes are stored on the character as `journal: [{ id, t, text, pinned }]`, an engine-level field like `color` and `portrait`, so they go with Export and Import. Every change is saved like any other edit, so it appears in the change history ("Game note pinned: …") and can be undone. `src/engine/journal.js` holds the logic (no DOM, tested in Node) and `src/notes.js` the panel markup. The spec's own Notes field stays for long-form writing; the log is for quick jotting during play, so it isn't blurred like private fields: it only opens when tapped.

## Broadcast

⋯ → Broadcast… sends a character's rolls and status to a webhook. Its **Send to** dropdown picks the kind: **Discord** (the default, below) or **Broadcast JSON** (after the Discord part). Either way it only sends.

### Discord

The Discord kind connects a character to a Discord channel through a webhook (in Discord: the channel's settings → Integrations → Webhooks → New Webhook → Copy Webhook URL). It only sends: nothing comes back from Discord, so it's a broadcast to the table, not a sync. Discord answers browser requests from any origin, so this needs no server of our own.

Once a webhook is added, a thin bar is pinned to the very top of the screen (above the app-name strip, and above the compact bar once that slides in), so it's plain whether the character is posting: "Broadcasting to Discord" (or "Broadcasting JSON") with a broadcast symbol and "Pause", light like the header band's text, while sending; "Broadcast paused" with the symbol struck through and "Resume", in the dark chrome, while not. Tapping it switches, without losing the URL; resuming brings the status card up to date. Paused (`paused: true` in the setting) posts nothing, neither rolls nor status. The page, the compact bar and the panels under it move down by the bar's height (`--cast-h`, added to `--mini-h`). Characters without a webhook don't get the bar. The ⋯ menu item reads "Broadcast (on)…" or "Broadcast (paused)…". It doesn't print.

- **Dice rolls** (on by default): each roll posts a new message once the dice stop, under the character's name: the roll's label (or its dice) as the title, the total as the roller words it ("Result **12** (11 + 1)"), each die (an aced die with its throws; with the Wild Die, the kept die in bold and the other struck through), the symbol tally, the spec's warnings with their icons, and for a Benny reroll the result it replaced. Changing the modifier after the roll edits that message to match. The fairness throws in Stats don't post.
- **Status card** (on by default): one message that mirrors the compact bar: the spec's `summary` stats, every tracker the bar shows (current/max), the conditions that are on, and the notes of trackers above 0 and of those conditions, stamped with the time. About 1.5 s after the last save that changes it, the app edits the message in place (posted with `?wait=true` the first time, so it knows the message's id), so ten taps make one edit, and edits that don't change the card (a skill, a note) send nothing. Undo and Redo update it too. A card deleted in Discord is posted afresh. Repost status card deletes the old card and posts a new one at the bottom of the channel, for when chat has buried it; a channel nobody chats in avoids that. Nothing in a spec is needed: every game gets it from its trackers, conditions and `summary`.

The setting (`{ kind, url, rolls, status, card, paused, seq }`) is stored per character beside its change history, never in the character, so Export leaves it out: anyone with the URL can post to that channel. Only `https` URLs on Discord's own hosts with a webhook's path are accepted (tidied to `https://discord.com/api/webhooks/<id>/<token>`, keeping `?thread_id=` to post in a thread), so a Discord broadcast never goes anywhere else. Every message sets `allowed_mentions` to none and escapes Discord's markdown in names and notes, so a character named "@everyone" or "*Pins*" pings nobody and shows as typed. Discord refuses poster names containing "discord" or "clyde"; those post as "Character Dossier". Requests to one webhook go one at a time, in order, and a rate-limited one (429) waits as long as Discord says, up to three times. A failure shows one toast (at most every 30 s): offline, or a webhook that no longer exists ("Check ⋯ → Broadcast…"). An unsent card goes out with the next change, or when the device comes back online.

### Broadcast JSON

The other kind POSTs each event as JSON (`Content-Type: application/json`) to a webhook the player runs: a VTT bridge, a stream overlay, a bot (`src/broadcast.js`). Only `https` URLs are taken, or `http` on this computer (`localhost`, `127.0.0.1`) for testing; the webhook must allow cross-origin requests (CORS), since the page sends from the browser. Rolls are sent once the dice stop, status about 1.5 s after the last change that alters it (an unchanged status isn't resent), and Send status now sends it at once. Every event is one object:

- `schema: "character-dossier.broadcast"`, `version: 1`: what it is, and its format's version.
- `event`: `"roll"` or `"status"`.
- `id`: unique to the event. `seq`: 1, 2, 3… for each event this character sends from this device (kept through a disconnect), so a receiver can order events and spot a missing one; `time`: ISO 8601, the device's clock.
- `app: { name, version }`, `character: { id, name, system, systemName, systemVersion }` (the id is the character's on this device; `systemVersion` is the spec's `version`, so a receiver that reads game-specific ids knows which sheet they came from).
- `roll: { id, revision, label, dice, total, modifier, kept, symbols, notes, rerollOf }`. Each die: `die` (its id), `label`, then `face` and `value` (numbered dice, value after aces) and `aces` (each extra throw's face), or `symbols` by name; with keep-highest, `kept` per die and `kept: "highest"` on the roll. `notes` are the spec's warnings that matched. A roll whose modifier changes afterwards is sent again with the same `roll.id` and the next `revision`: keep the latest, or ignore revisions above 1.
- `status: { stats, trackers, conditions }`: the spec's `summary` stats `{ id, label, value }`, every tracker `{ id, label, value, max }`, and the conditions that are on `{ id, label }`.

## Schemas

The build writes JSON Schemas (draft 2020-12) from the specs to `/schemas/` on the site (`tools/schemas.mjs`), at stable addresses outside the versioned asset folder, so they always describe the app beside them:

- `character-<system>.schema.json`: a character file for that game, as Export writes it and Import reads it (`format` 2, the game's `system` id, `systemVersion`, then `fields`, `characteristics`, `skills`, `careerSkills`, `trackers`, `conditions`, `lists`, `journal` and the Style keys), each id with its label, and skill and tracker ranges where the spec fixes them. Every character schema has the same title, "Character Dossier character file", naming the game only in its description: some games' licenses keep their name out of titles. Export writes the file's `$schema` first, this schema's URL on the site (from `SITE_URL` at build; a build without one leaves it out), so editors like VS Code check and complete the file; Import drops it, and Export always writes the current one.
- `broadcast.schema.json`: a Broadcast JSON event (Broadcast JSON, above), roll or status.
- `index.html`: a reference page, game by game (fields, characteristics, skills, trackers, conditions, lists, dice), linking each schema.

**Compatibility.** The schemas are a contract, so every pull request's check (the Test workflow) builds its base branch too and compares the schemas each publishes (`tools/check-schemas.mjs`, using `tools/schema-compat.mjs`), listing every change in the run's summary. Nothing has to be run or committed by hand. A breaking change, one that would reject or misread a file written for the published schema (an id removed or renamed, a type narrowed, a range tightened, an option dropped, a new required key, extra keys refused), fails the check unless a version went up: the game's `version` for its character schema (stamped as `x-sheet-version`; a renamed id needs an `[[updates]]` entry anyway), the character file `format` (`x-format`), or the broadcast `version`. Additions (a new field, tracker or list, a looser rule) and new games pass. A schema that disappears fails, unless its game was renamed and lists the old id in `formerIds` (stamped as `x-former-ids`).

`tests/schemas.test.js` checks each schema is valid and that a new character for every game, the test characters as Export writes them, and roll and status events for every game fit them (Ajv, a development dependency only). The Pages workflow lists the published schemas in its run summary; pull requests attach the schemas they'd publish as an artifact.

## Look up

A list can declare a look-up in its spec (`[lists.<id>.lookup]`), and each of its rows gets a Look up button (a magnifier beside the remove button; hidden in locked sections and in print). Fifth Edition's spells, weapons and attacks, and equipment look up the SRD 5.2 at [dnd5eapi.co](https://www.dnd5eapi.co/docs) over GraphQL. Nothing is fetched until a player taps Look up and types (at least two letters, 0.3 s after the last keystroke), and only the typed text is sent; a newer search cancels one still running, and a search gives up after 8 s. Matches list names starting with the text first, up to 20, each with a line from `show`. Picking one sets the row's `match` field (the name) and fills every other column only if it's empty, so nothing typed is lost; only the picked values are saved, as if typed. Offline, or with the service down, the dialog says it couldn't reach it and that the row can be typed in. Results are untrusted text: escaped when shown and cut to 4,000 characters a field.

`endpoint`, `query` (with `$name`), `results` (the reply's list under `data`), `match`, `show`, `fill` (list field → template over a result) and `map.<field>` (a filled value translated, level `"0"` → `"Cantrip"`). Templates read nested fields by path (`{damage.damage_type.name}`); a path through a list joins its items with ", " (`{properties.name}`); a template naming an empty field is left out. A fill rule can be a list of parts joined by a blank line (a spell's description, then "At higher levels." when it has one), or `{ parts, join }` (a weapon's range: `5 ft`, `150/600 ft`). The endpoint lives in the spec, never in a character file, so a shared character can't make the app call another site. `src/engine/lookup.js` is the pure part, tested in Node.

## Importing a filled-in PDF

Import… takes a fillable PDF character sheet as well as a character file. The app reads the PDF's form fields (`pdfform.js`) and asks each game's spec whether it knows the sheet: a spec's `[pdfImport]` lists `detect` field names (exact or `/regex/`), all of which must be present. If one game matches, it builds the character with its rules (`pdfimport.js`). If several do (two games built on the same rules can read the same official sheet), the app asks which game the character is for, listing only the games that matched; Cancel imports nothing. A PDF with no form fields (printed, flattened or drawn sheets) can't be imported, and the app says so.

```toml
[pdfImport]
label = "Savage Worlds character sheet"     # named in the "Imported …" message
detect = ["Agility CHECK", '/^Skills \d+ CHECK$/']
leftovers = "notes"                          # filled fields no rule took are listed in this text field
ignore = ["Parry", "Toughness"]              # fields left out of the leftovers on purpose

[[pdfImport.rules]]
field = '/^Skills (\d+) CHECK$/'             # an exact field name, or /regex/ whose captures are $1…$9
to = "skills"                                # where it goes (below)
key = "{Skills $1}"                          # which skill: matched by id or label
map = { "4" = 1, "6" = 2, "8" = 3, "10" = 4, "12" = 5 }
```

A rule picks fields by name, then:

- `match` (a regex, with optional `flags`) must match the value, or the rule skips that field. `source` (a template) matches something else instead, such as another field.
- `value` (a template, default `{}`) builds what's written. In templates, `{}` is the field's value, `{#1}` a `match` capture, `{Other Field $1}` another field's value (that field then counts as used) and `$1` a capture from the field's name.
- `map` translates the result (die sizes to ranks); a value missing from the map skips the field.
- `to` says where it goes: a top-level field id (`name`, `money`); `characteristics`, `skills`, `trackers` or `conditions` with `key` (or `skills.shooting`); or `lists.<list>.<field>` with `row` (a template, usually `$1`) so a sheet's numbered rows become list items, in row order. `append = "\n"` adds to text that's already there instead of replacing it. `to` is a template too: `to = "lists.strikes.$2"` picks the column from the field's name, and `to = "fields"` with a `key` writes the sheet field the key names (with `keys` as a table to rename: `hp.max` → `hpMax`).

More options for sheets that store things by position or in big boxes:

- `keys = [...]` with `index` (a template, default `$1`; a blank capture counts as the first), `start` (the first field's number, default 1) and `per` (fields per key, default 1) pick the key by position. Use it for checkboxes named "Check Box 23…40" or rows of five rank boxes ("RANK 1–5" is the first skill), with the keys in the sheet's order.
- `keys = { "Concentration Level" = "concentration" }`, a table, renames the key (`key = "$1"`) for boxes whose names don't match a label; a name not in the table is skipped. Keys are matched to ids and labels ignoring case, spaces and punctuation, so "LVLWardrobe  Style COOL" finds "Wardrobe & Style" without one.
- `append` on a number adds to it instead of replacing it, so each ticked box counts one (skill ranks, death saves).
- `to = "careerSkills"` marks the keyed skill as a career skill.
- `split` (a regex such as `'\r?\n'`) makes one row per line of a big box (Equipment, Features), in order.
- `also = { level = "3" }` fills other columns of the same list row with templates.

`node tools/pdf-fields.mjs sheet.pdf` lists a PDF's fields with their type, value, checkbox states, page and position, sorted the way the sheet reads. Use it to write the rules for a new sheet; for a sheet whose skill names are only printed, look at the page itself.

Numbers are read from text ("$241.50" → 241.5). Blank fields and unticked checkboxes ("Off") are skipped. Rules run in order, so a later rule can overwrite an earlier one. Imported characters start with no skills, so only what the sheet lists comes in.

Fifth Edition maps Wizards of the Coast's fillable 5e sheet (2014): the header and ability scores, proficiency by the ticked "Check Box 11…40" (saves and skills, in the sheet's order), death saves, three weapons ("1d8+2 piercing" split into damage and type), features and equipment one per line, personality and backstory, spell slots for levels 1–9 and spells by level (the sheet numbers spell lines by position, so each level lists its own). Spellcasting ability, hit dice and coins other than gold go to Notes.

Edge of the Empire maps Edge Studio's fillable Star Wars sheet: characteristics, wounds and strain with thresholds, defenses, skills from each row's five rank boxes and "Career?" mark (skill names are printed, not stored, and the sheet's order matches the spec's), eight weapons, talents with page numbers, gear one per line and Duty/Obligation. Custom skills go to Notes.

Deadlands maps the official fillable Savage Worlds sheet, as filled in by character generators: attributes and skills from the die checkboxes, d12+1/+2 from the Mod fields, the nickname in quotes in the name, hindrances with Major/Minor, the "Edges & Advancements" column split into edges, rank and advances, powers, weapons (Shooting or Fighting from the range, Shots from "2 shots" in the notes), gear, and cash into Money. PDF forms often cut long text short (the generator stops near 100 characters), so the "Imported" message says to check the result.

## Saving

Edits are saved to `localStorage` (several characters, any system), with Export / Import JSON buttons so a character file can be downloaded and shared. Imported files are filled out with any fields the spec defines that the file lacks. Never mutate the spec at runtime.

## Portraits

⋯ → Portrait… sets an image for the open character (any game). The app scales it to 512 px on the longest side and stores it on the character as a JPEG data URL (`character.portrait`, roughly 50–150 KB), so it goes along with Export and Import and needs no server. Only inline PNG/JPEG/WebP/GIF data URLs under about 1.5 MB are shown: a shared character file can't make the sheet load anything from elsewhere. It shows in the header band beside the name (on phones, below the name beside the details) and prints. Remove portrait clears it. Tapping the portrait opens it full size in a dialog with the character's name; Close, Escape or a tap outside dismisses it.

## Actions menu

There is no toolbar, just the app's name in a slim strip above the header band that scrolls away with the page (hidden in print). The character's name appears once, in the header band, with a ⋯ button at the top right; once the header scrolls away the compact bar shows the name with its own ⋯. In games with rollable dice, a dice button sits beside each ⋯ and opens the dice roller. Both ⋯ buttons open the same actions menu (a popover placed under whichever ⋯ opened it, with a class-toggle fallback for browsers without the Popover API). From the top: the app's name with its version, Check for updates and Share app; Portrait, Change history, Print, Style and Discord; Switch character…, New character, Import and Export; and Delete last, on its own. Arrow keys move through it, Escape closes it, and every action closes it.

Switching characters is rare at the table, so it has its own panel: Switch character… (shown with the count, disabled with only one character) opens a scrollable list of saved characters with portrait (or initial), name and game; the open one is ticked (and has the focus when the list opens, so no other row looks selected), and tapping another switches to it. Characters that share a name ("Unnamed" included) each show a short tag from their id after it (`#1ba7`), as long as it takes to tell them apart.

## Loading and the app's own look

Before a game is chosen (the welcome screen and system picker, with no character open) the app uses the Plain theme: black and white, in light and dark. `index.html` starts in Plain, so the first paint matches; opening a character switches to its game's theme.

A first visit, or a slow connection, shows a loading screen: a turning d20 outline and the app's name, in black and white. It's inline in `index.html` (markup and styles) so it paints before anything else arrives. Both stylesheets load without blocking the first paint (`media="print"` until loaded), since a render-blocking stylesheet would keep the whole page, loading screen included, blank until it arrived. The screen covers the page from the first paint as a plain background, its die and title fade in only after 0.4 s (so a fast load never shows them), and "Still loading… check your connection" appears after 8 s. app.js removes it once `styles.css` has loaded and the first screen is drawn, so the page is never seen unstyled (it gives up waiting after 15 s). Once the die has started to show, the screen stays up for at least 0.9 s and then fades out, so a load that finishes just after 0.4 s doesn't flash it. The reload for an update shows it at once, with "Updating to the latest version…" under the name, for the same minimum, instead of a toast afterwards (an inline script reads the flag `applyUpdate` leaves in session storage). With reduced motion the die pulses instead of turning, and the screen goes without fading.

## Updates

Every deploy puts the app in a folder named after its commit (`v-<sha>/`), so a new deploy never mixes old and new files. A Home Screen web app can still keep running an old copy (iOS resumes it from memory), so on open and whenever the app returns to the foreground (at most once a minute) it fetches the page with `cache: "no-store"` and compares the version folder it names with its own. If they differ it reloads; every edit is already in browser storage, so nothing is lost. It reloads only once the page is visible and has drawn a couple of frames (plus a moment to settle). An iOS Home Screen app could still show just the page background after an update until scrolled by hand, so: before an update reload the app saves the scroll position and turns off the browser's own scroll restoration (which runs while the page is still empty), puts the reader back itself once the sheet is drawn, and after loading and on every return to the foreground scrolls a pixel and back, too small to see, since a scroll is what makes iOS paint. If a text field is focused or a dialog is open, it shows an "A new version is ready · Update" bar at the bottom instead. Check for updates in the ⋯ menu always updates at once when a newer version is there (found then, or already waiting behind that bar): the person asked, and isn't mid-edit. After an update a toast says so. Offline, the check fails quietly and the current copy keeps working.

## Compact header

Once the header band scrolls under the compact bar's space, a compact bar slides in at the top: portrait and name beside its buttons, then active conditions and stats under them across the bar's full width (wrapping onto more lines as needed, so the bar grows rather than hiding any; on wide screens the conditions sit beside the name), every tracker as current/max, and the spec's `summary` stats (`summary = ["parry", "toughness"]` in Deadlands, `["soak"]` in EotE; derived values or number fields). It updates as values change; tapping its portrait opens the full-size picture, tapping the stats jumps to the trackers panel, and its ⋯ opens the actions menu. Labels use a tracker's `short` (`short = "Power"`) or the name when it's 10 characters or fewer. Print doesn't show it.

## Section strip

On narrow screens (900 px and below, where the sheet is one column) the compact bar has a second row naming the section you're in: the last jump point whose top has reached just under the bar, or Copyright once the page can't scroll further. It's styled like the content it names (the page's colors and heading font, a line beneath) rather than like the bar. Tapping it drops the jump menu down from it: Top, each section, and Copyright, with the current one highlighted. Tapping a section scrolls there (smoothly, unless reduced motion is set) and closes the menu; tapping outside it, the strip again or Escape closes it too, as does scrolling back to where the compact bar goes away. After a jump the strip names what was picked while it's on screen (sections near the end can't scroll up to the bar), until the person scrolls by hand. When the current section can be locked, its lock appears at the strip's right and works the same as the one in the section's heading; likewise its privacy eye, when the jump point has one (a private list, or one of several private notes fields). A notes section with several fields (Deadlands: Background and Character notes) makes each field its own jump point, named by the field's `short` if it has one (`short = "Notes"`). Jump points land just below the bar: its height is tracked as `--mini-h` and used for their `scroll-margin-top`. The compact bar's stats wrap onto another line if they don't fit, so all of them stay in view. The strip and menu don't print. On wider screens the sheet is two columns, so "the section you're in" isn't one section, and there's no strip.

## Social card

Links to the app unfurl with `src/social/card.jpg` (Open Graph and Twitter card tags in `index.html`). `og:image` needs an absolute URL, so the Pages workflow passes the site's address from `configure-pages` to the build as `SITE_URL`; a local build leaves the links relative. The card sits in the versioned asset folder, so a new deploy gives it a new URL and previews pick up changes.

## Sharing the app

⋯ → Share app… shows a QR code for the app's address (origin and path only, with no query, hash, character or setting), plus Copy link and, where the browser offers it, the system Share sheet. The code is drawn as SVG, black on white with a 4-module quiet zone in every theme, so phones can scan it. It uses [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT), which the build copies to `vendor/qrcode.mjs`. It loads only when the panel opens.

## Change history

Each save compares the character with how it was last saved (`src/history.js`) and logs what changed in plain words: "Shooting: d6 → d8", "Weapons › Colt Army: Shots 6 → 5", "Bennies: 3 → 2". It catches stray taps, like a stat bumped while scrolling. Quick edits to the same value merge into one entry, so typing a name is one entry, and typing a value back to what it was drops the entry. ⋯ → Change history… lists entries newest first. The newest entry has an Undo button. An undone entry stays in the list, struck through, and the latest one has a Redo button, until the panel closes. After that, undone entries are gone, so the list only shows what's really on the sheet. Portrait changes are listed but can't be undone, because the log doesn't keep image data. The history keeps the last 100 entries per character. It lives in the browser beside the character, and it isn't exported or printed.

## Printing

Print… in the ⋯ menu asks whether to include the sheet's private sections, so one character can print as a GM copy or a player copy without changing which sections are revealed on screen. The choice is passed to CSS as `html[data-print=all|public]`; left-out fields keep their place and their label says "(private, not printed)". Printing from the browser's own menu, with no choice made, leaves out whatever is hidden on screen. The dialog also has an optional label ("Draft 1", "GM copy") that prints small at the top right of the first page and is remembered per browser. Systems without private sections get the label and a single Print button.

The print stylesheet (last in `styles.css`) forces light mode on white, keeps the two-column layout and the theme's fonts and colors, hides app controls (⋯ buttons, compact bar, add/remove, eyes, tracker buttons, footer badge) and keeps panels whole except the long skills list. Text boxes don't print as form controls (browsers, Safari especially, give them fixed heights and odd page breaks): on `beforeprint`, app.js puts a plain-text copy after each one that prints in its place and breaks across pages normally, and removes the copies on `afterprint`. Left-out private text takes no space. Panels are laid out as inline blocks on paper, not grid items: WebKit (Safari) splits grid items and table rows across pages but never splits an inline block, so each half-width panel and the skills panel move to the next page whole, while full-width notes can still continue between lines. `tools/print-webkit.swift` prints a sheet through WebKit to PDF, to check Safari's page breaks without Safari. A typical Deadlands sheet fits on two Letter pages. On paper the header is light: no band of color, the name and fields on white over a rule in the theme color, and the header boxes as one row of equal outlined boxes under them; the name prints at a fixed 30 px without the room kept for the header's buttons, so long names don't break mid-word. Tracker cells print plain, outlined and filled where marked: themes cut their shapes with masks and gradients, which Safari's print turns into solid black blocks. A card's one-line stat boxes print their full text, wrapping (inputs can't, and cut it off). Every checkbox prints the same, locked or not: an outline when empty, a check in the theme color when ticked (Safari's print draws native boxes, and the locked dot's gradient, as black squares). A skills panel too tall for a page (Cyberpunk 2020's 96 skills) flows on from the panel above instead of starting a new page; shorter ones stay whole.

Half-width panels print in pairs, so a long list beside a short one used to leave half of each page blank (Otto's Weapons beside Edges, Gear beside Hindrances: 6 pages). On paper a long list (4+ cards, or 8+ table rows counting description rows) prints full width instead, with cards two across, and the short panels pair up among themselves. Table rows are tighter than on screen, whose padding is for tapping. A notes field whose text is over 600 characters prints full width (app.js marks it `data-print-wide` on `beforeprint`), so a short note beside a long one doesn't leave a column of blank paper; short and empty fields stay side by side, which is what keeps sheets with many small fields (Three-Action Fantasy) compact. Checked with `tools/print-webkit.swift` on every game: no sheet got longer, and a full Deadlands character went from 6 pages to 5.

## Look and feel

The default theme matches the hand-built reference sheet kept in `local/`: sand background, teal header, Chakra Petch for headings and numbers, Inter for text, card-style talents and weapons. Every theme has light and dark modes.

### Zoom on phones

The page doesn't zoom by accident: double-tapping (quick taps on + or a die) doesn't zoom (`touch-action: manipulation`), and every text box is at least 16px, since iOS zooms the page into any smaller one when it's tapped (a test checks the stylesheet). Opened from the Home Screen, the app is meant to feel like a phone app, so it doesn't zoom at all: the viewport gets `maximum-scale=1, user-scalable=no`, and since iOS ignores that for pinches, its `gesturestart`/`gesturechange` events are cancelled. In a browser tab pinch zoom still works. iOS's own Zoom (Settings → Accessibility) works either way.

### Themes

A spec picks the default sheet theme by name: `theme = "frontier"`. Missing or unknown names use `default` (labelled Sci-fi).

A character can override it in ⋯ → Style…, which holds three settings, saved on the character and exported with it:

- **Theme**: the game's default, or any theme by name (`character.theme`).
- **Light or dark**: match the device, or force one (`character.mode`, `"light"` or `"dark"`, set as `html[data-mode]`, which sets `color-scheme`).
- **Highlight color**: `character.color`, with a button to go back to the theme's own.

Only known theme ids and modes are applied, so an imported file can't put anything else on the page. Print always uses light mode on white.

| Theme | Feel | Used by |
|---|---|---|
| `default` (Sci-fi) | sand and teal, Chakra Petch and Inter | Edge of the Empire |
| `frontier` | aged paper, sepia ink, oxblood; Rye headlines, Courier Prime labels and numbers, Old Standard TT text | Deadlands |
| `fantasy` | vellum, iron-gall ink, forest green and gilt; Cinzel Decorative headlines, Cinzel labels and numbers, EB Garamond text; gilt inner rule on panels | Fifth Edition Fantasy (SRD 5.2) |
| `plain` | black and white, high contrast: black header band on white (white band with black text in dark mode), Inter throughout, heavy panel rules, outlined header boxes, blue focus ring | none by default; pick it in ⋯ → Style… |
| `neon` | near-black or cool off-white with one magenta accent (no yellow: kept clear of Cyberpunk RED's own look); Oxanium headlines, Share Tech Mono labels and numbers, IBM Plex Sans text; a magenta rule atop each panel, tracker cells with a clipped corner, skill levels as the chips on a RAM stick (two banks of five, contacts and a key notch along the bottom), thin counter ticks | Cyberpunk RED |
| `monitor` | an old CRT: green phosphor on near-black, a beige case in light mode; VT323 headings, IBM Plex Mono throughout; faint scanlines (drawn into the page, panel, band and dialog backgrounds, not an overlay, so Safari tints the status bar from the compact bar), a soft glow on headings and numbers in the dark, rounded panels; block-cursor skill levels | Cyberpunk 2020 |
| `castle` | grey stone and a heraldic blue banner; Pirata One headings, Alegreya SC labels and numbers, Alegreya text; a row of battlements atop each panel, stone-block tracker cells, heater-shield proficiency marks, arrow-slit counters | Three-Action Fantasy 2e (ORC) |
| `dusk` (Dusk & Dawn) | slate blue with a dawn-rose accent, dawn-pale in light mode, dusk-dark in dark; Fraunces headings, Josefin Sans labels and numbers, Source Serif text; marked tracker cells struck through with a slash, resources (Hope) as rising suns, arched ranks | Daggerheart |

A theme is a set of tokens under `:root[data-theme=<id>]` in `styles.css`: surface colors (`--bg`, `--panel`, `--ink`, `--mute`, `--line`), the highlight (`--lead`, `--lead2`, `--lead-fill` for the header band, `--on-lead` for text on it), `--red`, `--chrome`, and fonts (`--font-display` for headings, `--font-ui` for labels and numbers, `--font-body`). Layout CSS is shared, so every theme gets the same tested layout. Specs can't carry their own CSS: shared specs shouldn't be able to hide parts of the sheet or load outside resources.

Each theme also gives the marks a quiet shape of its own, in the same colors as everywhere else, so filled and empty still differ by fill: tracker cells, skill rank pips and counter pips. Sci-fi (the default) slants its tracker cells with a faint glow on filled ones, adds a little shine to the chevrons and draws counters as thin power cells. Frontier notches tracker cells at the ends like a railroad ticket and draws skill pips as sheriff's stars (counters stay cartridge tabs). Fantasy gives tracker cells pointed ends, skill pips as diamonds and counters as round tokens. Plain outlines everything in ink, solid when filled, with dots for skill pips and slim bars for counters. Tracker cells keep their red fill in every theme: they read as harm.

`src/themes.js` mirrors each theme's surface and highlight colors for the contrast math (a character's own highlight color is checked against the active theme's surfaces) and lists its Google Fonts, which load only when a sheet with that theme opens. `tests/themes.test.js` keeps the two in sync and checks that accent text and header text meet contrast in both modes.

The ⋯ menu, dialogs and system picker keep the app's own look; only the sheet and footer change.

Adding a theme: add a `:root[data-theme=<id>]` block, an entry in `src/themes.js`, and run the tests.

## Milestones

1. ✅ **Reproduce the reference sheet.** Engine + EotE spec renders a sheet matching the hand-built reference in `local/`. Tests for derived values and dice pools use `tests/fixtures/sample-character.json`.
2. **Spec validation.** JSON Schema for system and character files; friendly errors for unknown ids, bad formulas and cycles.
3. **Second system.** Write a spec for a different game (e.g. a d20 game) to find what the format can't express. Fix the format, not with special cases.
4. **XP ledger.** Use `xpCosts` formulas to price purchases and track spending.
5. **Character builder.** Guided creation (free ranks, starting XP), possibly with optional content packs.

## Known EotE details the spec already handles

- Worn armor counts 3 less encumbrance (`itemFormulas.effectiveEnc`).
- Soak = Brawn + worn armor soak.
- Encumbrance threshold = 5 + Brawn; over it, add setback dice to Agility and Brawn checks.
- Wound and strain thresholds are entered by the player (species base + Brawn / Willpower).

## App icon

A gold d20 in front of a character sheet, on charcoal. It is kept to a few bold, flat shapes (a page with a folded corner and a header band; a die shaded by light rather than outlined), since fine detail reads as a drawing, not an icon, and turns to noise when small. The source is an Icon Composer document, `design/icon/dossier.icon`: SVG layers (the sheet, and the die with Liquid Glass) plus `icon.json` for depth, glass and shadow. `design/icon/favicon.icon` is the die alone, larger, for browser tabs, where the sheet would be noise. `swift tools/render-icons.swift` renders both with Icon Composer's `ictool` into `src/icons/`:

| File | Used for |
|---|---|
| `favicon-32.png` | browser tab (die only) |
| `apple-touch-icon.png` | iOS Home Screen, 180 px, flattened onto charcoal (iOS masks it itself and would turn transparent corners black) |
| `icon-192.png`, `icon-512.png` | web manifest |

The PNGs are committed, so only re-rendering needs a Mac. `src/manifest.webmanifest` sits with the other assets in the versioned folder; its short name, "Char Dossier", labels a Home Screen install (`apple-mobile-web-app-title` in `index.html` says the same for iOS); its `start_url` and `scope` point back to the site root, so a Home Screen install keeps its identity across deploys, and `display: standalone` opens it as its own app.

## Deployment

GitHub Pages, built by `.github/workflows/pages.yml` on every push to `main`. The build puts all assets in `dist/v-<short sha>/` so each deploy gets fresh URLs (cache busting for modules and specs, not just the entry script); only `index.html` is at a stable URL. The footer badge shows the commit and links to the repo.

## Open questions

- Optional content packs (species, careers, talents) could later offer suggestions or fill in thresholds, without being required.
- How to represent talent trees (positions, connections, tier costs) for milestone 5.
