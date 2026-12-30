import { useState } from 'react';
import { M_PER_FT } from '../engine/units';
import { screenFrame } from '../engine/media';
import { SEATING_PRODUCTS } from '../library/seating';
import type { StageType } from '../engine/types';
import { NumberInput, ParamField, Section, Segmented, Toggle, type FieldSpec } from './ui/ParamField';
import { useStudio } from './store';
import { IssueList } from './IssueList';
import { AnalysisSection, CapacityTarget } from './AnalysisPanel';
import { LedSection } from './LedPanel';
import { TransformSection } from './TransformPanel';
import { BuildingSection } from './VenuePanel';
import { FitoutSection, SystemsSection } from './SystemsPanel';
import { StructureSection } from './StructurePanel';

const F = (path: string, label: string, kind: FieldSpec['kind'], min: number, max: number, step: number, tip: string): FieldSpec => ({ path, label, kind, min, max, step, tip });

const MEDIA: FieldSpec[] = [
  F('media.azimuthLeftDeg', 'Left azimuth', 'angle', -180, 0, 1, 'Left edge of the screen, measured from +Y (forward). Negative = audience left.'),
  F('media.azimuthRightDeg', 'Right azimuth', 'angle', 0, 180, 1, 'Right edge of the screen, measured from +Y (forward).'),
  F('media.elevationLowerDeg', 'Lower elevation', 'angle', -60, 45, 0.5, 'Lower screen edge, degrees above the sphere equator (the horizon at the reference eye point).'),
  F('media.elevationUpperDeg', 'Upper elevation', 'angle', 0, 90, 0.5, 'Upper screen edge. 90° closes the screen at the zenith (spherical cap).'),
  F('media.opening', 'Opening', 'value', 0, 1, 0.01, '0 = the screen is part of the reference sphere. Higher values open it out onto a larger sphere that still touches the original at the front centre on the horizon: the centre slides back, the sides swing outwards and every arc keeps its length, so the LED, structure and rigging stay on one clean sphere. The edge angles above are measured on the reference sphere.'),
];
const FLOOR: FieldSpec[] = [
  F('floor.mainFloorElevation', 'Main floor elevation', 'length', -6, -0.5, 0.05, 'Main floor relative to the sphere centre. Moving it never moves the sphere.'),
  F('floor.slabThickness', 'Slab thickness', 'length', 0.1, 1, 0.05, 'Structural floor slab below the main floor (envelope only).'),
];
const SEATING: FieldSpec[] = [
  F('seating.rowCount', 'Rows', 'count', 1, 30, 1, 'Number of seating rows.'),
  F('seating.rowPitch', 'Row pitch', 'length', 0.8, 2.6, 0.01, 'Back-to-back distance between rows. Must exceed seat depth + clearway.'),
  F('seating.riserHeight', 'Riser height', 'length', 0, 0.5, 0.01, 'Height step between rows (seating rake).'),
  F('seating.frontRowRadius', 'Front row radius', 'length', 1, 12, 0.05, 'Plan distance from the seating layout origin to the first row.'),
  F('seating.sectionAngleDeg', 'Fan angle', 'angle', 20, 300, 1, 'Total plan angle of the seating fan.'),
  F('seating.aisleCount', 'Radial aisles', 'count', 0, 8, 1, 'Aisles splitting the fan into equal blocks.'),
  F('seating.aisleWidth', 'Aisle width', 'length', 0.6, 2.5, 0.05, 'Clear aisle width.'),
  F('seating.screenClearance', 'Screen clearance', 'length', 0, 4, 0.05, 'Minimum plan distance from any seat to the sphere at eye height. Seats inside it are not generated.'),
];
const SEATING_SHAPE: FieldSpec[] = [
  F('seating.rowCurvature', 'Row curvature', 'value', 0, 1, 0.01, '1 = rows are arcs about the seating position. Lower values flatten the rows towards a front-facing theatre; 0 = straight rows with every seat facing +Y. Rows stay concentric about a centre further forward and grow towards the full sphere width as they flatten; the screen clearance trims their ends.'),
  F('seating.pushBack', 'Push whole layout back', 'length', 0, 15, 0.05, 'Slides the whole seating formation back (−Y) as one piece, keeping its rows, aisles and seat count. Unlike Seating position Y, seats that move out through the open back of the screen are kept; only seats that would come too close to the screen itself are dropped.'),
  F('seating.rearExtension', 'Rear extension', 'length', 0, 8, 0.05, 'Lets rows run past the screen-clearance line where there is no screen: through the open back, outside the media azimuth. 0 = the clearance applies all round. Add rows to fill the extra depth.'),
  F('seating.floorRows', 'Front floor rows', 'count', 0, 6, 1, 'Full rows on the main floor in front of the first raked row, one row pitch apart. With telescopic seating they fold in place and stay on the floor in the standing state.'),
  F('seating.centreBlockWeight', 'Centre block width', 'value', 0.5, 3, 0.05, 'Width of the centre block(s) relative to each side block. Above 1 the aisles move outwards, giving the central seats more of each row.'),
];
const STAGE: FieldSpec[] = [
  F('stage.width', 'Width', 'length', 1, 24, 0.1, 'Stage width (X).'),
  F('stage.depth', 'Depth', 'length', 1, 14, 0.1, 'Stage depth (Y).'),
  F('stage.height', 'Deck height', 'length', 0, 2, 0.05, 'Deck height above the main floor.'),
  F('stage.centerY', 'Centre Y', 'length', -12, 14, 0.1, 'Stage centre position on the forward axis.'),
];
const STAGE_REACH: FieldSpec[] = [
  F('stage.backReach', 'Back to the screen', 'value', 0, 1, 0.01, 'How far the deck runs back behind the thrust: 0 stops at the thrust, 1 meets the screen.'),
  F('stage.sideReach', 'Out to the sides', 'value', 0, 1, 0.01, 'How far the wings behind the thrust run out sideways: 0 is the thrust width, 1 meets the screen.'),
];
const ENVELOPE: FieldSpec[] = [
  F('envelope.serviceZone', 'Service zone', 'length', 0, 5, 0.1, 'Plan zone behind the media surface for structure, LED service access and MEP.'),
  F('envelope.overheadClearance', 'Overhead clearance', 'length', 0, 6, 0.1, 'Clearance above the top of the media surface for rigging and structure.'),
];

