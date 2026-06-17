import { type Vec2 } from "./vec2";

// A uniform spatial hash. The world is diced into square cells; each item is
// bucketed by whichever cell its position falls in. To find things near a point
// we only scan that cell and its neighbours — turning an O(n^2) "check everyone
// against everyone" sweep into roughly O(n). This is broad-phase collision, and
// it's the same instinct as indexing a table so you don't full-scan it.
//
// Generic over anything with a `pos`, so the same grid works for enemies today
// and whatever else needs proximity queries later.
export class SpatialGrid<T extends { pos: Vec2 }> {
  private cells = new Map<string, T[]>();

  constructor(private readonly cellSize: number) {}

  private key(cx: number, cy: number): string {
    // String keys keep this readable and handle negative coords (the world is
    // unbounded) for free. Fine for thousands of items; a packed integer key
    // would be marginally faster if this ever became hot.
    return `${cx},${cy}`;
  }

  clear(): void {
    this.cells.clear();
  }

  insert(item: T): void {
    const cx = Math.floor(item.pos.x / this.cellSize);
    const cy = Math.floor(item.pos.y / this.cellSize);
    const k = this.key(cx, cy);
    let bucket = this.cells.get(k);
    if (!bucket) {
      bucket = [];
      this.cells.set(k, bucket);
    }
    bucket.push(item);
  }

  // Invoke `fn` for every item in the cells within `radiusCells` of `pos`.
  // radiusCells = 1 scans the 3x3 block around the point. Choose a cell size
  // a bit larger than your biggest interaction distance so radiusCells = 1
  // is enough to catch every real overlap.
  queryNearby(pos: Vec2, radiusCells: number, fn: (item: T) => void): void {
    const cx = Math.floor(pos.x / this.cellSize);
    const cy = Math.floor(pos.y / this.cellSize);
    for (let x = cx - radiusCells; x <= cx + radiusCells; x++) {
      for (let y = cy - radiusCells; y <= cy + radiusCells; y++) {
        const bucket = this.cells.get(this.key(x, y));
        if (bucket) {
          for (const item of bucket) fn(item);
        }
      }
    }
  }
}
