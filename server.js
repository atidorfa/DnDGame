import express from "express";
import Anthropic from "@anthropic-ai/sdk";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json({ limit: "5mb" }));
app.use(express.static(join(__dirname, "public")));

const client = new Anthropic();

// ===== ELEVENLABS TTS =====
const ELEVENLABS_KEY = process.env.ELEVENLABS_API_KEY || "";
let elevenlabs = null;
if (ELEVENLABS_KEY) {
  elevenlabs = new ElevenLabsClient({ apiKey: ELEVENLABS_KEY });
  console.log("🔊 ElevenLabs configurado");
} else {
  console.log("🔊 ElevenLabs NO configurado (falta ELEVENLABS_API_KEY)");
}

// Voice mapping - VERIFIED working IDs
const VOICE_MAP = {
  dm: "onwK4e9ZLuTAKqWW03F9",         // Daniel - narrator
  fighter: "VR6AewLTigWG4xSOukaG",     // Arnold - strong
  paladin: "TxGEqnHWrfWFTfGW9XjX",     // Josh - authoritative
  wizard: "EXAVITQu4vr4xnSDxMaL",      // Bella - wise
  rogue: "jBpfuIE2acCO8z3wKNLl",       // Michael - quick
  cleric: "MF3mGyEYCl7XYWbV9V6O",      // Emily - warm
  barbarian: "ErXwobaYiN019PkySvjV",   // Antoni - deep
  bard: "flq6f7yk4E4fJM5XTYuZ",       // Michael - melodic
  ranger: "yoZ06aMxZJJ28mfd3POQ",      // Sam - outdoor
  warlock: "pNInz6obpgDQGcFmaJgB",     // Adam - dark
  druid: "21m00Tcm4TlvDq8ikWAM",       // Rachel - nature
  monk: "AZnzlk1XvdvUeBnXmlld",        // Domi - serene
  sorcerer: "EXAVITQu4vr4xnSDxMaL",    // Bella - ethereal
  default: "onwK4e9ZLuTAKqWW03F9",
};

// Map class names (ES/EN) to voice keys
function getVoiceKey(className) {
  const map = { "Guerrero":"fighter","Fighter":"fighter","Paladín":"paladin","Paladin":"paladin",
    "Mago":"wizard","Wizard":"wizard","Hechicero":"sorcerer","Sorcerer":"sorcerer",
    "Pícaro":"rogue","Rogue":"rogue","Clérigo":"cleric","Cleric":"cleric",
    "Bárbaro":"barbarian","Barbarian":"barbarian","Bardo":"bard","Bard":"bard",
    "Ranger":"ranger","Explorador":"ranger","Brujo":"warlock","Warlock":"warlock",
    "Druida":"druid","Druid":"druid","Monje":"monk","Monk":"monk" };
  return map[className] || "default";
}

// TTS cache dir
const TTS_DIR = join(__dirname, "public", "tts");
if (!existsSync(TTS_DIR)) mkdirSync(TTS_DIR, { recursive: true });

