import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { readPdfFields, pdfText } from "../src/engine/pdfform.js";
import { importFromPdf, pdfImportScore } from "../src/engine/pdfimport.js";
import { loadSpecFile } from "../tools/spec-file.mjs";

const spec = (id) => loadSpecFile(fileURLToPath(new URL(`../systems/${id}/system.toml`, import.meta.url)));
const deadlands = spec("deadlands");

/** A tiny fillable PDF: plain objects, one field inside a compressed object stream, and an update. */
function samplePdf() {
  const enc = new TextEncoder();
  const parts = [];
  const add = (s) => parts.push(typeof s === "string" ? enc.encode(s) : s);
  add("%PDF-1.7\n");
  add("1 0 obj\n<< /Type /Catalog /AcroForm << /Fields [2 0 R 3 0 R 4 0 R] >> >>\nendobj\n");
  add("2 0 obj\n<< /FT /Tx /T (Name) /V (Otto \\(Pins\\) Kessel) >>\nendobj\n");
  add("3 0 obj\n<< /FT /Btn /T (Smarts CHECK) /V /10 >>\nendobj\n");
  add("4 0 obj\n<< /T (Gear) /Kids [5 0 R] >>\nendobj\n");
  add("5 0 obj\n<< /FT /Tx /Parent 4 0 R /T (1) /V <FEFF004C0061006E007400650072006E> >>\nendobj\n");
  // Object 6 lives in an object stream.
  const inner = "6 0 << /FT /Tx /T (Pace) /V (6) >>";
  const header = "6 0 ";
  const body = deflateSync(enc.encode(header + inner.slice(4)));
  add(`7 0 obj\n<< /Type /ObjStm /N 1 /First ${header.length} /Filter /FlateDecode /Length ${body.length} >>\nstream\n`);
  add(body);
  add("\nendstream\nendobj\n");
  // An incremental update changes the name.
  add("2 0 obj\n<< /FT /Tx /T (Name) /V (Otto Kessel) >>\nendobj\n");
  add("trailer\n<< /Root 1 0 R >>\n%%EOF\n");
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

test("reads form fields: escapes, UTF-16, checkboxes, parents, object streams, updates", async () => {
  const f = await readPdfFields(samplePdf());
  assert.equal(f.Name, "Otto Kessel"); // the later definition wins
  assert.equal(f["Smarts CHECK"], "10");
  assert.equal(f["Gear.1"], "Lantern");
  assert.equal(f.Pace, "6");
  assert.equal(pdfText({ str: new TextEncoder().encode("a (b)") }), "a (b)");
});

test("rejects files that aren't PDFs, and encrypted ones", async () => {
  await assert.rejects(readPdfFields(new TextEncoder().encode("{}")), /isn't a PDF/);
  await assert.rejects(readPdfFields(new TextEncoder().encode("%PDF-1.4\ntrailer << /Encrypt 9 0 R >>")), /encrypted/);
});

// Fields as the official fillable Savage Worlds sheet names them.
const swSheet = {
  Name: "Otto Kessel", Nickname: "Pins", Info: "Mad scientist", Pace: "6", Parry: "4", Toughness: "5",
  "Agility CHECK": "6", "Smarts CHECK": "12", "Smarts Mod": "+1", "Spirit CHECK": "6", "Strength CHECK": "6", "Vigor CHECK": "6",
  "Skills 1": "Weird Science", "Skills 1 CHECK": "10", "Skills 2": "Common Knowledge", "Skills 2 CHECK": "4",
  "Skills 3": "Language (Spanish)", "Skills 3 CHECK": "6",
  "Hindrances 1": "Curious (Major)", "Hindrances 2": "Loyal",
  "Edges & Advancements 1": "Arcane Background (Mad Scientist)", "Edges & Advancements 2": "Novice with 2 Advances",
  "Edges & Advancements 3": "Raise Spirit one die type", "Edges & Advancements 4": "Raise two skills",
  "Power 1": "Bolt", "PP 1": "1", "Power 2": "Beast Friend", "PP 2": "Special",
  "Weapons 1": "Derringer (.41)", "Weapons Range 1": "3/6/12", "Weapons AP 1": "0", "Weapons Notes 1": "Hidden; 2 shots",
  "Weapons 2": "Knife", "Weapons Range 2": "Melee", "Weapons 3": "Club",
  "Gear 1": "Cash: $241.5", "Gear 2": "Canteen", "Gear 3": "Off", "Gear 4": "",
};

test("the Deadlands spec recognises the Savage Worlds sheet; other games don't", () => {
  assert.ok(pdfImportScore(deadlands, swSheet) > 0);
  assert.equal(pdfImportScore(spec("eote"), swSheet), 0);
  assert.equal(pdfImportScore(spec("srd5e"), swSheet), 0);
});

test("the Deadlands mapping fills the sheet", () => {
  const { character: c, leftover } = importFromPdf(deadlands, swSheet);
  assert.equal(c.fields.name, 'Otto "Pins" Kessel');
  assert.equal(c.fields.concept, "Mad scientist");
  assert.equal(c.fields.rank, "Novice");
  assert.equal(c.fields.arcane, "Mad Scientist");
  assert.equal(c.fields.money, 241.5);
  assert.equal(c.fields.pace, 6);
  assert.deepEqual(c.characteristics, { agility: 6, smarts: 13, spirit: 6, strength: 6, vigor: 6 }); // d12+1
  assert.deepEqual(c.skills, { weirdScience: 4, commonKnowledge: 1, language: 2 }); // "Language (Spanish)"
  assert.deepEqual(c.lists.hindrances.map((h) => [h.name, h.severity]), [["Curious", "Major"], ["Loyal", ""]]);
  assert.deepEqual(c.lists.edges.map((e) => e.name), ["Arcane Background (Mad Scientist)"]);
  assert.deepEqual(c.lists.advances.map((a) => a.kind), ["Raise an attribute", "Raise two skills"]);
  assert.deepEqual(c.lists.powers.map((p) => [p.name, p.pp]), [["Bolt", 1], ["Beast Friend", null]]);
  assert.deepEqual(c.lists.weapons.map((w) => [w.name, w.skill, w.shots, w.ap]), [["Derringer (.41)", "shooting", "2", 0], ["Knife", "fighting", "", null], ["Club", "fighting", "", null]]);
  assert.deepEqual(c.lists.gear.map((g) => g.name), ["Canteen"]);
  // Not matched: a non-number PP. Parry and Toughness are ignored.
  assert.deepEqual(leftover.map((l) => l.field), ["PP 2"]);
  assert.match(c.fields.notes, /From the PDF, not matched:\nPP 2: Special/);
});

// Field names as the official fillable sheets have them (blank fields left out).
test("5e: Wizards' fillable sheet, by position for proficiencies and spells", () => {
  const srd = spec("srd5e");
  const f = {
    CharacterName: "Wren", ClassLevel: "Wizard 5", "Race ": "Halfling", STR: "8", INT: "18", HPMax: "27", HPCurrent: "22", Speed: "25 ft", ProfBonus: "+3",
    "Check Box 20": "Yes", "Check Box 25": "Yes", "Check Box 40": "Yes", "Check Box 11": "Off", "Check Box 12": "Yes", "Check Box 13": "Yes",
    "Wpn Name": "Dagger", "Wpn1 Damage": "1d4+2 piercing", "Wpn Name 2": "Crossbow", "Wpn2 Damage ": "1d8",
    Equipment: "Spellbook\nPouch\n", SlotsTotal19: "", "SlotsTotal 20": "3", "SlotsRemaining 20": "1",
    "Spells 1014": "Fire Bolt", "Spells 1046": "Misty Step", "Spells 1015": "Shield",
  };
  assert.ok(pdfImportScore(srd, f) > 0);
  assert.equal(pdfImportScore(deadlands, f), 0);
  const { character: c, leftover } = importFromPdf(srd, f);
  assert.equal(c.fields.level, 5);
  assert.equal(c.fields.species, "Halfling");
  assert.equal(c.fields.speed, 25);
  assert.deepEqual(c.skills, { intSave: 1, arcana: 1, survival: 1 }); // Check Box 20, 25, 40
  assert.equal(c.trackers.deathPass, 2); // two ticked boxes add up
  assert.deepEqual(c.lists.attacks.map((a) => [a.name, a.damage, a.type]), [["Dagger", "1d4+2", "piercing"], ["Crossbow", "1d8", ""]]);
  assert.deepEqual(c.lists.equipment.map((e) => e.name), ["Spellbook", "Pouch"]); // one row per line
  assert.deepEqual(c.lists.slots.map((s) => [s.level, s.slots, s.left]), [["2nd", 3, 1]]);
  assert.deepEqual(c.lists.spells.map((s) => [s.name, s.level]), [["Fire Bolt", "Cantrip"], ["Shield", "1"], ["Misty Step", "2"]]);
  assert.deepEqual(leftover, []); // ProfBonus is worked out, so ignored; blank fields are never leftovers
});

test("Star Wars: Edge Studio's fillable sheet, skills by row of rank boxes", () => {
  const eote = spec("eote");
  const f = {
    // A real sheet lists every field, blank or not (detect needs WILLPOWER to exist).
    "CHARACTER NAME": "Kira", BRAWN: "2", AGILITY: "3", WILLPOWER: "", "WOUNDS THRESHOLD": "12", "WOUNDS CURRENT": "4",
    RANK: "Yes", "RANK 2": "Yes", "RANK 76": "Yes", "RANK 77": "Yes", "RANK 78": "Yes", // Astrogation 2, Piloting (Space) 3
    "COMBAT SKILLS RANK 16": "Yes", "KNOWLEDGE SKILLS RANK12": "Yes", // Ranged (Light) 1; Lore 1 (row 3; no space in the name)
    "SKILLS CAREER?": "X", "SKILLS CAREER? 16": "X", "COMBAT SKILLS CAREER? 4": "X",
    WEAPON: "Blaster", "WEAPON SKILL": "Ranged (Light)", "WEAPON DAMAGE": "6", "WEAPON 2": "Knife", "WEAPON SKILL 2": "Melee",
    "PERSONAL GEAR:": "Comlink\nDatapad", "CUSTOM SKILLS RANK": "Yes", "SOAK VALUE": "3",
  };
  assert.ok(pdfImportScore(eote, f) > 0);
  const { character: c, leftover } = importFromPdf(eote, f);
  assert.deepEqual(c.skills, { astrogation: 2, pilotingSpace: 3, rangedLight: 1, lore: 1 });
  assert.deepEqual(c.careerSkills, ["astrogation", "pilotingSpace", "rangedLight"]);
  assert.equal(c.fields.woundThreshold, 12);
  assert.equal(c.trackers.wounds, 4);
  assert.deepEqual(c.lists.weapons.map((w) => [w.name, w.skill, w.damage]), [["Blaster", "rangedLight", 6], ["Knife", "melee", null]]);
  assert.deepEqual(c.lists.gear.map((g) => g.name), ["Comlink", "Datapad"]);
  assert.deepEqual(leftover, []); // custom-skill boxes and soak are ignored on purpose
});

test("cyberpunk red: the official sheet's names, odd ones included", () => {
  const cpr = spec("cyberpunkred");
  const f = {
    Handle: "Vex", Role: "Netrunner", "Role Ability": "Interface", "Role Ability Rank": "4",
    INT: "7", REF: "6", EMP: "5", "LUCK MAX": "6", "LUCK CURRENT": "4", "Current HP": "30", "Max HP": "40", "Current Humanity": "48",
    "LVLAthletics DEX": "2", "LVLAutofire x2 REF": "3", "LVLWardrobe  Style COOL": "4", "LVLElectronicsSecurity Tech x2 TECH": "6",
    "LVLPilor Air Vehicle x2 REF": "1", "Concentration Level": "2", "Handgun": "5", "LVL": "4", "Language 2": "Japanese",
    "LVL_7": "2", "Instrument 1": "Guitar", "Athletics Total": "8",
    WEAPONRow1: "Heavy pistol", DMGRow1: "3d6", ROFRow1: "2", SPBody: "11", "Body Armor": "Light armorjack",
    "IC 1": "Grafted muscle", ICD1: "+2 BODY", "IC 2": "Toxin binders", ICD3: "vs. poison",
    FW1: "Light tattoo", "R Eye 1": "Cybereye", "RE Data 1": "Targeting scope",
    "Cultural Origins": "Japan", Ammo: "30 basic",
  };
  assert.ok(pdfImportScore(cpr, f) > 0);
  assert.equal(pdfImportScore(deadlands, f), 0);
  const { character: c, leftover } = importFromPdf(cpr, f);
  assert.equal(c.fields.name, "Vex");
  assert.equal(c.fields.roleRank, 4);
  assert.deepEqual([c.characteristics.int, c.characteristics.ref, c.characteristics.emp, c.characteristics.luck], [7, 6, 5, 6]);
  assert.equal(c.trackers.luckLeft, 4);
  assert.deepEqual(c.skills, { athletics: 2, autofire: 3, wardrobeStyle: 4, electronicsTech: 6, pilotAir: 1, concentration: 2, handgun: 5, language2: 4, instrument1: 2 });
  assert.deepEqual(c.lists.named.map((r) => [r.skill, r.name]).sort(), [["Language 2", "Japanese"], ["Play Instrument 1", "Guitar"]]);
  assert.deepEqual(c.lists.weapons.map((w) => [w.name, w.damage, w.rof]), [["Heavy pistol", "3d6", "2"]]);
  assert.deepEqual(c.lists.armor.map((a) => [a.location, a.name, a.sp]), [["Body", "Light armorjack", 11]]);
  assert.deepEqual(c.lists.cyberware.map((x) => [x.location, x.name, x.notes]), [
    ["Fashionware", "Light tattoo", ""], ["Internal Body", "Grafted muscle", "+2 BODY"],
    ["Internal Body", "Toxin binders", "vs. poison"], ["Cyberoptics", "Cybereye", "Targeting scope"],
  ]);
  assert.match(c.fields.lifepath, /Cultural Origins: Japan/);
  assert.match(c.fields.notes, /Ammo: 30 basic/);
  assert.deepEqual(leftover, []);
});

test("three-action fantasy: Tavern Scribe's fillable sheet, ranks from ticks and targets from names", () => {
  const ta = spec("threeaction");
  const f = {
    "character.name": "Ezren", "character.ancestry": "Human", "character.level": "3", "heroPoints.1": "Yes", "heroPoints.2": "Yes",
    "skill.lore1.name": "Academia", "attribute.int.modifier": "+4", "attribute.str.modifier": "-1",
    "skill.arcana.rank.t": "Yes", "skill.arcana.rank.e": "Yes", "save.will.rank.t": "Yes", "perception.rank.t": "Yes",
    "skill.lore1.rank.t": "Yes", "prof.unarmored.rank.t": "Yes", "hp.max": "32", "hp.current": "30", "hp.wounded": "1",
    "dying.1": "Yes", "shield.hardness": "5", "strike.1.name": "Staff", "strike.1.hit": "+3", "strike.1.damage": "1d4",
    "feats.level1": "Reach Spell", "item.1.name": "Spellbook", "item.1.bulk": "L", "item.2.name": "Staff", "item.2.bulk": "1",
    "cantrip.1": "Shield", "spell.1.name": "Force Barrage", "spell.1.rank": "1", "slots.1.total": "3", "coins.gp": "12",
    "skill.arcana.total": "11",
  };
  assert.ok(pdfImportScore(ta, f) > 0);
  assert.equal(pdfImportScore(spec("srd5e"), f), 0);
  const { character: c, leftover } = importFromPdf(ta, f);
  assert.equal(c.fields.name, "Ezren");
  assert.equal(c.fields.level, 3);
  assert.deepEqual([c.fields.hpMax, c.fields.hp, c.fields.shieldHardness, c.fields.gp], [32, 30, 5, 12]);
  assert.deepEqual([c.characteristics.int, c.characteristics.str], [4, -1]);
  assert.deepEqual(c.skills, { arcana: 2, will: 1, perception: 1, lore1: 1 });
  assert.deepEqual([c.trackers.heroPoints, c.trackers.wounded, c.trackers.dying], [2, 1, 1]);
  assert.deepEqual(c.lists.lore, [{ skill: "Lore 1", name: "Academia" }]);
  assert.deepEqual(c.lists.profs, [{ name: "Unarmored", rank: "Trained" }]);
  assert.deepEqual(c.lists.strikes.map((s) => [s.name, s.attack, s.damage]), [["Staff", "+3", "1d4"]]);
  assert.deepEqual(c.lists.gear.map((g) => [g.name, g.bulk]), [["Spellbook", 0.1], ["Staff", 1]]);
  assert.deepEqual(c.lists.spells.map((s) => [s.name, s.rank]), [["Shield", "Cantrip"], ["Force Barrage", "1"]]);
  assert.deepEqual(c.lists.feats.map((x) => [x.name, x.level]), [["Reach Spell", 1]]);
  assert.deepEqual(leftover, []);
});

test("daggerheart: Demiplane's editable sheet, ticks counted and weapons by slot", () => {
  const dh = spec("daggerheart-compatible");
  const f = {
    name: "Vesper", heritage: "Elf", class: "Rogue", level: "2", evasion: "12", armor: "3", majorDamage: "7", severeDamage: "13",
    agility: "1", strength: "-1", agility_marked: "Yes", "hope.0": "Yes", "hope.1": "Yes", "hope.2": "Off", "hp.0": "Yes",
    "stress.0": "Yes", "stress.1": "Yes", "armor_slot.0.0": "Yes", "proficiency.0": "Yes", "gold_handful.0": "Yes", "gold_handful.1": "Yes",
    primary_weapon_name: "Dagger", primary_weapon_damage: "1d8+1 phy", secondary_weapon_name: "Small Dagger",
    inventory_weapon_name: "", "inventory_weapon_damage.0": "-", "experience_name.0": "Stealthy", "experience_bonus.0": "2",
    armor_name: "Gambeson", armor_thresholds: "5 / 11", "classfeature.0": "Cloaked", "classfeature.1": "Sneak Attack",
    active_hand_1: "Yes",
  };
  assert.ok(pdfImportScore(dh, f) > 0);
  const { character: c, leftover } = importFromPdf(dh, f);
  assert.deepEqual([c.fields.name, c.fields.level, c.fields.evasion, c.fields.majorDamage], ["Vesper", 2, 12, 7]);
  assert.deepEqual([c.characteristics.agility, c.characteristics.strength], [1, -1]);
  assert.equal(c.fields.markedTraits, "Agility");
  assert.deepEqual([c.trackers.hope, c.trackers.hp, c.trackers.stress, c.trackers.armorSlots, c.trackers.handfuls], [2, 1, 2, 1, 2]);
  assert.equal(c.fields.proficiency, 1);
  assert.deepEqual(c.lists.weapons.map((w) => [w.name, w.slot, w.damage]), [["Dagger", "Primary", "1d8+1 phy"], ["Small Dagger", "Secondary", ""]]);
  assert.deepEqual(c.lists.experiences, [{ name: "Stealthy", bonus: 2 }]);
  assert.equal(c.fields.classFeatures, "Cloaked\n\nSneak Attack");
  assert.equal(c.fields.armorName, "Gambeson");
  assert.deepEqual(leftover, []);
});
