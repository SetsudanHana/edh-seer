import { describe, expect, test } from "vitest";
import { deriveCardTags } from "./derive.js";
import { deriveInputOf } from "../derive-input.js";
import { deriveAsCorpus } from "../derive-worker.js";
import { grammarClauseRecords } from "../grammar/clause-record.js";
import type { ClauseRecord } from "../canonicalize.js";
import { OPS, type Cond, type Step, type Unit, type UnitLimits } from "../schema.js";
import { chooseOf, faceKeywords, opOf, reindexUnits, type UnitCounts } from "./units.js";
import { readLimits } from "./limits.js";
import { costItemsOf, settleCostStrict } from "./action-verbs.js";
import { whoWords } from "./residue.js";
import fixtures from "./units.fixtures.json" with { type: "json" };

/** THE GOLDEN-UNITS FIXTURE (CF1; spec 2.9 gap table): the twelve cards of the table, one token (Treasure) and two double-faced cards (Delver, Visage of Dread), each with the oracle text as the corpus holds it and the
 *  stored clause record (`cardClauses.canonical`), dumped from Mongo 2026-12-16 (DERIVE 611). CF1 task 2 asserts what the bundle half carries: how many units, which clauses, their kinds and faces, the ops of the steps in
 *  RECORD order, and which abilities each step made. Later CF1 tasks extend the expectations (cost, may, modes, ...) and `read`. Where the target form of the gap table differs from what is asserted here, the comment says which task closes it. */
type Fx = { token?: boolean; source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const derive = (name: string) => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: f.token === true }); };