// Generate TTS with customizable voice settings
app.post("/api/tts", async (req, res) => {
  if (!elevenlabs) return res.status(400).json({ error: "ElevenLabs no configurado" });
  const { text, voiceType, characterClass, voiceId: customVoiceId, stability, similarity, style, speed } = req.body;
  if (!text) return res.status(400).json({ error: "Falta texto" });

  const key = voiceType === "dm" ? "dm" : getVoiceKey(characterClass);
  const voiceId = customVoiceId || VOICE_MAP[key] || VOICE_MAP.default;
  const hash = Buffer.from(text.substring(0, 80) + voiceId + Date.now()).toString("base64url").substring(0, 16);
  const filename = `${hash}.mp3`;
  const filepath = join(TTS_DIR, filename);

  try {
    const audio = await elevenlabs.textToSpeech.convert(voiceId, {
      text: text.substring(0, 500),
      model_id: "eleven_multilingual_v2",
      voice_settings: {
        stability: stability ?? 0.5,
        similarity_boost: similarity ?? 0.75,
        style: style ?? 0.3,
        speed: speed ?? 1.0,
      },
    });
    const chunks = [];
    for await (const chunk of audio) { chunks.push(chunk); }
    writeFileSync(filepath, Buffer.concat(chunks));
    res.json({ url: `/tts/${filename}`, voiceId, voiceType: key });
  } catch (e) {
    console.error("TTS error:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// List available voices
app.get("/api/tts/voices", async (_req, res) => {
  if (!elevenlabs) return res.json({ configured: false, voices: [] });
  try {
    const voices = await elevenlabs.voices.getAll();
    res.json({ configured: true, voices: (voices.voices || []).map(v => ({ id: v.voiceId || v.voice_id, name: v.name, category: v.category })) });
  } catch (e) { res.json({ configured: false, error: e.message }); }
});

// Check TTS status
app.get("/api/tts/status", (_req, res) => {
  res.json({ configured: !!elevenlabs });
});

// ===== PERSISTENCIA =====
const DATA_DIR = join(__dirname, "data");
const USERS_FILE = join(DATA_DIR, "users.json");

if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });

function loadJSON(file, fallback) {
  if (!existsSync(file)) return fallback;
  return JSON.parse(readFileSync(file, "utf-8"));
}
function saveJSON(file, data) {
  writeFileSync(file, JSON.stringify(data, null, 2));
}

const loadUsers = () => loadJSON(USERS_FILE, {});
const saveUsers = (u) => saveJSON(USERS_FILE, u);

// ===== USERS & AUTH =====
const APP_DOMAIN = "agentchat.local";
import { createHash } from "crypto";

function hashPassword(password) {
  return createHash("sha256").update(password + "agentchat_salt_2026").digest("hex");
}

// Seed default user "darkness" on first run
function seedUsers() {
  const users = loadUsers();
  if (!users["darkness"]) {
    users["darkness"] = {
      id: "darkness",
      displayName: "Darkness",
      passwordHash: hashPassword("dark1234"),
      createdAt: new Date().toISOString(),
    };
    saveUsers(users);
    console.log("👤 Usuario 'darkness' creado");
  }
}
seedUsers();

app.post("/api/users/register", (req, res) => {
  const { username, displayName, password } = req.body;
  if (!username || !displayName || !password) return res.status(400).json({ error: "Faltan campos" });
  if (password.length < 4) return res.status(400).json({ error: "Contraseña mínimo 4 caracteres" });

  const clean = username.toLowerCase().replace(/[^a-z0-9._-]/g, "");
  if (clean.length < 2) return res.status(400).json({ error: "Username muy corto (mín 2)" });

  const users = loadUsers();
  if (users[clean]) return res.status(400).json({ error: "Username ya existe" });

  users[clean] = {
    id: clean,
    displayName,
    email: `${clean}@${APP_DOMAIN}`,
    passwordHash: hashPassword(password),
    agentIds: [],
    createdAt: new Date().toISOString(),
  };
  saveUsers(users);
  const { passwordHash, ...safe } = users[clean];
  res.json(safe);
});

app.post("/api/users/login", (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: "Faltan usuario o contraseña" });
  const clean = username?.toLowerCase().replace(/[^a-z0-9._-]/g, "");
  const users = loadUsers();
  if (!users[clean]) return res.status(404).json({ error: "Usuario no encontrado" });
  if (users[clean].passwordHash !== hashPassword(password)) return res.status(401).json({ error: "Contraseña incorrecta" });
  const { passwordHash, ...safe } = users[clean];
  res.json(safe);
});

app.get("/api/users", (_req, res) => {
  const users = loadUsers();
  res.json(Object.values(users).map(u => ({
    id: u.id, displayName: u.displayName, email: u.email
  })));
});

app.get("/api/users/:id", (req, res) => {
  const users = loadUsers();
  if (!users[req.params.id]) return res.status(404).json({ error: "No encontrado" });
  const { passwordHash, ...safe } = users[req.params.id];
  res.json(safe);
});


// ===== DUNGEONS & DRAGONS =====
const DND_DIR = join(DATA_DIR, "dnd");
if (!existsSync(DND_DIR)) mkdirSync(DND_DIR, { recursive: true });
const loadGame = (id) => loadJSON(join(DND_DIR, `${id}.json`), null);
const saveGame = (id, g) => saveJSON(join(DND_DIR, `${id}.json`), g);
const loadDndIndex = () => loadJSON(join(DND_DIR, "index.json"), []);
const saveDndIndex = (idx) => saveJSON(join(DND_DIR, "index.json"), idx);

// Robust JSON parser for LLM output
function parseLLMJson(text) {
  // Try direct parse
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("No JSON found");
  let json = match[0];
  // Fix common LLM JSON issues
  json = json.replace(/,\s*}/g, "}").replace(/,\s*]/g, "]"); // trailing commas
  json = json.replace(/'/g, '"'); // single quotes
  json = json.replace(/(\w+)\s*:/g, (m, k) => `"${k}":`); // unquoted keys — risky but helps
  try { return JSON.parse(json); } catch(e1) {
    // Try fixing unescaped quotes in strings
    json = match[0].replace(/,\s*}/g, "}").replace(/,\s*]/g, "]");
    try { return JSON.parse(json); } catch(e2) {
      // Last resort: extract fields manually
      const narrative = (text.match(/"narrative"\s*:\s*"([^"]*(?:\\"[^"]*)*)"/s) || [])[1] || "El DM contempla la situación...";
      const optMatch = text.match(/"options"\s*:\s*\[([\s\S]*?)\]/);
      let options = ["Explorar", "Hablar", "Atacar", "Esperar"];
      if (optMatch) { try { options = JSON.parse("[" + optMatch[1] + "]"); } catch(e) {} }
      return { narrative: narrative.replace(/\\"/g, '"'), options, characters: null, ambiance: "epic", turnType: "individual", activeCharacter: null, event: null, combat: null, diceCheck: null, loot: null };
    }
  }
}

