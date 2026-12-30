import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { hash01, personGeometry, personVariants } from '../src/app/scene/people';
import { occupiedSeats } from '../src/app/scene/AudiencePeople';
import type { VenueObject } from '../src/engine/types';

const seat = { seatHeight: 0.45, depth: 0.62, width: 0.6 };

describe('audience people', () => {
  const specs = personVariants(12, 1);

  it('builds varied seated figures that sit in the seat and face the screen', () => {
    expect(new Set(specs.map((s) => `${s.legs}|${JSON.stringify(s.arms)}|${s.hair}`)).size).toBeGreaterThan(6);
    for (const [i, s] of specs.entries()) {
      const g = personGeometry(s, seat, i);
      g.computeBoundingBox();
      const bb = g.boundingBox!;
      expect(bb.min.z).toBeGreaterThan(-0.02); // feet on the tier, not through it
      expect(bb.min.z).toBeLessThan(0.08);
      expect(bb.max.z).toBeGreaterThan(1.1); // seated head height ≈ 1.2–1.35 m
      expect(bb.max.z).toBeLessThan(1.45);
      expect(bb.max.y).toBeGreaterThan(0.45); // knees and feet out in front (+Y)
      expect(bb.min.y).toBeGreaterThan(-0.45); // not behind the seat back
      expect(bb.max.x - bb.min.x).toBeLessThan(0.75);
      const tris = g.getAttribute('position').count / 3;
      expect(tris).toBeLessThan(2000); // low poly
      expect(g.getAttribute('normal')).toBeInstanceOf(THREE.BufferAttribute);
    }
  });

  it('occupancy picks a stable random subset that grows with the slider', () => {
    const seats = Array.from({ length: 500 }, (_, i) => ({ id: `seat.A.${i}` }) as VenueObject);
    const half = occupiedSeats(seats, 0.5, 1);
    const most = occupiedSeats(seats, 0.8, 1);
    expect(half.length).toBeGreaterThan(200);
    expect(half.length).toBeLessThan(300);
    expect(half.every((o) => most.includes(o))).toBe(true);
    expect(occupiedSeats(seats, 0, 1)).toHaveLength(0);
    expect(occupiedSeats(seats, 1, 1)).toHaveLength(500);
    expect(hash01('a')).not.toBe(hash01('b'));
  });
});