/** [clause, kind, face, [[op, abilities...], ...]]; `op` is `other:<verb>` for an op with no name. */
type Want = [number, Unit["kind"], number | undefined, (string | number)[][]];
const EXPECT: Record<string, { source: "grammar" | "model"; units: Want[] }> = {
  "Tooth and Claw": { source: "grammar", units: [[1,"activated",undefined,[["create",1]]]] },
  "Sliversmith": { source: "grammar", units: [[1,"activated",undefined,[["create",1]]]] },
  "Tolsimir, Friend to Wolves": { source: "model", units: [[1,"triggered",undefined,[["create",0]]],[2,"triggered",undefined,[["gain-life",1],["other:fight",2]]]] },
  "Doctor Doom": { source: "grammar", units: [[1,"triggered",undefined,[["create",0]]],[2,"static",undefined,[["other:grant-ability",1]]],[3,"triggered",undefined,[["draw",2],["lose-life",3]]]] },
  "Phoenix of Ash": { source: "grammar", units: [[2,"activated",undefined,[["other:modify-pt",0]]],[4,"static",undefined,[["add-counter",1]]],[0,"static",undefined,[]]] },
  "Ox of Agonas": { source: "grammar", units: [[1,"triggered",undefined,[["discard",0],["draw",1]]],[3,"static",undefined,[["add-counter",2]]],[0,"static",undefined,[]]] },
  "Woe Strider": { source: "grammar", units: [[1,"triggered",undefined,[["create",0]]],[2,"activated",undefined,[["scry",2]]],[4,"static",undefined,[["add-counter",3]]],[0,"static",undefined,[]]] },
  "Chainweb Aracnir": { source: "grammar", units: [[2,"triggered",undefined,[["damage",0]]],[4,"static",undefined,[["add-counter",1]]],[0,"static",undefined,[]]] },
  "Consecrated Sphinx": { source: "grammar", units: [[2,"triggered",undefined,[["draw",0]]]] },
  "Taurean Mauler": { source: "grammar", units: [[2,"triggered",undefined,[["add-counter",0]]]] },
  "Ishai, Ojutai Dragonspeaker": { source: "grammar", units: [[2,"triggered",undefined,[["add-counter",0]]]] },
  "Tekuthal, Inquiry Dominus": { source: "grammar", units: [[2,"replacement",undefined,[["proliferate"],["other:trigger-doubling",0]]],[3,"activated",undefined,[["add-counter",2]]]] },
  "Soul Diviner": { source: "grammar", units: [[1,"activated",undefined,[["draw",1]]]] },
  "The Archimandrite": { source: "model", units: [[1,"triggered",undefined,[["gain-life",0]]],[2,"triggered",undefined,[["other:grant-ability",1],["other:modify-pt",2]]],[3,"activated",undefined,[["draw",3]]]] },
  "Chandra's Regulator": { source: "grammar", units: [[1,"triggered",undefined,[["other:copy",0]]],[2,"activated",undefined,[["draw",2]]],[0,"static",undefined,[]]] },
  "Malevolent Noble": { source: "grammar", units: [[1,"activated",undefined,[["add-counter",1]]]] },
  "Nivmagus Elemental": { source: "grammar", units: [[1,"activated",undefined,[["add-counter",1]]]] },
  "Fierce Retribution": { source: "model", units: [[2,"spell",undefined,[["destroy",0]]],[0,"static",undefined,[]]] },
  "Alchemist's Retrieval": { source: "model", units: [[2,"spell",undefined,[["return",0]]],[0,"static",undefined,[]]] },
  "Lunar Rejection": { source: "model", units: [[2,"spell",undefined,[["return",0]]],[3,"spell",undefined,[["draw",1]]],[0,"static",undefined,[]]] },
  "Ambulatory Edifice": { source: "grammar", units: [[1,"triggered",undefined,[["lose-life",0]]],[2,"triggered",undefined,[["other:modify-pt",1]]],[0,"static",undefined,[]]] },
  "Halo Forager": { source: "model", units: [[2,"triggered",undefined,[["add-mana",0]]],[3,"triggered",undefined,[["other:cast",1],["exile",2]]],[0,"static",undefined,[]]] },
  "Jeweled Amulet": { source: "model", units: [[1,"activated",undefined,[["add-counter",0]]],[2,"activated",undefined,[["add-mana",2]]]] },
  "Gallifrey Council Chamber": { source: "model", units: [[1,"triggered",undefined,[["surveil",0]]],[2,"activated",undefined,[["add-mana",1]]],[3,"activated",undefined,[["add-mana",2],["other:undefined"]]]] },
  "Cytoplast Root-Kin": { source: "grammar", units: [[2,"triggered",undefined,[["add-counter",0]]],[3,"activated",undefined,[["remove-counter",1],["add-counter",2]]],[0,"static",undefined,[]]] },
  "Simic Fluxmage": { source: "grammar", units: [[2,"activated",undefined,[["remove-counter",0],["add-counter",1]]]] },
  "Case of the Gateway Express": { source: "model", units: [[1,"triggered",undefined,[["damage",0]]],[2,"static",undefined,[]],[3,"static",undefined,[["other:modify-pt",1]]]] },
  "Asmoranomardicadaistinaculdacar": { source: "model", units: [[1,"static",undefined,[["other:cost-modify"]]],[2,"triggered",undefined,[["search",0],["reveal"],["put"],["shuffle",1]]],[3,"activated",undefined,[["damage",3]]]] },
  "Manaforge Cinder": { source: "grammar", units: [[1,"activated",undefined,[["add-mana",0]]]] },
  "Ant-Man's Army": { source: "grammar", units: [[1,"triggered",undefined,[["create",0]]]] },
  "Incremental Growth": { source: "grammar", units: [[1,"spell",undefined,[["add-counter",0],["add-counter",1],["add-counter",2]]]] },
  "Smaug (token)": { source: "model", units: [[1,"static",undefined,[]],[2,"triggered",undefined,[["create",0]]]] },
  "Hex": { source: "grammar", units: [[1,"spell",undefined,[["destroy",0]]]] },
  "By Force": { source: "grammar", units: [[1,"spell",undefined,[["destroy",0]]]] },
  "Icy Blast": { source: "grammar", units: [[1,"spell",undefined,[["tap",0]]],[2,"spell",undefined,[["other:cant",1]]]] },
  "Aether Gale": { source: "grammar", units: [[1,"spell",undefined,[["return",0]]]] },
  "Oblivion Ring": { source: "grammar", units: [[1,"triggered",undefined,[["exile",0]]],[2,"triggered",undefined,[["return",1]]]] },
  "Fiend Hunter": { source: "grammar", units: [[1,"triggered",undefined,[["exile",0]]],[2,"triggered",undefined,[["return",1]]]] },
  "Marshal of Zhalfir": { source: "grammar", units: [[1,"static",undefined,[["other:modify-pt",0]]],[2,"activated",undefined,[["tap",1]]]] },
  "Muraganda Raceway": { source: "grammar", units: [[2,"activated",undefined,[["add-mana",0]]],[3,"activated",undefined,[["add-mana",1]]]] },
  "Fearless Liberator": { source: "grammar", units: [[1,"activated",undefined,[["create",0]]]] },
  "Enclave Cryptologist": { source: "model", units: [[2,"static",undefined,[]],[3,"static",undefined,[]],[4,"activated",undefined,[["draw",0],["discard",1]]],[5,"static",undefined,[]],[6,"static",undefined,[]],[7,"activated",undefined,[["draw",2]]],[0,"static",undefined,[]]] },
  "Grafted Skullcap": { source: "grammar", units: [[1,"triggered",undefined,[["draw",0]]],[2,"triggered",undefined,[["discard",1]]],[0,"static",undefined,[]]] },
  "Well of Ideas": { source: "grammar", units: [[1,"triggered",undefined,[["draw",0]]],[2,"triggered",undefined,[["draw",1]]],[3,"triggered",undefined,[["draw",2]]],[0,"static",undefined,[]]] },
  "Slime Molding": { source: "grammar", units: [[1,"spell",undefined,[["create",0]]]] },
  "Applied Geometry": { source: "model", units: [[1,"spell",undefined,[["create",0],["add-counter",1]]]] },
  "Transmutation Font": { source: "grammar", units: [[1,"activated",undefined,[["create",0]]],[2,"activated",undefined,[["search",2],["put",3],["shuffle",4]]]] },
  "Sparkspitter": { source: "model", units: [[1,"activated",undefined,[["create",1]]],[2,"triggered",undefined,[["sacrifice"]]]] },
  "Succumb to the Cold": { source: "grammar", units: [[1,"spell",undefined,[["tap",0],["add-counter",1]]]] },
  "Counterintelligence": { source: "grammar", units: [[1,"spell",undefined,[["return",0]]]] },
  "Sorin Markov": { source: "model", units: [[1,"activated",undefined,[["damage",0],["gain-life",1]]],[2,"activated",undefined,[["lose-life",2]]],[3,"activated",undefined,[["other:gain-control",3]]]] },
  "Soulgorger Orgg": { source: "model", units: [[2,"triggered",undefined,[["lose-life",0]]],[3,"triggered",undefined,[["gain-life",1]]]] },
  "Breakthrough": { source: "model", units: [[1,"spell",undefined,[["draw",0],["discard",1]]]] },
  "Loamcrafter Faun": { source: "model", units: [[1,"triggered",undefined,[["discard",0]]],[2,"triggered",undefined,[["return",1]]],[0,"static",undefined,[]]] },
  "Me, the Immortal": { source: "model", units: [[1,"triggered",undefined,[["add-counter",0]]],[2,"static",undefined,[["other:undefined"]]],[3,"static",undefined,[["other:cast",1],["discard",2]]]] },
  "Visions": { source: "model", units: [[1,"spell",undefined,[["shuffle",0]]]] },
  "River Song": { source: "model", units: [[1,"static",undefined,[["draw",0]]],[2,"triggered",undefined,[["add-counter",1,2,3],["damage",4,5,6]]]] },
  "Veil of Secrecy": { source: "grammar", units: [[1,"spell",undefined,[["other:grant-ability",0],["other:cant",1]]],[2,"spell",undefined,[["return",2]]]] },
  // CF3a (#1993): activation limits, trigger limits and Flash
  "Lazotep Quarry": { source: "grammar", units: [[1,"activated",undefined,[["add-mana",0]]],[2,"activated",undefined,[["add-mana",2]]],[3,"activated",undefined,[["exile",4],["create",5]]]] },
  "Steel Hellkite": { source: "grammar", units: [[2,"activated",undefined,[["other:modify-pt",0]]],[3,"activated",undefined,[["destroy",1]]]] },
  "Vivi Ornitier": { source: "grammar", units: [[1,"activated",undefined,[["add-mana",0]]],[2,"triggered",undefined,[["add-counter",1],["damage",2]]]] },
  "Fire-Belly Changeling": { source: "grammar", units: [[2,"activated",undefined,[["other:modify-pt",0]]]] },
  "Angel of Salvation": { source: "grammar", units: [[1,"static",undefined,[]],[3,"triggered",undefined,[["other:prevent",0]]]] },
  "Gourmand's Talent": { source: "grammar", units: [[2,"static",undefined,[["other:grant-ability",0],["other:grant-ability",1]]],[3,"activated",undefined,[["gain-life",3]]],[4,"static",undefined,[]],[5,"triggered",undefined,[["create",4]]],[6,"static",undefined,[]],[7,"triggered",undefined,[["add-counter",5]]]] },
  "Wizard Class": { source: "grammar", units: [[2,"static",undefined,[["other:undefined"]]],[3,"static",undefined,[]],[4,"triggered",undefined,[["draw",0]]],[5,"static",undefined,[]],[6,"triggered",undefined,[["add-counter",1]]],[0,"static",undefined,[]]] },
  "Rhystic Cave": { source: "grammar", units: [[1,"activated",undefined,[["add-mana",0]]]] },
  "Gleaming Bastion": { source: "grammar", units: [[1,"activated",undefined,[["add-mana",0]]],[2,"activated",undefined,[["add-mana",1]]]] },
  "Gathering Place": { source: "grammar", units: [[1,"activated",undefined,[["add-mana",0]]],[2,"activated",undefined,[["add-mana",1]]]] },
  "Bonders' Enclave": { source: "grammar", units: [[1,"activated",undefined,[["add-mana",0]]],[2,"activated",undefined,[["draw",1]]]] },
  "Cryptic Caves": { source: "grammar", units: [[1,"activated",undefined,[["add-mana",0]]],[2,"activated",undefined,[["draw",2]]]] },
  "Morbid Opportunist": { source: "grammar", units: [[1,"triggered",undefined,[["draw",0]]]] },
  "Terrasymbiosis": { source: "grammar", units: [[1,"triggered",undefined,[["draw",0]]]] },
  "Attended Healer": { source: "grammar", units: [[1,"triggered",undefined,[["create",0]]],[2,"activated",undefined,[["other:grant-ability",1]]]] },
  "Sarkhan Unbroken": { source: "grammar", units: [[1,"activated",undefined,[["draw",0],["add-mana",1]]],[2,"activated",undefined,[["create",2]]],[3,"activated",undefined,[["search",3],["put",4],["shuffle",5]]]] },
  "Faerie Mastermind": { source: "grammar", units: [[3,"triggered",undefined,[["draw",0]]],[4,"activated",undefined,[["draw",1]]],[0,"static",undefined,[]]] },
  "High Fae Trickster": { source: "grammar", units: [[3,"static",undefined,[["other:cast"]]]] },
  "Eternal Dragon": { source: "grammar", units: [[2,"activated",undefined,[["return",0]]],[0,"static",undefined,[]]] },
  "Stern Marshal": { source: "grammar", units: [[1,"activated",undefined,[["other:modify-pt",0]]]] },
  "Detention Vortex": { source: "grammar", units: [[2,"static",undefined,[["other:cant",0],["other:cant",1]]],[3,"activated",undefined,[["destroy",2]]]] },
  "Arcum's Sleigh": { source: "grammar", units: [[1,"activated",undefined,[["other:grant-ability",0]]]] },
  "Nanoform Sentinel": { source: "grammar", units: [[1,"triggered",undefined,[["untap",0]]]] },
  "Donal, Herald of Wings": { source: "model", units: [[1,"triggered",undefined,[["other:copy",0]]]] },
  "Vedalken Orrery": { source: "grammar", units: [[1,"static",undefined,[["other:cast"]]]] },
  "Mental Modulation": { source: "model", units: [[1,"spell",undefined,[["other:cost-modify",0]]],[2,"spell",undefined,[["tap",1]]],[3,"spell",undefined,[["draw",2]]]] },
  "Abzan Devotee": { source: "grammar", units: [[1,"activated",undefined,[["add-mana",0]]],[2,"activated",undefined,[["return",1]]]] },
  "Heart Wolf": { source: "grammar", units: [[2,"activated",undefined,[["other:modify-pt",0],["other:grant-ability",1]]],[3,"triggered",undefined,[["sacrifice",2]]]] },
  "Fleet Captain Christopher Pike": { source: "grammar", units: [[1,"activated",undefined,[["untap",0]]],[2,"activated",undefined,[["tap",1]]]] },
  "Mikaeus, the Lunarch": { source: "model", units: [[1,"static",undefined,[["add-counter",0]]],[2,"activated",undefined,[["add-counter",1]]],[3,"activated",undefined,[["add-counter",3]]]] },
  "Lotus Cobra": { source: "grammar", units: [[1,"triggered",undefined,[["add-mana",0]]]] },
  "Tatsumasa, the Dragon's Fang": { source: "model", units: [[1,"static",undefined,[["other:modify-pt",0]]],[2,"activated",undefined,[["create",2],["return",3]]],[0,"static",undefined,[]]] },
  "Stangg": { source: "model", units: [[1,"triggered",undefined,[["create",0],["exile",1],["sacrifice",2]]]] },
  "Diabolic Servitude": { source: "model", units: [[1,"triggered",undefined,[["return",0]]],[2,"triggered",undefined,[["exile",1],["return",2]]],[3,"triggered",undefined,[["exile",3]]]] },
  "Melira, the Living Cure": { source: "model", units: [[1,"static",undefined,[["add-counter",0],["other:cant"]]],[2,"activated",undefined,[]],[3,"triggered",undefined,[["return",2]]]] },
  "Sink into Stupor // Soporific Springs": { source: "model", units: [[1,"spell",undefined,[["return",0]]],[2,"static",1,[]],[3,"activated",1,[["add-mana",1]]]] },
  "Banish into Fable": { source: "model", units: [[1,"triggered",undefined,[["other:copy",0],["other:copy",1]]],[2,"spell",undefined,[["return",2],["create",3]]],[0,"static",undefined,[]]] },
  "Estrid, the Masked": { source: "model", units: [[1,"activated",undefined,[["untap",0]]],[2,"activated",undefined,[["create",1]]],[3,"activated",undefined,[["mill",2],["return",3],["return",4]]],[4,"static",undefined,[["other:undefined"]]]] },
  "Jace, Cunning Castaway": { source: "model", units: [[1,"activated",undefined,[["draw",0],["discard",1]]],[2,"activated",undefined,[["create",2]]],[3,"triggered",undefined,[["sacrifice"]]],[4,"activated",undefined,[["create",3]]],[0,"static",undefined,[]]] },
  "Goliath Hatchery": { source: "model", units: [[1,"triggered",undefined,[["create",0]]],[2,"triggered",undefined,[["draw",1]]]] },
  "Hoverguard Sweepers": { source: "grammar", units: [[2,"triggered",undefined,[["return",0]]]] },
  "Gold Pan": { source: "grammar", units: [[1,"triggered",undefined,[["create",0]]],[2,"static",undefined,[["other:modify-pt",1]]],[0,"static",undefined,[]]] },
  "Resolute Reinforcements": { source: "grammar", units: [[2,"triggered",undefined,[["create",0]]]] },
  "Bitterblossom": { source: "grammar", units: [[1,"triggered",undefined,[["lose-life",0],["create",1]]]] },
  // Gap table: the target form has 4 steps (sacrifice, sacrifice, lose-life, draw); the stored record has 3 actions, in the model's order (CF2/CF4 close it).
  "Braids, Arisen Nightmare": { source: "model", units: [[1, "triggered", undefined, [["sacrifice", 0], ["draw", 1], ["lose-life", 2]]]] },
  // The flashback keyword clause is no rules clause: no unit (CF3's keyword table).
  "Faithless Looting": { source: "grammar", units: [[1, "spell", undefined, [["draw", 0], ["discard", 1]]], [0, "static", undefined, []]] },
  // The cost's sacrifice is no step (it is `cost`, its ability 0 is `costAbilities`), and `tap it` is the put's state, not a step.
  "Evolving Wilds": { source: "grammar", units: [[1, "activated", undefined, [["search", 1], ["put", 2], ["shuffle", 3]]]] },
  "Sol Ring": { source: "grammar", units: [[1, "activated", undefined, [["add-mana", 0]]]] },
  // Landfall's `investigate` is the create op through the alias table; the second trigger's self is task 6.
  "Tireless Tracker": { source: "model", units: [[1, "triggered", undefined, [["create", 0]]], [2, "triggered", undefined, [["add-counter", 1]]]] },
  // The additional cost is clause 1, a discard step for now (task 3 makes it `cost.discard`).
  "Big Score": { source: "grammar", units: [[1, "spell", undefined, []], [2, "spell", undefined, [["draw", 1], ["create", 2]]]] },
  // the precision-fix cards (2026-12-17): their steps are as before; only `read` changed
  "Inalla, Archmage Ritualist": { source: "grammar", units: [[1,"triggered",undefined,[["create",0],["other:grant-ability",1],["exile"]]],[2,"activated",undefined,[["lose-life",3]]]] },
  "Bolas's Citadel": { source: "grammar", units: [[1,"static",undefined,[]],[2,"static",undefined,[["other:play",0],["other:cast",1],["other:cost-modify"],["lose-life",2]]],[3,"activated",undefined,[["lose-life",4]]]] },
  "Massacre Wurm": { source: "grammar", units: [[1,"triggered",undefined,[["other:modify-pt",0]]],[2,"triggered",undefined,[["lose-life",1]]]] },
  "Cabal Conditioning": { source: "model", units: [[1,"spell",undefined,[["discard",0]]]] },
  "Tales of the Ancestors": { source: "model", units: [[1,"spell",undefined,[["draw",0]]],[0,"static",undefined,[]]] },
  "Necrogen Rotpriest": { source: "model", units: [[2,"triggered",undefined,[["add-counter",0]]],[3,"activated",undefined,[["other:grant-ability",1]]],[0,"static",undefined,[]]] },
  "Fell Specter": { source: "grammar", units: [[2,"triggered",undefined,[["discard",0]]],[3,"triggered",undefined,[["lose-life",1]]]] },
  "An-Havva Inn": { source: "model", units: [[1,"spell",undefined,[["gain-life",0]]]] },
  "Dire Fleet Ravager": { source: "model", units: [[2,"triggered",undefined,[["lose-life",0]]]] },
  "Temple of the False God": { source: "grammar", units: [[1,"activated",undefined,[["add-mana",0]]]] },
  "Plan the Heist": { source: "grammar", units: [[1,"spell",undefined,[["surveil",0],["draw",1]]],[0,"static",undefined,[]]] },
  "Fabled Passage": { source: "grammar", units: [[1,"activated",undefined,[["search",1],["put",2],["shuffle",3],["untap",4]]]] },
  "Skitterbeam Battalion": { source: "grammar", units: [[1,"static",undefined,[]],[3,"triggered",undefined,[["create",0]]],[0,"static",undefined,[]]] },
  "Conclave Tribunal": { source: "grammar", units: [[2,"triggered",undefined,[["exile",0]]]] },
  "Palace Jailer": { source: "grammar", units: [[1,"triggered",undefined,[["other:monarch",0]]],[2,"triggered",undefined,[["exile",1]]]] },
  "Vedalken Shackles": { source: "grammar", units: [[1,"static",undefined,[["untap",0]]],[2,"activated",undefined,[["other:gain-control",1]]]] },
  "Glint-Sleeve Siphoner": { source: "model", units: [[2,"triggered",undefined,[["add-mana",0,1],["add-mana"]]],[3,"triggered",undefined,[["draw",2],["lose-life",3]]]] },
  "Abstract Paintmage": { source: "model", units: [[1,"triggered",undefined,[["add-mana",0]]],[0,"static",undefined,[]]] },
  "Shrine of Piercing Vision": { source: "model", units: [[1,"triggered",undefined,[["add-counter",0],["add-counter",1]]],[2,"activated",undefined,[["put",3],["put"]]]] },
  "Zimone, Infinite Analyst": { source: "model", units: [[1,"static",undefined,[["other:cost-modify",0]]],[2,"triggered",undefined,[["add-counter",1]]],[0,"static",undefined,[]]] },
  "Falconer Adept": { source: "grammar", units: [[1,"triggered",undefined,[["create",0]]]] },
  "Whirler Virtuoso": { source: "model", units: [[1,"triggered",undefined,[["add-mana",0]]],[2,"static",undefined,[["create",1]]]] },
  "Season of Weaving": { source: "model", units: [[1,"spell",undefined,[]],[2,"spell",undefined,[["draw",0]]],[3,"spell",undefined,[["create",1]]],[4,"spell",undefined,[["return",2]]]] },
  "Season of Gathering": { source: "model", units: [[1,"spell",undefined,[]],[2,"spell",undefined,[["add-counter",0],["other:grant-ability",1]]],[3,"spell",undefined,[["destroy",2]]],[4,"spell",undefined,[["draw",3]]]] },
  "Spelunking": { source: "model", units: [[1,"triggered",undefined,[["draw",0],["put",1],["gain-life",2]]],[2,"static",undefined,[["tap",3]]]] },
  "Bespoke Battlewagon": { source: "model", units: [[1,"activated",undefined,[["add-mana",0]]],[2,"static",undefined,[["tap",1]]],[3,"static",undefined,[["draw",2]]],[4,"static",undefined,[["other:animate",3]]],[0,"static",undefined,[]]] },
  "Run Away Together": { source: "model", units: [[1,"spell",undefined,[["return",0]]]] },
  "Quicksilver Behemoth": { source: "model", units: [[1,"static",undefined,[["other:cost-modify",0]]],[2,"triggered",undefined,[["return",1,2]]]] },
  "Barrin's Spite": { source: "model", units: [[1,"spell",undefined,[["sacrifice",0],["return",1]]]] },
  "Clutch of Currents": { source: "grammar", units: [[1,"spell",undefined,[["return",0]]],[2,"static",undefined,[]]] },
  "Rootwire Amalgam": { source: "grammar", units: [[1,"static",undefined,[]],[2,"activated",undefined,[["create",1],["other:grant-ability",2]]]] },
  "Rushed Rebirth": { source: "model", units: [[1,"spell",undefined,[]],[2,"triggered",undefined,[["search",0],["put",1],["shuffle",2]]]] },
  "Joraga Treespeaker": { source: "model", units: [[2,"static",undefined,[]],[3,"static",undefined,[]],[4,"activated",undefined,[["add-mana",0]]],[5,"static",undefined,[]],[6,"static",undefined,[]],[7,"static",undefined,[["other:grant-ability",1]]],[8,"activated",undefined,[["add-mana",2]]],[0,"static",undefined,[]]] },
  "Swell of Courage": { source: "model", units: [[1,"spell",undefined,[["other:modify-pt",0]]],[2,"spell",undefined,[]]] },
  "Vanguard of Brimaz": { source: "grammar", units: [[2,"triggered",undefined,[["create",0]]]] },
  "Galadriel, Gift-Giver": { source: "grammar", units: [[1,"triggered",undefined,[]]] },
  "Brigone, Soldier of Meletis": { source: "model", units: [[2,"triggered",undefined,[["add-counter",0]]],[3,"activated",undefined,[["draw",2]]]] },
  "Merchant Ship": { source: "grammar", units: [[1,"static",undefined,[["other:cant"]]],[2,"triggered",undefined,[["gain-life",0]]],[3,"triggered",undefined,[["sacrifice",1]]],[0,"static",undefined,[]]] },
  "Tawnos's Coffin": { source: "model", units: [[1,"static",undefined,[["other:cant"]]],[2,"activated",undefined,[["exile",0]]],[3,"triggered",undefined,[["return",1,2,5],["return",3,4,6]]]] },
  "Piercing Rays": { source: "model", units: [[1,"spell",undefined,[["exile",0]]],[2,"activated",undefined,[["tap",1]]]] },
  "Redoubled Stormsinger": { source: "model", units: [[2,"triggered",undefined,[["create",0]]],[3,"triggered",undefined,[["sacrifice"]]]] },
  "Vitalizing Cascade": { source: "model", units: [[1,"spell",undefined,[["gain-life",0]]]] },
  "Niko Aris": { source: "model", units: [[1,"triggered",undefined,[["create",0]]],[2,"activated",undefined,[["other:cant",1]]],[3,"triggered",undefined,[["return",2]]],[4,"activated",undefined,[["damage",3]]],[5,"activated",undefined,[["create",4]]]] },
  "Aerial Doombot": { source: "model", units: [[2,"static",undefined,[["add-counter",0]]]] },
  "Dissipation Field": { source: "model", units: [[1,"triggered",undefined,[["return",0]]],[0,"static",undefined,[]]] },
  "Devoted Grafkeeper // Departed Soulkeeper": { source: "model", units: [[1,"triggered",undefined,[["mill",0]]],[2,"triggered",undefined,[["tap",1]]],[5,"static",1,[["other:cant"]]],[6,"static",1,[["exile",2]]],[0,"static",undefined,[]]] },
  "Spark Elemental": { source: "grammar", units: [[2,"triggered",undefined,[["sacrifice",0]]]] },
  "Aeon Chronicler": { source: "model", units: [[1,"static",undefined,[["other:modify-pt",0]]],[2,"static",undefined,[]],[3,"triggered",undefined,[["draw",1]]],[0,"static",undefined,[]]] },
  "Oasis Ritualist": { source: "model", units: [[1,"activated",undefined,[["add-mana",0]]],[2,"activated",undefined,[["add-mana",1]]]] },
  "Zndrsplt, Eye of Wisdom": { source: "model", units: [[1,"static",undefined,[["other:undefined"]]],[2,"triggered",undefined,[["other:flip-coin",0]]],[3,"triggered",undefined,[["draw",1]]],[0,"static",undefined,[]]] },
  "Enduring Bondwarden": { source: "grammar", units: [[2,"triggered",undefined,[["add-counter",0]]],[0,"static",undefined,[]]] },
  "Muerra, Trash Tactician": { source: "model", units: [[1,"triggered",undefined,[["add-mana",0]]],[2,"triggered",undefined,[["gain-life",1]]],[3,"triggered",undefined,[["exile",2],["other:play"]]],[0,"static",undefined,[]]] },
  "Hanabi Blast": { source: "model", units: [[1,"spell",undefined,[["damage",0],["return",1],["discard",2]]]] },
  "Sleeping Potion": { source: "model", units: [[2,"triggered",undefined,[["tap"],["other:ability",0]]],[3,"static",undefined,[["other:cant",1]]],[4,"triggered",undefined,[["sacrifice",2]]],[0,"static",undefined,[]]] },
  "Psychic Impetus": { source: "grammar", units: [[2,"static",undefined,[["other:modify-pt",0],["other:goad",1]]],[3,"triggered",undefined,[["scry",2]]]] },
  "Departed Deckhand": { source: "grammar", units: [[1,"triggered",undefined,[["sacrifice",0]]],[2,"static",undefined,[["other:cant",1]]],[3,"activated",undefined,[["other:cant",2]]],[0,"static",undefined,[]]] },
  "Swarmborn Giant": { source: "model", units: [[1,"triggered",undefined,[["sacrifice",0]]],[2,"activated",undefined,[["other:monstrosity",1]]],[3,"static",undefined,[["other:grant-ability",2]]]] },
  "Scion of Stygia": { source: "model", units: [[2,"triggered",undefined,[["other:roll-dice",0]]],[3,"static",undefined,[["tap",1]]],[4,"static",undefined,[["tap"],["other:cant",2]]]] },
  "Hylda's Crown of Winter": { source: "model", units: [[1,"activated",undefined,[["tap",0]]],[2,"activated",undefined,[["draw",2]]]] },
  "Ohabi Caleria": { source: "grammar", units: [[2,"static",undefined,[["untap",0]]],[3,"triggered",undefined,[["draw",1]]],[0,"static",undefined,[]]] },
  // the seventh round (independent re-check): objects, counter kinds, ability words
  "Cast Down": { source: "grammar", units: [[1,"spell",undefined,[["destroy",0]]]] },
  "Shriekmaw": { source: "grammar", units: [[2,"triggered",undefined,[["destroy",0]]],[0,"static",undefined,[]]] },
  "Mandate of Abaddon": { source: "model", units: [[1,"spell",undefined,[["destroy",0]]]] },
  "Hurkyl's Recall": { source: "grammar", units: [[1,"spell",undefined,[["return",0]]]] },
  "Gateway Plaza": { source: "grammar", units: [[1,"static",undefined,[]],[2,"triggered",undefined,[["sacrifice",0]]],[3,"activated",undefined,[["add-mana",1]]]] },
  "Glissa's Retriever": { source: "model", units: [[2,"static",undefined,[["other:cant",0]]],[3,"triggered",undefined,[["exile",1]]],[4,"triggered",undefined,[["return",2]]],[0,"static",undefined,[]]] },
  "Alabaster Dragon": { source: "model", units: [[2,"triggered",undefined,[["shuffle",0]]]] },
  "Devoted Druid": { source: "grammar", units: [[1,"activated",undefined,[["add-mana",0]]],[2,"static",undefined,[["add-counter",1],["untap",2]]]] },
  "Attunement": { source: "grammar", units: [[1,"static",undefined,[["return",0],["draw",1],["discard",2]]]] },
  "The Golden Throne": { source: "model", units: [[1,"static",undefined,[["exile",0],["other:set-life",1]]],[2,"static",undefined,[["sacrifice",2],["add-mana",3]]]] },
  "Geyser Leaper": { source: "model", units: [[2,"static",undefined,[["draw",0],["discard",1]]],[0,"static",undefined,[["other:cost-modify"],["other:cost-reduction",2]]]] },
  "Loot, the Pathfinder": { source: "grammar", units: [[2,"activated",undefined,[["add-mana",0]]],[3,"activated",undefined,[["draw",1]]],[4,"activated",undefined,[["damage",2]]]] },
  "Pride of the Clouds": { source: "model", units: [[2,"static",undefined,[["other:modify-pt",0]]],[3,"activated",undefined,[["create",1]]]] },
  "Pacesetter Paragon": { source: "grammar", units: [[1,"activated",undefined,[["add-counter",0],["other:grant-ability",1]]]] },
  "Inferno Titan": { source: "grammar", units: [[1,"activated",undefined,[["other:modify-pt",0]]],[2,"triggered",undefined,[["damage",1,2]]]] },
  "Case of the Trampled Garden": { source: "model", units: [[1,"triggered",undefined,[["add-counter",0]]],[2,"static",undefined,[["other:undefined"]]],[3,"triggered",undefined,[["add-counter",1],["other:grant-ability",2]]]] },
  "Fume Spitter": { source: "grammar", units: [[1,"activated",undefined,[["add-counter",1]]]] },
  "Virulent Wound": { source: "grammar", units: [[1,"spell",undefined,[["add-counter",0]]],[2,"triggered",undefined,[["add-counter",1]]]] },
  "Royal Warden": { source: "grammar", units: [[1,"triggered",undefined,[["create",0],["tap"]]],[0,"static",undefined,[]]] },
  "Blast-Furnace Hellkite": { source: "model", units: [[1,"static",undefined,[]],[3,"static",undefined,[["other:double",0]]]] },
  "Anthropede": { source: "model", units: [[2,"triggered",undefined,[["discard",0]]],[3,"triggered",undefined,[["destroy",1]]],[0,"static",undefined,[]]] },
  "Stasis": { source: "model", units: [[1,"static",undefined,[["untap",0]]],[2,"triggered",undefined,[["sacrifice",1]]]] },
  "Victory Chimes": { source: "model", units: [[1,"static",undefined,[["untap",0]]],[2,"activated",undefined,[["add-mana",1]]]] },
  "Fire Nation Turret": { source: "model", units: [[1,"triggered",undefined,[["other:modify-pt",0],["other:grant-ability",1]]],[2,"activated",undefined,[["add-counter",2]]],[3,"activated",undefined,[["damage",4]]]] },
  "Rasputin Dreamweaver": { source: "model", units: [[1,"static",undefined,[["add-counter",0]]],[2,"activated",undefined,[["add-mana",2]]],[3,"activated",undefined,[["other:prevent",4]]],[4,"triggered",undefined,[["add-counter",5]]],[5,"static",undefined,[["other:cant"]]],[0,"static",undefined,[]]] },
  "Seasoned Buttoneer": { source: "model", units: [[1,"triggered",undefined,[["put",0]]]] },
  "Labyrinth of Skophos": { source: "model", units: [[1,"activated",undefined,[["add-mana",0]]],[2,"activated",undefined,[["remove-counter",1]]]] },
  "Craterize": { source: "grammar", units: [[1,"spell",undefined,[["destroy",0]]]] },
  "Major Teroh": { source: "model", units: [[2,"activated",undefined,[["exile",1]]]] },
  "Excoriate": { source: "grammar", units: [[1,"spell",undefined,[["exile",0]]]] },
  "HELIOS One": { source: "model", units: [[1,"activated",undefined,[["add-mana",0]]],[2,"activated",undefined,[["add-mana",1]]],[3,"static",undefined,[["sacrifice",2],["destroy",3]]]] },
  "Ursine Fylgja": { source: "model", units: [[1,"static",undefined,[["add-counter",0]]],[2,"activated",undefined,[["other:prevent",1]]],[3,"activated",undefined,[["add-counter",2]]]] },
  "Silvar, Devourer of the Free": { source: "grammar", units: [[1,"static",undefined,[]],[3,"activated",undefined,[["add-counter",1],["other:grant-ability",2]]]] },
  "Space Beleren": { source: "model", units: [[1,"static",undefined,[]],[2,"activated",undefined,[["other:cant"]]],[3,"activated",undefined,[["add-counter",0]]],[4,"activated",undefined,[["destroy",1]]]] },
  "Boommobile": { source: "model", units: [[1,"triggered",undefined,[["add-mana",0]]],[2,"activated",undefined,[["damage",1],["add-counter",2]]],[0,"static",undefined,[]]] },
  "Mai, Jaded Edge": { source: "grammar", units: [[2,"activated",undefined,[["add-counter",0]]]] },
  "Greenbelt Guardian": { source: "grammar", units: [[1,"activated",undefined,[["other:grant-ability",0]]],[2,"activated",undefined,[["add-counter",1]]]] },
  "Rhystic Study": { source: "grammar", units: [[1, "triggered", undefined, [["draw", 0]]]] },
  // One modal unit on the header's clause: its steps are `modes` (below), the header's own face-a-dilemma ability is `headerAbilities`; the four mode clauses are no units.
  "Austere Command": { source: "grammar", units: [[1, "spell", undefined, []]] },
  "Jet Medallion": { source: "grammar", units: [[1, "static", undefined, [["other:cost-modify", 0]]]] },
  "Fertilid": { source: "grammar", units: [[1, "static", undefined, [["add-counter", 0]]], [2, "activated", undefined, [["search", 2], ["put", 3], ["shuffle", 4]]]] },
  // Annihilator 2 has no record and is a keyword clause: no unit.
  "Artisan of Kozilek": { source: "grammar", units: [[1, "triggered", undefined, [["return", 0]]], [0, "static", undefined, []]] },
  // connive is `other` until its draw and discard are read (CF2 grammar extension); `cant` and `grant-ability` are continuous effects with no Op.
  "Kamiz, Obscura Oculus": { source: "model", units: [[1, "triggered", undefined, [["other:cant", 0], ["other:connive", 1], ["other:grant-ability", 2]]]] },
  "Treasure (token)": { source: "model", units: [[1, "activated", undefined, [["add-mana", 1]]]] },
  "Goblin Goliath": { source: "grammar", units: [[1, "triggered", undefined, [["create", 0]]], [2, "replacement", undefined, [["other:double", 1]]]] },
  // "enters or attacks" / "enters or dies": the grammar writes ONE record per event, the second numbered past the last segment (a textless twin). Both records repeat the same action, so the twin merges into clause 1: its ability is on the same step, and there is no card-level unit.
  "Picard, Steadfast Captain": { source: "grammar", units: [[1, "triggered", undefined, [["add-counter", 0, 1]]]] },
  "Reputable Merchant": { source: "grammar", units: [[1, "triggered", undefined, [["add-counter", 0, 1]]]] },
  "Rankle's Prank": { source: "grammar", units: [[1, "spell", undefined, []]] },
  "Subtle Strike": { source: "grammar", units: [[1, "spell", undefined, []]] },
  // Header "Choose up to two. Return those cards ..." carries real words and an action: not a plain choice, so the modes stay units (and the unit says so).
  "Call Damage Control": { source: "model", units: [[1, "spell", undefined, [["return", 0], ["other:face-a-dilemma", 1]]], [2, "spell", undefined, [["other:undefined"]]], [3, "spell", undefined, [["other:undefined"]]], [4, "spell", undefined, [["other:undefined"]]], [5, "spell", undefined, [["other:undefined"]]]] },
  "Ravager Wurm": { source: "model", units: [[2, "triggered", undefined, []]] },
  "Road of Return": { source: "model", units: [[1, "spell", undefined, []], [0, "static", undefined, []]] },
  "Sorcerer's Wand": { source: "grammar", units: [[1, "static", undefined, [["other:grant-ability", 0]]], [2, "activated", undefined, [["damage", 1], ["damage", 2]]], [0, "static", undefined, []]] },
  "Blasphemous Act": { source: "grammar", units: [[1, "spell", undefined, [["other:cost-modify", 0]]], [2, "spell", undefined, [["damage", 1]]]] },
  "Field-Tested Frying Pan": { source: "grammar", units: [[1, "triggered", undefined, [["create", 0], ["create", 1], ["other:attach", 2]]], [2, "static", undefined, [["other:grant-ability", 3]]], [3, "triggered", undefined, [["other:modify-pt", 4]]], [0, "static", undefined, []]] },
  "Galvanoth": { source: "model", units: [[1, "triggered", undefined, [["other:cast", 0]]]] },
  "Aura Graft": { source: "model", units: [[1, "spell", undefined, [["other:gain-control", 0], ["other:attach", 1]]]] },
  "Arc Mage": { source: "grammar", units: [[1, "activated", undefined, [["damage", 1]]]] },
  "Fall of the Thran": { source: "model", units: [[2, "triggered", undefined, [["destroy", 0]]], [3, "triggered", undefined, [["return", 1]]], [0, "static", undefined, []]] },
  "Communal Brewing": { source: "model", units: [[1, "triggered", undefined, [["draw", 0], ["add-counter", 1], ["add-counter", 2]]], [2, "triggered", undefined, [["add-counter", 3]]]] },
  "Faerie Squadron": { source: "grammar", units: [[2, "static", undefined, [["add-counter", 0], ["other:grant-ability", 1]]], [0, "static", undefined, []]] },
  "Towering Titan": { source: "grammar", units: [[1, "static", undefined, [["add-counter", 0]]], [2, "activated", undefined, [["other:grant-ability", 2]]]] },
  "Seasoned Pyromancer": { source: "model", units: [[1, "triggered", undefined, [["discard", 0], ["draw", 1], ["create", 2]]], [2, "activated", undefined, [["create", 4]]]] },
  "Nahiri's Lithoforming": { source: "model", units: [[1, "spell", undefined, [["sacrifice", 0], ["draw", 1], ["other:play", 2], ["tap"]]]] },
  "Endless Ranks of HYDRA": { source: "grammar", units: [[1, "spell", undefined, [["create", 0]]], [2, "triggered", undefined, [["return", 1, 2]]]] },
  "Greasewrench Goblin": { source: "grammar", units: [[1, "activated", undefined, [["discard", 0], ["draw", 1], ["add-counter", 2]]]] },
  "Pest Infestation": { source: "grammar", units: [[1, "spell", undefined, [["destroy", 0], ["create", 1]]], [2, "triggered", undefined, [["gain-life"]]]] },
  "Sandstone Deadfall": { source: "grammar", units: [[1, "activated", undefined, [["destroy", 2]]]] },
  "Urborg Panther": { source: "grammar", units: [[1, "activated", undefined, [["destroy", 1]]], [2, "activated", undefined, [["search", 5], ["put", 6], ["shuffle", 7]]]] },
  "Mazemind Tome": { source: "model", units: [[1, "activated", undefined, [["scry", 1]]], [2, "activated", undefined, [["draw", 3]]], [3, "triggered", undefined, [["exile", 4], ["gain-life", 5]]], [0, "static", undefined, []]] },
  "Memory Vessel": { source: "model", units: [[1, "activated", undefined, [["exile", 0], ["other:grant-ability", 1], ["other:cant"]]]] },
  "Shrine of Boundless Growth": { source: "model", units: [[1, "triggered", undefined, [["add-counter", 0, 1]]], [2, "triggered", undefined, [["add-counter", 2], ["add-mana", 4]]]] },
  "Silence the Echo": { source: "model", units: [[1, "spell", undefined, [["sacrifice", 0]]], [2, "spell", undefined, [["destroy", 1]]]] },
  "Thirst for Discovery": { source: "grammar", units: [[1, "spell", undefined, [["draw", 0], ["discard", 1], ["discard", 2]]]] },
  "Mana Vault": { source: "grammar", units: [[1, "static", undefined, [["other:cant", 0]]], [2, "triggered", undefined, [["untap", 1]]], [3, "triggered", undefined, [["damage", 2]]], [4, "activated", undefined, [["add-mana", 3]]], [0, "static", undefined, []]] },
  "Body Snatcher": { source: "model", units: [[1, "triggered", undefined, [["exile", 0], ["discard", 1]]], [2, "triggered", undefined, [["exile", 2], ["return", 3]]]] },
  "Wrench": { source: "grammar", units: [[1, "static", undefined, [["other:modify-pt", 0], ["other:grant-ability", 1], ["other:grant-ability"]]], [2, "activated", undefined, [["tap", 2]]], [3, "activated", undefined, [["draw", 4]]], [0, "static", undefined, []]] },
  "Lotus Ring": { source: "grammar", units: [[2, "static", undefined, [["other:modify-pt", 0], ["other:grant-ability", 1], ["other:grant-ability"]]], [3, "activated", undefined, [["add-mana", 3]]], [0, "static", undefined, []]] },
  "Stroke of Genius": { source: "grammar", units: [[1, "spell", undefined, [["draw", 0]]]] },
  "Delver of Secrets // Insectile Aberration": { source: "grammar", units: [[1, "triggered", undefined, [["reveal"], ["other:transform", 0]]]] },
  // Clause 4 is printed on the back face; the stored answer's 5th record is its textless twin ("enters or attacks") and adds no steps: its ability is on the partner's step.
  "Visage of Dread // Dread Osseosaur": { source: "model", units: [[1, "triggered", undefined, [["reveal"], ["discard", 0]]], [2, "activated", undefined, [["exile", 1], ["exile", 2]]], [4, "triggered", 1, [["mill", 3, 4]]]] },
  // CF1b (#1993): the fetchlands, tutors and hand puts of E5b's lost list
  "Environmental Sciences": { source: "model", units: [[1,"spell",undefined,[["search",0],["reveal"],["put",1],["shuffle",2],["gain-life",3]]]] },
  "Horizon Spellbomb": { source: "model", units: [[1,"activated",undefined,[["search",1],["reveal"],["put",2],["shuffle",3]]],[2,"triggered",undefined,[["draw",4]]]] },
  "Mystical Teachings": { source: "grammar", units: [[1,"spell",undefined,[["search",0],["reveal"],["put"],["shuffle",1]]],[0,"static",undefined,[]]] },
  "Waterlogged Teachings // Inundated Archive": { source: "grammar", units: [[1,"spell",undefined,[["search",0],["reveal"],["put"],["shuffle",1]]],[2,"static",1,[]],[3,"activated",1,[["add-mana",2]]]] },
  "Grimgrin, Corpse-Born": { source: "model", units: [[1,"static",undefined,[["other:cant",0]]],[2,"activated",undefined,[["untap",2],["add-counter",3]]],[3,"triggered",undefined,[["destroy",4],["add-counter",5]]]] },
  "Selenia, Dark Angel": { source: "model", units: [[2,"activated",undefined,[["return",1]]]] },
  "Steelshaper Apprentice": { source: "grammar", units: [[1,"activated",undefined,[["search",1],["reveal"],["put"],["shuffle",2]]]] },
  "Scalding Tarn": { source: "model", units: [[1,"activated",undefined,[["search",2],["put",3],["shuffle",4]]]] },
  "Polluted Delta": { source: "grammar", units: [[1,"activated",undefined,[["search",2],["put",3],["shuffle",4]]]] },
  "Terramorphic Expanse": { source: "model", units: [[1,"activated",undefined,[["search",1],["put",2],["shuffle",3]]]] },
  "Cultivate": { source: "grammar", units: [[1,"spell",undefined,[["search",0],["reveal"],["put",1],["put"],["shuffle",2]]]] },
  "Kodama's Reach": { source: "model", units: [[1,"spell",undefined,[["search",0],["reveal"],["put",1],["put"],["shuffle",2]]]] },
  "Demonic Tutor": { source: "grammar", units: [[1,"spell",undefined,[["search",0],["put"],["shuffle",1]]]] },
  "Brainstorm": { source: "grammar", units: [[1,"spell",undefined,[["draw",0],["put",1]]]] },
  "Growth Spiral": { source: "grammar", units: [[1,"spell",undefined,[["draw",0],["put",1]]]] },
  "Mystical Tutor": { source: "grammar", units: [[1,"spell",undefined,[["search",0],["reveal"],["shuffle",1],["put",2]]]] },
  "Grim Tutor": { source: "grammar", units: [[1,"spell",undefined,[["search",0],["put"],["shuffle",1],["lose-life",2]]]] },
  "Sylvan Scrying": { source: "grammar", units: [[1,"spell",undefined,[["search",0],["reveal"],["put"],["shuffle",1]]]] },
  "Sarkhan's Triumph": { source: "grammar", units: [[1,"spell",undefined,[["search",0],["reveal"],["put"],["shuffle",1]]]] },
  "Riverwise Augur": { source: "grammar", units: [[1,"triggered",undefined,[["draw",0],["put",1]]]] },
  "Quest for the Gemblades": { source: "model", units: [[1,"triggered",undefined,[["add-counter",0]]],[2,"activated",undefined,[["sacrifice",1],["add-counter",3]]],[0,"static",undefined,[]]] },
  "Talon Gates of Madara": { source: "grammar", units: [[1,"triggered",undefined,[["other:phase-out",0]]],[2,"activated",undefined,[["add-mana",1]]],[3,"activated",undefined,[["add-mana",2]]],[4,"activated",undefined,[["put",3]]]] },
  "Krosan Verge": { source: "model", units: [[1,"static",undefined,[]],[2,"activated",undefined,[["add-mana",0]]],[3,"activated",undefined,[["search",2],["put",3],["shuffle",4]]]] },
  "Axgard Armory": { source: "grammar", units: [[1,"static",undefined,[]],[2,"activated",undefined,[["add-mana",0]]],[3,"activated",undefined,[["search",2],["reveal"],["put"],["shuffle",3]]]] },
  "Shard Convergence": { source: "grammar", units: [[1,"spell",undefined,[["search",0],["reveal"],["put"],["shuffle",1]]]] },
  "Federation Resupply": { source: "grammar", units: [[1,"spell",undefined,[["search",0],["reveal"],["put"],["shuffle",1]]],[0,"static",undefined,[]]] },
  "Worldly Tutor": { source: "model", units: [[1,"spell",undefined,[["search",0],["reveal"],["shuffle",1],["put",2]]]] },
};