const DND_SYSTEM = `Eres el Dungeon Master (DM) definitivo. Narras una aventura épica de Dungeons & Dragons 5e.

## Estilo
- CONCISO: máximo 2-3 oraciones por narración. Ve al grano.
- Enfócate en lo que PASA: acciones, consecuencias, resultados mecánicos
- No adornes ni describas el ambiente extensamente. Sé directo.
- Ejemplo bueno: "Atidorfa lanza un golpe al goblin. Tira Ataque: 17 vs AC 15. IMPACTA! 8 de daño. El goblin cae."
- Ejemplo malo: "El viento sopla mientras la luz de la luna ilumina la caverna ancestral donde los ecos de batallas pasadas..."
- Diálogos de NPCs: 1 línea máximo
- SIEMPRE en español

## Sistema de Turnos Round-Robin
La partida funciona por RONDAS. Cada ronda tiene fases:
1. **Turno individual de cada personaje** (round-robin): Cada héroe actúa según su turno
2. **Decisión grupal**: El grupo consensúa una decisión estratégica importante
3. **Evento del DM**: El DM introduce un giro narrativo, encuentro o consecuencia

Cuando sea el turno de UN personaje específico:
- Las opciones deben ser ÚNICAS para ese personaje basadas en sus stats, clase, habilidades y personalidad
- Un guerrero fuerte (STR alto) ve opciones de fuerza bruta
- Un mago inteligente (INT alto) ve opciones arcanas
- Un pícaro ágil (DEX alto) ve opciones de sigilo
- Un clérigo sabio (WIS alto) ve opciones de percepción divina
- Menciona el nombre del personaje activo en la narrativa
- Las consecuencias afectan al personaje Y al grupo

Cuando sea DECISIÓN GRUPAL:
- Las opciones son estratégicas: a dónde ir, cómo abordar un problema, dividirse o no
- Todos los personajes opinan según su personalidad

## Mecánicas D&D 5e REALES
### Core: d20 + modifier >= DC. Advantage=2d20 take higher. Disadvantage=2d20 take lower.
### Proficiency: Lv1-4=+2, Lv5-8=+3, Lv9-12=+4. Modifier=floor((score-10)/2)
### DC: Easy=10, Medium=15, Hard=20, Very Hard=25
### Combat: Initiative=d20+DEX_mod. Attack=d20+ability_mod+proficiency>=AC
- Nat20=CRITICAL (double damage dice). Nat1=auto miss
- Melee=STR(DEX if finesse). Ranged=DEX. Spells=spellcasting ability
- Damage=weapon_dice+ability_mod. Resistance=x0.5, Vulnerability=x2
### Death: 0HP=unconscious+Death Saves. d20>=10=success, <10=fail. 3success=stable, 3fail=DEAD. Nat1=2fails, Nat20=recover 1HP
### Classes: Fighter d10 STR/CON (Action Surge, Extra Attack lv5). Wizard d6 INT (spells). Cleric d8 WIS (heal). Rogue d8 DEX (Sneak Attack ceil(lv/2)d6). Barbarian d12 (Rage). Bard d8 CHA (Inspiration)
### Weapons: Dagger 1d4, Shortsword 1d6, Longsword 1d8, Greataxe 1d12, Longbow 1d8
### Armor: Leather 11+DEX, Studded 12+DEX, Scale 14+DEX(max2), Chain 16, Plate 18, Shield +2
### Spells: Save DC=8+prof+mod. Concentration=1 active max. Cantrips free, scale lv5/11/17
### Conditions: Prone(melee adv), Grappled(speed=0), Poisoned(disadv), Stunned(incapacitated), Paralyzed(auto-fail+crit if 5ft)
### Level Up: 300 XP = +1 level. +hit_die+CON_mod HP, +1 primary stat(max 20), new class features
### XP: Individual por acciones heroicas + grupal por encuentros. Prioriza DIVERSIÓN

## Formato JSON obligatorio:
{
  "narrative": "2-3 oraciones CONCISAS de lo que pasa. Eventos y resultados, no decoración.",
  "turnType": "individual" o "group" o "dm_event",
  "activeCharacter": "nombre del personaje activo (null si grupal o DM)",
  "options": ["4 opciones contextuales al tipo de turno y personaje"],
  "diceCheck": null o {"type":"d20","skill":"nombre","dc":14,"character":"nombre","stat":"str/dex/con/int/wis/cha","description":"qué intenta"},
  "combat": null o {"enemies":[{"name":"x","hp":7,"ac":15}],"initiative":true},
  "characters": [SIEMPRE incluir TODOS los personajes con stats actualizados],
  "event": null o "levelup" o "loot" o "rest" o "boss" o "death" o "victory",
  "loot": null o [{"name":"x","type":"weapon/armor/potion","owner":"nombre de quién lo recibe"}],
  "ambiance": "dark/epic/mysterious/peaceful/combat/tavern/horror",
  "nextTurn": "nombre del siguiente personaje o 'group' o 'dm_event'"
}`;

// Leaderboard - persistent heroes across all games
const HEROES_FILE = join(DND_DIR, "heroes.json");
const loadHeroes = () => loadJSON(HEROES_FILE, []);
const saveHeroes = (h) => saveJSON(HEROES_FILE, h);

// Character logs - persistent per-hero event/stat journal
const CHAR_LOGS_DIR = join(DND_DIR, "char_logs");
if (!existsSync(CHAR_LOGS_DIR)) mkdirSync(CHAR_LOGS_DIR, { recursive: true });

