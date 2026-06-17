import { type Vec2, vec, sub, normalize, dist } from "./vec2";
import { SpatialGrid } from "./grid";
import { initAudio, sfx } from "./audio";

const canvas = document.getElementById("game") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;

function resize() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
}
window.addEventListener("resize", resize);
resize();

// ============================================================================
// GAME STATE MACHINE
// title -> playing -> levelup (overlay) -> playing ... -> gameover -> title
// update() only simulates while "playing"; render() branches per state.
// ============================================================================
type GameState = "title" | "playing" | "levelup" | "gameover";
let state: GameState = "title";

// --- input ---
const keys = new Set<string>();

// --- player ---
const player = {
  pos: vec(0, 0),
  vel: vec(0, 0),
  radius: 14,
  hp: 5,
  maxHp: 5,
  invuln: 0, // seconds of invulnerability after being hit
};

const ACCEL = 2600;
const FRICTION = 11;

// Base run stats. Returned fresh each run, then nudged by permanent upgrades.
function baseStats() {
  return {
    moveSpeed: 340,
    fireInterval: 0.3,
    damage: 1,
    projectileSpeed: 600,
    projectileCount: 1,
    spread: 0.2,
    pierce: 1,
    magnetRadius: 130,
    pickupRange: 28,
  };
}
let stats = baseStats();

function readInputDir(): Vec2 {
  let x = 0;
  let y = 0;
  if (keys.has("w") || keys.has("arrowup")) y -= 1;
  if (keys.has("s") || keys.has("arrowdown")) y += 1;
  if (keys.has("a") || keys.has("arrowleft")) x -= 1;
  if (keys.has("d") || keys.has("arrowright")) x += 1;
  return normalize({ x, y });
}

// ============================================================================
// ENEMIES
// ============================================================================
interface Enemy {
  pos: Vec2;
  vel: Vec2;
  radius: number;
  speed: number;
  hp: number;
  maxHp: number;
  hitFlash: number;
  color: string;
  xp: number;
  cores: number;
  boss: boolean;
}

interface EType {
  radius: number;
  speed: number;
  hp: number;
  color: string;
  xp: number;
  cores: number;
}

// Enemy roster — pure data. Unlocks scale in over time (see pickType).
const ETYPES: EType[] = [
  { radius: 12, speed: 120, hp: 2, color: "#f43f5e", xp: 1, cores: 0 }, // grunt
  { radius: 8, speed: 215, hp: 1, color: "#fb923c", xp: 1, cores: 0 }, // scout (fast/fragile)
  { radius: 22, speed: 70, hp: 8, color: "#c084fc", xp: 3, cores: 1 }, // tank (slow/tough)
];
const BOSS: EType = { radius: 46, speed: 62, hp: 120, color: "#e879f9", xp: 30, cores: 5 };

const enemies: Enemy[] = [];
const MAX_ENEMIES = 2000;
const BOSS_INTERVAL = 45; // seconds between bosses

// Spatial grid. CELL is larger than the biggest interaction distance
// (boss r46 + grunt r12 = 58 < 64) so a 3x3 query always catches real overlaps.
const CELL = 64;
const grid = new SpatialGrid<Enemy>(CELL);

let spawnTimer = 0;
let bossTimer = BOSS_INTERVAL;

function pickType(): EType {
  const r = Math.random();
  if (runTime > 40 && r < 0.15) return ETYPES[2]; // tanks after 40s
  if (runTime > 15 && r < 0.4) return ETYPES[1]; // scouts after 15s
  return ETYPES[0];
}

function spawnEnemy(t: EType, boss = false) {
  const angle = Math.random() * Math.PI * 2;
  const spawnDist = Math.hypot(canvas.width, canvas.height) / 2 + 40;
  const pos = vec(player.pos.x + Math.cos(angle) * spawnDist, player.pos.y + Math.sin(angle) * spawnDist);
  // difficulty ramp: enemies get tankier and a touch faster the longer you live
  const hp = Math.ceil(t.hp * (1 + runTime / 45));
  enemies.push({
    pos,
    vel: vec(0, 0),
    radius: t.radius,
    speed: t.speed * (1 + runTime / 300),
    hp,
    maxHp: hp,
    hitFlash: 0,
    color: t.color,
    xp: t.xp,
    cores: t.cores,
    boss,
  });
}