const shape = (u: Unit): Want => [u.clause, u.kind, u.face, u.steps.map((s) => [s.op === "other" ? `other:${s.verb}` : s.op, ...(s.abilities ?? [])])];

describe("golden units: the bundle half of the card form", () => {
  test("every fixture card is covered by an expectation", () => {
    expect(Object.keys(F).sort()).toEqual(Object.keys(EXPECT).sort());
  });
  test.each(Object.keys(EXPECT))("%s", (name) => {
    const row = derive(name);
    const want = EXPECT[name]!;
    expect(row.fromGrammar ? "grammar" : "model", "the card's source is one of the fixtures' facts (a flip is a different card)").toBe(want.source);
    expect(row.tags.units!.map(shape)).toEqual(want.units);
  });
  test.each(Object.keys(EXPECT))("%s: every ability is on exactly one step, and no step names an ability that is not there", (name) => {
    const { abilities, units } = derive(name).tags;
    const named = units!.flatMap((u) => [...(u.costAbilities ?? []), ...(u.headerAbilities ?? []), ...u.steps.flatMap((s) => s.abilities ?? []), ...(u.modes?.modes ?? []).flat().flatMap((s) => s.abilities ?? [])]);
    expect([...named].sort((a, b) => a - b)).toEqual(abilities.map((_, i) => i));
  });
});

