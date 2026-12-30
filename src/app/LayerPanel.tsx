import { useMemo, useState } from 'react';
import { LAYERS, TOP_LEVEL_LAYERS } from '../engine/layers';
import { occupiedSeats, PEOPLE_LAYER } from './scene/AudiencePeople';
import { isLayerVisible, useStudio } from './store';
import { ProjectPanel } from './VenuePanel';

export function LayerPanel({ onCompare }: { onCompare: () => void }) {
  const model = useStudio((s) => s.model);
  const vis = useStudio((s) => s.layerVisible);
  const toggle = useStudio((s) => s.toggleLayer);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({ '01_MEDIA': true, '02_AUDIENCE': true, '08_PRESENTATION': true });
  const occupancy = useStudio((s) => s.audienceOccupancy);
  const seed = useStudio((s) => s.audienceSeed);
  const setOccupancy = useStudio((s) => s.setAudienceOccupancy);
  const shuffle = useStudio((s) => s.shuffleAudience);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const o of model.objects) {
      c[o.layer] = (c[o.layer] ?? 0) + 1;
      const top = o.layer.split('/')[0];
      c[top] = (c[top] ?? 0) + 1;
    }
    // People are a display layer drawn over the seats, so their count comes from the occupancy.
    const people = occupiedSeats(model.objects.filter((o) => o.category === 'Seat'), occupancy, seed).length;
    if (people) {
      c[PEOPLE_LAYER] = people;
      c['08_PRESENTATION'] = (c['08_PRESENTATION'] ?? 0) + people;
    }
    return c;
  }, [model, occupancy, seed]);

  return (
    <aside className="panel layers">
      <ProjectPanel onCompare={onCompare} />
      <div className="panel-heading">Layers</div>
      <div className="layer-tree">
        {TOP_LEVEL_LAYERS.map((top) => {
          const children = LAYERS.filter((l) => l.path.startsWith(`${top}/`) && counts[l.path]);
          const color = LAYERS.find((l) => l.path === top)!.color;
          return (
            <div key={top} className={`layer-group ${counts[top] ? '' : 'empty'}`}>
              <div className="layer-row top">
                <button className="expander" onClick={() => setExpanded({ ...expanded, [top]: !expanded[top] })} disabled={!children.length}>
                  {children.length ? (expanded[top] ? '▾' : '▸') : ''}
                </button>
                <span className="swatch" style={{ background: `rgb(${color.join(',')})` }} />
                <span className="name">{top.replace(/^\d\d_/, '')}</span>
                <span className="count">{counts[top] ?? 0}</span>
                <button className={`eye ${vis[top] === false ? 'off' : ''}`} onClick={() => toggle(top)} title="Show / hide">
                  {vis[top] === false ? '○' : '●'}
                </button>
              </div>
              {expanded[top] &&
                children.map((l) => (
                  <div key={l.path} className="layer-row child">
                    <span className="name">{l.path.split('/')[1].replace(/_/g, ' ')}</span>
                    <span className="count">{counts[l.path]}</span>
                    <button className={`eye ${isLayerVisible(vis, l.path) ? '' : 'off'}`} onClick={() => toggle(l.path)} title="Show / hide">
                      {isLayerVisible(vis, l.path) ? '●' : '○'}
                    </button>
                    {l.path === PEOPLE_LAYER && isLayerVisible(vis, l.path) && (
                      <div className="people-controls">
                        <input type="range" min={0} max={1} step={0.05} value={occupancy} onChange={(e) => setOccupancy(Number(e.target.value))} aria-label="Audience occupancy" title="Share of seats occupied" />
                        <span className="count">{Math.round(occupancy * 100)}%</span>
                        <button className="ghost small" onClick={shuffle} title="Reseat the audience at random">Shuffle</button>
                      </div>
                    )}
                  </div>
                ))}
            </div>
          );
        })}
      </div>
      <p className="hint small">Empty layers are created in the Rhino file so the hierarchy is stable across rounds.</p>
    </aside>
  );
}
