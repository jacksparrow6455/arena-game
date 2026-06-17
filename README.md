# Arena

A browser-based **survivors-like roguelite** — kite endless swarms, auto-fire, vacuum up XP, and chain upgrades into a build that can survive the bosses. Built from scratch in TypeScript on a raw Canvas 2D renderer, no game engine.

> Move with **WASD / arrows**. Your weapon fires itself. Collect green gems to level up and pick an upgrade. Survive as long as you can. Earn **cores** to buy permanent upgrades between runs.

## Features

- Momentum-based movement with a follow-camera over an infinite scrolling world
- Auto-targeting weapon with multishot, piercing, and tunable fire rate
- Three enemy archetypes (grunt / fast scout / heavy tank) plus a recurring **boss**
- A spawn + difficulty curve that ramps the longer you survive
- XP, leveling, and a **choose-1-of-3 upgrade** screen — data-driven, so the build space grows just by adding entries
- **Meta-progression**: spend cores on permanent upgrades, persisted across sessions via `localStorage`
- Juice: particle bursts, screen shake, floating damage numbers, eased fades
- Synthesized sound effects via the Web Audio API — zero audio assets
- A spatial-hash grid for broad-phase collision: **2,000 enemies at 60 fps**

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
```

## Build & deploy

```bash
npm run build    # static output in dist/
npm run preview  # serve the production build locally
```

The build is fully static, so it deploys anywhere:

- **Vercel / Netlify** — point at the repo; build `npm run build`, output `dist/`.
- **GitHub Pages** — build with the repo path as the base, then publish `dist/`:
  ```bash
  npm run build -- --base=/arena/
  ```

## Tech & architecture

- **TypeScript + Vite**, raw **Canvas 2D**, fixed-timestep simulation (`1/60`) decoupled from render.
- `src/vec2.ts` — minimal 2D vector math (POJO + free functions).
- `src/grid.ts` — generic uniform spatial hash; turns the O(n²) collision sweeps into ~O(n).
- `src/audio.ts` — Web Audio oscillator SFX, lazily initialized on first user gesture.
- `src/main.ts` — the game: state machine (`title → playing → levelup → gameover`), entity systems, object-pooled projectiles, progression, meta, and rendering.

## Engineering devlog

Built in phases, each one a deliberate learning step:

0. **Scaffold** — Vite/TS, the fixed-timestep loop, delta time.
1. **Movement & camera** — vectors, velocity + frame-rate-independent friction, world-space vs screen-space.
2. **Enemies** — seek steering, circle collision, collision response, a spawner.
3. **Combat** — auto-targeting, object pooling, swap-remove, enemy HP/death.
4. **Progression** — XP/leveling, a pausing upgrade screen, data-driven `stats` + upgrade list.
5. **Performance** — a spatial-hash grid replacing the O(n²) loops; profiling discipline (deferred WebGL/ECS on purpose).
6. **Juice & audio** — particles, screen shake, damage numbers, easing, synthesized SFX.
7. **Stakes & content** — player HP + i-frames, enemy types, bosses, difficulty ramp, `localStorage` meta-progression.
8. **Shipping** — title / game-over screens, a proper state machine, this README.

## Possible next steps

Online leaderboard · daily-seed runs · more weapons & evolutions · touch controls · WebGL renderer (PixiJS) once draw calls — not collision — become the bottleneck.