describe("a grammar-sourced \"or\" trigger has no card-level unit", () => {
  test.each(["Picard, Steadfast Captain", "Reputable Merchant"])("%s: the second record is the first clause's twin, merged", (name) => {
    const units = derive(name).tags.units!;
    expect(units.some((u) => u.clause === 0)).toBe(false);
    expect(units.flatMap((u) => u.read.unread).filter((x) => x.startsWith("unit:"))).toEqual([]);
  });
  test("the twin is counted as merged", () => {
    const f = F["Picard, Steadfast Captain"]!;
    let c: UnitCounts | undefined;
    const g = grammarClauseRecords(f.source as never);
    deriveCardTags(deriveInputOf(f.source as never, "x", "Picard", g.records, undefined, g.readings), { onUnitCounts: (x) => { c = x; } });
    expect(c).toMatchObject({ twinMapped: 1, twinMerged: 1, recordsNoSegment: 0, unknownClause: 0 });
  });
  test("a twin whose actions differ from its partner's is a step of the partner's unit, with the reason", () => {
    const f = F["Reputable Merchant"]!;
    const g = grammarClauseRecords(f.source as never);
    const records = g.records.map((r) => (r.id === 2 ? { ...r, actions: [{ verb: "draw", object: "a card", amount: "1" }] } : r)) as ClauseRecord[];
    let c: UnitCounts | undefined;
    const tags = deriveCardTags(deriveInputOf(f.source as never, "x", "Merchant", records, undefined, g.readings), { onUnitCounts: (x) => { c = x; } });
    expect(c).toMatchObject({ twinMapped: 1, twinMerged: 0, twinByContent: 1 });
    expect(tags.units!.find((u) => u.clause === 1)!.read.unread).toContain("unit: twin record mapped by content");
  });
});

describe("the groups a card's abilities and records fall into", () => {
  const countsOf = (name: string): UnitCounts => {
    const f = F[name]!;
    let counts: UnitCounts | undefined;
    const input = deriveInputOf(f.source as never, name, name, f.canonical);
    deriveCardTags(input, { onUnitCounts: (c) => { counts = c; } });
    return counts!;
  };
  test("Sol Ring: one unit, its one ability on a step", () => {
    expect(countsOf("Sol Ring")).toMatchObject({ units: 1, abilities: 1, attributed: 1, unattributedInUnit: 0, noClause: 0, unknownClause: 0, twinMapped: 0 });
  });
  test("Austere Command: the header's ability was made by no action", () => {
    expect(countsOf("Austere Command")).toMatchObject({ units: 1, abilities: 5, attributed: 4, unattributedInUnit: 1, withModes: 1, modeClauses: 4 });
  });
  test("Visage of Dread: a textless twin that repeats its partner is merged, and the partner's unit is on the back face", () => {
    expect(countsOf("Visage of Dread // Dread Osseosaur")).toMatchObject({ units: 3, twinMapped: 1, twinMerged: 1, attributed: 5, faceMismatch: 0 });
  });
  test("an ability with no printed clause (Ascend's implied one) gets the card-level unit, never dropped", () => {
    const f = F["Sol Ring"]!;
    const tags = deriveCardTags(deriveInputOf({ ...f.source, keywords: [...((f.source.keywords as string[]) ?? []), "Ascend"] } as never, "x", "Sol Ring", f.canonical));
    const unit0 = tags.units!.find((u) => u.clause === 0)!;
    expect(unit0.read).toEqual({ complete: false, unread: ["op: city-blessing", "bundle: unattributed ability"] });
    expect(unit0.steps.flatMap((s) => s.abilities ?? [])).toEqual([tags.abilities.length - 1]);
  });
});

/** CF1 task 3-4: cost apart from the steps, `mana`, `may`, the stored unless, and the amounts the records state. The fixtures' oracle text and stored records are quoted in units.fixtures.json. */
describe("cost, mana, may, unless and amounts", () => {
  const unit = (name: string, clause = 1): Unit => derive(name).tags.units!.find((u) => u.clause === clause)!;
  test("Evolving Wilds: the cost is {tap, sacrifice this land}; the sacrifice is no step and its ability is the unit's costAbilities; `tap it` is the put's state", () => {
    const u = unit("Evolving Wilds");
    expect(u.cost).toEqual({ tap: true, sacrifice: [{ amount: "1", subject: { self: true } }] });
    expect(u.costAbilities).toEqual([0]);
    expect(u.steps).toEqual([{ op: "search", amount: { fixed: 1 }, abilities: [1] }, { op: "put", state: { tapped: true }, abilities: [2] }, { op: "shuffle", abilities: [3] }]);
  });
  test("Fertilid: the removed counter is the cost", () => {
    const u = unit("Fertilid", 2);
    expect(u.cost).toMatchObject({ mana: "{1}{G}", removeCounter: [expect.anything()] });
    expect(u.costAbilities).toEqual([1]);
  });
  test("Treasure: sacrifice self and tap are the cost, the mana is the step", () => {
    const u = unit("Treasure (token)");
    expect(u.cost).toMatchObject({ tap: true });
    expect(u.mana).toBe(true);
    expect(u.steps.map((s) => s.op)).toEqual(["add-mana"]);
  });
  test("Big Score: the clause is the spell's additional cost (#1993, CR 118.8): `additional`, no step, its ability the cost's", () => {
    const u = unit("Big Score");
    expect(u.cost).toBeUndefined();
    expect(u.additional).toEqual({ discard: [{ amount: "1", subject: { control: "you", token: null } }] });
    expect(u.steps).toEqual([]);
    expect(u.costAbilities).toEqual([0]);
  });
  test("Sol Ring is a mana ability; a creature spell's trigger and Austere Command are not", () => {
    expect(unit("Sol Ring").mana).toBe(true);
    expect(unit("Sol Ring").cost).toEqual({ tap: true });
    expect(unit("Austere Command", 1).mana).toBeUndefined();
    expect(unit("Rhystic Study").mana).toBeUndefined();
  });
  test("Rhystic Study: draw is may, unless the player the trigger names pays {1}", () => {
    expect(unit("Rhystic Study").steps).toEqual([{ op: "draw", may: true, amount: { fixed: 1 }, when: { kind: "unless-pays", payer: "that-player", cost: { mana: "{1}" } }, abilities: [0] }]);
  });
  test("Artisan of Kozilek: return is may; the amount is not stated", () => {
    expect(unit("Artisan of Kozilek").steps).toEqual([{ op: "return", may: true, abilities: [0] }]);
  });
  test("Braids: the stored sacrifice is may (the record has it), the draw and the life loss are not; the opponents' sacrifice is not in the record (CF4)", () => {
    expect(unit("Braids, Arisen Nightmare").steps).toEqual([
      { op: "sacrifice", may: true, abilities: [0] }, { op: "draw", unread: ["counted amount"], abilities: [1] }, { op: "lose-life", unread: ["counted amount"], abilities: [2] }]);
  });
  test("Faithless Looting: draw 2 and discard 2 are fixed amounts", () => {
    expect(unit("Faithless Looting").steps).toEqual([{ op: "draw", amount: { fixed: 2 }, abilities: [0] }, { op: "discard", amount: { fixed: 2 }, abilities: [1] }]);
  });
  test("X: Stroke of Genius draws X", () => {
    expect(unit("Stroke of Genius").steps).toEqual([{ op: "draw", amount: { x: true }, abilities: [0] }]);
  });
  test("per opponent: Goblin Goliath makes a token for each opponent you have", () => {
    expect(unit("Goblin Goliath").steps).toEqual([{ op: "create", amount: { count: "opponents" }, abilities: [0] }]);
  });
  test("a printed count that is not the number of opponents (\"for each creature your opponents control\") is NOT an amount: the step says it is unread", () => {
    const row = deriveCardTags(deriveInputOf({ ...F["Stroke of Genius"]!.source, oracleText: "You gain 1 life for each creature your opponents control." } as never, "x", "Riot", [{ id: 1, abilityType: "spell", actions: [{ verb: "gain-life", object: "you", amount: "1 for each creature your opponents control", optional: false }] }] as never));
    expect(row.units![0]!.steps[0]).toMatchObject({ op: "gain-life", unread: ["counted amount"] });
    expect(row.units![0]!.steps[0]!.amount).toBeUndefined();
  });
});

describe("ops", () => {
  test("a stored verb is its op through the shared alias table; a verb with no op keeps its name", () => {
    expect(opOf("investigate")).toEqual({ op: "create" });
    expect(opOf("create-token")).toEqual({ op: "create" });
    expect(opOf("exiled")).toEqual({ op: "exile" });
    expect(opOf("deal-damage")).toEqual({ op: "damage" });
    expect(opOf("draw")).toEqual({ op: "draw" });
    expect(opOf("grant-ability")).toEqual({ op: "other", verb: "grant-ability" });
    expect(opOf("cost-modify")).toEqual({ op: "other", verb: "cost-modify" });
  });
  test("the Op list is the spec's closed list of action verbs, plus other", () => {
    expect([...OPS]).toEqual(["draw", "discard", "sacrifice", "destroy", "exile", "create", "search", "put", "return", "add-mana", "gain-life", "lose-life", "damage",
      "add-counter", "remove-counter", "tap", "untap", "mill", "scry", "surveil", "shuffle", "pay", "reveal", "land-play", "proliferate", "other"]);
  });
});

describe("reindexUnits: the keyword-grant fold runs after the units are built", () => {
  test("a step is re-pointed at its ability's new place, and a folded-away ability leaves the step", () => {
    const a = { kind: "static" } as never, b = { kind: "triggered" } as never, c = { kind: "activated" } as never;
    const units: Unit[] = [{ clause: 1, kind: "static", steps: [{ op: "draw", abilities: [0, 1] }, { op: "create", abilities: [1] }, { op: "tap" }, { op: "mill", abilities: [2] }], read: { complete: false, unread: ["op: other"] } }];
    const out = reindexUnits(units, [a, b, c], [a, c]);
    expect(out[0]!.steps).toEqual([{ op: "draw", abilities: [0] }, { op: "create" }, { op: "tap" }, { op: "mill", abilities: [1] }]);
    expect(reindexUnits(units, [a, b, c], [a, b, c])).toBe(units);
  });
});

/** THE SCHEMA, ENUMERATED. A key added to `Unit`, `Step` or `Cond` is a type error here until it is named, and a runtime key not listed fails the second test: the card form ships in every row, so a field is a decision. */
describe("the card-form schema is pinned", () => {
  const UNIT_KEYS: Record<keyof Unit, true> = { additional: true, clause: true, face: true, kind: true, functionsIn: true, cost: true, costAbilities: true, mana: true, modes: true, headerAbilities: true, trigger: true, limits: true, header: true, counted: true, steps: true, read: true };
  const LIMIT_KEYS: Record<keyof UnitLimits, true> = { timing: true, perTurn: true, loyalty: true, if: true, doOnce: true, tokenMade: true, on: true };
  const STEP_KEYS: Record<keyof Step, true> = { op: true, back: true, verb: true, unread: true, who: true, chooser: true, object: true, target: true, upTo: true, amount: true, from: true, to: true, position: true, random: true, share: true, each: true, instead: true, on: true, or: true, whole: true, look: true, exile: true, colors: true, state: true, duration: true, may: true, when: true, abilities: true };
  const COND_KINDS: Record<Cond["kind"], true> = { "if-did": true, "unless-pays": true, otherwise: true, "when-you-do": true };
  test("the declared keys", () => {
    expect(Object.keys(LIMIT_KEYS).sort()).toEqual(["doOnce", "if", "loyalty", "on", "perTurn", "timing", "tokenMade"]);
    expect(Object.keys(UNIT_KEYS).sort()).toEqual(["additional", "clause", "cost", "costAbilities", "counted", "face", "functionsIn", "header", "headerAbilities", "kind", "limits", "mana", "modes", "read", "steps", "trigger"]);
    expect(Object.keys(STEP_KEYS).sort()).toEqual(["abilities", "amount", "back", "chooser", "colors", "duration", "each", "exile", "from", "instead", "look", "may", "object", "on", "op", "or", "position", "random", "share", "state", "target", "to", "unread", "upTo", "verb", "when", "who", "whole"]);
    expect(Object.keys(COND_KINDS).sort()).toEqual(["if-did", "otherwise", "unless-pays", "when-you-do"]);
  });
  test("the keys CF1 task 2 writes, over every fixture card: no default, nothing outside the declared set", () => {
    const unitKeys = new Set<string>(), stepKeys = new Set<string>(), readKeys = new Set<string>(), modesKeys = new Set<string>(), triggerKeys = new Set<string>(), limitKeys = new Set<string>(), faceKeys = new Set<string>();
    for (const name of Object.keys(F)) for (const fc of derive(name).tags.faces ?? []) Object.keys(fc).forEach((k) => faceKeys.add(k));
    for (const name of Object.keys(F)) for (const u of derive(name).tags.units!) {
      Object.keys(u.limits ?? {}).forEach((k) => limitKeys.add(k));
      Object.keys(u).forEach((k) => unitKeys.add(k)); Object.keys(u.read).forEach((k) => readKeys.add(k));
      for (const s of [...u.steps, ...(u.modes?.modes ?? []).flat()]) Object.keys(s).forEach((k) => stepKeys.add(k));
      Object.keys(u.modes ?? {}).forEach((k) => modesKeys.add(k)); Object.keys(u.trigger ?? {}).forEach((k) => triggerKeys.add(k));
    }
    expect([...unitKeys].sort()).toEqual(["additional", "clause", "cost", "costAbilities", "counted", "face", "functionsIn", "header", "headerAbilities", "kind", "limits", "mana", "modes", "read", "steps", "trigger"]);
    expect([...stepKeys].sort()).toEqual(["abilities", "amount", "from", "may", "object", "op", "position", "random", "state", "to", "unread", "upTo", "verb", "when"]);
    expect([...modesKeys].sort()).toEqual(["choose", "min", "modes", "upTo"]);
    // CF3a: the trigger's own limits (`oncePerTurn`, `firstEachTurn`) are written by the cards that print them; the unit's `limits` keys are the closed set below.
    expect([...triggerKeys].sort()).toEqual(["actor", "events", "firstEachTurn", "oncePerTurn", "self"]);
    // (`tokenMade` is on Idol of Oblivion alone, which is no row of this fixture: its own test is below.)
    expect([...limitKeys].sort()).toEqual(["doOnce", "if", "loyalty", "perTurn", "timing"]);
    expect([...faceKeys].sort()).toEqual(["face", "keywords"]);
    // `read.source` equals the row's `clauseSource`, which ships: not written.
    expect([...readKeys].sort()).toEqual(["complete", "unread"]);
  });
});