/** Default ring radius when switching to the torus form (m). */
const TORUS_RING = 4;

function SphereSize() {
  const R = useStudio((s) => s.config.sphere.radius);
  const ring = useStudio((s) => s.config.sphere.ringRadius ?? 0);
  const el1 = useStudio((s) => s.config.media.elevationUpperDeg);
  const units = useStudio((s) => s.units);
  const setParam = useStudio((s) => s.setParam);
  const setParams = useStudio((s) => s.setParams);
  const k = units === 'm' ? 1 : 1 / M_PER_FT;
  const back = (v: number) => (units === 'm' ? v : v * M_PER_FT);
  const torus = ring > 0;
  return (
    <>
      <Segmented
        value={torus ? 'torus' : 'sphere'}
        options={[
          { value: 'sphere', label: 'Sphere' },
          { value: 'torus', label: 'Torus, open top' },
        ]}
        onChange={(v) => setParams(v === 'torus' ? [['sphere.ringRadius', TORUS_RING], ['media.elevationUpperDeg', 90]] : [['sphere.ringRadius', 0]])}
      />
      <ParamField
        spec={F('sphere.radius', torus ? 'Tube radius' : 'Radius', 'length', 4, 30, 0.05, torus ? 'Radius of the screen profile. The profile is a circle centred on the ring, swept round the vertical axis.' : 'Reference sphere radius. Its centre is the world origin and the reference eye point.')}
      />
      {torus && (
        <ParamField spec={F('sphere.ringRadius', 'Ring radius', 'length', 0.5, 12, 0.05, 'Plan offset of the profile centre from the vertical axis. The screen bulges outwards by this much and, at 90° upper elevation, leaves a top opening this radius.')} />
      )}
      <div className="linked">
        <div>
          <span>{torus ? 'Outer diameter' : 'Diameter'}</span>
          <NumberInput value={2 * (ring + R) * k} step={0.1} onCommit={(v) => setParam('sphere.radius', Math.max(0.1, back(v) / 2 - ring))} />
        </div>
        {torus ? (
          <div>
            <span>Top opening</span>
            <NumberInput value={(el1 >= 89.99 ? 2 * ring : 2 * (ring + R * Math.cos((el1 * Math.PI) / 180))) * k} step={0.1} onCommit={(v) => setParams([['sphere.ringRadius', Math.max(0.5, back(v) / 2)], ['media.elevationUpperDeg', 90]])} />
          </div>
        ) : (
          <div>
            <span>Circumference</span>
            <NumberInput value={2 * Math.PI * R * k} step={0.1} onCommit={(v) => setParam('sphere.radius', back(v) / (2 * Math.PI))} />
          </div>
        )}
      </div>
    </>
  );
}

