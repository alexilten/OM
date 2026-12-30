import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { BlockDefinition, Geometry, Vec3, VenueObject } from '../../engine/types';
import { isLayerVisible, useStudio } from '../store';
import { frameMatrix } from './threeGeometry';
import { hash01, personGeometry, personVariants, type SeatDims } from './people';

export const PEOPLE_LAYER = '08_PRESENTATION/Audience_People';
const VARIANTS = 12;

const seatDims = (b: BlockDefinition): SeatDims => {
  const pan = b.parts.find((p) => p.role === 'seat-pan')?.geometry;
  return {
    seatHeight: pan && pan.kind === 'box' ? pan.max[2] : 0.45,
    depth: Number(b.metadata.depth_m) || 0.6,
    width: Number(b.metadata.width_m) || 0.6,
  };
};

/** Seats that get a person: a stable random pick per seat, so changing occupancy adds or removes people without reshuffling the rest. */
export function occupiedSeats(seats: VenueObject[], occupancy: number, seed: number): VenueObject[] {
  return seats.filter((o) => hash01(`${seed}|${o.id}`) < occupancy);
}

/** Low-poly white audience, instanced per (seat product × figure variant). Display only; clicks pass through to the seats. */
export function AudiencePeople({ offsetOf, fold }: { offsetOf: (id: string) => Vec3 | undefined; fold: number }) {
  const model = useStudio((s) => s.model);
  const vis = useStudio((s) => s.layerVisible);
  const occupancy = useStudio((s) => s.audienceOccupancy);
  const seed = useStudio((s) => s.audienceSeed);
  const seatViewId = useStudio((s) => s.seatView?.seatId);
  const on = isLayerVisible(vis, PEOPLE_LAYER);

  const seats = useMemo(() => model.objects.filter((o) => o.category === 'Seat' && o.geometry.kind === 'blockInstance'), [model]);
  const groups = useMemo(() => {
    const specs = personVariants(VARIANTS, seed);
    const m = new Map<string, VenueObject[]>();
    for (const o of occupiedSeats(seats, occupancy, seed)) {
      if (o.id === seatViewId) continue; // never sit in the viewer's own seat
      const block = (o.geometry as Extract<Geometry, { kind: 'blockInstance' }>).blockId;
      const v = Math.floor(hash01(`v${seed}|${o.id}`) * VARIANTS);
      const key = `${block}|${v}`;
      m.set(key, [...(m.get(key) ?? []), o]);
    }
    const blocks = new Map(model.blocks.map((b) => [b.id, b]));
    return [...m].map(([key, objs]) => {
      const [blockId, v] = key.split('|');
      const block = blocks.get(blockId);
      return { key, objs, spec: specs[+v], dims: block ? seatDims(block) : { seatHeight: 0.45, depth: 0.6, width: 0.6 }, v: +v };
    });
  }, [seats, occupancy, seed, seatViewId, model.blocks]);

  // People leave as the seats fold for the standing transformation.
  if (!on || fold > 0 || !groups.length) return null;
  return (
    <group>
      {groups.map((g) => (
        <PeopleInstances key={`${g.key}|${seed}`} objects={g.objs} build={() => personGeometry(g.spec, g.dims, seed * 101 + g.v)} offsetOf={offsetOf} seed={seed} />
      ))}
    </group>
  );
}

const noRaycast = () => {};

function PeopleInstances({ objects, build, offsetOf, seed }: { objects: VenueObject[]; build: () => THREE.BufferGeometry; offsetOf: (id: string) => Vec3 | undefined; seed: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  // The figure depends only on the variant and seat product (both in the key), so build once.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const geo = useMemo(build, []);
  useEffect(() => () => geo.dispose(), [geo]);
  useEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const turn = new THREE.Matrix4();
    const size = new THREE.Matrix4();
    const move = new THREE.Matrix4();
    const c = new THREE.Color();
    objects.forEach((o, i) => {
      const m = frameMatrix((o.geometry as Extract<Geometry, { kind: 'blockInstance' }>).frame);
      const h = hash01(`p${seed}|${o.id}`);
      const h2 = hash01(`q${seed}|${o.id}`);
      // A little yaw and size spread so repeated variants don't read as copies.
      m.multiply(turn.makeRotationZ((h - 0.5) * 0.3));
      const s = 0.95 + h2 * 0.1;
      m.multiply(size.makeScale(s, s, s));
      const d = offsetOf(o.id);
      if (d) m.premultiply(move.makeTranslation(d[0], d[1], d[2]));
      mesh.setMatrixAt(i, m);
      const g = 0.86 + h2 * 0.1;
      mesh.setColorAt(i, c.setRGB(g, g, g * 0.985));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [objects, offsetOf, seed]);
  return (
    <instancedMesh key={objects.length} ref={ref} args={[geo, undefined, objects.length]} castShadow receiveShadow raycast={noRaycast}>
      <meshStandardMaterial color="#ffffff" roughness={0.75} metalness={0} flatShading />
    </instancedMesh>
  );
}