/** CF1 task 5: modes (CR 700.2), `functionsIn`, self on effect subjects, and the trigger. Oracle text and stored records are quoted in units.fixtures.json (Mongo, 2026-12-16). */
describe("modes, functionsIn, self and the trigger", () => {
  const unit = (name: string, clause = 1): Unit => derive(name).tags.units!.find((u) => u.clause === clause)!;
  const ops = (steps: Step[]): string[] => steps.map((s) => (s.op === "other" ? `other:${s.verb}` : s.op));
  test("Austere Command: choose two of four destroy modes, one unit, the header's own ability is headerAbilities", () => {
    const u = unit("Austere Command");
    expect(u.modes!.choose).toBe(2);
    expect(u.modes!.upTo).toBeUndefined();
    expect(u.modes!.modes.map(ops)).toEqual([["destroy"], ["destroy"], ["destroy"], ["destroy"]]);
    expect(u.modes!.modes.map((m) => m[0]!.abilities)).toEqual([[1], [2], [3], [4]]);
    expect(u.headerAbilities).toEqual([0]);
    expect(u.steps).toEqual([]);
    expect(derive("Austere Command").tags.units!.map((x) => x.clause)).toEqual([1]);
  });
  test("one or more: up to every mode, at least one (Rankle's Prank); one or both is two modes, at least one (Subtle Strike)", () => {
    expect(unit("Rankle's Prank").modes).toMatchObject({ choose: 3, upTo: true, min: 1 });
    expect(unit("Rankle's Prank").modes!.modes.map(ops)).toEqual([["discard"], ["lose-life"], ["sacrifice"]]);
    expect(unit("Subtle Strike").modes).toMatchObject({ choose: 2, upTo: true, min: 1 });
  });
  test("up to one, under a trigger header (Ravager Wurm): choose 1 upTo, the header is the triggered unit, the modes are its steps, and the trigger is the card's own enter", () => {
    const u = unit("Ravager Wurm", 2);
    expect(u.kind).toBe("triggered");
    expect(u.modes).toMatchObject({ choose: 1, upTo: true });
    expect(u.modes!.modes.map(ops)).toEqual([["other:fight"], ["destroy"]]);
    expect(u.trigger).toEqual({ events: ["enters"], self: true, actor: "you" });
    expect(derive("Ravager Wurm").tags.units!.map((x) => x.clause)).toEqual([2]);
  });
  test("a header whose words are not a plain choice keeps its modes as units and says so (Call Damage Control: 'Choose up to two. Return those cards ...')", () => {
    const units = derive("Call Damage Control").tags.units!;
    expect(units.map((x) => x.clause)).toEqual([1, 2, 3, 4, 5]);
    expect(units[0]!.modes).toBeUndefined();
    expect(units.map((x) => x.read.unread[0])).toEqual(["kind: modal", "kind: modal", "kind: modal", "kind: modal", "kind: modal"]);
  });
  test("chooseOf: the words that are a choice, and the words that are not (never a wrong choose)", () => {
    expect(chooseOf("Choose one —", 3)).toEqual({ choose: 1 });
    expect(chooseOf("Choose two", 4)).toEqual({ choose: 2 });
    expect(chooseOf("When this creature enters, choose up to one —", 2)).toEqual({ choose: 1, upTo: true });
    expect(chooseOf("Choose any number", 4)).toEqual({ choose: 4, upTo: true });
    expect(chooseOf("Choose one or more —", 3)).toEqual({ choose: 3, upTo: true, min: 1 });
    expect(chooseOf("Choose one or both —", 2)).toEqual({ choose: 2, upTo: true, min: 1 });
    expect(chooseOf("Choose one or both —", 3)).toBeUndefined();
    expect(chooseOf("Choose three —", 2)).toBeUndefined();
    expect(chooseOf("Choose one at random —", 2)).toBeUndefined();
    expect(chooseOf("Choose X —", 2)).toBeUndefined();
    expect(chooseOf("Choose two. You may choose the same mode more than once.", 3)).toBeUndefined();
    expect(chooseOf("Whenever you attack, you may choose one —", 2)).toBeUndefined();
    expect(chooseOf("An opponent chooses one —", 2)).toBeUndefined();
  });
  test("a costed mode (Entwine) keeps its modes and says `later: additional-cost`; the choose is still the printed one", () => {
    const u = unit("Road of Return");
    expect(u.modes!.choose).toBe(1);
    expect(u.read.unread).toContain("later: additional-cost");
  });
  test("Artisan of Kozilek: the cast trigger functions on the stack; Blasphemous Act's own cost modifier does; a battlefield trigger writes nothing", () => {
    expect(unit("Artisan of Kozilek").functionsIn).toEqual(["stack"]);
    expect(unit("Artisan of Kozilek").trigger).toEqual({ events: ["cast"], self: true, actor: "you" });
    expect(unit("Blasphemous Act").functionsIn).toEqual(["stack"]);
    expect(unit("Blasphemous Act", 2).functionsIn).toBeUndefined();
    expect(unit("Jet Medallion").functionsIn).toBeUndefined();
    expect(unit("Rhystic Study").functionsIn).toBeUndefined();
    expect(unit("Rhystic Study").trigger).toMatchObject({ events: ["cast"] });
    expect(unit("Rhystic Study").trigger!.self).toBeUndefined();
  });
  test("Tireless Tracker: the second trigger's counter goes on the card itself (the stored object is a class, the grammar read self); the landfall trigger is not self", () => {
    expect(derive("Tireless Tracker").fromGrammar).toBe(false);
    expect(unit("Tireless Tracker", 2).steps[0]).toMatchObject({ op: "add-counter", object: "self" });
    expect(unit("Tireless Tracker", 2).trigger!.self).toBeUndefined();
    expect(unit("Tireless Tracker", 1).steps[0]!.object).toBeUndefined();
    expect(unit("Tireless Tracker", 1).trigger!.self).toBeUndefined();
  });
  test("Fertilid: the removed counter is the cost, not a self step; the enter counters are", () => {
    expect(unit("Fertilid", 2).steps.map((s) => s.object)).toEqual([undefined, undefined, undefined]);
    expect(unit("Fertilid", 1).steps[0]).toMatchObject({ op: "add-counter", object: "self" });
  });
  test("a granted clause's \"this creature\" is the grantee: the quoted ability's steps are not self (Frying Pan clause 3, Sorcerer's Wand)", () => {
    expect(unit("Field-Tested Frying Pan", 3).steps.map((s) => s.object)).toEqual([undefined]);
    expect(unit("Sorcerer's Wand", 2).steps.map((s) => s.object)).toEqual([undefined, undefined]);
    // ...while the Equipment's own enter trigger attaches itself.
    expect(unit("Field-Tested Frying Pan", 1).steps.map((s) => s.object)).toEqual([undefined, undefined, "self"]);
  });
  test("counts: modes, stack, self steps, triggers", () => {
    const c = (name: string): UnitCounts => { const f = F[name]!; let out: UnitCounts | undefined; deriveCardTags(deriveInputOf(f.source as never, name, name, f.canonical), { onUnitCounts: (x) => { out = x; } }); return out!; };
    expect(c("Austere Command")).toMatchObject({ withModes: 1, modeClauses: 4, modesUnparsed: 0 });
    expect(c("Call Damage Control")).toMatchObject({ withModes: 0, modesUnparsed: 1, modeUnitsUnparsed: 4 });
    expect(c("Artisan of Kozilek")).toMatchObject({ stackUnits: 1, stackBySelfCast: 1, triggerUnits: 1, selfTriggers: 1 });
    expect(c("Blasphemous Act")).toMatchObject({ stackUnits: 1, stackByOwnCost: 1, selfSteps: 1 });
    expect(c("Road of Return")).toMatchObject({ modeCosted: 1 });
  });
});

/** THE RESIDUE CHECK, GOLDEN (CF1 task 4): each fixture card's exact `read`, per unit `[clause, complete, unread]`, written from the rules of `residue.ts` and the spec's gap table, NOT from what the code happens to emit. Unit 0 is the card-level unit.
 *  EXCEPTIONS argued: Jet Medallion is expected COMPLETE by the gap table ("none"), but a static cost-mod has no `Step.op` and the card form's `Unit.static` is not written yet, so its step is `other:cost-modify` and rule 4 (`op: <verb>`) holds it
 *  unread until CF3. Evolving Wilds' unclaimed `tap it` is the put's tapped state (`Step.state`), which the unit carries, so it is not a `derive: unclaimed` reason. */
type ReadWant = [number, boolean, string[]];
const READ: Record<string, ReadWant[]> = {
  // Two "may"s, one optional step; "If you do" and "who doesn't" have no structure in CF1; "For each opponent" is a count we do not carry; the model's order is not confirmed; "each opponent may sacrifice ... of their choice" is another player's edict.
  "Braids, Arisen Nightmare": [[1, false, ["link: may", "link: if-did", "link: for-each", "order: unverified", "who: another player performs", "later: counted amount", "filter: no object"]]],
  // The flashback keyword has a cost and no unit of its own: the card-level unit says so.
  "Faithless Looting": [[1, true, []], [0, false, ["keyword: flashback"]]],
  "Evolving Wilds": [[1, true, []]],
  "Sol Ring": [[1, true, []]],
  // "a land you control enters": the land is a qualifier Unit.trigger does not hold
  "Tireless Tracker": [[1, false, ["cond: trigger (header read whole)"]], [2, false, ["cond: trigger (header read whole)"]]],
  // The additional cost is `Unit.additional` (#1993); "this spell" there names what the cost is paid for, not an effect on the card.
  "Big Score": [[1, true, []], [2, true, []]],
  "Rhystic Study": [[1, true, []]],
  "Austere Command": [[1, false, ["filter: no object"]]],
  "Jet Medallion": [[1, false, ["op: cost-modify"]]],
  // "Target player searches" is another player's action; the counter the cost removes is the cost.
  "Fertilid": [[1, true, []], [2, false, ["who: another player performs"]]],
  "Artisan of Kozilek": [[1, false, ["zone: destination", "zone: graveyard"]], [0, false, ["keyword: annihilator"]]],
  "Kamiz, Obscura Oculus": [[1, false, ["op: cant", "op: connive", "op: grant-ability", "later: duration", "filter: combat", "filter: target unread"]]],
  // fixtures of the per-token, order, self and chapter rules
  "Galvanoth": [[1, false, ["link: may", "cond: if", "op: cast", "later: alternative-cost", "zone: library"]]],
  "Aura Graft": [[1, false, ["order: unverified", "op: gain-control", "op: attach"]]],
  "Arc Mage": [[1, false, ["self: unplaced", "later: counted amount"]]],
  "Fall of the Thran": [[2, false, ["kind: chapter", "filter: no object"]], [3, false, ["kind: chapter", "who: another player performs", "zone: destination", "zone: graveyard"]], [0, false, ["derive: unknownTriggers"]]],
};
describe("the residue check: each fixture card's exact read", () => {
  test("every residue-golden card is a fixture card", () => { for (const n of Object.keys(READ)) expect(F[n], n).toBeDefined(); });
  test.each(Object.keys(READ))("%s", (name) => {
    const got = derive(name).tags.units!.map((u): ReadWant => [u.clause, u.read.complete, u.read.unread]);
    expect(got).toEqual(READ[name]);
  });
  test("complete is exactly: nothing unread", () => {
    for (const name of Object.keys(F)) for (const u of derive(name).tags.units!) expect(u.read.complete, `${name} ${u.clause}`).toBe(u.read.unread.length === 0);
  });
  test("the reasons are in the fixed order and the closed vocabulary", () => {
    const FAMILY = ["kind", "link", "cond", "order", "op", "unit", "bundle", "cost", "keyword", "derive", "who", "self", "later", "limits", "zone", "filter"];
    const LINKS = ["may", "if-did", "for-each", "unless", "otherwise", "instead", "or", "record mismatch"];
    for (const name of Object.keys(F)) for (const u of derive(name).tags.units!) {
      const fam = u.read.unread.map((r) => r.split(":")[0]!);
      expect(fam.every((f) => FAMILY.includes(f)), `${name} ${u.clause} ${u.read.unread}`).toBe(true);
      expect([...fam].sort((a, b) => FAMILY.indexOf(a) - FAMILY.indexOf(b))).toEqual(fam);
      for (const r of u.read.unread) if (r.startsWith("link: ")) expect(LINKS).toContain(r.slice(6));
    }
  });
  test("per token: Galvanoth's two 'may's with one optional step is unread; the same text with both optional is not", () => {
    const f = F["Galvanoth"]!;
    const one = deriveCardTags(deriveInputOf(f.source as never, "x", "Galvanoth", f.canonical)).units![0]!;
    expect(one.steps.filter((x) => x.may).length).toBe(1);
    expect(one.read.unread).toContain("link: may");
    // two optional actions for the two printed "may"s: each is a `Step.may`
    const two = f.canonical.map((c) => ({ ...c, actions: (c.actions ?? []).flatMap((a) => [{ ...a, optional: true }, { ...a, optional: true }]) }));
    const both = deriveCardTags(deriveInputOf(f.source as never, "x", "Galvanoth", two)).units![0]!;
    expect(both.steps.filter((x) => x.may).length).toBe(2);
    expect(both.read.unread).not.toContain("link: may");
  });
});

