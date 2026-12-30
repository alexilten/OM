/**
 * Seating generator (subsystem 4). Rows are arcs about the seating layout origin; each row is a
 * riser above the previous one. Seats keep their product dimensions — a seat that would clash with
 * the sphere clearance or the stage is dropped and counted, never squeezed.
 */
import { getSeatingProduct } from '../library/seating';
import { add, cross, scale, toRad } from './coordinates';
import { ringOf, screenFrame, sphereRadiusAt, toScreenFrame } from './media';
import { onStage, stageFootprint } from './stage';
import type { BlockDefinition, Frame, Geometry, Issue, SeatRecord, SeatingProduct, VenueConfiguration, VenueObject, Vec3 } from './types';

export function rowLabel(i: number): string {
  let s = '';
  let n = i;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

export const seatBlockId = (productId: string) => `block.seat.${productId}`;
export const wagonId = (row: string, block: number) => `wagon.${row}.b${block}`;

/** Proxy seat geometry in the seat's local frame: origin = footprint centre at tier level, +Y = facing. */
export function seatBlock(p: SeatingProduct): BlockDefinition {
  const w = p.width.value;
  const d = p.depth.value;
  const a = Math.min(p.armrestWidth.value, w * 0.3);
  const sh = p.seatHeight.value;
  const h = p.overallHeight.value;
  const inner = (w - a) / 2;
  const back = Math.min(0.14, d * 0.25);
  return {
    id: seatBlockId(p.id),
    name: `SEAT_${p.manufacturer}_${p.model}`.replace(/[^A-Za-z0-9_]+/g, '_'),
    description: `${p.manufacturer} ${p.productFamily} ${p.model} — proxy massing at true footprint (${(w * 1000).toFixed(0)} × ${(d * 1000).toFixed(0)} mm). One shared armrest per seat.`,
    parts: [
      { role: 'seat-support', geometry: { kind: 'box', min: [a / 2 - 0.06, -0.08, 0], max: [a / 2 + 0.06, 0.08, sh - 0.12] } },
      { role: 'seat-pan', geometry: { kind: 'box', min: [-inner + a / 2, -d / 2 + back, sh - 0.12], max: [inner + a / 2, d / 2 - 0.04, sh] } },
      { role: 'seat-back', geometry: { kind: 'box', min: [-inner + a / 2, -d / 2, sh - 0.12], max: [inner + a / 2, -d / 2 + back, h] } },
      { role: 'armrest', geometry: { kind: 'box', min: [-w / 2, -d / 2, 0], max: [-w / 2 + a, d / 2 - 0.08, 0.65] } },
    ],
    metadata: {
      manufacturer: p.manufacturer,
      product_family: p.productFamily,
      model: p.model,
      width_m: w,
      depth_m: d,
      width_status: p.width.status,
      depth_status: p.depth.status,
      revision: p.revision,
      geometry_note: 'Proxy massing, not the manufacturer model',
    },
  };
}

/**
 * Geometry of row i. Rows are concentric arcs about (0, centerY). With rowCurvature < 1 the centre
 * moves forward along +Y so each row flattens; the row keeps the width of the original fan (its chord,
 * or its arc length for fans over 180°) and its centre-line position y = focusY − r.
 */
export function rowArc(s: VenueConfiguration['seating'], i: number, fullWidth = 0) {
  // 0 = straight rows: an arc so large (40 km for a 4 m front row) that a 20 m row bows ~1 mm.
  const k = Math.min(1, Math.max(1e-4, s.rowCurvature ?? 1));
  const shift = s.frontRowRadius * (1 / k - 1);
  const r = s.frontRowRadius + i * s.rowPitch;
  const radius = r + shift;
  const A = toRad(s.sectionAngleDeg);
  // Flattening blends each row's length from the fan's arc (k = 1) to fullWidth (k = 0, e.g. the sphere
  // diameter, so straight rows run wall to wall and the screen clearance trims their ends).
  const length = k >= 1 ? A * r : k * A * r + (1 - k) * Math.max(A * r, fullWidth);
  const half = k >= 1 ? A / 2 : length / 2 / radius;
  return { centerY: s.focusY + shift - (s.pushBack ?? 0), radius, half, shift };
}

/**
 * Row g counted from the front (0 = row A), including any full floor rows in front of the raked rows.
 * Floor rows sit on the main floor ahead of the first raked row; raked row i rises i risers.
 */
export function rowGeom(s: VenueConfiguration['seating'], g: number, fullWidth = 0) {
  const t = g - (s.floorRows ?? 0);
  return { ...rowArc(s, t, fullWidth), rise: Math.max(0, t) * s.riserHeight, floorRow: t < 0 };
}

/** Total rows generated: floor rows plus raked rows. */
export const totalRows = (s: VenueConfiguration['seating']) => (s.floorRows ?? 0) + s.rowCount;

/** Aisle blocks across a raked row. */
export const blockCount = (s: VenueConfiguration['seating']) => (s.aisleLayout === 'sides' ? 1 : s.aisleCount + 1);

/** Block widths as fractions of the row: centre block(s) weighted against the side blocks. */
export function blockFractions(blocks: number, centreWeight = 1): number[] {
  const w = Array.from({ length: blocks }, (_, b) => {
    const centre = blocks % 2 ? b === (blocks - 1) / 2 : b === blocks / 2 - 1 || b === blocks / 2;
    return blocks > 2 && centre ? centreWeight : 1;
  });
  const t = w.reduce((a, b) => a + b, 0);
  return w.map((x) => x / t);
}

/** Is plan azimuth a (radians from +Y, positive to audience right) inside the screen span, plus a margin? */
export function inScreenAzimuth(c: VenueConfiguration, a: number, margin = 0): boolean {
  const az0 = toRad(c.media.azimuthLeftDeg) - margin;
  const az1 = toRad(c.media.azimuthRightDeg) + margin;
  if (az1 - az0 >= 2 * Math.PI) return true;
  const t = (((a - az0) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return t <= az1 - az0;
}

/**
 * Plan radius a seat corner at (x, y) and eye height z must stay inside. In front of the screen it is
 * the sphere at that height less the screen clearance; in the open rear it is extended by rearExtension.
 */
export function seatPlanLimit(c: VenueConfiguration, x: number, y: number, z: number): number {
  const R = c.sphere.radius;
  const s = c.seating;
  const base = sphereRadiusAt(R, z, ringOf(c)) - s.screenClearance;
  const ext = s.rearExtension ?? 0;
  if (ext <= 0) return base;
  // A margin of (clearance + 1 m) of arc keeps seats from wrapping round the screen's side edges.
  return inScreenAzimuth(c, Math.atan2(x, y), (s.screenClearance + 1) / (R + ringOf(c))) ? base : base + ext;
}

/**
 * Plan angle between the screen's left and right edges seen from an eye point, measured through the
 * screen. 360° when the screen closes the circle; the screen span itself at the world origin.
 */
export function planWrapDeg(world: VenueConfiguration, worldEye: Vec3): number {
  // Measured to the screen as built (an opened screen is a larger sphere centred behind the origin).
  const { c, back } = screenFrame(world);
  const eye = toScreenFrame(worldEye, back);
  const az0 = toRad(c.media.azimuthLeftDeg);
  const az1 = toRad(c.media.azimuthRightDeg);
  if (az1 - az0 >= 2 * Math.PI - 1e-9) return 360;
  const rr = sphereRadiusAt(c.sphere.radius, eye[2], ringOf(c));
  const ang = (az: number) => Math.atan2(rr * Math.cos(az) - eye[1], rr * Math.sin(az) - eye[0]);
  const TAU = 2 * Math.PI;
  const mod = (v: number) => ((v % TAU) + TAU) % TAU;
  // Sweep from the right edge anticlockwise (in plan, x right / y forward) to the left edge: that sweep
  // passes the screen's middle when the eye is inside the sphere.
  const a1 = ang(az1);
  const a0 = ang(az0);
  const mid = (az0 + az1) / 2;
  const am = ang(mid);
  const d = mod(a0 - a1);
  const span = mod(am - a1) <= d ? d : TAU - d;
  return (span * 180) / Math.PI;
}

export interface SeatingResult {
  objects: VenueObject[];
  seats: SeatRecord[];
  blocks: BlockDefinition[];
  issues: Issue[];
  dropped: { sphere: number; stage: number; removed: number; aisle: number };
}

export function generateSeating(c: VenueConfiguration): SeatingResult {
  const s = c.seating;
  const product = getSeatingProduct(s.productId)!;
  const R = c.sphere.radius;
  const floor = c.floor.mainFloorElevation;
  const w = product.width.value;
  const d = product.depth.value;
    const block = seatBlock(product);
  const telescopic = c.transformation.enabled && c.transformation.seating === 'telescopic';

  const stageFp = stageFootprint(c);
  const stageClear = 1.0;

  const objects: VenueObject[] = [];
  const seats: SeatRecord[] = [];
  const dropped = { sphere: 0, stage: 0, removed: 0, aisle: 0 };
  const removed = new Set(s.removedSeats ?? []);
  const sides = s.aisleLayout === 'sides';
  const centreBlock = Math.floor((blockCount(s) - 1) / 2);

  const fractions = blockFractions(s.aisleCount + 1, s.centreBlockWeight ?? 1);
  const N = totalRows(s);
  const pb = s.pushBack ?? 0;
  const screenLimitAt = (z: number) => sphereRadiusAt(R, z, ringOf(c)) - s.screenClearance;
  const screenMargin = (s.screenClearance + 1) / (R + ringOf(c));
  // Row ends seen from the shared row centre, for the side-aisle stairs (sides layout only).
  const rowEnds: ({ i: number; r: number; cy: number; z: number; label: string; min: number; max: number } | undefined)[] = [];
  const fullWidth = 2 * (R + ringOf(c));

  const layoutRow = (i: number) => {
    const { centerY: cy, radius: r, half, rise, floorRow } = rowGeom(s, i, fullWidth);
    const z = floor + rise;
    const label = rowLabel(i);
    const eyeZ = z + product.eyeHeight.value;

    // Radial aisle centre angles on this row, splitting it into weighted blocks. With side aisles (or a
    // full floor row) the row is one unbroken block; side aisles take an aisle width off each end.
    const single = sides || floorRow;
    let cum = 0;
    const aisleAngles = single
      ? []
      : fractions.slice(0, -1).map((f) => {
          cum += f;
          return -half + cum * 2 * half;
        });
    const halfAisle = s.aisleWidth / 2 / r;
    const bounds: [number, number][] = [];
    let start = -half;
    for (const ac of aisleAngles) {
      bounds.push([start, ac - halfAisle]);
      start = ac + halfAisle;
    }
    bounds.push([start, half]);
    // Block ids as reported: a full floor row counts as the centre block (its wagon nests straight back).
    const blockIds = single ? [floorRow ? centreBlock : 0] : bounds.map((_, b) => b);

    const step = w / r;
    const rowSeats: { alpha: number; block: number }[] = [];
    bounds.forEach(([b0, b1], block) => {
      const n = Math.floor(((b1 - b0) * r + 1e-9) / w);
      if (n <= 0) return;
      const mid = (b0 + b1) / 2;
      for (let k = 0; k < n; k++) rowSeats.push({ alpha: mid + (k - (n - 1) / 2) * step, block });
    });

    const placed = rowSeats.flatMap(({ alpha, block: lb }) => {
      const pos: Vec3 = [r * Math.sin(alpha), cy - r * Math.cos(alpha), z];
      const facing: Vec3 = [-Math.sin(alpha), Math.cos(alpha), 0];
      const right: Vec3 = [facing[1], -facing[0], 0];
      // Footprint corners in plan.
      const corners = [
        [-w / 2, -d / 2],
        [w / 2, -d / 2],
        [w / 2, d / 2],
        [-w / 2, d / 2],
      ].map(([x, y]) => add(add(pos, scale(right, x)), scale(facing, y)));
      // Push back: the formation is laid out (and trimmed) where it stood before the push, then slides
      // back as one piece. After the slide only the screen itself still trims it; the open rear does not.
      if (corners.some((p) => Math.hypot(p[0], p[1] + pb) > seatPlanLimit(c, p[0], p[1] + pb, eyeZ))) {
        dropped.sphere++;
        return [];
      }
      if (pb > 0 && corners.some((p) => Math.hypot(p[0], p[1]) > screenLimitAt(eyeZ) && inScreenAzimuth(c, Math.atan2(p[0], p[1]), screenMargin))) {
        dropped.sphere++;
        return [];
      }
      if (corners.some((p) => onStage(stageFp, p[0], p[1], stageClear))) {
        dropped.stage++;
        return [];
      }
      return [{ alpha, lb, pos, facing, right, maxPlan: Math.max(...corners.map((p) => Math.hypot(p[0], p[1]))) }];
    });
    // Side aisles: the end seats of what fits give way to an aisle at each end of the row, next to
    // the screen clearance line (or the fan edge) wherever the row actually stops.
    const trim = sides ? Math.ceil(s.aisleWidth / w - 1e-9) : 0;
    const kept = trim ? placed.slice(trim, Math.max(trim, placed.length - trim)) : placed;
    dropped.aisle += placed.length - kept.length;
    return { cy, r, rise, z, label, eyeZ, aisleAngles, bounds, blockIds, kept };

  };

  const layouts = Array.from({ length: N }, (_, i) => layoutRow(i));
  if (sides) evenAisleLine(layouts, s.aisleWidth, dropped);
  // Seat numbers are fixed here, before any clean-up, so ids removed by hand keep naming the same seats.
  const tidy = s.aisleLine ?? 'follow';
  const plans = layouts.map((L) => {
    const ids = L.kept.map((_, n) => `seat.${L.label}.${String(n + 1).padStart(2, '0')}`);
    return { ids, gone: ids.map((id) => removed.has(id)), cut: ids.map(() => false), line: {} as Partial<Record<1 | -1, number>> };
  });
  if (tidy === 'optimized' && sides) optimizeAisleLine(layouts, plans, s.aisleJogCost ?? AISLE_JOG_COST);

  for (let i = 0; i < N; i++) {
    const { cy, r, rise, z, label, eyeZ, aisleAngles, bounds, blockIds, kept } = layouts[i];
    const plan = plans[i];
    // Clean / optimized: tiers, wagons and aisle stairs follow only the seats that are left.
    const left = kept.filter((_, n) => !plan.cut[n] && (tidy === 'follow' || !plan.gone[n]));
    let number = 0;
    let minAlpha = Infinity;
    let maxAlpha = -Infinity;
    const blockSpan = bounds.map(() => ({ min: Infinity, max: -Infinity, seats: 0 }));
    for (const [n, { alpha, lb, pos, facing, right, maxPlan }] of kept.entries()) {
      const blk = blockIds[lb];
      number = n + 1;
      if (plan.cut[n]) {
        dropped.aisle++;
        continue;
      }
      if (tidy !== 'follow' && plan.gone[n]) {
        dropped.removed++;
        continue;
      }
      minAlpha = Math.min(minAlpha, alpha);
      maxAlpha = Math.max(maxAlpha, alpha);
      blockSpan[lb].min = Math.min(blockSpan[lb].min, alpha);
      blockSpan[lb].max = Math.max(blockSpan[lb].max, alpha);
      blockSpan[lb].seats++;
      const eye = add(add(pos, scale(facing, product.eyeOffset.value)), [0, 0, product.eyeHeight.value]);
      const id = plan.ids[n];
      // Removed by hand: the position keeps its number (so other seat ids stay put) but no seat is made.
      if (plan.gone[n]) {
        dropped.removed++;
        continue;
      }
      const frame: Frame = { origin: pos, xAxis: right, yAxis: facing, zAxis: cross(right, facing) };
      const rec: SeatRecord = {
        id,
        row: label,
        rowIndex: i,
        number,
        position: pos,
        eyePoint: eye,
        facing,
        screenClearance: sphereRadiusAt(R, eyeZ, ringOf(c)) - maxPlan,
        distanceFromOrigin: Math.hypot(...eye),
        accessible: false,
        block: blk,
      };
      rec.planWrapDeg = planWrapDeg(c, eye);
      seats.push(rec);
      objects.push({
        id,
        name: `Seat_${label}${number}`,
        layer: '02_AUDIENCE/Seats',
        category: 'Seat',
        geometry: { kind: 'blockInstance', blockId: block.id, frame },
        parentAssembly: telescopic ? wagonId(label, blk) : `tier.${label}`,
        operatingState: 'seated',
        metadata: {
          row: label,
          seat_number: number,
          block: blk,
          product_id: product.id,
          manufacturer: product.manufacturer,
          model: product.model,
          eye_x: +eye[0].toFixed(4),
          eye_y: +eye[1].toFixed(4),
          eye_z: +eye[2].toFixed(4),
        },
      });
      objects.push({
        id: `eye.${label}.${String(number).padStart(2, '0')}`,
        name: `Eye_${label}${number}`,
        layer: '07_ANALYSIS/Eye_Points',
        category: 'EyePoint',
        geometry: { kind: 'point', p: eye },
        parentAssembly: id,
        operatingState: 'seated',
        metadata: { seat: id },
      });
    }

    const margin = (w / 2 + 0.3) / r;
    if (sides && left.length) {
      // An optimized run gives every row in it the same end line, so the stair edge runs straight.
      const lo = plan.line[-1] !== undefined ? -(plan.line[-1] as number) : Math.min(...left.map((k) => k.alpha));
      const hi = plan.line[1] ?? Math.max(...left.map((k) => k.alpha));
      rowEnds[i] = { i, r, cy, z, label, min: lo - margin, max: hi + margin };
    }
    if (telescopic) {
      // Telescopic wagons: one per row block, an open deck (the rows in front slide underneath) plus a
      // back riser up to the next deck. Decks of neighbouring blocks meet on the aisle centre line.
      const deckT = c.transformation.deckThickness;
      const nextDeckBottom = floor + rowGeom(s, i + 1, fullWidth).rise - deckT;
      blockSpan.forEach((span, b) => {
        if (!span.seats) return;
        const id = blockIds[b];
        const a0 = b === 0 ? span.min - margin : aisleAngles[b - 1];
        const a1 = b === bounds.length - 1 ? span.max + margin : aisleAngles[b];
        const sector = (inner: number, outer: number, zBottom: number, zTop: number): Geometry => ({
          kind: 'annularSector',
          center: [0, cy],
          innerRadius: inner,
          outerRadius: outer,
          angle0: a0,
          angle1: a1,
          zBottom,
          zTop,
        });
        const meta = { row: label, block: id, riser_m: s.riserHeight, tier_top_z: +z.toFixed(4), row_pitch_m: s.rowPitch, seats: span.seats };
        if (rise > 0)
          objects.push({
            id: `tier.${label}.b${id}`,
            name: `Wagon_Deck_${label}_${id}`,
            layer: '02_AUDIENCE/Seating_Tiers',
            category: 'SeatingTier',
            geometry: sector(r - s.rowPitch / 2, r + s.rowPitch / 2, z - deckT, z),
            parentAssembly: wagonId(label, id),
            operatingState: 'all',
            metadata: { ...meta, tier_bottom_z: +(z - deckT).toFixed(4), construction: 'telescopic wagon deck (conceptual)' },
          });
        if (i < N - 1 && nextDeckBottom > z + 1e-6)
          objects.push({
            id: `riser.${label}.b${id}`,
            name: `Wagon_Riser_${label}_${id}`,
            layer: '02_AUDIENCE/Seating_Tiers',
            category: 'SeatingRiser',
            geometry: sector(r + s.rowPitch / 2 - 0.03, r + s.rowPitch / 2, z, nextDeckBottom),
            parentAssembly: wagonId(label, id),
            operatingState: 'all',
            metadata: { row: label, block: id, construction: 'telescopic wagon back riser (conceptual)' },
          });
      });
    } else if (rise > 0 && number > 0) {
      // Fixed tier platform under the seats actually generated in this row (row A sits on the main floor).
      objects.push({
        id: `tier.${label}`,
        name: `Tier_${label}`,
        layer: '02_AUDIENCE/Seating_Tiers',
        category: 'SeatingTier',
        geometry: {
          kind: 'annularSector',
          center: [0, cy],
          innerRadius: r - s.rowPitch / 2,
          outerRadius: r + s.rowPitch / 2,
          angle0: minAlpha - margin,
          angle1: maxAlpha + margin,
          zBottom: floor,
          zTop: z,
        },
        operatingState: 'seated',
        metadata: { row: label, riser_m: s.riserHeight, tier_top_z: +z.toFixed(4), tier_bottom_z: +floor.toFixed(4), row_pitch_m: s.rowPitch, seats: number },
      });
    }
  }

  if (sides) objects.push(...sideAisleStairs(c, rowEnds, telescopic));

  const issues: Issue[] = [];
  if (dropped.sphere)
    issues.push({ severity: 'info', code: 'seats-dropped-sphere', message: `${dropped.sphere} seat positions fall inside the ${s.screenClearance.toFixed(2)} m screen clearance and were not generated.`, path: 'seating.screenClearance' });
  if (telescopic && (s.floorRows ?? 0) > 0)
    issues.push({ severity: 'info', code: 'floor-rows-stay', message: `The ${s.floorRows} full floor row${s.floorRows === 1 ? '' : 's'} have no rake to nest under: they fold in place and stay on the floor in the standing state.`, path: 'seating.floorRows' });
  if (dropped.removed)
    issues.push({ severity: 'info', code: 'seats-removed', message: `${dropped.removed} seat${dropped.removed === 1 ? '' : 's'} removed by hand.`, path: 'seating.removedSeats' });
  if (dropped.stage)
    issues.push({ severity: 'info', code: 'seats-dropped-stage', message: `${dropped.stage} seat positions overlap the stage zone (+1 m) and were not generated.`, path: 'stage' });
  if (!seats.length) issues.push({ severity: 'warning', code: 'no-seats', message: 'No seats fit the current geometry.', path: 'seating' });

  return { objects, seats, blocks: [block], issues, dropped };
}

/** Riser of one aisle step: a row's rise is split into steps no taller than this. */
export const AISLE_STEP_MAX = 0.19;

/**
 * Side-aisle stairs for the sides-only layout: in each row, an aisle-width strip just past the end seat
 * on both sides, stepping up from the row in front to this row (the rise split into equal steps of at
 * most 190 mm). Each strip also runs out to cover the neighbouring rows' strips, so the aisle stays one
 * continuous path as it follows the row ends up and back.
 */
function sideAisleStairs(c: VenueConfiguration, ends: ({ i: number; r: number; cy: number; z: number; label: string; min: number; max: number } | undefined)[], telescopic: boolean): VenueObject[] {
  const s = c.seating;
  const floor = c.floor.mainFloorElevation;
  const out: VenueObject[] = [];
  const width = (e: { r: number }) => s.aisleWidth / e.r;
  for (let i = 0; i < ends.length; i++) {
    const e = ends[i];
    if (!e) continue;
    const prev = ends[i - 1];
    const next = ends[i + 1];
    const zFrom = prev ? prev.z : floor;
    const rise = e.z - zFrom;
    const steps = rise > 1e-6 ? Math.ceil(rise / AISLE_STEP_MAX - 1e-9) : 1;
    const tread = s.rowPitch / steps;
    for (const side of [-1, 1] as const) {
      const own = side > 0 ? e.max : e.min;
      const reach = (n?: typeof e) => (n ? (side > 0 ? n.max + width(n) : n.min - width(n)) : own + side * width(e));
      const outer = side > 0 ? Math.max(reach(e), reach(prev), reach(next)) : Math.min(reach(e), reach(prev), reach(next));
      const [a0, a1] = side > 0 ? [own, outer] : [outer, own];
      for (let k = 0; k < steps; k++) {
        const top = rise > 1e-6 ? zFrom + ((k + 1) * rise) / steps : e.z;
        if (top <= floor + 1e-6) continue; // on the main floor: no step to build
        const inner = e.r - s.rowPitch / 2 + k * tread;
        const id = `aisle.${side > 0 ? 'R' : 'L'}.${e.label}.${k + 1}`;
        out.push({
          id,
          name: `Aisle_${side > 0 ? 'Right' : 'Left'}_${e.label}_${k + 1}`,
          layer: '02_AUDIENCE/Aisles',
          category: 'AisleStair',
          geometry: { kind: 'annularSector', center: [0, e.cy], innerRadius: inner, outerRadius: inner + tread, angle0: a0, angle1: a1, zBottom: telescopic ? Math.max(floor, top - c.transformation.deckThickness) : floor, zTop: top },
          ...(telescopic ? { parentAssembly: wagonId(e.label, 0) } : {}),
          operatingState: telescopic ? 'all' : 'seated',
          metadata: { row: e.label, side: side > 0 ? 'right' : 'left', step: k + 1, steps, riser_m: +(rise / steps).toFixed(4), tread_m: +tread.toFixed(4), top_z: +top.toFixed(4), aisle_width_m: s.aisleWidth },
        });
      }
    }
  }
  return out;
}

/**
 * Keeps the side aisles walkable going up: a row may run at most one aisle width further out than the
 * row in front, or its end seats give way, so each stair strip only has to step out by one aisle width
 * to meet the next. Rows that get shorter going back are met by widening the strip into a landing
 * along the shorter row's end.
 */
function evenAisleLine(rows: { r: number; kept: { alpha: number }[] }[], aisleWidth: number, dropped: { aisle: number }) {
  for (const side of [1, -1]) {
    const end = rows.map((row) => (row.kept.length ? side * Math.max(...row.kept.map((k) => side * k.alpha)) : NaN));
    for (let pass = 0; pass < rows.length; pass++) {
      let changed = false;
      for (let i = 0; i < rows.length; i++) {
        if (Number.isNaN(end[i])) continue;
        const d = aisleWidth / rows[i].r;
        for (const j of [i - 1]) {
          if (j < 0 || j >= rows.length || Number.isNaN(end[j])) continue;
          if (side * (end[i] - end[j]) > d + 1e-9) {
            end[i] = end[j] + side * d;
            changed = true;
          }
        }
      }
      if (!changed) break;
    }
    rows.forEach((row, i) => {
      if (Number.isNaN(end[i])) return;
      const before = row.kept.length;
      row.kept = row.kept.filter((k) => side * k.alpha <= side * end[i] + 1e-9);
      dropped.aisle += before - row.kept.length;
    });
  }
}

/** Seats a jog in the side aisle is worth: the optimizer gives up this many seats to avoid one step. */
export const AISLE_JOG_COST = 4;

/**
 * Optimized side aisles: on each side, splits the rows into runs that share one end line (the run's
 * innermost row end), trading seats lost against the number of jogs between runs, so the aisle is a few
 * long straight flights instead of stepping in and out every row. Seats removed by hand count as gone.
 */
function optimizeAisleLine(rows: { r: number; kept: { alpha: number }[] }[], plans: { gone: boolean[]; cut: boolean[]; line: Partial<Record<1 | -1, number>> }[], jogCost: number) {
  for (const side of [1, -1]) {
    // Rows with seats, front to back, with their end (signed angle) and every seat's signed angle.
    const live = rows
      .map((row, i) => ({ i, r: row.r, a: row.kept.map((k, n) => (plans[i].gone[n] ? NaN : side * k.alpha)).filter((x) => !Number.isNaN(x)) }))
      .filter((x) => x.a.length);
    const m = live.length;
    if (m < 2) continue;
    const end = live.map((x) => Math.max(...x.a));
    // Run [p..q] shares end t = min end; it loses the seats beyond t in every row of the run.
    const lost = (p: number, q: number) => {
      let t = Infinity;
      for (let k = p; k <= q; k++) t = Math.min(t, end[k]);
      let n = 0;
      for (let k = p; k <= q; k++) {
        const tol = 0.3 / live[k].r;
        for (const a of live[k].a) if (a > t + tol) n++;
      }
      return { n, t };
    };
    const best = new Array<number>(m + 1).fill(Infinity);
    const from = new Array<number>(m + 1).fill(0);
    best[0] = -jogCost;
    for (let q = 1; q <= m; q++)
      for (let p = 1; p <= q; p++) {
        const v = best[p - 1] + jogCost + lost(p - 1, q - 1).n;
        if (v < best[q]) {
          best[q] = v;
          from[q] = p - 1;
        }
      }
    for (let q = m; q > 0; q = from[q]) {
      const p = from[q];
      const { t } = lost(p, q - 1);
      for (let k = p; k < q; k++) {
        const { i, r } = live[k];
        const tol = 0.3 / r;
        plans[i].line[side as 1 | -1] = t;
        rows[i].kept.forEach((seat, n) => {
          if (!plans[i].gone[n] && side * seat.alpha > t + tol) plans[i].cut[n] = true;
        });
      }
    }
  }
}