/** Slides the whole seating layout along the forward axis, either side of the world origin. */
function SeatingPosition() {
  const R = useStudio((s) => s.config.sphere.radius + (s.config.sphere.ringRadius ?? 0));
  const focusY = useStudio((s) => s.config.seating.focusY);
  const seats = useStudio((s) => s.model.seats);
  const setParam = useStudio((s) => s.setParam);
  const ahead = seats.filter((x) => x.position[1] > 1e-6).length;
  const meanY = seats.length ? seats.reduce((t, x) => t + x.position[1], 0) / seats.length : 0;
  const lim = Math.ceil(R);
  return (
    <>
      <ParamField
        spec={F('seating.focusY', 'Seating position Y', 'length', -lim, lim, 0.05, 'Moves the whole seating layout forward (+Y, towards the main screen) or back (−Y). Rows are arcs about (0, Y) and seats face that point; seats may sit in front of or behind the world origin.')}
      />
      <div className="readout">
        <span>
          {ahead} in front of the origin · {seats.length - ahead} behind
        </span>
        <button className="ghost" title="Slide the layout so the seats' average position is on the origin" disabled={!seats.length || Math.abs(meanY) < 0.01} onClick={() => setParam('seating.focusY', +(focusY - meanY).toFixed(2))}>
          Centre on origin
        </button>
      </div>
    </>
  );
}

/** Clean-up and aisle optimization after editing the seating. */
function AisleTidy() {
  const mode = useStudio((s) => s.config.seating.aisleLine ?? 'follow');
  const sides = useStudio((s) => s.config.seating.aisleLayout === 'sides');
  const setParam = useStudio((s) => s.setParam);
  const label = mode === 'follow' ? 'Tiers and aisles as generated' : mode === 'clean' ? 'Cleaned up: tiers and aisles hug the seats left' : 'Optimized: aisles in a few straight runs';
  return (
    <div className="wide aisle-tidy">
      <span>{label}</span>
      <div className="aisle-tidy-buttons">
        <button className={mode === 'clean' ? 'active' : ''} title="Removes the riser base and aisle gap left by deleted seats: tiers, wagons and side stairs follow the seats that are left." onClick={() => setParam('seating.aisleLine', 'clean')}>
          Clean up
        </button>
        {sides && (
          <button className={mode === 'optimized' ? 'active' : ''} title="Cleans up, then trims row ends so each side aisle runs in as few straight flights as possible." onClick={() => setParam('seating.aisleLine', 'optimized')}>
            Optimize aisles
          </button>
        )}
        {mode !== 'follow' && (
          <button className="ghost" title="Back to tiers and aisles as generated" onClick={() => setParam('seating.aisleLine', 'follow')}>
            Reset
          </button>
        )}
      </div>
      {mode === 'optimized' && sides && <ParamField spec={F('seating.aisleJogCost', 'Aisle simplicity', 'value', 0, 20, 1, 'Seats the optimizer may give up to avoid one jog in a side aisle. Higher = straighter aisles, fewer seats.')} />}
    </div>
  );
}

/** Live trade-off readout for the seating shaping sliders. */
function SeatingReadout() {
  const metrics = useStudio((s) => s.model.metrics);
  const removed = useStudio((s) => s.config.seating.removedSeats ?? []);
  const setParam = useStudio((s) => s.setParam);
  const units = useStudio((s) => s.units);
  const g = (k: string) => metrics.find((m) => m.key === k);
  const n = (k: string) => Number(g(k)?.value ?? 0);
  const eye = n('aud.bestEyeVsHorizon');
  const eyeShown = units === 'm' ? `${eye >= 0 ? '+' : ''}${eye.toFixed(2)} m` : `${eye >= 0 ? '+' : ''}${(eye / M_PER_FT).toFixed(1)} ft`;
  return (
    <div className="seating-readout">
      <div>
        <strong>{n('aud.seats')}</strong>
        <span>seats</span>
      </div>
      <div title={g('aud.wrapFull')?.label}>
        <strong>{n('aud.wrapFull')}</strong>
        <span>{(g('aud.wrapFull')?.label ?? '').replace('Seats with ', 'at ').replace(' screen wrap', '')}</span>
      </div>
      <div title="Plan angle of screen seen from the seat whose eye is nearest the world origin">
        <strong>{n('aud.bestWrap').toFixed(0)}°</strong>
        <span>best seat {String(g('aud.bestSeat')?.value ?? '')}</span>
      </div>
      <div title="Best seat's eye height relative to the horizon (sphere equator, z = 0)">
        <strong>{eyeShown}</strong>
        <span>eye vs horizon</span>
      </div>
      <div className="wide" title="Seats per aisle block, left to right">
        <span>blocks {String(g('aud.blocks')?.value ?? '')} · median wrap {n('aud.wrapMedian').toFixed(0)}°</span>
      </div>
      <AisleTidy />
      <div className="wide readout" title="Click a seat in the view, then Delete seat (or press Delete)">
        <span>{removed.length ? `${removed.length} seat${removed.length === 1 ? '' : 's'} removed by hand` : 'Click a seat to remove it'}</span>
        {removed.length > 0 && (
          <button className="ghost" onClick={() => setParam('seating.removedSeats', [])}>
            Restore all
          </button>
        )}
      </div>
    </div>
  );
}