/** CF1 REVIEW FIXES (findings on 56333aac and c852f83e): a reading that is not certain is unread, never a guess. Oracle text and the stored records are quoted in units.fixtures.json (Mongo, 2026-12-16). */
describe("review fixes: self, folded placement, amounts, cost, mana and unless", () => {
  const unit = (name: string, clause = 1): Unit => derive(name).tags.units!.find((u) => u.clause === clause)!;
  const places = (name: string): number[] => derive(name).tags.units!.flatMap((u) => [...(u.costAbilities ?? []), ...(u.headerAbilities ?? []), ...u.steps.flatMap((s) => s.abilities ?? []), ...(u.modes?.modes ?? []).flat().flatMap((s) => s.abilities ?? [])]).sort((a, b) => a - b);
  test("1. 'that creature enters with X additional +1/+1 counters' (Communal Brewing) is not self; 'it enters with' after 'this creature was kicked' (Faerie Squadron) is", () => {
    expect(unit("Communal Brewing", 2).steps[0]!.object).toBeUndefined();
    expect(unit("Communal Brewing", 1).steps[1]!.object).toBe("self");
    expect(unit("Faerie Squadron", 2).steps[0]).toMatchObject({ op: "add-counter", object: "self", amount: { fixed: 2 } });
  });
  test("2. a keyword-grant twin the fold drops moves every ability list: each ability is in exactly one place (Wrench, Lotus Ring)", () => {
    for (const n of ["Wrench", "Lotus Ring"]) expect(places(n), n).toEqual(derive(n).tags.abilities.map((_, i) => i));
    expect(unit("Wrench", 3).costAbilities).toEqual([3]);
  });
  test("2. reindexUnits maps costAbilities, headerAbilities and the steps of every mode", () => {
    const a = {} as never, b = {} as never, c = {} as never, d = {} as never;
    const u: Unit = { clause: 1, kind: "spell", costAbilities: [1], headerAbilities: [2], modes: { choose: 1, modes: [[{ op: "draw", abilities: [3] }], [{ op: "mill", abilities: [1] }]] }, steps: [{ op: "tap", abilities: [0] }], read: { complete: true, unread: [] } };
    const out = reindexUnits([u], [a, b, c, d], [a, c, d])[0]!;
    expect(out.costAbilities).toBeUndefined();
    expect(out.headerAbilities).toEqual([1]);
    expect(out.modes!.modes).toEqual([[{ op: "draw", abilities: [2] }], [{ op: "mill" }]]);
    expect(out.steps).toEqual([{ op: "tap", abilities: [0] }]);
    const kept = reindexUnits([{ ...u, costAbilities: [3] }], [a, b, c, d], [a, c, d])[0]!;
    expect(kept.costAbilities).toEqual([2]);
  });
  test("3. 'where X is ...' is a counted amount: unread, no {x}", () => {
    expect(unit("Towering Titan").steps[0]!.amount).toBeUndefined();
    expect(unit("Towering Titan").steps[0]!.unread).toEqual(["counted amount"]);
    expect(unit("Communal Brewing", 2).steps[0]!.amount).toBeUndefined();
    expect(unit("Stroke of Genius").steps[0]!.amount).toEqual({ x: true });
  });
  test("4. an amount counted in its sentence is unread, whatever number the record carries", () => {
    const s = unit("Seasoned Pyromancer").steps;
    expect(s[0]).toMatchObject({ op: "discard", amount: { fixed: 2 } });
    expect(s[2]!.amount).toBeUndefined(); expect(s[2]!.unread).toEqual(["counted amount"]);
    expect(unit("Nahiri's Lithoforming").steps[1]!.amount).toBeUndefined();
    expect(unit("Greasewrench Goblin").steps[0]!.amount).toBeUndefined(); // "Discard up to two cards"
    expect(unit("Pest Infestation").steps[1]!.amount).toBeUndefined(); // "twice X"
    expect(unit("Endless Ranks of HYDRA").steps[0]!.amount).toEqual({ count: "opponents" }); // "For each opponent, you create"
    expect(unit("Braids, Arisen Nightmare").steps[1]!.amount).toBeUndefined(); // "For each opponent who doesn't": a count of the opponents who did not, not of opponents
  });
  test("5. a step is a cost only where its object matches the cost item's too", () => {
    expect(unit("Sandstone Deadfall").steps.map((s) => s.op)).toEqual(["destroy"]);
    expect(unit("Sandstone Deadfall").costAbilities).toEqual([0, 1]);
    expect(unit("Urborg Panther", 2).steps.map((s) => s.op)).toEqual(["search", "put", "shuffle"]);
    expect(unit("Mazemind Tome").steps.map((s) => s.op)).toEqual(["scry"]);
    // Memory Vessel's cost is "Exile this artifact"; the effect "Each player exiles the top seven" is a step, and the unit says the cost was not matched
    expect(unit("Memory Vessel").steps[0]!.op).toBe("exile");
    expect(unit("Memory Vessel").read.unread).toContain("cost: unsettled");
    for (const n of ["Wrench", "Sandstone Deadfall", "Urborg Panther", "Mazemind Tome"]) expect(places(n), n).toEqual(derive(n).tags.abilities.map((_, i) => i));
  });
  test("6. mana is an activated ability's; unless-pays needs the printed 'unless' on that step", () => {
    expect(unit("Shrine of Boundless Growth", 2).mana).toBeUndefined();
    expect(unit("Mana Vault", 4).mana).toBe(true);
    expect(unit("Mana Vault", 2).steps[0]!.when).toBeUndefined();
    expect(unit("Mana Vault", 2).read.unread).toContain("link: if-did");
    expect(unit("Silence the Echo").steps[0]!.when).toBeUndefined();
    expect(unit("Silence the Echo").read.unread).toContain("link: or");
    expect(unit("Rhystic Study").steps[0]!.when).toMatchObject({ kind: "unless-pays" });
  });
  test("6. 'X unless you discard Y' filed as an optional step of its own: the printed 'may' count does not match", () => {
    for (const n of ["Thirst for Discovery", "Body Snatcher"]) expect(unit(n).read.unread, n).toEqual(expect.arrayContaining(["link: may", "link: unless"]));
  });
});

/** CF1 PRECISION FIXES (Opus branch review of 4f242ff4): a complete unit omits no printed fact whose ABSENCE the schema reads as a meaning (no `who` is you, no `when` is unconditional, no `duration` is permanent). Oracle text is quoted in units.fixtures.json
 *  (Mongo, 2026-12-17); each case below was `read.complete: true` before this block. */
describe("precision fixes: an absent field is never read as its default", () => {
  const read = (name: string, clause: number) => derive(name).tags.units!.find((u) => u.clause === clause)!.read;
  const CASES: [string, number, string[]][] = [
    // who: a drain by another player was exempt because the ability's subject says who, but `Step.who` is never written
    ["Massacre Wurm", 2, ["who: another player performs"]],
    ["Bolas's Citadel", 3, ["who: another player performs"]],
    ["Fell Specter", 3, ["who: another player performs"]],
    ["Inalla, Archmage Ritualist", 2, ["who: another player performs"]],
    // who words the census WHO_RE does not know
    ["Cabal Conditioning", 1, ["who: another player performs"]],
    ["Tales of the Ancestors", 1, ["who: another player performs"]],
    ["Necrogen Rotpriest", 2, ["who: another player performs"]],
    // counted amounts: the ability scales, the unit carries no amount
    ["An-Havva Inn", 1, ["later: counted amount"]],
    ["Dire Fleet Ravager", 2, ["who: another player performs", "later: counted amount"]],
    // printed conditions
        ["Plan the Heist", 1, ["cond: if"]],
    ["Fabled Passage", 1, ["cond: if"]],
    ["Skitterbeam Battalion", 3, ["cond: if"]],
    // durations the census table lacks
    ["Conclave Tribunal", 2, ["later: duration"]],
    ["Palace Jailer", 2, ["later: duration"]],
    // "you may choose not to untap" is a denial, not a self-untap
    ["Vedalken Shackles", 1, ["later: untap-denial"]],
    // {E} is energy, not mana; a spend restriction is a rider the step does not carry
    ["Glint-Sleeve Siphoner", 2, ["op: energy"]],
    ["Abstract Paintmage", 1, ["later: mana-restriction"]],
  ];
  test.each(CASES)("%s clause %i is unread: %j", (name, clause, reasons) => {
    const r = read(name, clause);
    expect(r.complete).toBe(false);
    for (const x of reasons) expect(r.unread).toContain(x);
  });
  // the stratified precision sample (seed 616) found these complete units wrong: each is unread now
  const SAMPLE_CASES: [string, number, string[]][] = [
    // two abilities made one step each from a two-event trigger: the unit would read as both counters at both events
    ["Shrine of Piercing Vision", 1, ["bundle: duplicate step"]],
    // a trigger's subject qualifier ("first spell with {X} each turn", "a spell that targets", "another Dragon") is not in Unit.trigger
    ["Zimone, Infinite Analyst", 2, ["cond: trigger"]],
    ["Brigone, Soldier of Meletis", 2, ["cond: trigger"]],
    ["Vanguard of Brimaz", 2, ["cond: trigger"]],
    // "tapped and attacking" and "enter untapped" are entry states no step carries
    ["Falconer Adept", 1, ["later: entry-state"]],
    ["Spelunking", 2, ["later: entry-state"]],
    // an energy payment is a cost the unit does not carry
    ["Whirler Virtuoso", 2, ["cost: energy"]],
    ["Bespoke Battlewagon", 2, ["cost: energy"]],
    // a mode's pip weight, and a choice the effect refers back to ("the chosen type")
    ["Season of Weaving", 4, ["later: mode-cost"]],
    ["Season of Gathering", 3, ["later: mode-cost", "later: choice"]],
    // a constraint on which targets, and the controller choosing
    ["Run Away Together", 1, ["filter: shared-controller"]],
    ["Barrin's Spite", 1, ["filter: shared-controller", "who: another player performs"]],
    // a delayed timing
    ["Quicksilver Behemoth", 2, ["later: delayed"]],
    // a unit with no step carries nothing: complete only for a bare keyword list
    ["Clutch of Currents", 2, ["unit: no step"]],
    ["Rootwire Amalgam", 1, ["unit: no step"]],
    ["Rushed Rebirth", 1, ["unit: no step"]],
    ["Joraga Treespeaker", 5, ["unit: no step"]],
    ["Swell of Courage", 2, ["unit: no step"]],
    // the second stratified sample (seed 617): a trigger's extra condition, a nested delayed trigger, an ability that works from the hand, an "X plus N" amount
    ["Merchant Ship", 2, ["cond: trigger"]],
    ["Tawnos's Coffin", 2, ["op: note"]],
    ["Redoubled Stormsinger", 3, ["later: delayed"]],
    ["Piercing Rays", 2, ["zone: functions"]],
    ["Vitalizing Cascade", 1, ["later: counted amount"]],
    // the third sample (seed 618): "create X tokens" stored as one, a reminder's "only once", a trigger's recipient, source zone, "the end step" (every turn's), "while it's exiled"
        ["Aerial Doombot", 2, ["later: timing-limit"]],
    ["Dissipation Field", 1, ["cond: trigger"]],
    ["Devoted Grafkeeper // Departed Soulkeeper", 2, ["cond: trigger"]],
    ["Spark Elemental", 2, ["cond: trigger (header read whole)"]],
    ["Aeon Chronicler", 3, ["cond: trigger"]],
    // the fourth sample (seed 619): the trigger header is now an ALLOW-list (a plain self event, "you cast a spell", "at the beginning of your upkeep"); anything else is unread
    ["Zndrsplt, Eye of Wisdom", 3, ["cond: trigger"]],
    ["Muerra, Trash Tactician", 2, ["cond: trigger"]],
    ["Sleeping Potion", 4, ["cond: trigger"]],
    ["Psychic Impetus", 3, ["cond: trigger"]],
    ["Departed Deckhand", 1, ["cond: trigger"]],
    ["Swarmborn Giant", 1, ["cond: trigger"]],
    // an exert cost, "its counters", "at random"
    ["Oasis Ritualist", 2, ["cost: exert"]],
    ["Enduring Bondwarden", 2, ["later: counted amount"]],
    // E5b-F6 T9: its "discard a card at random" is a random discard step now (CR 701.9b), so `later: random` is gone; the unit stays unread for the return to hand (`zone: destination`)
    ["Hanabi Blast", 1, ["zone: destination"]],
    // the fifth sample (seed 620): a die-roll table row, and "This ability costs {1} less"
    ["Scion of Stygia", 3, ["cond: roll"]],
    ["Hylda's Crown of Winter", 1, ["later: cost-change"]],
    // the sixth sample (seed 621): "during each other player's untap step" is a timing no step carries
    ["Ohabi Caleria", 2, ["later: timing"]],
    // the independent re-check (seed 90417): a step is complete only when its object is accounted for
    ["Cast Down", 1, ["filter: target unread"]],
    ["Mandate of Abaddon", 1, ["filter: no object"]],
    ["Hurkyl's Recall", 1, ["filter: target unread"]],
    // a trigger on the card itself: "sacrifice it" is the card or it is unplaced
    ["Gateway Plaza", 2, ["self: unplaced"]],
    ["Alabaster Dragon", 2, ["self: unplaced"]],
    ["Rasputin Dreamweaver", 1, ["self: unplaced"]],
    // a cost the segmenter left in a static clause, and the energy payments
    ["Devoted Druid", 2, ["cost: unsplit"]],
    ["Attunement", 1, ["cost: unsplit"]],
    ["The Golden Throne", 2, ["cost: unsplit"]],
    ["Geyser Leaper", 2, ["cost: unsplit"]],
    ["HELIOS One", 3, ["cost: energy"]],
    ["Fire Nation Turret", 3, ["cost: unsettled"]],
    // the segmenter strips the ability word: the marker is what says "only once"
    ["Loot, the Pathfinder", 2, ["later: timing-limit"]],
    ["Loot, the Pathfinder", 3, ["later: timing-limit"]],
    ["Mai, Jaded Edge", 2, ["later: timing-limit"]],
    ["Greenbelt Guardian", 2, ["later: timing-limit"]],
    ["Pride of the Clouds", 3, ["later: timing-limit", "zone: functions"]],
    // divided or distributed amounts
    ["Inferno Titan", 2, ["later: counted amount"]],
    ["Case of the Trampled Garden", 1, ["later: counted amount"]],
    // a counter of no stated kind
    ["Fume Spitter", 1, ["filter: counter kind"]],
    ["Virulent Wound", 1, ["filter: counter kind"]],
    ["Ursine Fylgja", 1, ["filter: counter kind"]],
    ["Royal Warden", 1, ["later: entry-state"]],
    // keywords with a parameter that no keyword table holds yet
    ["Blast-Furnace Hellkite", 1, ["keyword: offering"]],
    ["Silvar, Devourer of the Free", 1, ["keyword: partner"]],
    ["Space Beleren", 1, ["keyword: space sculptor"]],
    ["Anthropede", 2, ["link: or"]],
    ["Stasis", 1, ["later: untap-denial"]],
    ["Victory Chimes", 2, ["who: another player performs"]],
    ["Seasoned Buttoneer", 1, ["op: open"]],
    ["Labyrinth of Skophos", 2, ["op: remove-from-combat"]],
    // the leak families the precision sample named (seed 622)
    ["Sink into Stupor // Soporific Springs", 1, ["filter: target unread"]],
    ["Banish into Fable", 2, ["filter: target unread"]],
    ["Estrid, the Masked", 2, ["later: token-definition"]],
    ["Jace, Cunning Castaway", 2, ["later: token-definition"]],
    ["Goliath Hatchery", 1, ["keyword: toxic"]],
    ["Hoverguard Sweepers", 2, ["later: counted amount"]],
    // found by the reviewer's population scripts on the first 618 dump
    ["Diabolic Servitude", 3, ["filter: no object"]],
    ["Melira, the Living Cure", 2, ["unit: no step"]],
    // a mid-sentence "when ..." sets up a delayed or reflexive trigger the unit does not carry
    ["Tatsumasa, the Dragon's Fang", 2, ["later: delayed"]],
    ["Stangg", 1, ["later: delayed"]],
    // independent re-check of 619 (seed 48213): families of complete units that misstate their card
    ["Hex", 1, ["filter: target unread"]],
    ["By Force", 1, ["filter: target unread"]],
    ["Icy Blast", 1, ["filter: target unread"]],
    ["Aether Gale", 1, ["filter: target unread"]],
    ["Oblivion Ring", 1, ["filter: target unread"]],
    ["Fiend Hunter", 1, ["filter: target unread"]],
    ["Marshal of Zhalfir", 2, ["filter: target unread"]],
    ["Fleet Captain Christopher Pike", 1, ["filter: target unread"]],
    ["Fleet Captain Christopher Pike", 2, ["filter: target unread"]],
    // independent judge of 620 (seed 51877) and its scans: refusals
    ["Tooth and Claw", 1, ["later: token-definition"]],
    ["Sliversmith", 1, ["later: token-definition"]],
    ["Tolsimir, Friend to Wolves", 1, ["later: token-definition"]],
    ["Doctor Doom", 1, ["later: token-definition"]],
    ["Phoenix of Ash", 4, ["cond: if"]],
    ["Ox of Agonas", 3, ["cond: if"]],
    ["Woe Strider", 4, ["cond: if"]],
    ["Chainweb Aracnir", 4, ["cond: if"]],
    ["Tekuthal, Inquiry Dominus", 3, ["cost: unsplit"]],
    ["Soul Diviner", 1, ["cost: unsplit"]],
    ["The Archimandrite", 3, ["cost: unsplit"]],
    ["Chandra's Regulator", 2, ["cost: unsplit"]],
    ["Malevolent Noble", 1, ["cost: unsplit"]],
    ["Nivmagus Elemental", 1, ["zone: stack"]],
    ["Fierce Retribution", 2, ["keyword: cleave"]],
    ["Alchemist's Retrieval", 2, ["keyword: cleave"]],
    ["Lunar Rejection", 2, ["keyword: cleave"]],
    ["Ambulatory Edifice", 1, ["op: pay"]],
    ["Halo Forager", 2, ["op: pay"]],
    ["Jeweled Amulet", 2, ["op: mana-unread"]],
    ["Cytoplast Root-Kin", 3, ["op: move-counter"]],
    ["Simic Fluxmage", 2, ["op: move-counter"]],
    ["Case of the Gateway Express", 1, ["self: other source"]],
    ["Asmoranomardicadaistinaculdacar", 3, ["self: other source"]],
    ["Smaug (token)", 2, ["later: counted amount"]],
    ["Ant-Man's Army", 1, ["link: or"]],
    ["Incremental Growth", 1, ["filter: no object"]],
    ["Muraganda Raceway", 3, ["cond: marker"]],
    ["Fearless Liberator", 1, ["cond: marker"]],
    ["Enclave Cryptologist", 4, ["kind: after-level"]],
    ["Enclave Cryptologist", 7, ["kind: after-level"]],
    ["Grafted Skullcap", 1, ["cond: trigger"]],
    ["Well of Ideas", 3, ["cond: trigger"]],
    ["Slime Molding", 1, ["later: token-definition"]],
    ["Applied Geometry", 1, ["later: token-definition"]],
    ["Transmutation Font", 1, ["later: token-definition"]],
    ["Sparkspitter", 1, ["later: token-definition"]],
    ["Succumb to the Cold", 1, ["later: counted amount"]],
    ["Counterintelligence", 1, ["later: counted amount"]],
    ["Sorin Markov", 2, ["op: set-life"]],
    ["Soulgorger Orgg", 2, ["later: counted amount"]],
    ["Breakthrough", 1, ["later: counted amount"]],
    ["Loamcrafter Faun", 1, ["later: counted amount"]],
    ["Me, the Immortal", 1, ["filter: counter kind"]],
    ["Visions", 1, ["who: another player performs"]],
    ["River Song", 1, ["kind: static-effect"]],
    ["Veil of Secrecy", 2, ["keyword: splice"]],
  ];
  test.each(SAMPLE_CASES)("%s clause %i is unread: %j", (name, clause, reasons) => {
    const r = read(name, clause);
    expect(r.complete).toBe(false);
    for (const x of reasons) expect(r.unread).toContain(x);
  });
  // objects that need one of several reasons (the reading that applies depends on how the record stored the target)
  test.each([["Shriekmaw", 2], ["Excoriate", 1], ["Major Teroh", 2], ["Austere Command", 1]] as [string, number][])("%s clause %i has no accounted object", (name, clause) => {
    const r = read(name, clause);
    expect(r.complete).toBe(false);
    expect(r.unread.some((x) => x === "filter: target unread" || x === "filter: no object")).toBe(true);
  });
  // a token the tables cover, or whose keywords the record carries, is not refused
  test.each([["Gold Pan", 1], ["Resolute Reinforcements", 2], ["Bitterblossom", 1]] as [string, number][])("%s clause %i stays complete", (name, clause) => {
    expect(read(name, clause)).toEqual({ complete: true, unread: [] });
  });
  test.each([["Mikaeus, the Lunarch", 3], ["Muraganda Raceway", 2]] as [string, number][])("%s clause %i stays complete", (name, clause) => {
    expect(read(name, clause)).toEqual({ complete: true, unread: [] });
  });
  // an opponent trigger carries its actor: the grammar writes "opp" where the model writes "opponent"
  test.each([["Rhystic Study", 1], ["Consecrated Sphinx", 2], ["Taurean Mauler", 2], ["Ishai, Ojutai Dragonspeaker", 2]] as [string, number][])("%s clause %i trigger actor is each-opponent", (name, clause) => {
    expect(derive(name).tags.units!.find((u) => u.clause === clause)!.trigger?.actor).toBe("each-opponent");
  });
  test("a target the record covers stays complete (Craterize)", () => { expect(read("Craterize", 1)).toEqual({ complete: true, unread: [] }); });
  test("a bare keyword clause, a modal header and a plain trigger stay complete", () => {
    expect(read("Falconer Adept", 1).unread).not.toContain("cond: trigger");
    expect(read("Galadriel, Gift-Giver", 1).unread).not.toContain("unit: no step");
  });
  test("Niko Aris's 'create X Shard tokens' is an X amount, and clause 5 is a plain one", () => {
    expect(derive("Niko Aris").tags.units!.find((u) => u.clause === 1)!.steps[0]!.amount).toEqual({ x: true });
    expect(read("Niko Aris", 5).unread).not.toContain("later: counted amount");
  });
  test("a plain 'you lose N life' stays complete: the gate is not a blanket refusal", () => {
    // Fell Specter's trigger is an opponent's discard; no card in the fixtures is a pure self-loss, so test the words directly
    expect(whoWords("You lose 2 life.")).toBe(false);
    expect(whoWords("Each opponent loses 2 life.")).toBe(true);
    expect(whoWords("Any number of target players each discard a card.")).toBe(true);
    expect(whoWords("That player gets an additional poison counter.")).toBe(true);
    expect(whoWords("Each player with fewer cards in hand than you draws a card.")).toBe(true);
  });
});

