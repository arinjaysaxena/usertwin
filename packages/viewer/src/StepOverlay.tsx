import type { ClickPoint, PagePoint } from './geometry.js';

export interface StepOverlayProps {
  viewport: { width: number; height: number };
  scrollY: number;
  /** Pointer path up to the current step, oldest first; the last point is the cursor. */
  path: readonly (PagePoint & { step: number })[];
  heat: readonly ClickPoint[];
  showPath: boolean;
  showHeat: boolean;
}

const RADIUS = 36;

/** Vector overlay drawn over a step's screenshot in the screenshot's own pixel space. */
export function StepOverlay({ viewport, scrollY, path, heat, showPath, showHeat }: StepOverlayProps) {
  const local = path.map((p) => ({ x: p.x, y: p.y - scrollY, step: p.step }));
  const cursor = local[local.length - 1];
  return (
    <svg
      className="overlay"
      viewBox={`0 0 ${String(viewport.width)} ${String(viewport.height)}`}
      aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
    >
      <defs>
        <radialGradient id="heat-dead">
          <stop offset="0%" stopColor="#d00" stopOpacity="0.75" />
          <stop offset="100%" stopColor="#d00" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="heat-live">
          <stop offset="0%" stopColor="#f5a000" stopOpacity="0.6" />
          <stop offset="100%" stopColor="#f5a000" stopOpacity="0" />
        </radialGradient>
      </defs>
      {showHeat && (
        <g data-testid="heatmap">
          {heat.map((p) => (
            <circle
              key={`${p.sessionId}:${String(p.step)}`}
              data-dead={p.dead ? 'true' : 'false'}
              cx={p.x}
              cy={p.y - scrollY}
              r={RADIUS}
              fill={p.dead ? 'url(#heat-dead)' : 'url(#heat-live)'}
            />
          ))}
        </g>
      )}
      {showPath && local.length > 1 && (
        <polyline data-testid="cursor-path" points={local.map((p) => `${String(p.x)},${String(p.y)}`).join(' ')} fill="none" stroke="#0a63d8" strokeWidth="3" strokeDasharray="8 5" />
      )}
      {showPath &&
        local.map((p) => (
          <circle key={p.step} cx={p.x} cy={p.y} r="5" fill="#0a63d8" opacity="0.55" />
        ))}
      {showPath && cursor !== undefined && (
        <g data-testid="cursor" className="cursor" style={{ transform: `translate(${String(cursor.x)}px, ${String(cursor.y)}px)` }}>
          <path d="M0 0 L0 26 L7 20 L12 31 L17 29 L12 18 L21 18 Z" fill="#fff" stroke="#000" strokeWidth="2" />
        </g>
      )}
    </svg>
  );
}
