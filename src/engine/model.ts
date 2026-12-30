/**
 * generateVenue: the one entry point from configuration to model. Subsystems run in dependency
 * order (sphere → media → stage → seating → LED → architecture) and only ever read the configuration,
 * never each other's display state.
 */
import { getSeatingProduct } from '../library/seating';
import { architectureMetrics, architectureObjects, stageObjects } from './architecture';
import { stageFootprint } from './stage';
import { generateBuilding } from './building';
import { LAYERS } from './layers';
import { generateTransformation, translateGeometry } from './kinetics';
import { generateLed } from './led';
import { mediaMetrics, mediaObjects, referenceObjects, ringOf, screenFrame, sphereRadiusAt } from './media';
import { carriageOf, checkProscenium, heldOffset, prosceniumObjects, prosceniumSector } from './proscenium';
import { blockCount, generateSeating } from './seating';
import { generateStructure, structureLayout } from './structure';
import { generateSystems } from './systems';
import type { Issue, Metric, VenueConfiguration, VenueModel } from './types';
import { validateConfig } from './validate';

export class InvalidConfigurationError extends Error {
  constructor(public issues: Issue[]) {
    super(issues.filter((i) => i.severity === 'error').map((i) => i.message).join(' '));
  }
}

export function generateVenue(config: VenueConfiguration): VenueModel {
  const validation = validateConfig(config);
  if (validation.some((i) => i.severity === 'error')) throw new InvalidConfigurationError(validation);

  const issues: Issue[] = [...validation];
  const R = config.sphere.radius;
  const floor = config.floor.mainFloorElevation;
  const screen = screenFrame(config).c;
  const bottomZ = screen.sphere.radius * Math.sin((screen.media.elevationLowerDeg * Math.PI) / 180);
  if (bottomZ < floor)
    issues.push({ severity: 'info', code: 'media-below-floor', message: `The lower ${(floor - bottomZ).toFixed(2)} m of the media surface lies below the main floor and will be hidden.`, path: 'media.elevationLowerDeg' });

  const stage = stageObjects(config);
  const seating = generateSeating(config);
  const led = generateLed(config);
  issues.push(...stage.issues, ...seating.issues, ...led.issues);

  let base = [...referenceObjects(config), ...mediaObjects(config), ...prosceniumObjects(config), ...stage.objects, ...seating.objects, ...led.objects, ...architectureObjects(config)];
  // A proscenium held at a fixed opening is generated in that pose in every state.
  const sector = prosceniumSector(config);
  const onCarriage = (o: (typeof base)[number]) => (sector ? carriageOf(sector, o) : undefined);
  base = base.map((o) => {
    const h = onCarriage(o);
    const d = h && heldOffset(config, h);
    return d ? { ...o, geometry: translateGeometry(o.geometry, d), metadata: { ...o.metadata, carriage_offset_m: d.join(',') } } : o;
  });
  const kin = generateTransformation(config, base, seating.seats);
  issues.push(...kin.issues);
  const building = generateBuilding(config);
  issues.push(...building.issues);
  const layout = structureLayout(config);
  const systems = generateSystems(config, base, seating.seats, layout);
  issues.push(...systems.issues);
  const structure = layout && generateStructure(config, layout, systems.picks, led.summary);
  if (structure) issues.push(...structure.issues);
  const objects = [...base, ...kin.objects, ...systems.objects, ...(structure?.objects ?? []), ...building.objects];
  const prosc = checkProscenium(config, objects, new Set(base.filter(onCarriage).map((o) => o.id)));
  issues.push(...prosc.issues);

  const known = new Set(LAYERS.map((l) => l.path));
  for (const o of objects) if (!known.has(o.layer)) throw new Error(`Object ${o.id} uses unknown layer ${o.layer}`);
  const ids = new Set<string>();
  for (const o of objects) {
    if (ids.has(o.id)) throw new Error(`Duplicate object id ${o.id}`);
    ids.add(o.id);
  }

  const product = getSeatingProduct(config.seating.productId)!;
  const seats = seating.seats;
  const rows = new Set(seats.map((s) => s.row)).size;
  const eyeZ = seats.map((s) => s.eyePoint[2]);
  const nearest = seats.length ? Math.min(...seats.map((s) => s.distanceFromOrigin)) : 0;
  const minClear = seats.length ? Math.min(...seats.map((s) => s.screenClearance)) : 0;
  const floorRadius = sphereRadiusAt(R, floor, ringOf(config));
  const span = config.media.azimuthRightDeg - config.media.azimuthLeftDeg;
  const wraps = seats.map((s) => s.planWrapDeg ?? 0);
  const best = seats.length ? seats.reduce((a, b) => (b.distanceFromOrigin < a.distanceFromOrigin ? b : a)) : undefined;
  const blockCounts = Array.from({ length: blockCount(config.seating) }, (_, b) => seats.filter((s) => s.block === b).length);

  const audience: Metric[] = [
    { key: 'aud.seats', label: 'Seated capacity', value: seats.length, unit: 'count', quality: 'exact', group: 'Audience' },
    { key: 'aud.rows', label: 'Rows', value: rows, unit: 'count', quality: 'exact', group: 'Audience' },
    { key: 'aud.product', label: 'Seat type', value: `${product.manufacturer} ${product.model}`, quality: product.width.status === 'manufacturer' ? 'derived' : 'estimate', group: 'Audience' },
    { key: 'aud.dropped', label: 'Seat positions rejected', value: seating.dropped.sphere + seating.dropped.stage, unit: 'count', quality: 'exact', group: 'Audience' },
    { key: 'aud.eyeMin', label: 'Lowest eye point', value: eyeZ.length ? Math.min(...eyeZ) : 0, unit: 'm', quality: 'derived', group: 'Audience' },
    { key: 'aud.eyeMax', label: 'Highest eye point', value: eyeZ.length ? Math.max(...eyeZ) : 0, unit: 'm', quality: 'derived', group: 'Audience' },
    { key: 'aud.nearestOrigin', label: 'Nearest eye point to origin', value: nearest, unit: 'm', quality: 'derived', group: 'Audience' },
    { key: 'aud.blocks', label: 'Seats per block (left to right)', value: blockCounts.join(' / '), quality: 'exact', group: 'Audience' },
    { key: 'aud.wrapFull', label: `Seats with ≥${span.toFixed(0)}° screen wrap`, value: wraps.filter((x) => x >= span - 0.05).length, unit: 'count', quality: 'derived', group: 'Audience' },
    { key: 'aud.wrapMedian', label: 'Median screen wrap (plan)', value: wraps.length ? [...wraps].sort((a, b) => a - b)[Math.floor(wraps.length / 2)] : 0, unit: 'deg', quality: 'derived', group: 'Audience' },
    { key: 'aud.bestSeat', label: 'Best seat (eye nearest origin)', value: best ? `${best.row}${best.number}` : '–', quality: 'derived', group: 'Audience' },
    { key: 'aud.bestWrap', label: 'Best seat screen wrap', value: best?.planWrapDeg ?? 0, unit: 'deg', quality: 'derived', group: 'Audience' },
    { key: 'aud.bestEyeVsHorizon', label: 'Best seat eye above horizon', value: best ? best.eyePoint[2] : 0, unit: 'm', quality: 'derived', group: 'Audience' },
    { key: 'aud.minClear', label: 'Min seat-to-sphere clearance', value: minClear, unit: 'm', quality: 'derived', group: 'Audience' },
    // Conceptual only: 0.5 m² per standing person on clear floor inside the screen clearance. With a
    // transformation it is measured on the standing state; without one, on the floor disc less the stage.
    {
      key: 'aud.standing',
      label: 'Standing capacity (concept, not occupancy)',
      value: kin.model ? kin.model.standing.capacity : Math.floor((Math.PI * Math.max(0, floorRadius - config.seating.screenClearance) ** 2 - stageFootprint(config).area) / 0.5),
      unit: 'count',
      quality: 'conceptual',
      group: 'Audience',
    },
  ];

  return {
    config,
    objects,
    blocks: [...seating.blocks, ...led.blocks, ...systems.blocks, ...(structure?.blocks ?? [])],
    led: led.summary,
    seats,
    metrics: [...mediaMetrics(config), ...led.metrics, ...audience, ...kin.metrics, ...prosc.metrics, ...architectureMetrics(config), ...building.metrics, ...systems.metrics, ...(structure?.metrics ?? [])],
    structure: structure?.summary,
    systems: systems.summary,
    transformation: kin.model,
    fit: building.fit,
    issues,
  };
}

/** Never throws: returns either a model or the blocking issues. */
export function tryGenerateVenue(config: VenueConfiguration): { model?: VenueModel; issues: Issue[] } {
  try {
    const model = generateVenue(config);
    return { model, issues: model.issues };
  } catch (e) {
    if (e instanceof InvalidConfigurationError) return { issues: e.issues };
    return { issues: [{ severity: 'error', code: 'generator-failure', message: (e as Error).message }] };
  }
}