/** CF1b (#1993): the three reading gaps behind E5b's "lost" list. Cards are quoted from Mongo (fixtures dumped 2026-12-17, DERIVE 621). */
describe("CF1b group 1: a printed 'Pay N life' cost settles against the lose-life step it produced", () => {
  const unit = (name: string, clause = 1): Unit => derive(name).tags.units!.find((u) => u.clause === clause)!;
  test("Polluted Delta (grammar) and Scalding Tarn (model answer): the life payment is the cost, not a step, and the amount is carried", () => {
    for (const n of ["Polluted Delta", "Scalding Tarn"]) {
      const u = unit(n);
      expect(u.steps.map((s) => s.op), n).toEqual(["search", "put", "shuffle"]);
      expect(u.cost, n).toMatchObject({ tap: true, life: "1" });
      expect(u.read.unread, n).not.toContain("cost: unsettled");
    }
  });
  test("every ability is still in exactly one place (the lose-life ability is a cost ability)", () => {
    for (const n of ["Polluted Delta", "Scalding Tarn"]) {
      const u = unit(n);
      const placed = [...(u.costAbilities ?? []), ...u.steps.flatMap((s) => s.abilities ?? [])].sort((a, b) => a - b);
      expect(placed, n).toEqual(derive(n).tags.abilities.map((_, i) => i));
    }
  });
  test("Polluted Delta reads complete", () => { expect(unit("Polluted Delta").read).toEqual({ complete: true, unread: [] }); });
  test("a life payment of another amount than the step's stays unsettled (the step is kept, the unit says so)", () => {
    const r = settleCostStrict(["lose-life", "search"], ["you", "your library"], [false, false], "{T}, Pay 2 life", "Search your library.", ["1", ""]);
    expect([...r.gone]).toEqual([]);
    expect(r.unsettled).toBe(true);
  });
  test("a matching amount settles it; the amount is the item's own number", () => {
    const r = settleCostStrict(["lose-life", "search"], ["you", "your library"], [false, false], "{T}, Pay 2 life", "Search your library.", ["2", ""]);
    expect([...r.gone]).toEqual([0]);
    expect(r.unsettled).toBe(false);
  });
  test("an effect that loses life beside a life cost is not the cost (the step with the other amount stays)", () => {
    const r = settleCostStrict(["lose-life", "lose-life"], ["you", "each opponent"], [false, false], "Pay 1 life", "Each opponent loses 3 life.", ["1", "3"]);
    expect([...r.gone]).toEqual([0]);
    expect(r.unsettled).toBe(false);
  });
});

describe("CF1b: a cost printed as 'Remove a counter and sacrifice it' is two cost items, not one", () => {
  const unit = (name: string, clause = 1): Unit => derive(name).tags.units!.find((u) => u.clause === clause)!;
  test("Quest for the Gemblades: the payment carries the counter and not the sacrifice, so the sacrifice step is NOT taken off as a cost (it would vanish): the unit says `cost: unsettled`", () => {
    const u = unit("Quest for the Gemblades", 2);
    expect(u.steps.map((s) => s.op)).toEqual(["sacrifice", "add-counter"]);
    expect(u.cost).toMatchObject({ removeCounter: [{ counter: "quest" }] });
    expect(u.cost!.sacrifice).toBeUndefined();
    expect(u.read.complete).toBe(false);
    expect(u.read.unread).toContain("cost: unsettled");
  });
  test("the cost items: a verb after 'and' starts a new item", () => {
    expect(costItemsOf("Remove a quest counter from this enchantment and sacrifice it")).toEqual([
      { verb: "remove-counter", object: "a quest counter from this enchantment", self: true },
      { verb: "sacrifice", object: "it", self: true, joined: true },
    ]);
    expect(costItemsOf("Sacrifice a Goblin and a Wizard")).toEqual([{ verb: "sacrifice", object: "a Goblin", self: false }, { verb: "sacrifice", object: "a Wizard", self: false }]);
  });
});

describe("CF1b group 2: the grammar's unit where the grammar reads the clause completely and the row keeps the model answer", () => {
  const unit = (name: string, clause = 1): Unit => derive(name).tags.units!.find((u) => u.clause === clause)!;
  test("Terramorphic Expanse and Scalding Tarn read complete; the stored answer is kept", () => {
    for (const n of ["Terramorphic Expanse", "Scalding Tarn"]) {
      const r = derive(n);
      expect(r.fromGrammar, n).toBe(false);
      expect(unit(n).read, n).toEqual({ complete: true, unread: [] });
    }
  });
  test("no field but `units` moves: the abilities equal the stored answer's own derive", () => {
    for (const n of ["Terramorphic Expanse", "Scalding Tarn", "Kodama's Reach"]) {
      const f = F[n]!;
      const model = deriveCardTags(deriveInputOf(f.source as never, n, n, f.canonical));
      const got = derive(n).tags;
      const { units: _a, ...a } = got as unknown as Record<string, unknown>;
      const { units: _b, ...b } = model as unknown as Record<string, unknown>;
      expect(a, n).toEqual(b);
    }
  });
  test("the unit's abilities are the model's own: every referenced ability is the one the unit was judged on", () => {
    const u = unit("Terramorphic Expanse");
    const abilities = derive("Terramorphic Expanse").tags.abilities;
    const placed = [...(u.costAbilities ?? []), ...u.steps.flatMap((s) => s.abilities ?? [])].sort((a, b) => a - b);
    expect(placed).toEqual(abilities.map((_, i) => i));
  });
  test("a clause the grammar leaves incomplete keeps its model unit (Kodama's Reach: up to two, a hand card); E5b-F2 reads its split put, so the model unit is now whole", () => {
    expect(unit("Kodama's Reach").read).toEqual({ complete: true, unread: [] });
  });
});

describe("CF1b group 3: Step.from / Step.to written from the printed words", () => {
  const unit = (name: string, clause = 1): Unit => derive(name).tags.units!.find((u) => u.clause === clause)!;
  test("a tutor to the hand: the put carries to: hand and the unit reads complete (Demonic Tutor, Grim Tutor)", () => {
    expect(unit("Demonic Tutor").steps.map((s) => [s.op, s.to])).toEqual([["search", undefined], ["put", "hand"], ["shuffle", undefined]]);
    expect(unit("Demonic Tutor").read).toEqual({ complete: true, unread: [] });
    expect(unit("Grim Tutor").steps.find((s) => s.op === "put")!.to).toBe("hand");
  });
  test("a put from the hand carries from: hand and its land object (Growth Spiral; E5b-F4: the object was the one thing still unread)", () => {
    const put = unit("Growth Spiral").steps.find((s) => s.op === "put")!;
    expect(put).toMatchObject({ from: "hand", may: true, object: { type: "land" } });
    expect(put.to).toBeUndefined();
    expect(unit("Growth Spiral").read.unread).toEqual([]);
  });
  test("a put into the library is carried with its position: from the hand with a count (Brainstorm, E5b-F5 T4b), a found card on top after the shuffle (Mystical Tutor, T4a)", () => {
    const b = unit("Brainstorm");
    expect(b.steps.find((s) => s.op === "put")).toMatchObject({ from: "hand", to: "library", position: "top", amount: { fixed: 2 } });
    expect(b.read.unread).toEqual([]);
    expect(unit("Mystical Tutor").steps.find((s) => s.op === "put")).toMatchObject({ to: "library", position: "top" });
    expect(unit("Mystical Tutor").read.unread).toEqual([]);
  });
  test("an ability that works FROM the hand is not a battlefield ability: 'Put this card from your hand onto the battlefield' carries no `from`, the unit says `zone: hand` (Talon Gates of Madara)", () => {
    const u = unit("Talon Gates of Madara", 4);
    expect(u.steps[0]!.from).toBeUndefined();
    expect(u.read.complete).toBe(false);
    expect(u.read.unread).toContain("zone: hand");
  });
  test("a search for SEVERAL cards ('a Forest card and a Plains card', 'an Aura card and/or an Equipment card', four named lands) is no search for one: its amount is unread, so the unit is not complete", () => {
    for (const [n, clause] of [["Krosan Verge", 3], ["Axgard Armory", 3], ["Shard Convergence", 1]] as const) {
      const u = unit(n, clause);
      const search = u.steps.find((s) => s.op === "search")!;
      expect(search.amount, n).toBeUndefined();
      expect(search.unread, n).toEqual(["counted amount"]);
      expect(u.read.unread, n).toContain("later: counted amount");
    }
  });
  test("one card of several kinds ('an Aura, Equipment, or Spacecraft card') stays a search for one card and complete (Federation Resupply)", () => {
    expect(unit("Federation Resupply").steps[0]).toMatchObject({ op: "search", amount: { fixed: 1 } });
    expect(unit("Federation Resupply").read).toEqual({ complete: true, unread: [] });
  });
  test("a zone the sentence does not print is not written (Cultivate's battlefield put has no `to`)", () => {
    const puts = unit("Cultivate").steps.filter((s) => s.op === "put");
    expect(puts.map((s) => s.to)).toEqual([undefined, "hand"]);
  });
});

/** CF1b round 2: a clause that prints "reveal it" carries the reveal, in printed order. Cards quoted from Mongo (2026-12-17). */
describe("CF1b round 2: a tutor's printed 'reveal' is a step, never an omission", () => {
  const unit = (name: string, clause = 1): Unit => derive(name).tags.units!.find((u) => u.clause === clause)!;
  const ops = (name: string): string[] => unit(name).steps.map((s) => s.op);
  test("'Search your library for a land card, reveal it, put it into your hand, then shuffle.' (Sylvan Scrying): search, reveal, put, shuffle; complete", () => {
    expect(ops("Sylvan Scrying")).toEqual(["search", "reveal", "put", "shuffle"]);
    expect(unit("Sylvan Scrying").steps[2]!.to).toBe("hand");
    expect(unit("Sylvan Scrying").read).toEqual({ complete: true, unread: [] });
  });
  test("a model-sourced tutor passes the order check with the reveal (Worldly Tutor: reveal it, then shuffle and put the card on top): the reveal sits after the search", () => {
    expect(ops("Worldly Tutor")).toEqual(["search", "reveal", "shuffle", "put"]);
    expect(unit("Worldly Tutor").read.unread).not.toContain("order: unverified");
  });
  test("'reveal those cards' (Cultivate, Kodama's Reach) carries the reveal between the search and the puts; and E5b-F2 reads the up-to-two count and the split put, so both units are whole", () => {
    expect(ops("Cultivate")).toEqual(["search", "reveal", "put", "put", "shuffle"]);
    expect(ops("Kodama's Reach")).toEqual(["search", "reveal", "put", "put", "shuffle"]);
    expect(unit("Cultivate").read).toEqual({ complete: true, unread: [] });
  });
  test("a tutor that prints no reveal gets none (Demonic Tutor)", () => {
    expect(ops("Demonic Tutor")).toEqual(["search", "put", "shuffle"]);
  });
  test("a reveal whose object is not the searched card stays unread, as `op: reveal` (Delver of Secrets: 'reveal the top card of your library')", () => {
    const u = unit("Delver of Secrets // Insectile Aberration");
    expect(u.steps[0]).toEqual({ op: "reveal", unread: ["reveal object"] });
    expect(u.read.complete).toBe(false);
    expect(u.read.unread).toContain("op: reveal");
  });
});