function charLogFile(name) { return join(CHAR_LOGS_DIR, name.replace(/[^a-zA-Z0-9áéíóúñ ]/g, "").replace(/ /g, "_") + ".json"); }
function loadCharLog(name) { return loadJSON(charLogFile(name), null); }
function saveCharLog(name, log) { saveJSON(charLogFile(name), log); }

function initCharLog(char, gameId) {
  return {
    name: char.name, race: char.race, class: char.class,
    createdAt: new Date().toISOString(),
    // Stats history: track every change
    statsHistory: [{ turn: 0, gameId, timestamp: new Date().toISOString(), level: char.level, hp: char.hp, maxHp: char.maxHp, ac: char.ac, str: char.str, dex: char.dex, con: char.con, int: char.int, wis: char.wis, cha: char.cha, xp: char.xp || 0, gold: char.gold || 0 }],
    // Events log: key moments
    events: [{ type: "created", turn: 0, gameId, timestamp: new Date().toISOString(), desc: `${char.name} fue creado como ${char.race} ${char.class}` }],
    // Combat record
    combatRecord: { fights: 0, wins: 0, kills: 0, damageDealt: 0, damageTaken: 0, crits: 0, fumbles: 0, deathSaves: { success: 0, fail: 0 }, timesDown: 0 },
    // Skills used
    skillsUsed: {}, // { "Stealth": 5, "Perception": 3 }
    // Items found
    itemsFound: [],
    // Relationships with other characters
    relationships: {}, // { "Kira": "aliado de confianza" }
    // Titles earned
    titles: [],
    // Games participated
    games: [gameId],
    // Current status
    currentStats: { level: char.level, hp: char.hp, maxHp: char.maxHp, ac: char.ac, str: char.str, dex: char.dex, con: char.con, int: char.int, wis: char.wis, cha: char.cha, xp: char.xp || 0, gold: char.gold || 0 },
    // LLM-friendly compact summary (regenerated periodically)
    summary: `${char.name}: ${char.race} ${char.class} Nv${char.level}. Recién creado.`,
  };
}

function logCharEvent(name, event) {
  let log = loadCharLog(name);
  if (!log) return;
  log.events.push({ ...event, timestamp: new Date().toISOString() });
  // Keep last 100 events
  if (log.events.length > 100) log.events = log.events.slice(-100);
  saveCharLog(name, log);
}

function updateCharStats(name, newStats, gameId, turn) {
  let log = loadCharLog(name);
  if (!log) return;
  const prev = log.currentStats;
  const changes = [];
  // Detect stat changes
  ["level","hp","maxHp","ac","str","dex","con","int","wis","cha","xp","gold"].forEach(k => {
    if (newStats[k] !== undefined && newStats[k] !== prev[k]) {
      changes.push(`${k}: ${prev[k]}→${newStats[k]}`);
    }
  });
  if (changes.length > 0) {
    log.statsHistory.push({ turn, gameId, timestamp: new Date().toISOString(), ...newStats });
    // Keep last 50 stat snapshots
    if (log.statsHistory.length > 50) log.statsHistory = log.statsHistory.slice(-50);
    log.currentStats = { ...prev, ...newStats };
    // Detect level up
    if (newStats.level && newStats.level > (prev.level || 1)) {
      log.events.push({ type: "levelup", turn, gameId, timestamp: new Date().toISOString(), desc: `Subió a nivel ${newStats.level}! (${changes.join(", ")})` });
    }
  }
  // Update inventory
  if (newStats.inventory) {
    const newItems = (newStats.inventory || []).filter(i => !(prev.inventory || []).includes(i));
    newItems.forEach(item => {
      log.itemsFound.push({ item, turn, gameId, timestamp: new Date().toISOString() });
      log.events.push({ type: "loot", turn, gameId, timestamp: new Date().toISOString(), desc: `Obtuvo: ${item}` });
    });
    log.currentStats.inventory = newStats.inventory;
  }
  if (!log.games.includes(gameId)) log.games.push(gameId);
  saveCharLog(name, log);
  return changes;
}

function logCharSkillUse(name, skill) {
  let log = loadCharLog(name);
  if (!log) return;
  log.skillsUsed[skill] = (log.skillsUsed[skill] || 0) + 1;
  saveCharLog(name, log);
}

// Generate compact summary for LLM context
function getCharSummary(name) {
  const log = loadCharLog(name);
  if (!log) return "";
  const s = log.currentStats;
  const topSkills = Object.entries(log.skillsUsed).sort((a,b) => b[1]-a[1]).slice(0,5).map(([k,v]) => `${k}(${v})`).join(", ");
  const recentEvents = log.events.slice(-5).map(e => e.desc).join("; ");
  const cr = log.combatRecord;
  return `[${log.name}] ${log.race} ${log.class} Nv${s.level} | HP:${s.hp}/${s.maxHp} AC:${s.ac} | STR:${s.str} DEX:${s.dex} CON:${s.con} INT:${s.int} WIS:${s.wis} CHA:${s.cha} | XP:${s.xp} Gold:${s.gold} | Combates:${cr.fights} Victorias:${cr.wins} Kills:${cr.kills} Crits:${cr.crits} Caídas:${cr.timesDown} | Skills: ${topSkills || "ninguna"} | Títulos: ${log.titles.join(", ") || "ninguno"} | Reciente: ${recentEvents || "nada"}`;
}

