import rhino3dm from 'rhino3dm/rhino3dm.module.js';
import { describe, expect, it } from 'vitest';
import { exportRhino, type Rhino } from '../src/export/rhino';
import { cloneConfig, OM_300_FLAGSHIP } from '../src/engine/defaults';
import { analyzeImmersion } from '../src/engine/immersion';
import { mediaBounds, patchArea, patchMaxWidth, screenFrame } from '../src/engine/media';
import { generateVenue } from '../src/engine/model';
import type { Vec3, VenueConfiguration } from '../src/engine/types';

const full = (opening: number, edit?: (c: VenueConfiguration) => void) => {
  const c = cloneConfig(OM_300_FLAGSHIP);
  c.media.opening = opening;
  c.structure.enabled = true;
  c.systems.lighting.enabled = true;
  c.systems.audio.enabled = true;
  c.transformation.enabled = true;
  c.transformation.proscenium.enabled = true;
  edit?.(c);
  return c;
};

describe('screen opening', () => {
  it('is the reference sphere at 0 and identical to a config without the key', () => {
    const a = cloneConfig(OM_300_FLAGSHIP);
    delete a.media.opening;
    const b = cloneConfig(OM_300_FLAGSHIP);
    b.media.opening = 0;
    expect(screenFrame(b).back).toBe(0);
    expect(generateVenue(a).objects.map((o) => o.geometry)).toEqual(generateVenue(b).objects.map((o) => o.geometry));
  });

  it('opens onto a larger sphere that touches the original at the front centre and keeps arc lengths', () => {
    const c = full(0.5);
    const { c: s, back } = screenFrame(c);
    const R = c.sphere.radius;
    expect(s.sphere.radius).toBeCloseTo(R / (1 - 0.7 * 0.5), 9);
    expect(back).toBeCloseTo(s.sphere.radius - R, 9);
    const b0 = mediaBounds(R, c.media);
    const b1 = mediaBounds(s.sphere.radius, s.media);
    expect(patchMaxWidth(b1)).toBeCloseTo(patchMaxWidth(b0), 9);
    expect(b1.R * (b1.el1 - b1.el0)).toBeCloseTo(b0.R * (b0.el1 - b0.el0), 9);
    // Flatter screen: a little more area for the same arc lengths (the latitude arcs shrink less).
    expect(patchArea(b1)).toBeGreaterThan(patchArea(b0));
    // Screen surface object carries the offset; its front centre is still at (0, R, 0).
    const m = generateVenue(c);
    const ideal = m.objects.find((o) => o.id === 'media.ideal')!.geometry;
    expect(ideal.kind === 'spherePatch' && ideal.offset).toEqual([0, -back, 0]);
    expect(m.objects.find((o) => o.id === 'ref.sphere')!.geometry).toMatchObject({ radius: R, center: [0, 0, 0] });
  });

  it('carries the LED, structure and rigging onto the opened sphere', () => {
    const c = full(0.6);
    const { c: s, back } = screenFrame(c);
    const m = generateVenue(c);
    expect(m.issues.filter((i) => i.severity === 'error')).toEqual([]);
    const centre: Vec3 = [0, -back, 0];
    const dist = (p: Vec3) => Math.hypot(p[0] - centre[0], p[1] - centre[1], p[2] - centre[2]);
    const leds = m.objects.filter((o) => o.category.startsWith('LED') && o.geometry.kind === 'blockInstance');
    expect(leds.length).toBeGreaterThan(50);
    for (const o of leds) {
      const g = o.geometry as { frame: { origin: Vec3 } };
      expect(Math.abs(dist(g.frame.origin) - s.sphere.radius)).toBeLessThan(0.05);
    }
    // Structure ribs and the crown truss sit behind the opened screen, not the original sphere.
    const crown = m.objects.find((o) => o.id === 'sys.lighting.truss.crown')!.geometry;
    expect(crown.kind === 'circle' && crown.center[1]).toBeCloseTo(-back, 9);
    const ribs = m.objects.filter((o) => o.layer.includes('STRUCTURE') || o.category === 'Rib');
    expect(ribs.length).toBeGreaterThan(0);
    // The proscenium carriage still works.
    expect(m.objects.some((o) => o.category === 'ProsceniumScreen')).toBe(true);
    expect(m.transformation?.assemblies.some((a) => a.kind === 'proscenium' && a.memberIds.length > 2)).toBe(true);
  });

  it('flattens the wrap the audience sees and still analyses', () => {
    const closed = generateVenue(full(0));
    const open = generateVenue(full(0.8));
    const wrap = (m: typeof closed) => m.metrics.find((x) => x.key === 'aud.bestWrap')!.value as number;
    expect(wrap(open)).toBeLessThan(wrap(closed));
    const a = analyzeImmersion(open, undefined, 9);
    expect(a.seats.size).toBe(open.seats.length);
  });

  it('is ignored on the torus form with a warning', () => {
    const c = full(0.5, (x) => {
      x.sphere.ringRadius = 4;
      x.media.elevationUpperDeg = 90;
    });
    expect(screenFrame(c).back).toBe(0);
    expect(generateVenue(c).issues.some((i) => i.code === 'media-opening-torus')).toBe(true);
  });

  it('exports the opened screen and its edges at their built position', async () => {
    const rh: Rhino = await rhino3dm();
    const c = full(0.5);
    const { c: s, back } = screenFrame(c);
    const model = generateVenue(c);
    const doc = rh.File3dm.fromByteArray(exportRhino(rh, model).bytes);
    const byId = (id: string) => {
      for (let i = 0; i < doc.objects().count; i++) {
        const o = doc.objects().get(i);
        if (o.attributes().getUserString('om.object_id') === id) return o;
      }
      throw new Error(id);
    };
    const edge = byId('media.edge.lower').geometry() as InstanceType<Rhino['ArcCurve']>;
    const p = edge.pointAtStart as unknown as Vec3;
    expect(Math.hypot(p[0], p[1] + back, p[2])).toBeCloseTo(s.sphere.radius, 6);
    const srf = (byId('media.ideal').geometry() as InstanceType<Rhino['Brep']>).surfaces().get(0);
    const [u0, u1] = srf.domain(0);
    const [v0, v1] = srf.domain(1);
    for (const [u, v] of [[0.5, 0.5], [0.1, 0.9], [0.8, 0.2]]) {
      const q = srf.pointAt(u0 + u * (u1 - u0), v0 + v * (v1 - v0)) as unknown as Vec3;
      expect(Math.hypot(q[0], q[1] + back, q[2])).toBeCloseTo(s.sphere.radius, 6);
    }
  });
});