function updateEnemies(dt: number) {
  for (const e of enemies) {
    const toPlayer = normalize(sub(player.pos, e.pos));
    e.vel.x = toPlayer.x * e.speed;
    e.vel.y = toPlayer.y * e.speed;
    e.pos.x += e.vel.x * dt;
    e.pos.y += e.vel.y * dt;
    if (e.hitFlash > 0) e.hitFlash -= dt;
  }
}

function rebuildGrid() {
  grid.clear();
  for (const e of enemies) grid.insert(e);
}

function separateEnemies() {
  for (const e of enemies) {
    grid.queryNearby(e.pos, 1, (other) => {
      if (other === e) return;
      const dx = e.pos.x - other.pos.x;
      const dy = e.pos.y - other.pos.y;
      const d = Math.hypot(dx, dy);
      const min = e.radius + other.radius;
      if (d > 0 && d < min) {
        const push = (min - d) * 0.5;
        e.pos.x += (dx / d) * push;
        e.pos.y += (dy / d) * push;
      }
    });
  }
}

function removeDeadEnemies() {
  for (let i = 0; i < enemies.length; ) {
    const e = enemies[i];
    if (e.hp <= 0) {
      kills++;
      runCores += e.cores;
      gems.push({ pos: vec(e.pos.x, e.pos.y), value: e.xp });
      spawnParticles(e.pos, e.color, e.boss ? 40 : 7);
      if (e.boss) {
        shake = Math.max(shake, 16);
        sfx.bossDie();
        addFloat(e.pos, "BOSS DOWN", "#e879f9");
      }
      enemies[i] = enemies[enemies.length - 1];
      enemies.pop();
    } else {
      i++;
    }
  }
}

// ============================================================================
// PROJECTILES (object pool)
// ============================================================================
interface Projectile {
  pos: Vec2;
  vel: Vec2;
  radius: number;
  life: number;
  damage: number;
  pierce: number;
  active: boolean;
}

const projectiles: Projectile[] = [];
const pool: Projectile[] = [];
const PROJECTILE_LIFE = 1.0;
let fireTimer = 0;
let lastHitSound = 0;

function spawnProjectile(from: Vec2, dir: Vec2) {
  let p = pool.pop();
  if (!p) {
    p = { pos: vec(), vel: vec(), radius: 4, life: 0, damage: 0, pierce: 1, active: false };
    projectiles.push(p);
  }
  p.pos.x = from.x;
  p.pos.y = from.y;
  p.vel.x = dir.x * stats.projectileSpeed;
  p.vel.y = dir.y * stats.projectileSpeed;
  p.radius = 4;
  p.life = PROJECTILE_LIFE;
  p.damage = stats.damage;
  p.pierce = stats.pierce;
  p.active = true;
}

function recycle(p: Projectile) {
  p.active = false;
  pool.push(p);
}

function nearestEnemy(from: Vec2): Enemy | null {
  let best: Enemy | null = null;
  let bestD = Infinity;
  for (const e of enemies) {
    const d = dist(from, e.pos);
    if (d < bestD) {
      bestD = d;
      best = e;
    }
  }
  return best;
}

function fireWeapon() {
  const target = nearestEnemy(player.pos);
  if (!target) return;
  const base = normalize(sub(target.pos, player.pos));
  const baseAngle = Math.atan2(base.y, base.x);
  const n = stats.projectileCount;
  for (let i = 0; i < n; i++) {
    const offset = (i - (n - 1) / 2) * stats.spread;
    const a = baseAngle + offset;
    spawnProjectile(player.pos, { x: Math.cos(a), y: Math.sin(a) });
  }
}

