# D&D Game

AI-powered Dungeons & Dragons 5e game with Claude as Dungeon Master, persistent heroes across campaigns, fantasy world map, and ElevenLabs voice narration.

## Features

- **AI Dungeon Master**: Claude Sonnet 4 narrates the adventure following D&D 5e rules
- **Round-robin turns**: Individual character turns + group decisions + DM events
- **Persistent heroes**: Characters survive across campaigns with full progression
- **Leaderboard**: Global ranking of all heroes (level, XP, kills, gold)
- **Character logs**: Per-hero history of stats, events, combats, items
- **Fantasy world map**: Animated 2D map with continents (Verdantia, Kharador, Ashenmoor, Frostheim, Drakenmire)
- **Character sprites**: WoW-style tokens on the map with HP bars and class colors
- **Dice rolling**: Automatic d20 with crit/fumble animations
- **Voice narration (ElevenLabs)**: Customizable narrator voice with live presets
- **Game memory**: Auto-summarized campaign progress
- **Add/remove players mid-game**: Bring veteran heroes or generate new ones

## Setup

```bash
npm install

ANTHROPIC_API_KEY=sk-ant-... \
ELEVENLABS_API_KEY=sk_... \
node server.js
```

Open http://localhost:3001

## Default User
- Username: `darkness`
- Password: `dark1234`

## Tech

- Backend: Node.js + Express
- AI: Anthropic Claude API (Sonnet 4)
- Voice: ElevenLabs Multilingual v2
- Map: Canvas 2D
- Storage: JSON files (data/)

## D&D 5e Rules
The game follows core D&D 5e mechanics: d20 rolls, ability modifiers, AC, HP, death saves, level progression (300 XP per level), classes (Fighter, Wizard, Cleric, Rogue, Barbarian, Bard, Ranger, Druid, Sorcerer, Warlock, Paladin, Monk).