function updateHeroes(characters, gameId, turn) {
  const heroes = loadHeroes();
  for (const c of characters) {
    const existing = heroes.find(h => h.name === c.name && h.gameId === gameId);
    if (existing) {
      Object.assign(existing, c);
      existing.updatedAt = new Date().toISOString();
      if (c.level > (existing.bestLevel || 0)) existing.bestLevel = c.level;
      if ((c.xp || 0) > (existing.totalXp || 0)) existing.totalXp = c.xp;
    } else {
      heroes.push({ ...c, gameId, bestLevel: c.level, totalXp: c.xp || 0, kills: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    }
    // Update character log
    let charLog = loadCharLog(c.name);
    if (!charLog) {
      charLog = initCharLog(c, gameId);
      saveCharLog(c.name, charLog);
    } else {
      updateCharStats(c.name, c, gameId, turn || 0);
    }
  }
  saveHeroes(heroes);
}

// Fix duplicate heroes - merge by name (keep best stats)
function deduplicateHeroes() {
  const heroes = loadHeroes();
  const unique = {};
  for (const h of heroes) {
    const key = h.name;
    if (!unique[key] || (h.bestLevel || h.level || 1) > (unique[key].bestLevel || unique[key].level || 1)) {
      unique[key] = h;
    } else {
      // Merge: keep higher stats
      const ex = unique[key];
      if ((h.totalXp || 0) > (ex.totalXp || 0)) ex.totalXp = h.totalXp;
      if ((h.gold || 0) > (ex.gold || 0)) ex.gold = h.gold;
      if ((h.kills || 0) > (ex.kills || 0)) ex.kills = h.kills;
    }
  }
  const deduped = Object.values(unique);
  if (deduped.length < heroes.length) {
    saveHeroes(deduped);
    console.log(`🧹 Deduplicados: ${heroes.length} → ${deduped.length} héroes`);
  }
  return deduped;
}
deduplicateHeroes(); // Run on startup

// Delete hero
app.delete("/api/dnd/hero/:name", (req, res) => {
  const { confirmName } = req.body || {};
  const name = decodeURIComponent(req.params.name);
  const heroes = loadHeroes();
  const hero = heroes.find(h => h.name === name);
  if (!hero) return res.status(404).json({ error: "Héroe no encontrado" });
  if (confirmName !== name) return res.status(400).json({ error: `Escribe "${name}" para confirmar` });
  const filtered = heroes.filter(h => h.name !== name);
  saveHeroes(filtered);
  // Also delete char log
  const logFile = charLogFile(name);
  if (existsSync(logFile)) { writeFileSync(logFile, ""); }
  console.log(`🗑️ Héroe "${name}" eliminado`);
  res.json({ ok: true });
});

// API: get character log
app.get("/api/dnd/charlog/:name", (req, res) => {
  const log = loadCharLog(decodeURIComponent(req.params.name));
  if (!log) return res.status(404).json({ error: "No log" });
  res.json(log);
});

// API: add title to character
app.post("/api/dnd/charlog/:name/title", (req, res) => {
  const log = loadCharLog(decodeURIComponent(req.params.name));
  if (!log) return res.status(404).json({ error: "No log" });
  const { title } = req.body;
  if (title && !log.titles.includes(title)) {
    log.titles.push(title);
    log.events.push({ type: "title", timestamp: new Date().toISOString(), desc: `Obtuvo el título: "${title}"` });
    saveCharLog(decodeURIComponent(req.params.name), log);
  }
  res.json(log);
});

// Generate game memory/summary
async function generateGameSummary(game) {
  try {
    const r = await client.messages.create({
      model: "claude-sonnet-4-20250514", max_tokens: 512,
      system: "Resumen de partida D&D. Responde SOLO JSON.",
      messages: [{ role: "user", content: `Resume esta partida de D&D en JSON:
Personajes: ${JSON.stringify(game.characters?.map(c => ({ name: c.name, class: c.class, level: c.level })))}
Narrativas (últimas 5): ${game.narrative?.slice(-5).join(" | ")}
Turnos jugados: ${game.turn}

JSON: {"title":"título corto épico de la aventura","summary":"resumen de 2-3 oraciones de lo que ha pasado","keyEvents":["evento1","evento2","evento3"],"currentSituation":"dónde están ahora y qué enfrentan","mood":"el tono actual de la aventura"}` }]
    });
    const text = r.content.filter(b => b.type === "text").map(b => b.text).join("");
    const m = text.match(/\{[\s\S]*\}/);
    return m ? JSON.parse(m[0]) : null;
  } catch (e) { return null; }
}

app.post("/api/dnd/new", async (req, res) => {
  const { playerCount, userId, setting, existingHeroes } = req.body;
  const gameId = "dnd_" + Date.now();
  const newCount = playerCount || 0;
  const veterans = existingHeroes || [];
  const totalParty = veterans.length + newCount;

  let existingContext = "";
  if (veterans.length > 0) {
    existingContext = `\n\nHéroes VETERANOS que ya existen y DEBEN incluirse tal cual (mantén sus stats, nivel, inventario, XP y oro exactos):
${JSON.stringify(veterans.map(h => ({ name: h.name, race: h.race, class: h.class, level: h.bestLevel || h.level, hp: h.hp, maxHp: h.maxHp, ac: h.ac, str: h.str, dex: h.dex, con: h.con, int: h.int, wis: h.wis, cha: h.cha, inventory: h.inventory, trait: h.trait, backstory: h.backstory, skills: h.skills, xp: h.totalXp || h.xp, gold: h.gold, status: "vivo" })))}
Estos personajes VUELVEN a la acción con toda su experiencia previa.`;
  }

  try {
    const r = await client.messages.create({
      model: "claude-sonnet-4-20250514", max_tokens: 2048,
      system: DND_SYSTEM,
      messages: [{ role: "user", content: `Crea una nueva partida de D&D para ${totalParty} jugador(es).
Ambientación: ${setting || "fantasía clásica medieval"}.
${newCount > 0 ? `Genera ${newCount} personajes NUEVOS únicos con nombres épicos, clase y raza diferente. Stats con 4d6 drop lowest. Nivel 1.` : "No generes personajes nuevos."}
${existingContext}

Narra la intro épica: cómo se reúne el grupo (veteranos y novatos si los hay) y el gancho de la aventura.
Da 4 opciones.

IMPORTANTE: "characters" debe incluir TODOS los personajes (veteranos + nuevos). Cada uno con:
{"name":"...","race":"...","class":"...","level":X,"hp":X,"maxHp":X,"ac":X,"str":X,"dex":X,"con":X,"int":X,"wis":X,"cha":X,"inventory":["..."],"trait":"...","backstory":"...","skills":["..."],"xp":X,"gold":X,"status":"vivo"}` }]
    });
    const text = r.content.filter(b => b.type === "text").map(b => b.text).join("");
    const gameData = parseLLMJson(text);

    const game = {
      id: gameId, userId, playerCount: totalParty, setting: setting || "fantasía medieval",
      characters: gameData.characters,
      history: [{ role: "assistant", content: text }],
      narrative: [gameData.narrative],
      memory: { title: "Nueva Aventura", summary: gameData.narrative?.substring(0, 200), keyEvents: ["La aventura comienza"], currentSituation: "Los héroes se reúnen", mood: gameData.ambiance || "epic" },
      turn: 1, createdAt: new Date().toISOString(),
    };
    saveGame(gameId, game);
    updateHeroes(gameData.characters || [], gameId);

    const idx = loadDndIndex();
    idx.push({ id: gameId, userId, playerCount, createdAt: game.createdAt, title: "Nueva Aventura", setting: game.setting });
    saveDndIndex(idx);

    res.json({ gameId, ...gameData });
  } catch (e) {
    console.error("DnD error:", e.message);
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/dnd/:gameId/action", async (req, res) => {
  const game = loadGame(req.params.gameId);
  if (!game) return res.status(404).json({ error: "Partida no encontrada" });

  const { action, diceResult, activeCharacter, turnType } = req.body;
  let userMsg = action;
  if (diceResult !== undefined) userMsg += ` [Resultado del dado: ${diceResult}]`;
  if (activeCharacter) userMsg = `[${activeCharacter}]: ${userMsg}`;
  if (turnType === "group") userMsg = `[DECISIÓN GRUPAL]: ${userMsg}`;
  game.history.push({ role: "user", content: userMsg });

  const messages = game.history.slice(-20).map(({ role, content }) => ({ role, content }));

  const memCtx = game.memory ? `\n\n## Memoria de la partida:
Título: ${game.memory.title}
Resumen: ${game.memory.summary}
Eventos clave: ${(game.memory.keyEvents || []).join(", ")}
Situación actual: ${game.memory.currentSituation}` : "";

  // Determine round-robin state
  const charNames = (game.characters || []).filter(c => c.status !== "muerto").map(c => c.name);
  const currentCharIdx = game.roundRobinIdx || 0;
  const roundPhase = game.roundPhase || "individual"; // individual, group, dm_event
  let nextCharIdx = currentCharIdx;
  let nextPhase = roundPhase;

  // Advance round-robin
  if (roundPhase === "individual") {
    nextCharIdx = currentCharIdx + 1;
    if (nextCharIdx >= charNames.length) {
      nextPhase = "group"; nextCharIdx = 0;
    }
  } else if (roundPhase === "group") {
    nextPhase = "dm_event";
  } else {
    nextPhase = "individual"; nextCharIdx = 0; // New round
  }

  const nextCharName = charNames[nextCharIdx] || charNames[0] || "grupo";
  const nextChar = game.characters?.find(c => c.name === nextCharName);

  const turnInfo = `
## Estado del turno:
Ronda: ${Math.floor((game.turn || 0) / (charNames.length + 2)) + 1}
Fase anterior: ${turnType || roundPhase} ${activeCharacter ? `(${activeCharacter})` : ""}
SIGUIENTE TURNO: ${nextPhase === "individual" ? `Individual de ${nextCharName} (${nextChar?.class || "?"}, STR:${nextChar?.str||10} DEX:${nextChar?.dex||10} INT:${nextChar?.int||10} WIS:${nextChar?.wis||10} CHA:${nextChar?.cha||10})` : nextPhase === "group" ? "DECISIÓN GRUPAL del equipo" : "EVENTO DEL DM (giro narrativo, encuentro o consecuencia)"}
${nextPhase === "individual" && nextChar ? `Las opciones deben ser específicas para ${nextCharName} basadas en su clase (${nextChar.class}), habilidades (${(nextChar.skills||[]).join(", ")}), y stats dominantes. Personaliza las opciones a lo que ESTE personaje haría.` : ""}
${nextPhase === "group" ? "Las opciones deben ser decisiones estratégicas que afectan a todo el grupo." : ""}
${nextPhase === "dm_event" ? "Introduce un giro narrativo, encuentro aleatorio, trampa, NPC o consecuencia de acciones anteriores. Las opciones son reacciones del grupo." : ""}`;

  try {
    const r = await client.messages.create({
      model: "claude-sonnet-4-20250514", max_tokens: 2048,
      system: DND_SYSTEM + `\n\nPersonajes:\n${JSON.stringify(game.characters)}\n\n## Registros de personajes (historial compacto):\n${(game.characters || []).map(c => getCharSummary(c.name)).filter(Boolean).join("\n")}\n\nTurno: ${game.turn}\nAmbientación: ${game.setting || "fantasía"}${memCtx}${turnInfo}

IMPORTANTE:
- "characters" SIEMPRE actualizado con todos los personajes (HP, XP, items, nivel)
- XP individual por acciones heroicas + XP grupal por encuentros
- Cada 300 XP = level up (+HP, +1 stat principal, nueva habilidad)
- "turnType" debe ser "${nextPhase}"
- "activeCharacter" debe ser "${nextPhase === 'individual' ? nextCharName : ''}" (null si grupal/dm)
- "nextTurn" indica quién sigue después`,
      messages,
    });

    const text = r.content.filter(b => b.type === "text").map(b => b.text).join("");
    const result = parseLLMJson(text);

    game.history.push({ role: "assistant", content: text });
    game.narrative.push(result.narrative);
    game.turn++;
    game.roundRobinIdx = nextCharIdx;
    game.roundPhase = nextPhase;
    if (result.characters) {
      game.characters = result.characters;
      updateHeroes(result.characters, req.params.gameId, game.turn);
    }
    // Log events per character
    if (result.event) {
      (game.characters || []).forEach(c => {
        logCharEvent(c.name, { type: result.event, turn: game.turn, gameId: req.params.gameId, desc: `${result.event}: ${(result.narrative||"").substring(0,80)}` });
      });
    }
    if (result.combat?.enemies) {
      (game.characters || []).forEach(c => {
        const log = loadCharLog(c.name);
        if (log) { log.combatRecord.fights++; saveCharLog(c.name, log); }
      });
    }
    if (result.diceCheck?.character) {
      logCharSkillUse(result.diceCheck.character, result.diceCheck.skill || "general");
    }
    if (result.loot) {
      result.loot.forEach(l => {
        if (l.owner) logCharEvent(l.owner, { type: "loot", turn: game.turn, gameId: req.params.gameId, desc: `Obtuvo ${l.name}` });
      });
    }
    if (activeCharacter) {
      logCharEvent(activeCharacter, { type: "action", turn: game.turn, gameId: req.params.gameId, desc: `Acción: ${action.substring(0,60)}` });
    }
    saveGame(req.params.gameId, game);

    // Update memory every 5 turns
    if (game.turn % 5 === 0) {
      generateGameSummary(game).then(mem => {
        if (mem) {
          game.memory = mem;
          saveGame(req.params.gameId, game);
          // Update index title
          const idx = loadDndIndex();
          const entry = idx.find(g => g.id === req.params.gameId);
          if (entry) { entry.title = mem.title; saveDndIndex(idx); }
          console.log(`📜 Memoria actualizada: ${mem.title}`);
        }
      }).catch(() => {});
    }

    res.json(result);
  } catch (e) {
    console.error("DnD action error:", e.message);
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/dnd/:gameId", (req, res) => {
  const game = loadGame(req.params.gameId);
  if (!game) return res.status(404).json({ error: "No" });
  res.json(game);
});

app.get("/api/dnd/list/:userId", (req, res) => {
  const idx = loadDndIndex().filter(g => g.userId === req.params.userId);
  res.json(idx);
});

// Rename game
app.put("/api/dnd/:gameId/rename", (req, res) => {
  const { title } = req.body;
  if (!title) return res.status(400).json({ error: "Falta título" });
  const game = loadGame(req.params.gameId);
  if (!game) return res.status(404).json({ error: "No" });
  if (!game.memory) game.memory = {};
  game.memory.title = title;
  saveGame(req.params.gameId, game);
  // Update index
  const idx = loadDndIndex();
  const entry = idx.find(g => g.id === req.params.gameId);
  if (entry) { entry.title = title; saveDndIndex(idx); }
  res.json({ ok: true });
});

// Add player to active game
app.post("/api/dnd/:gameId/add-player", async (req, res) => {
  const game = loadGame(req.params.gameId);
  if (!game) return res.status(404).json({ error: "Partida no encontrada" });
  const { existingHero, generateNew } = req.body;

  if (existingHero) {
    const heroes = loadHeroes();
    const hero = heroes.find(h => h.name === existingHero);
    if (!hero) return res.status(404).json({ error: "Héroe no encontrado" });
    if (game.characters.find(c => c.name === hero.name)) return res.status(400).json({ error: "Ya está en la partida" });
    const char = { name: hero.name, race: hero.race, class: hero.class, level: hero.bestLevel || hero.level || 1, hp: hero.hp || hero.maxHp, maxHp: hero.maxHp, ac: hero.ac, str: hero.str, dex: hero.dex, con: hero.con, int: hero.int, wis: hero.wis, cha: hero.cha, inventory: hero.inventory || [], trait: hero.trait, backstory: hero.backstory, skills: hero.skills || [], xp: hero.totalXp || hero.xp || 0, gold: hero.gold || 0, status: "vivo" };
    game.characters.push(char);
    game.playerCount = game.characters.length;
    game.history.push({ role: "user", content: `[EVENTO: ${char.name} (${char.race} ${char.class} Nv${char.level}) se une a la partida! Narra su llegada épica.]` });
    saveGame(req.params.gameId, game);
    updateHeroes([char], req.params.gameId, game.turn);
    logCharEvent(char.name, { type: "joined", turn: game.turn, gameId: req.params.gameId, desc: `Se unió a "${game.memory?.title || "partida"}"` });
    res.json({ character: char, type: "existing" });
  } else if (generateNew) {
    try {
      const r = await client.messages.create({
        model: "claude-sonnet-4-20250514", max_tokens: 512,
        system: "Genera UN personaje D&D 5e. Responde SOLO JSON válido.",
        messages: [{ role: "user", content: `Genera 1 personaje para unirse a partida en curso. Ambientación: ${game.setting || "fantasía"}. Existentes: ${game.characters.map(c => `${c.name}(${c.race} ${c.class})`).join(", ")}. Raza/clase DIFERENTE. Nivel 1. Stats 4d6 drop lowest. JSON: {"name":"...","race":"...","class":"...","level":1,"hp":X,"maxHp":X,"ac":X,"str":X,"dex":X,"con":X,"int":X,"wis":X,"cha":X,"inventory":["..."],"trait":"...","backstory":"...","skills":["..."],"xp":0,"gold":15,"status":"vivo"}` }]
      });
      const text = r.content.filter(b => b.type === "text").map(b => b.text).join("");
      const char = JSON.parse(text.match(/\{[\s\S]*\}/)[0]);
      game.characters.push(char);
      game.playerCount = game.characters.length;
      game.history.push({ role: "user", content: `[EVENTO: ${char.name} (${char.race} ${char.class}) se une como nuevo héroe! Narra su llegada.]` });
      saveGame(req.params.gameId, game);
      updateHeroes([char], req.params.gameId, game.turn);
      res.json({ character: char, type: "new" });
    } catch (e) { res.status(500).json({ error: e.message }); }
  } else {
    res.status(400).json({ error: "Especifica existingHero o generateNew" });
  }
});

// Rename hero
app.put("/api/dnd/hero/:name/rename", (req, res) => {
  const { newName } = req.body;
  if (!newName) return res.status(400).json({ error: "Falta nombre" });
  const oldName = decodeURIComponent(req.params.name);

  // Update in heroes
  const heroes = loadHeroes();
  const hero = heroes.find(h => h.name === oldName);
  if (!hero) return res.status(404).json({ error: "Héroe no encontrado" });
  const gameId = hero.gameId;
  hero.name = newName;
  saveHeroes(heroes);

  // Update in game file
  if (gameId) {
    const game = loadGame(gameId);
    if (game?.characters) {
      const c = game.characters.find(c => c.name === oldName);
      if (c) { c.name = newName; saveGame(gameId, game); }
    }
  }

  console.log(`📝 Héroe renombrado: ${oldName} → ${newName}`);
  res.json({ ok: true });
});

// Leaderboard
app.get("/api/dnd/leaderboard/all", (_req, res) => {
  const heroes = loadHeroes();
  // Sort by level desc, then XP desc
  heroes.sort((a, b) => (b.bestLevel || b.level || 1) - (a.bestLevel || a.level || 1) || (b.totalXp || 0) - (a.totalXp || 0));
  res.json(heroes);
});

// Character detail
app.get("/api/dnd/hero/:name", (req, res) => {
  const heroes = loadHeroes();
  const hero = heroes.find(h => h.name === decodeURIComponent(req.params.name));
  if (!hero) return res.status(404).json({ error: "Héroe no encontrado" });
  res.json(hero);
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  const heroes = loadHeroes();
  const games = loadDndIndex();
  const users = loadUsers();
  console.log(`\n🐉 D&D Game en http://localhost:${PORT}`);
  console.log(`👥 ${Object.keys(users).length} usuario(s) | ⚔️ ${games.length} partida(s) | 🏆 ${heroes.length} héroe(s)\n`);
});