function updateProjectiles(dt: number) {
  for (const p of projectiles) {
    if (!p.active) continue;
    p.pos.x += p.vel.x * dt;
    p.pos.y += p.vel.y * dt;
    p.life -= dt;
    if (p.life <= 0) {
      recycle(p);
      continue;
    }
    let hit: Enemy | null = null;
    grid.queryNearby(p.pos, 1, (e) => {
      if (hit) return;
      if (dist(p.pos, e.pos) < p.radius + e.radius) hit = e;
    });
    if (hit) {
      const e: Enemy = hit;
      e.hp -= p.damage;
      e.hitFlash = 0.08;
      addFloat(e.pos, `${p.damage}`, "#fef08a");
      if (runTime - lastHitSound > 0.04) {
        sfx.hit();
        lastHitSound = runTime;
      }
      p.pierce -= 1;
      if (p.pierce <= 0) recycle(p);
    }
  }
}

// ============================================================================
// XP GEMS
// ============================================================================
interface Gem {
  pos: Vec2;
  value: number;
}

const gems: Gem[] = [];
let lastPickupSound = 0;

function updateGems(dt: number) {
  for (let i = 0; i < gems.length; ) {
    const g = gems[i];
    const d = dist(g.pos, player.pos);
    if (d < stats.magnetRadius) {
      const dir = normalize(sub(player.pos, g.pos));
      g.pos.x += dir.x * 480 * dt;
      g.pos.y += dir.y * 480 * dt;
    }
    if (d < stats.pickupRange) {
      xp += g.value;
      if (runTime - lastPickupSound > 0.03) {
        sfx.pickup();
        lastPickupSound = runTime;
      }
      gems[i] = gems[gems.length - 1];
      gems.pop();
      if (state === "playing" && xp >= xpToNext) levelUp();
      continue;
    }
    i++;
  }
}

// ============================================================================
// PARTICLES & FLOATING TEXT (juice)
// ============================================================================
interface Particle {
  pos: Vec2;
  vel: Vec2;
  life: number;
  maxLife: number;
  color: string;
  radius: number;
}

const particles: Particle[] = [];

function spawnParticles(at: Vec2, color: string, count: number) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = 60 + Math.random() * 200;
    const maxLife = 0.4 + Math.random() * 0.4;
    particles.push({
      pos: vec(at.x, at.y),
      vel: vec(Math.cos(a) * sp, Math.sin(a) * sp),
      life: maxLife,
      maxLife,
      color,
      radius: 2 + Math.random() * 2,
    });
  }
}

function updateParticles(dt: number) {
  for (let i = 0; i < particles.length; ) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) {
      particles[i] = particles[particles.length - 1];
      particles.pop();
      continue;
    }
    p.pos.x += p.vel.x * dt;
    p.pos.y += p.vel.y * dt;
    const damp = Math.exp(-4 * dt);
    p.vel.x *= damp;
    p.vel.y *= damp;
    i++;
  }
}

