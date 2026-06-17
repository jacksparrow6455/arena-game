// A 2D vector. We use plain {x, y} objects with free functions rather than a
// class — the data stays a simple POJO (easy to pool, copy, and serialize later)
// and every operation is explicit. You'll lean on these constantly: enemy
// steering, projectiles, knockback, and collision all reduce to vector math.

export interface Vec2 {
  x: number;
  y: number;
}

export const vec = (x = 0, y = 0): Vec2 => ({ x, y });

export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s });

export const length = (a: Vec2): number => Math.hypot(a.x, a.y);
export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

// Returns a unit-length vector in the same direction. The zero vector has no
// direction, so it stays zero (this is what keeps an idle player from drifting).
export const normalize = (a: Vec2): Vec2 => {
  const len = length(a);
  return len === 0 ? { x: 0, y: 0 } : { x: a.x / len, y: a.y / len };
};