function MediaControls() {
  const media = useStudio((s) => s.config.media);
  const setParam = useStudio((s) => s.setParam);
  const [symmetric, setSymmetric] = useState(media.azimuthLeftDeg === -media.azimuthRightDeg);
  const config = useStudio((s) => s.config);
  const torus = (config.sphere.ringRadius ?? 0) > 0;
  const opened = screenFrame(config);
  return (
    <>
      <div className="coverage">
        <div>
          <strong>{(media.azimuthRightDeg - media.azimuthLeftDeg).toFixed(0)}°</strong>
          <span>horizontal</span>
        </div>
        <div>
          <strong>{(media.elevationUpperDeg - media.elevationLowerDeg).toFixed(1)}°</strong>
          <span>vertical</span>
        </div>
      </div>
      <Toggle
        checked={symmetric}
        label="Symmetric about forward axis"
        onChange={(v) => {
          setSymmetric(v);
          if (v) setParam('media.azimuthLeftDeg', -media.azimuthRightDeg);
        }}
      />
      <ParamField spec={MEDIA[0]} mirror={symmetric ? 'media.azimuthRightDeg' : undefined} />
      <ParamField spec={MEDIA[1]} mirror={symmetric ? 'media.azimuthLeftDeg' : undefined} />
      <ParamField spec={MEDIA[2]} />
      <ParamField spec={MEDIA[3]} />
      {!torus && <ParamField spec={MEDIA[4]} />}
      {!torus && opened.back > 0 && (
        <p className="hint">
          Opened sphere R {opened.c.sphere.radius.toFixed(2)} m, centre {opened.back.toFixed(2)} m behind the origin; {(opened.c.media.azimuthRightDeg - opened.c.media.azimuthLeftDeg).toFixed(0)}° × {(opened.c.media.elevationUpperDeg - opened.c.media.elevationLowerDeg).toFixed(1)}° on it.
        </p>
      )}
    </>
  );
}

function SectionControls() {
  const section = useStudio((s) => s.section);
  const setSection = useStudio((s) => s.setSection);
  const R = useStudio((s) => s.config.sphere.radius);
  const floor = useStudio((s) => s.config.floor.mainFloorElevation);
  const range = section.mode === 'horizontal' ? [floor - 0.5, R] : [-R, R];
  return (
    <>
      <Toggle checked={section.enabled} label="Section cut" onChange={(enabled) => setSection({ enabled })} />
      <Segmented
        value={section.mode}
        options={[
          { value: 'longitudinal', label: 'Longitudinal' },
          { value: 'transverse', label: 'Transverse' },
          { value: 'horizontal', label: 'Plan' },
        ]}
        onChange={(mode) => setSection({ mode, enabled: true, offset: mode === 'horizontal' ? 0 : 0 })}
      />
      <div className="field">
        <div className="field-head">
          <label title="Plane position along its axis (m)">Position</label>
          <div className="field-value">
            <NumberInput value={section.offset} step={0.05} onCommit={(offset) => setSection({ offset })} />
            <span className="unit">m</span>
          </div>
        </div>
        <input type="range" min={range[0]} max={range[1]} step={0.05} value={section.offset} onChange={(e) => setSection({ offset: Number(e.target.value) })} />
      </div>
      {section.mode !== 'horizontal' && (
        <div className="field">
          <div className="field-head">
            <label title="Rotate the vertical section plane about Z">Rotation</label>
            <div className="field-value">
              <NumberInput value={section.rotationDeg} step={1} onCommit={(rotationDeg) => setSection({ rotationDeg })} />
              <span className="unit">°</span>
            </div>
          </div>
          <input type="range" min={-90} max={90} step={1} value={section.rotationDeg} onChange={(e) => setSection({ rotationDeg: Number(e.target.value) })} />
        </div>
      )}
      <Toggle checked={section.flip} label="Flip kept side" onChange={(flip) => setSection({ flip })} />
    </>
  );
}