interface FloatText {
  pos: Vec2;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

const floats: FloatText[] = [];

function addFloat(at: Vec2, text: string, color: string) {
  floats.push({ pos: vec(at.x, at.y - 8), text, color, life: 0.6, maxLife: 0.6 });
}

function updateFloats(dt: number) {
  for (let i = 0; i < floats.length; ) {
    const f = floats[i];
    f.life -= dt;
    f.pos.y -= 32 * dt;
    if (f.life <= 0) {
      floats[i] = floats[floats.length - 1];
      floats.pop();
      continue;
    }
    i++;
  }
}

// screen shake magnitude, decays over time
let shake = 0;
let hitFlash = 0;

// easeOutCubic — used for fades; the gentle deceleration reads as "polish"
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

// ============================================================================
// PROGRESSION / LEVELING
// ============================================================================
let xp = 0;
let level = 1;
let xpToNext = 5;

interface Upgrade {
  name: string;
  desc: string;
  apply: () => void;
}

const UPGRADES: Upgrade[] = [
  { name: "Rapid Fire", desc: "Fire 15% faster", apply: () => (stats.fireInterval *= 0.85) },
  { name: "Power Shot", desc: "+1 damage per hit", apply: () => (stats.damage += 1) },
  { name: "Multishot", desc: "+1 bullet per shot", apply: () => (stats.projectileCount += 1) },
  { name: "Piercing", desc: "Bullets pass through +1 enemy", apply: () => (stats.pierce += 1) },
  { name: "Swift", desc: "+40 move speed", apply: () => (stats.moveSpeed += 40) },
  { name: "Velocity", desc: "+120 bullet speed", apply: () => (stats.projectileSpeed += 120) },
  { name: "Magnet", desc: "+90 pickup magnet range", apply: () => (stats.magnetRadius += 90) },
  { name: "Regen", desc: "Heal +1 HP now", apply: () => (player.hp = Math.min(player.maxHp, player.hp + 1)) },
];

let choices: Upgrade[] = [];

function pickThreeUpgrades(): Upgrade[] {
  return [...UPGRADES].sort(() => Math.random() - 0.5).slice(0, 3);
}

function levelUp() {
  level++;
  xp -= xpToNext;
  xpToNext = Math.ceil(xpToNext * 1.4);
  choices = pickThreeUpgrades();
  sfx.levelUp();
  state = "levelup";
}

function choose(i: number) {
  if (state !== "levelup" || i >= choices.length) return;
  choices[i].apply();
  if (xp >= xpToNext) {
    levelUp(); // banked another level
  } else {
    state = "playing";
    choices = [];
  }
}

// ============================================================================
// META-PROGRESSION (persisted to localStorage)
// ============================================================================
interface Meta {
  cores: number;
  bestTime: number;
  bestLevel: number;
  perms: number[]; // levels purchased: [vitality, might, fleet]
}

const PERM_DEFS = [
  { name: "Vitality", desc: "+1 starting max HP", cost: (lvl: number) => 3 + lvl * 2 },
  { name: "Might", desc: "+1 starting damage", cost: (lvl: number) => 4 + lvl * 3 },
  { name: "Fleet", desc: "+15 starting move speed", cost: (lvl: number) => 3 + lvl * 2 },
];

function loadMeta(): Meta {
  try {
    const s = localStorage.getItem("arena.meta");
    if (s) {
      const m = JSON.parse(s) as Meta;
      if (m && Array.isArray(m.perms) && m.perms.length === 3) return m;
    }
  } catch {
    /* corrupt or unavailable storage — fall through to defaults */
  }
  return { cores: 0, bestTime: 0, bestLevel: 1, perms: [0, 0, 0] };
}

function saveMeta() {
  try {
    localStorage.setItem("arena.meta", JSON.stringify(meta));
  } catch {
    /* storage unavailable — meta just won't persist this session */
  }
}

let meta = loadMeta();
let runCores = 0;
let lastEarned = 0;

function buyPerm(i: number) {
  const lvl = meta.perms[i];
  const cost = PERM_DEFS[i].cost(lvl);
  if (meta.cores >= cost) {
    meta.cores -= cost;
    meta.perms[i]++;
    saveMeta();
  }
}

// ============================================================================
// RUN LIFECYCLE
// ============================================================================
let runTime = 0;
let kills = 0;

function startRun() {
  enemies.length = 0;
  projectiles.length = 0;
  pool.length = 0;
  gems.length = 0;
  particles.length = 0;
  floats.length = 0;

  stats = baseStats();
  stats.damage += meta.perms[1]; // Might
  stats.moveSpeed += meta.perms[2] * 15; // Fleet

  player.pos.x = 0;
  player.pos.y = 0;
  player.vel.x = 0;
  player.vel.y = 0;
  player.maxHp = 5 + meta.perms[0]; // Vitality
  player.hp = player.maxHp;
  player.invuln = 0;

  xp = 0;
  level = 1;
  xpToNext = 5;
  kills = 0;
  runTime = 0;
  runCores = 0;
  spawnTimer = 0;
  fireTimer = 0;
  bossTimer = BOSS_INTERVAL;
  shake = 0;
  hitFlash = 0;
  lastHitSound = 0;
  lastPickupSound = 0;

  state = "playing";
}

function gameOver() {
  lastEarned = Math.floor(kills / 5) + runCores;
  meta.cores += lastEarned;
  if (runTime > meta.bestTime) meta.bestTime = runTime;
  if (level > meta.bestLevel) meta.bestLevel = level;
  saveMeta();
  sfx.gameOver();
  state = "gameover";
}

function checkPlayerCollision(dt: number) {
  if (player.invuln > 0) {
    player.invuln -= dt;
    return;
  }
  let touched = false;
  grid.queryNearby(player.pos, 1, (e) => {
    if (!touched && dist(player.pos, e.pos) < player.radius + e.radius) touched = true;
  });
  if (touched) {
    player.hp -= 1;
    player.invuln = 0.7; // i-frames so one touch isn't instant death
    hitFlash = 0.15;
    shake = Math.max(shake, 9);
    sfx.hurt();
    spawnParticles(player.pos, "#ef4444", 10);
    if (player.hp <= 0) gameOver();
  }
}

// ============================================================================
// UPDATE
// ============================================================================
function update(dt: number) {
  if (state !== "playing") return;

  runTime += dt;

  // player movement
  const dir = readInputDir();
  player.vel.x += dir.x * ACCEL * dt;
  player.vel.y += dir.y * ACCEL * dt;
  const damp = Math.exp(-FRICTION * dt);
  player.vel.x *= damp;
  player.vel.y *= damp;
  const speed = Math.hypot(player.vel.x, player.vel.y);
  if (speed > stats.moveSpeed) {
    const s = stats.moveSpeed / speed;
    player.vel.x *= s;
    player.vel.y *= s;
  }
  player.pos.x += player.vel.x * dt;
  player.pos.y += player.vel.y * dt;

  // spawning (interval shrinks as the run goes on)
  spawnTimer -= dt;
  const interval = Math.max(0.06, 0.6 - runTime * 0.008);
  if (spawnTimer <= 0 && enemies.length < MAX_ENEMIES) {
    spawnEnemy(pickType());
    spawnTimer = interval;
  }
  bossTimer -= dt;
  if (bossTimer <= 0) {
    spawnEnemy(BOSS, true);
    bossTimer = BOSS_INTERVAL;
    addFloat(player.pos, "BOSS INCOMING", "#e879f9");
  }

  updateEnemies(dt);
  rebuildGrid();
  separateEnemies();

  fireTimer -= dt;
  if (fireTimer <= 0) {
    fireWeapon();
    fireTimer = stats.fireInterval;
  }

  updateProjectiles(dt);
  removeDeadEnemies();
  updateGems(dt);
  updateParticles(dt);
  updateFloats(dt);

  checkPlayerCollision(dt);
  if (hitFlash > 0) hitFlash -= dt;
  if (shake > 0) shake = Math.max(0, shake - 40 * dt);
}

// ============================================================================
// RENDERING
// ============================================================================
const cam = vec(0, 0);
const BG = 64;

function drawBackground() {
  const left = cam.x;
  const top = cam.y;
  const right = cam.x + canvas.width;
  const bottom = cam.y + canvas.height;
  ctx.strokeStyle = "#1b1b26";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = Math.floor(left / BG) * BG; x < right; x += BG) {
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
  }
  for (let y = Math.floor(top / BG) * BG; y < bottom; y += BG) {
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
  }
  ctx.stroke();
}