/** CF1b round 3: the precision judge's seven wrong units, as general guards on what a unit points at. Cards and records quoted from Mongo / derive (2026-12-17). */
describe("CF1b round 3: a unit is complete only if every record it points at says what the clause prints", () => {
  const unit = (name: string, clause: number): Unit => derive(name).tags.units!.find((u) => u.clause === clause)!;
  test("B: a put that points at a second `search` record is not complete (Environmental Sciences, Horizon Spellbomb)", () => {
    for (const [n, c] of [["Environmental Sciences", 1], ["Horizon Spellbomb", 1]] as const) {
      expect(unit(n, c).read.complete, n).toBe(false);
      expect(unit(n, c).read.unread, n).toContain("link: record mismatch");
    }
  });
  test("B: a tutor whose put points at its own record stays complete (Sylvan Scrying, Demonic Tutor)", () => {
    expect(unit("Sylvan Scrying", 1).read.complete).toBe(true);
    expect(unit("Demonic Tutor", 1).read.complete).toBe(true);
  });
  test("C: 'an instant card or a card with flash' read as instant AND flash is not complete (Mystical Teachings, Waterlogged Teachings)", () => {
    expect(unit("Mystical Teachings", 1).read.unread).toContain("filter: or read as and");
    const wt = derive("Waterlogged Teachings // Inundated Archive").tags.units!.find((u) => u.steps.some((s) => s.op === "search"))!;
    expect(wt.read.unread).toContain("filter: or read as and");
  });
  test("C: 'a Forest or Island card' is one filter of two subtypes and stays complete (Scalding Tarn)", () => {
    expect(unit("Scalding Tarn", 1).read.unread).not.toContain("filter: or read as and");
  });
  test("D: 'Untap Grimgrin and put a +1/+1 counter on it' - the counter's `it` is the card, the step carries no self: not complete", () => {
    expect(unit("Grimgrin, Corpse-Born", 2).read.complete).toBe(false);
    expect(unit("Grimgrin, Corpse-Born", 2).read.unread).toContain("self: pronoun");
  });
  test("E: 'Return Selenia to its owner's hand' whose record carries no destination is not complete", () => {
    expect(unit("Selenia, Dark Angel", 2).read.unread).toContain("zone: destination");
  });
  test("F: a cost record that also states an effect is `cost: unsettled` (Steelshaper Apprentice: 'Return this creature to its owner's hand')", () => {
    expect(unit("Steelshaper Apprentice", 1).read.unread).toContain("cost: unsettled");
  });
});

describe("CF1b round 3 guards: the negatives that must stay complete", () => {
  const derived = (name: string, clause: number): Unit => derive(name).tags.units!.find((u) => u.clause === clause)!;
  test("D: 'put a +1/+1 counter on it' whose step carries the card (object self) stays complete (Mikaeus, the Lunarch; Fertilid)", () => {
    for (const [n, c] of [["Mikaeus, the Lunarch", 1], ["Mikaeus, the Lunarch", 2], ["Fertilid", 1]] as const) {
      const u = derived(n, c);
      expect(u.steps.find((x) => x.op === "add-counter")!.object, n).toBe("self");
      expect(u.read.complete, n).toBe(true);
      expect(u.read.unread, n).not.toContain("self: pronoun");
    }
  });
  test("D: the same Grimgrin clause with the counter's action read as the card itself (self) is not refused for the pronoun", () => {
    const f = F["Grimgrin, Corpse-Born"]!;
    const own = f.canonical.map((c) => ({ ...c, actions: (c.actions ?? []).map((a) => (a.verb === "add-counter" ? { ...a, self: true } : a)) }));
    const u = deriveCardTags(deriveInputOf(f.source as never, "x", "Grimgrin, Corpse-Born", own as never)).units!.find((x) => x.clause === 2)!;
    expect(u.steps.find((x) => x.op === "add-counter")!.object).toBe("self");
    expect(u.read.unread).not.toContain("self: pronoun");
  });
  test("E: a return whose record is a bounce stays complete (Clutch of Currents)", () => {
    const u = derived("Clutch of Currents", 1);
    expect(u.steps.some((x) => x.op === "return")).toBe(true);
    expect(u.read.complete).toBe(true);
    expect(u.read.unread).not.toContain("zone: destination");
  });
});

/** CF3a (#1993): ACTIVATION LIMITS, TRIGGER LIMITS AND FLASH. A restriction sentence is read into `Unit.limits` / `Unit.trigger` and consumed (only that sentence), what the fields cannot hold says a NARROWER reason than `later: timing-limit`, and the card form
 *  carries the keyword Flash a face PRINTS. Oracle text is quoted in units.fixtures.json (Mongo, 2026-12-21). CR 602.5b (a restriction on use), 602.5d and 307.5 (as a sorcery), 602.5e and 117.1b (as an instant: the default), 606.3 (loyalty),
 *  603.2h (Do this only once each turn), 500.1 (the turn's steps), 702.8a (Flash). */
describe("CF3a: activation limits, trigger limits and Flash", () => {
  const unit = (name: string, clause: number): Unit => derive(name).tags.units!.find((u) => u.clause === clause)!;
  const noTimingLimit = (u: Unit): void => { expect(u.read.unread).not.toContain("later: timing-limit"); };
  test("Lazotep Quarry: 'Activate only as a sorcery' is limits.timing sorcery, and its reason is consumed (CR 602.5d, 307.5)", () => {
    const u = unit("Lazotep Quarry", 3);
    expect(u.limits).toEqual({ timing: "sorcery" });
    noTimingLimit(u);
  });
  test("Steel Hellkite: 'Activate only once each turn' is perTurn 1 (CR 602.5b)", () => {
    const u = unit("Steel Hellkite", 3);
    expect(u.limits).toEqual({ perTurn: 1 });
    noTimingLimit(u);
  });
  test("Vivi Ornitier: 'Activate only during your turn and only once each turn' is two fields of one sentence", () => {
    const u = unit("Vivi Ornitier", 1);
    expect(u.limits).toEqual({ timing: "your-turn", perTurn: 1 });
    expect(u.read.unread).not.toContain("later: timing");
    noTimingLimit(u);
  });
  test("Fire-Belly Changeling: 'no more than twice each turn' is perTurn 2, and the 'twice' is no longer a counted amount", () => {
    const u = unit("Fire-Belly Changeling", 2);
    expect(u.limits).toEqual({ perTurn: 2 });
    noTimingLimit(u);
    expect(u.read.unread).not.toContain("later: counted amount");
  });
  test("Manaforge Cinder: 'Activate no more than three times each turn' is perTurn 3, and the unit is read complete (it was unread for the restriction alone)", () => {
    const u = unit("Manaforge Cinder", 1);
    expect(u.limits).toEqual({ perTurn: 3 });
    expect(u.read).toEqual({ complete: true, unread: [] });
  });
  test("Eternal Dragon: 'Activate only during your upkeep' is a step of CR 500.1 of your turn", () => {
    const u = derive("Eternal Dragon").tags.units!.find((x) => x.limits?.timing !== undefined)!;
    expect(u.limits).toEqual({ timing: "upkeep" });
    expect(u.read.unread).not.toContain("later: timing");
  });
  test("Rhystic Cave: 'Activate only as an instant' writes NOTHING (any time with priority is the default, CR 117.1b, 602.5e) and its reason is consumed", () => {
    const u = unit("Rhystic Cave", 1);
    expect(u.limits).toBeUndefined();
    noTimingLimit(u);
  });
  test("Angel of Salvation prints 'Flash; convoke': an ability segment whose items are all bare keywords is a keyword line, so its face carries Flash", () => {
    expect(derive("Angel of Salvation").tags.faces).toEqual([{ face: 0, keywords: [{ name: "flash" }] }]);
  });
  test("a Class level bar (segment kind level, no text, marker 'Level 2') gates the clauses after it: they carry `kind: after-level`, complete or not", () => {
    for (const [name, clauses] of [["Gourmand's Talent", [5, 7]], ["Wizard Class", [6]]] as const) {
      for (const c of clauses) {
        const u = unit(name, c);
        expect(u.read.complete, `${name} #${c}`).toBe(false);
        expect(u.read.unread, `${name} #${c}`).toContain("kind: after-level");
      }
    }
  });
  test("a condition joining two conditions ('this land entered this turn or if you control a basic land') is NOT read into one gate: the dropped disjunct made the stored gate stricter than the card", () => {
    for (const name of ["Gleaming Bastion", "Gathering Place"]) {
      const u = unit(name, 2);
      expect(u.limits, name).toBeUndefined();
      expect(u.read.unread, name).toContain("limits: condition");
    }
    expect(readLimits(["{T}: Add {W}. Activate only if you control a Plains or a Swamp."], "activated", false).limits).toEqual({ if: expect.objectContaining({ kind: "control", nouns: ["plains", "swamp"] }) });
  });
  test("conditions are read with the EXISTING gates (parseGate): five or more lands, a creature with power 4 or greater", () => {
    for (const [name, clause, gate] of [
      ["Cryptic Caves", 2, { kind: "control", need: 5, nouns: ["land"], text: "you control five or more lands" }],
      ["Temple of the False God", 1, { kind: "control", need: 5, nouns: ["land"], text: "you control five or more lands" }],
      ["Bonders' Enclave", 2, { kind: "control", need: 1, nouns: ["creature"], minPower: 4, text: "you control a creature with power 4 or greater" }],
    ] as const) {
      const u = unit(name, clause);
      expect(u.limits, name).toEqual({ if: gate });
      expect(u.read.unread, name).not.toContain("cond: if");
      noTimingLimit(u);
    }
    expect(unit("Temple of the False God", 1).read).toEqual({ complete: true, unread: [] });
    expect(unit("Bonders' Enclave", 2).read).toEqual({ complete: true, unread: [] });
  });
  test("'only if you created a token this turn' (Idol of Oblivion) is a limit of its own, those words whole; with a word more it stays unread", () => {
    const read = (text: string): unknown => readLimits([text], "activated", false);
    expect(read("{T}: Draw a card. Activate only if you created a token this turn.")).toMatchObject({ limits: { tokenMade: true }, unread: [], texts: ["{T}: Draw a card."] });
    for (const more of ["two or more tokens", "a creature token"]) expect(read(`{T}: Draw a card. Activate only if you created ${more} this turn.`), more).toMatchObject({ unread: ["limits: condition"] });
    expect(read("{T}: Draw a card. Activate only if you created a token this turn or if you control a Plains.")).toMatchObject({ unread: ["limits: condition"] });
  });
  test("a condition the gate parse does not read stays unread: limits: condition (Arcum's Sleigh: 'only if defending player controls a snow land')", () => {
    const u = unit("Arcum's Sleigh", 1);
    expect(u.limits?.if).toBeUndefined();
    expect(u.read.unread).toEqual(expect.arrayContaining(["limits: condition", "limits: timing unread"]));
    noTimingLimit(u);
  });
  test("a timing outside the closed set stays unread: limits: timing unread (Stern Marshal: 'during your turn, before attackers are declared')", () => {
    const u = unit("Stern Marshal", 1);
    expect(u.limits?.timing).toBeUndefined();
    expect(u.read.unread).toContain("limits: timing unread");
    noTimingLimit(u);
  });
  test("WHO may activate stays unread: limits: activator, beside the timing it does state (Detention Vortex: 'Only your opponents may activate this ability and only as a sorcery')", () => {
    const u = unit("Detention Vortex", 3);
    expect(u.limits).toEqual({ timing: "sorcery" });
    expect(u.read.unread).toContain("limits: activator");
    noTimingLimit(u);
  });
  test("a loyalty ability is limits.loyalty from its cost (CR 606.3), not from words", () => {
    const us = derive("Sarkhan Unbroken").tags.units!.filter((u) => u.kind === "activated");
    expect(us.length).toBe(3);
    for (const u of us) expect(u.limits).toEqual({ loyalty: true });
  });
  test("the three trigger limits are three fields: 'This ability triggers only once each turn' (trigger.oncePerTurn), 'for the first time each turn' (trigger.firstEachTurn), 'Do this only once each turn' (limits.doOnce, CR 603.2h)", () => {
    for (const name of ["Morbid Opportunist", "Nanoform Sentinel"]) {
      const u = unit(name, 1);
      expect(u.trigger?.oncePerTurn, name).toBe(true);
      expect(u.trigger?.firstEachTurn, name).toBeUndefined();
      expect(u.limits, name).toBeUndefined();
      noTimingLimit(u);
    }
    const first = unit("Attended Healer", 1);
    expect(first.trigger?.firstEachTurn).toBe(true);
    expect(first.trigger?.oncePerTurn).toBeUndefined();
    expect(first.limits).toBeUndefined();
    expect(first.read.unread).not.toContain("cond: trigger");
    for (const name of ["Terrasymbiosis", "Donal, Herald of Wings"]) {
      const u = derive(name).tags.units!.find((x) => x.limits?.doOnce === true)!;
      expect(u.limits, name).toEqual({ doOnce: true });
      expect(u.trigger?.oncePerTurn, name).toBeUndefined();
      expect(u.trigger?.firstEachTurn, name).toBeUndefined();
      noTimingLimit(u);
    }
  });
  test("an activation restriction on a unit that is not activated is left in the text: the old reason stands (Heart Wolf's clause 3 is read as a trigger and prints 'Activate only during combat')", () => {
    const u = unit("Heart Wolf", 3);
    expect(u.kind).toBe("triggered");
    expect(u.limits).toBeUndefined();
    expect(u.read.unread).toContain("later: timing-limit");
    expect(readLimits(["Whenever you draw a card, draw a card. Activate only once each turn."], "triggered", true)).toMatchObject({ unread: [], texts: ["Whenever you draw a card, draw a card. Activate only once each turn."] });
  });
  test("RISK: only the rider SENTENCE is cut, so a 'during' or an 'if' in another sentence still reads (spells you cast during your turn)", () => {
    const r = readLimits(["Spells you cast during your turn cost {1} less to cast. Activate only as a sorcery."], "activated", false);
    expect(r.texts).toEqual(["Spells you cast during your turn cost {1} less to cast."]);
    expect(r.limits).toEqual({ timing: "sorcery" });
    // a static with no rider is untouched, byte for byte
    expect(readLimits(["This spell costs {1} less to cast during your turn."], "spell", false)).toMatchObject({ texts: ["This spell costs {1} less to cast during your turn."], unread: [] });
    expect(unit("Mental Modulation", 1).read.unread).toContain("later: timing");
  });
  test("conflicting or unreadable riders never write a guess: two timings, a bare 'only once', a per-combat count", () => {
    expect(readLimits(["Draw a card. Activate only as a sorcery and only during your turn."], "activated", false)).toMatchObject({ unread: ["limits: timing unread"] });
    expect(readLimits(["Draw a card. Activate only as a sorcery and only during your turn."], "activated", false).limits).toBeUndefined();
    expect(readLimits(["Draw a card. Activate only once."], "activated", false)).toMatchObject({ unread: ["limits: timing unread"] });
    expect(readLimits(["Draw a card. Activate only once each combat."], "activated", false)).toMatchObject({ unread: ["limits: per-combat"] });
    expect(readLimits(["Draw a card. This ability triggers only twice each turn."], "triggered", true)).toMatchObject({ unread: ["limits: timing unread"], trigger: {} });
  });
  test("FLASH (CR 702.8a): a face that PRINTS Flash carries it, read from the keyword line, never from the source's keywords list", () => {
    expect(derive("Faerie Mastermind").tags.faces).toEqual([{ face: 0, keywords: [{ name: "flash" }] }]);
    expect(derive("High Fae Trickster").tags.faces).toEqual([{ face: 0, keywords: [{ name: "flash" }] }]);
    // the source's `keywords` list does not mark a face by itself: a card that only GRANTS Flash, with the list naming it, prints no Flash line
    const o = F["Vedalken Orrery"]!;
    expect(deriveCardTags(deriveInputOf({ ...o.source, keywords: ["Flash"] } as never, "x", "Vedalken Orrery", o.canonical)).faces).toBeUndefined();
    // a keyword list is read item by item
    expect(faceKeywords({ 1: "keyword" }, { 1: "Flying, flash" }, undefined)).toEqual([{ face: 0, keywords: [{ name: "flash" }] }]);
    expect(faceKeywords({ 1: "keyword", 2: "keyword" }, { 1: "Flying", 2: "Flashback {2}{R}" }, undefined)).toEqual([]);
  });
  test("a flash GRANT is a static and marks no face (Vedalken Orrery: 'You may cast spells as though they had flash')", () => {
    expect(derive("Vedalken Orrery").tags.faces).toBeUndefined();
    // and the granter that also prints Flash is marked for its own line only
    expect(derive("High Fae Trickster").tags.units!.some((u) => u.limits !== undefined)).toBe(false);
  });
  test("Flash is on the face record only: no unit carries a new field for it", () => {
    expect(JSON.stringify(derive("Faerie Mastermind").tags.units)).not.toMatch(/flash/i);
  });
});
