import { describe, expect, it } from 'vitest';
import { generateVenue } from '../src/engine/model';
import { cloneConfig, OM_300_FLAGSHIP } from '../src/engine/defaults';
import { blockFractions, planWrapDeg, rowArc } from '../src/engine/seating';
import type { VenueConfiguration } from '../src/engine/types';

const venue = (f: (c: VenueConfiguration) => void = () => {}) => {
  const c = cloneConfig(OM_300_FLAGSHIP);
  f(c);
  return generateVenue(c);
};
const metric = (m: ReturnType<typeof generateVenue>, k: string) => m.metrics.find((x) => x.key === k)!.value;

describe('Seating shaping sliders', () => {
  it('leaves the default layout unchanged', () => {
    const m = venue();
    expect(m.seats.length).toBe(304);
    expect(metric(m, 'aud.blocks')).toBe('93 / 118 / 93');
  });

  it('measures the full screen span at the world origin', () => {
    expect(planWrapDeg(OM_300_FLAGSHIP, [0, 0, 0])).toBeCloseTo(220, 6);
    expect(planWrapDeg(OM_300_FLAGSHIP, [0, -4.45, 0])).toBeLessThan(181);
    expect(planWrapDeg(OM_300_FLAGSHIP, [0, 3, 0])).toBeGreaterThan(220);
  });

  it('flattens rows towards front-facing while keeping the centre-line positions', () => {
    const c = cloneConfig(OM_300_FLAGSHIP);
    c.seating.rowCurvature = 0.25;
    for (const i of [0, 5, 11]) {
      const a = rowArc(c.seating, i);
      expect(a.centerY - a.radius).toBeCloseTo(c.seating.focusY - (c.seating.frontRowRadius + i * c.seating.rowPitch), 9);
    }
    const flat = venue((x) => (x.seating.rowCurvature = 0.25));
    const turn = (m: ReturnType<typeof generateVenue>) => Math.max(...m.seats.map((s) => Math.abs(Math.atan2(s.facing[0], s.facing[1]))));
    expect(turn(flat)).toBeLessThan(turn(venue()) * 0.75);
    // 0 = straight, front-facing rows.
    const straight = venue((x) => (x.seating.rowCurvature = 0));
    expect(turn(straight)).toBeLessThan(1e-3);
    const ys = straight.seats.filter((s) => s.row === 'A').map((s) => s.position[1]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(0.005);
  });

  it('extends seating through the open rear only', () => {
    const base = venue((c) => (c.seating.rowCount = 15));
    const ext = venue((c) => {
      c.seating.rowCount = 15;
      c.seating.rearExtension = 3;
    });
    expect(ext.seats.length).toBeGreaterThan(base.seats.length);
    const R = OM_300_FLAGSHIP.sphere.radius;
    const outside = ext.seats.filter((s) => Math.hypot(s.position[0], s.position[1]) > R);
    expect(outside.length).toBeGreaterThan(0);
    // Every seat past the sphere sits behind the screen's side edges (|azimuth| > 110° from +Y).
    for (const s of outside) expect(Math.abs((Math.atan2(s.position[0], s.position[1]) * 180) / Math.PI)).toBeGreaterThan(110);
  });

  it('widens the centre block at the expense of the sides', () => {
    expect(blockFractions(3, 2)).toEqual([0.25, 0.5, 0.25]);
    expect(blockFractions(4, 2).map((x) => +x.toFixed(4))).toEqual([0.1667, 0.3333, 0.3333, 0.1667]);
    const m = venue((c) => (c.seating.centreBlockWeight = 1.6));
    const [l, mid, r] = String(metric(m, 'aud.blocks')).split(' / ').map(Number);
    expect(mid).toBeGreaterThan(118);
    expect(l).toBeLessThan(93);
    expect(l).toBe(r);
  });

  it('puts aisles only at the row ends with the side-aisle layout', () => {
    const m = venue((c) => (c.seating.aisleLayout = 'sides'));
    expect(metric(m, 'aud.blocks')).toBe(String(m.seats.length));
    expect(m.seats.every((s) => s.block === 0)).toBe(true);
    // No gap inside a row wider than one seat.
    const row = m.seats.filter((s) => s.row === 'E').sort((a, b) => a.position[0] - b.position[0]);
    for (let k = 1; k < row.length; k++) expect(Math.hypot(row[k].position[0] - row[k - 1].position[0], row[k].position[1] - row[k - 1].position[1])).toBeLessThan(0.7);
  });

  it('adds full floor rows in front of the rake, on the main floor', () => {
    const m = venue((c) => {
      c.seating.floorRows = 2;
      c.seating.rowCurvature = 0;
    });
    const floor = OM_300_FLAGSHIP.floor.mainFloorElevation;
    const front = m.seats.filter((s) => s.rowIndex < 3);
    expect(front.length).toBeGreaterThan(0);
    for (const s of front) expect(s.position[2]).toBeCloseTo(floor, 9);
    const yA = m.seats.find((s) => s.row === 'A')!.position[1];
    const yC = m.seats.find((s) => s.row === 'C')!.position[1];
    expect(yA - yC).toBeCloseTo(2 * OM_300_FLAGSHIP.seating.rowPitch, 3);
    expect(m.issues.filter((i) => i.code === 'kin-collision')).toHaveLength(0);
  });

  it('removes seats by id without renumbering the rest', () => {
    const base = venue();
    const m = venue((c) => (c.seating.removedSeats = ['seat.C.05']));
    expect(m.seats.length).toBe(base.seats.length - 1);
    expect(m.seats.find((s) => s.id === 'seat.C.05')).toBeUndefined();
    expect(m.seats.find((s) => s.id === 'seat.C.06')!.position).toEqual(base.seats.find((s) => s.id === 'seat.C.06')!.position);
    expect(m.objects.find((o) => o.id === 'eye.C.05')).toBeUndefined();
  });

  it('builds side-aisle stairs that step up each row and stay connected', () => {
    const m = venue((c) => {
      c.seating.aisleLayout = 'sides';
      c.seating.rowCurvature = 0;
      c.seating.floorRows = 2;
    });
    const steps = m.objects.filter((o) => o.category === 'AisleStair');
    expect(steps.length).toBeGreaterThan(0);
    for (const o of steps) expect(Number(o.metadata.riser_m)).toBeLessThanOrEqual(0.19 + 1e-9);
    const w = OM_300_FLAGSHIP.seating.aisleWidth;
    for (const side of ['left', 'right']) {
      const strips = new Map<string, Extract<(typeof steps)[number]['geometry'], { kind: 'annularSector' }>>();
      for (const o of steps) if (o.metadata.side === side && o.metadata.step === 1) strips.set(String(o.metadata.row), o.geometry as never);
      const rows = [...strips.keys()].sort();
      for (let k = 1; k < rows.length; k++) {
        const a = strips.get(rows[k - 1])!;
        const b = strips.get(rows[k])!;
        const overlap = (Math.min(a.angle1, b.angle1) - Math.max(a.angle0, b.angle0)) * b.innerRadius;
        expect(overlap).toBeGreaterThan(w - 0.05);
      }
    }
    // No seat stands in an aisle strip.
    for (const o of steps) {
      const g = o.geometry as Extract<typeof o.geometry, { kind: 'annularSector' }>;
      for (const s of m.seats) {
        if (s.row !== o.metadata.row) continue;
        const a = Math.atan2(s.position[0], g.center[1] - s.position[1]);
        expect(a > g.angle0 + 1e-6 && a < g.angle1 - 1e-6).toBe(false);
      }
    }
  });

  it('pushes the whole formation back unchanged, out through the open rear', () => {
    const base = venue();
    const pushed = venue((c) => (c.seating.pushBack = 8));
    expect(pushed.seats.length).toBe(base.seats.length);
    const byId = new Map(base.seats.map((s) => [s.id, s]));
    for (const s of pushed.seats) {
      const b = byId.get(s.id)!;
      expect(s.position[0]).toBeCloseTo(b.position[0], 9);
      expect(s.position[1]).toBeCloseTo(b.position[1] - 8, 9);
      expect(s.position[2]).toBeCloseTo(b.position[2], 9);
    }
    // Seats now stand outside the sphere, behind the screen's side edges.
    const R = OM_300_FLAGSHIP.sphere.radius;
    expect(pushed.seats.some((s) => Math.hypot(s.position[0], s.position[1]) > R)).toBe(true);
  });
});