export function ParameterPanel() {
  const config = useStudio((s) => s.config);
  const sides = config.seating.aisleLayout === 'sides';
  const setParam = useStudio((s) => s.setParam);
  const mediaDisplay = useStudio((s) => s.mediaDisplay);
  const setMediaDisplay = useStudio((s) => s.setMediaDisplay);
  const transform = useStudio((s) => s.workspace === 'TRANSFORM');
  return (
    <aside className="panel params">
      <IssueList />
      <Section title="Reference sphere">
        <SphereSize />
      </Section>
      {transform && (
        <Section title="Transformation">
          <TransformSection />
        </Section>
      )}
      <Section title="Media surface" defaultOpen={false}>
        <MediaControls />
        <div className="row-label">Content</div>
        <Segmented
          value={mediaDisplay}
          options={[
            { value: 'calibration', label: 'Calibration grid' },
            { value: 'neutral', label: 'Neutral' },
          ]}
          onChange={setMediaDisplay}
        />
      </Section>
      <Section title="Floor & horizon" defaultOpen={false}>
        {FLOOR.map((f) => (
          <ParamField key={f.path} spec={f} />
        ))}
      </Section>
      <Section title="Seating" defaultOpen={false}>
        <div className="row-label">Seat product</div>
        <select value={config.seating.productId} onChange={(e) => setParam('seating.productId', e.target.value)}>
          {SEATING_PRODUCTS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.manufacturer} {p.model} — {p.category}
            </option>
          ))}
        </select>
        <SeatingPosition />
        <div className="row-label">Aisles</div>
        <Segmented
          value={config.seating.aisleLayout ?? 'radial'}
          options={[
            { value: 'radial', label: 'Radial blocks' },
            { value: 'sides', label: 'Sides only' },
          ]}
          onChange={(v) => setParam('seating.aisleLayout', v)}
        />
        {SEATING.filter((f) => !(sides && f.path === 'seating.aisleCount')).map((f) => (
          <ParamField key={f.path} spec={f} />
        ))}
        <div className="row-label">Layout shaping</div>
        {SEATING_SHAPE.filter((f) => !(sides && f.path === 'seating.centreBlockWeight')).map((f) => (
          <ParamField key={f.path} spec={f} />
        ))}
        <SeatingReadout />
        <CapacityTarget />
      </Section>
      <Section title="Fit-out & products" defaultOpen={false}>
        <FitoutSection />
      </Section>
      <Section title="Immersion systems" defaultOpen={false}>
        <SystemsSection />
      </Section>
      <Section title="Support structure & rigging" defaultOpen={false}>
        <StructureSection />
      </Section>
      <Section title="Immersion analysis" defaultOpen={false}>
        <AnalysisSection />
      </Section>
      <Section title="Stage" defaultOpen={false}>
        <div className="row-label">Type</div>
        <select value={config.stage.type} onChange={(e) => setParam('stage.type', e.target.value as StageType)}>
          <option value="minimal">Minimal performance platform</option>
          <option value="concert">Concert stage</option>
          <option value="cinematic">Immersive cinematic stage</option>
          <option value="proscenium">Theatrical proscenium</option>
          <option value="central">Central platform</option>
          <option value="custom">Custom</option>
        </select>
        {config.stage.type !== 'central' && (
          <Toggle checked={!config.stage.attached} label="Stand-alone (not joined to the screen)" onChange={(v) => setParam('stage.attached', !v)} />
        )}
        {STAGE.map((f) => (
          <ParamField key={f.path} spec={config.stage.attached && config.stage.type !== 'central' ? { ...f, label: f.path === 'stage.width' ? 'Thrust width' : f.path === 'stage.depth' ? 'Thrust depth' : f.label } : f} />
        ))}
        {config.stage.attached && config.stage.type !== 'central' && (
          <>
            <p className="hint small">Joined to the screen: the thrust sits in front, and the deck runs back and out to the sides until it meets the screen, trimmed to it.</p>
            {STAGE_REACH.map((f) => (
              <ParamField key={f.path} spec={f} />
            ))}
          </>
        )}
      </Section>
      <Section title="LED system" defaultOpen={false}>
        <LedSection />
      </Section>
      {!transform && (
        <Section title="Transformation" defaultOpen={false}>
          <TransformSection />
        </Section>
      )}
      <Section title="Building fit" defaultOpen={false}>
        <BuildingSection />
      </Section>
      <Section title="Design envelope" defaultOpen={false}>
        {ENVELOPE.map((f) => (
          <ParamField key={f.path} spec={f} />
        ))}
      </Section>
      <Section title="Section" defaultOpen={false}>
        <SectionControls />
      </Section>
    </aside>
  );
}