function wrapText(text: string, cx: number, y: number, maxWidth: number, lineH: number) {
  const words = text.split(" ");
  let line = "";
  let yy = y;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, cx, yy);
      line = word;
      yy += lineH;
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, cx, yy);
}

function formatTime(t: number): string {
  const s = Math.floor(t);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

type Rect = { x: number; y: number; w: number; h: number };
const inRect = (r: Rect, x: number, y: number) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

function levelCardRects(): Rect[] {
  const w = 260;
  const h = 300;
  const gap = 30;
  const total = w * 3 + gap * 2;
  const sx = (canvas.width - total) / 2;
  const y = (canvas.height - h) / 2;
  return [0, 1, 2].map((i) => ({ x: sx + i * (w + gap), y, w, h }));
}

function permCardRects(): Rect[] {
  const w = 240;
  const h = 150;
  const gap = 24;
  const total = w * 3 + gap * 2;
  const sx = (canvas.width - total) / 2;
  const y = 260;
  return [0, 1, 2].map((i) => ({ x: sx + i * (w + gap), y, w, h }));
}

function playBtnRect(): Rect {
  const w = 280;
  const h = 56;
  return { x: (canvas.width - w) / 2, y: 470, w, h };
}

function gameOverBtnRect(): Rect {
  const w = 220;
  const h = 52;
  return { x: (canvas.width - w) / 2, y: canvas.height / 2 + 70, w, h };
}

function drawWorld() {
  cam.x = player.pos.x - canvas.width / 2;
  cam.y = player.pos.y - canvas.height / 2;
  let sx = 0;
  let sy = 0;
  if (shake > 0) {
    sx = (Math.random() * 2 - 1) * shake;
    sy = (Math.random() * 2 - 1) * shake;
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#0d0d12";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.translate(-cam.x + sx, -cam.y + sy);

  drawBackground();

  // gems
  ctx.fillStyle = "#34d399";
  for (const g of gems) {
    ctx.beginPath();
    ctx.arc(g.pos.x, g.pos.y, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  // particles (fade out)
  for (const p of particles) {
    ctx.globalAlpha = easeOut(p.life / p.maxLife);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.pos.x, p.pos.y, p.radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // enemies (+ boss health bar)
  for (const e of enemies) {
    ctx.beginPath();
    ctx.arc(e.pos.x, e.pos.y, e.radius, 0, Math.PI * 2);
    ctx.fillStyle = e.hitFlash > 0 ? "#ffffff" : e.color;
    ctx.fill();
    if (e.boss) {
      const w = e.radius * 2;
      const x = e.pos.x - e.radius;
      const y = e.pos.y - e.radius - 12;
      ctx.fillStyle = "#3f1d2e";
      ctx.fillRect(x, y, w, 5);
      ctx.fillStyle = "#e879f9";
      ctx.fillRect(x, y, w * Math.max(0, e.hp / e.maxHp), 5);
    }
  }

  // projectiles
  ctx.fillStyle = "#fde047";
  for (const p of projectiles) {
    if (!p.active) continue;
    ctx.beginPath();
    ctx.arc(p.pos.x, p.pos.y, p.radius, 0, Math.PI * 2);
    ctx.fill();
  }

  // player (blinks while invulnerable)
  const blink = player.invuln > 0 && Math.floor(player.invuln * 20) % 2 === 0;
  if (!blink) {
    ctx.beginPath();
    ctx.arc(player.pos.x, player.pos.y, player.radius, 0, Math.PI * 2);
    ctx.fillStyle = hitFlash > 0 ? "#ffffff" : "#5eead4";
    ctx.fill();
  }

  // floating text
  ctx.textAlign = "center";
  ctx.font = "bold 16px monospace";
  for (const f of floats) {
    ctx.globalAlpha = easeOut(f.life / f.maxLife);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.pos.x, f.pos.y);
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = "left";

  ctx.restore();
}

function drawHUD() {
  const barH = 8;
  ctx.fillStyle = "#1f2937";
  ctx.fillRect(0, 0, canvas.width, barH);
  ctx.fillStyle = "#a78bfa";
  ctx.fillRect(0, 0, canvas.width * Math.min(xp / xpToNext, 1), barH);

  ctx.textAlign = "left";
  ctx.fillStyle = "#9ca3af";
  ctx.font = "14px monospace";
  ctx.fillText(`LV ${level}`, 12, 30);
  ctx.fillText(`TIME ${formatTime(runTime)}`, 12, 48);
  ctx.fillText(`KILLS ${kills}`, 12, 66);
  ctx.fillText(`FPS ${fps.toFixed(0)}`, 12, 84);

  // HP pips
  for (let i = 0; i < player.maxHp; i++) {
    ctx.fillStyle = i < player.hp ? "#ef4444" : "#3f1d2e";
    ctx.fillRect(12 + i * 16, 98, 12, 12);
  }
  ctx.fillStyle = "#67e8f9";
  ctx.fillText(`CORES ${meta.cores + runCores}`, 12, 128);
}

function drawCard(r: Rect, accent: string, label: string, name: string, desc: string, footer: string, footerColor: string) {
  ctx.fillStyle = "#13131c";
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2;
  ctx.strokeRect(r.x, r.y, r.w, r.h);
  ctx.textAlign = "center";
  ctx.fillStyle = accent;
  ctx.font = "bold 18px monospace";
  ctx.fillText(label, r.x + r.w / 2, r.y + 34);
  ctx.fillStyle = "#f3f4f6";
  ctx.font = "bold 20px monospace";
  ctx.fillText(name, r.x + r.w / 2, r.y + 86);
  ctx.fillStyle = "#9ca3af";
  ctx.font = "14px monospace";
  wrapText(desc, r.x + r.w / 2, r.y + 120, r.w - 30, 18);
  if (footer) {
    ctx.fillStyle = footerColor;
    ctx.font = "bold 16px monospace";
    ctx.fillText(footer, r.x + r.w / 2, r.y + r.h - 18);
  }
  ctx.textAlign = "left";
}

function drawUpgradeScreen() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "rgba(8,8,12,0.82)";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const rects = levelCardRects();
  ctx.fillStyle = "#e5e7eb";
  ctx.font = "bold 32px monospace";
  ctx.textAlign = "center";
  ctx.fillText(`LEVEL ${level} — choose an upgrade`, canvas.width / 2, rects[0].y - 50);
  ctx.textAlign = "left";
  for (let i = 0; i < choices.length; i++) {
    drawCard(rects[i], "#5eead4", `[ ${i + 1} ]`, choices[i].name, choices[i].desc, "", "");
  }
}

function drawTitle() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "rgba(8,8,12,0.9)";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = "center";
  ctx.fillStyle = "#5eead4";
  ctx.font = "bold 76px monospace";
  ctx.fillText("ARENA", canvas.width / 2, 150);
  ctx.fillStyle = "#9ca3af";
  ctx.font = "16px monospace";
  ctx.fillText("WASD / arrows to move — your weapon auto-fires — collect gems to level up", canvas.width / 2, 192);
  ctx.fillText(`Best: ${formatTime(meta.bestTime)} · LV ${meta.bestLevel}    ·    CORES ${meta.cores}`, canvas.width / 2, 220);

  const rects = permCardRects();
  ctx.fillStyle = "#6b7280";
  ctx.font = "14px monospace";
  ctx.fillText("PERMANENT UPGRADES — press [1] [2] [3] or click to buy", canvas.width / 2, rects[0].y - 18);
  ctx.textAlign = "left";
  for (let i = 0; i < PERM_DEFS.length; i++) {
    const d = PERM_DEFS[i];
    const lvl = meta.perms[i];
    const cost = d.cost(lvl);
    const afford = meta.cores >= cost;
    drawCard(
      rects[i],
      afford ? "#5eead4" : "#374151",
      `[ ${i + 1} ]`,
      `${d.name}  Lv${lvl}`,
      d.desc,
      `COST ${cost}`,
      afford ? "#67e8f9" : "#6b7280",
    );
  }

  const b = playBtnRect();
  ctx.fillStyle = "#5eead4";
  ctx.fillRect(b.x, b.y, b.w, b.h);
  ctx.fillStyle = "#08080c";
  ctx.font = "bold 22px monospace";
  ctx.textAlign = "center";
  ctx.fillText("▶  PLAY  (Enter)", b.x + b.w / 2, b.y + b.h / 2 + 8);
  ctx.textAlign = "left";
}

function drawGameOver() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "rgba(8,8,12,0.85)";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = "center";
  ctx.fillStyle = "#f43f5e";
  ctx.font = "bold 64px monospace";
  ctx.fillText("GAME OVER", canvas.width / 2, canvas.height / 2 - 100);
  ctx.fillStyle = "#e5e7eb";
  ctx.font = "20px monospace";
  ctx.fillText(`Survived ${formatTime(runTime)}  ·  reached LV ${level}  ·  ${kills} kills`, canvas.width / 2, canvas.height / 2 - 40);
  ctx.fillStyle = "#67e8f9";
  ctx.fillText(`Cores earned: ${lastEarned}   (total ${meta.cores})`, canvas.width / 2, canvas.height / 2 - 6);
  ctx.fillStyle = "#9ca3af";
  ctx.font = "16px monospace";
  ctx.fillText(`Best: ${formatTime(meta.bestTime)} · LV ${meta.bestLevel}`, canvas.width / 2, canvas.height / 2 + 28);

  const b = gameOverBtnRect();
  ctx.fillStyle = "#5eead4";
  ctx.fillRect(b.x, b.y, b.w, b.h);
  ctx.fillStyle = "#08080c";
  ctx.font = "bold 20px monospace";
  ctx.fillText("MENU  (Enter)", b.x + b.w / 2, b.y + b.h / 2 + 7);
  ctx.textAlign = "left";
}

function render() {
  drawWorld();
  if (state !== "title") drawHUD();
  if (state === "title") drawTitle();
  else if (state === "levelup") drawUpgradeScreen();
  else if (state === "gameover") drawGameOver();
}

// ============================================================================
// INPUT
// ============================================================================
window.addEventListener("keydown", (e) => {
  initAudio();
  const k = e.key.toLowerCase();
  keys.add(k);
  if (state === "title") {
    if (k === "enter" || k === " ") startRun();
    else if (k === "1") buyPerm(0);
    else if (k === "2") buyPerm(1);
    else if (k === "3") buyPerm(2);
  } else if (state === "levelup") {
    if (k === "1") choose(0);
    else if (k === "2") choose(1);
    else if (k === "3") choose(2);
  } else if (state === "gameover") {
    if (k === "enter" || k === " ") state = "title";
  }
});
window.addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));

canvas.addEventListener("click", (e) => {
  initAudio();
  const x = e.clientX;
  const y = e.clientY;
  if (state === "title") {
    const pr = permCardRects();
    for (let i = 0; i < pr.length; i++) {
      if (inRect(pr[i], x, y)) {
        buyPerm(i);
        return;
      }
    }
    if (inRect(playBtnRect(), x, y)) startRun();
  } else if (state === "levelup") {
    const cr = levelCardRects();
    for (let i = 0; i < cr.length; i++) {
      if (inRect(cr[i], x, y)) {
        choose(i);
        return;
      }
    }
  } else if (state === "gameover") {
    if (inRect(gameOverBtnRect(), x, y)) state = "title";
  }
});

// ============================================================================
// FIXED-TIMESTEP LOOP
// ============================================================================
const STEP = 1 / 60;
let acc = 0;
let last = performance.now();
let fps = 0;

function frame(now: number) {
  const elapsed = (now - last) / 1000;
  last = now;
  fps = fps * 0.9 + (1 / Math.max(elapsed, 1e-6)) * 0.1;
  acc += Math.min(elapsed, 0.25);
  while (acc >= STEP) {
    update(STEP);
    acc -= STEP;
  }
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
