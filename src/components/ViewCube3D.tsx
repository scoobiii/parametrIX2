import React, { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import {
  VIEW_CUBE_FACE_DEFS,
  computeViewCubeProjection,
  type CubeFaceId,
  type QuatTuple,
} from '../kernel/viewCubeMath';
import type { CameraPreset } from '../types/cad';

export interface ViewCube3DHandle {
  setOrientation: (qx: number, qy: number, qz: number, qw: number) => void;
}

export interface ViewCube3DProps {
  activePreset: CameraPreset;
  onSelectPreset: (preset: CameraPreset) => void;
  onCyclePreset?: () => void;
  onOrbitDelta?: (deltaTheta: number, deltaPhi: number) => void;
  compact?: boolean;
  onToggleViewsMenu?: () => void;
  viewsMenuOpen?: boolean;
}

const INITIAL_QUAT: QuatTuple = [0.21, -0.34, 0.08, 0.91];

export const ViewCube3D = forwardRef<ViewCube3DHandle, ViewCube3DProps>(
  (
    {
      activePreset,
      onSelectPreset,
      onCyclePreset,
      onOrbitDelta,
      compact = false,
      onToggleViewsMenu,
      viewsMenuOpen = false,
    },
    ref
  ) => {
    const sizePx = compact ? 54 : 96;
    const initialProjection = computeViewCubeProjection(INITIAL_QUAT, sizePx);

    const svgRef = useRef<SVGSVGElement | null>(null);
    const facesGroupRef = useRef<SVGGElement | null>(null);
    const axesGroupRef = useRef<SVGGElement | null>(null);
    const labelBadgeRef = useRef<HTMLSpanElement | null>(null);
    const lastQuatRef = useRef<QuatTuple>([0, 0, 0, 0]);
    const dragRef = useRef<{
      active: boolean;
      moved: boolean;
      lastX: number;
      lastY: number;
      startX: number;
      startY: number;
    }>({ active: false, moved: false, lastX: 0, lastY: 0, startX: 0, startY: 0 });

    const [hoveredFace, setHoveredFace] = useState<CubeFaceId | null>(null);

    const applyProjectionToDom = (quat: QuatTuple) => {
      const proj = computeViewCubeProjection(quat, sizePx);

      const svgEl = svgRef.current;
      if (svgEl) {
        svgEl.dataset.dominantPreset = proj.dominantPreset;
        svgEl.dataset.quat = quat.map((v) => v.toFixed(3)).join(',');
      }

      if (labelBadgeRef.current) {
        labelBadgeRef.current.textContent = proj.dominantLabel;
      }

      const facesGroup = facesGroupRef.current;
      if (facesGroup) {
        for (const face of proj.faces) {
          const g = facesGroup.querySelector<SVGGElement>(`[data-face-id="${face.id}"]`);
          if (!g) continue;
          const visible = face.normalZ > -0.02;
          g.setAttribute('display', visible ? 'inline' : 'none');
          g.setAttribute('data-normal-z', face.normalZ.toFixed(3));
          const poly = g.querySelector('polygon');
          const txt = g.querySelector('text');
          if (poly) {
            poly.setAttribute('points', face.pointsAttr);
            poly.setAttribute('fill', face.fillHex);
            poly.setAttribute('stroke', face.strokeHex);
          }
          if (txt) {
            txt.setAttribute('x', String(face.centerX));
            txt.setAttribute('y', String(face.centerY));
            txt.setAttribute('fill', face.textHex);
            txt.setAttribute('opacity', face.normalZ > 0.16 ? '1' : '0.45');
          }
          facesGroup.appendChild(g);
        }
      }

      const axesGroup = axesGroupRef.current;
      if (axesGroup) {
        for (const ax of proj.axes) {
          const g = axesGroup.querySelector<SVGGElement>(`[data-axis-id="${ax.axis}"]`);
          if (!g) continue;
          const line = g.querySelector('line');
          const txt = g.querySelector('text');
          if (line) {
            line.setAttribute('x1', String(ax.x1));
            line.setAttribute('y1', String(ax.y1));
            line.setAttribute('x2', String(ax.x2));
            line.setAttribute('y2', String(ax.y2));
          }
          if (txt) {
            txt.setAttribute('x', String(ax.labelX));
            txt.setAttribute('y', String(ax.labelY));
          }
          axesGroup.appendChild(g);
        }
      }
    };

    useImperativeHandle(ref, () => ({
      setOrientation(qx: number, qy: number, qz: number, qw: number) {
        const prev = lastQuatRef.current;
        const delta =
          Math.abs(prev[0] - qx) +
          Math.abs(prev[1] - qy) +
          Math.abs(prev[2] - qz) +
          Math.abs(prev[3] - qw);
        if (delta < 1e-4) return;
        const next: QuatTuple = [qx, qy, qz, qw];
        lastQuatRef.current = next;
        applyProjectionToDom(next);
      },
    }));

    const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
      dragRef.current = {
        active: true,
        moved: false,
        lastX: e.clientX,
        lastY: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
      };
    };

    const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
      if (!dragRef.current.active) return;
      const dx = e.clientX - dragRef.current.lastX;
      const dy = e.clientY - dragRef.current.lastY;
      const totalDist = Math.hypot(
        e.clientX - dragRef.current.startX,
        e.clientY - dragRef.current.startY
      );
      if (totalDist > 4) {
        dragRef.current.moved = true;
      }
      dragRef.current.lastX = e.clientX;
      dragRef.current.lastY = e.clientY;
      if (dragRef.current.moved && onOrbitDelta) {
        onOrbitDelta(-dx * 0.015, -dy * 0.015);
      }
    };

    const handlePointerUpOrCancel = () => {
      dragRef.current.active = false;
    };

    const handleFaceClick = (faceId: CubeFaceId) => {
      if (dragRef.current.moved) {
        dragRef.current.moved = false;
        return;
      }
      if (compact && onCyclePreset) {
        onCyclePreset();
        return;
      }
      onSelectPreset(faceId);
    };

    if (compact) {
      return (
        <div
          data-testid="viewcube-3d-mobile"
          className="rounded-xl bg-[#141a26]/92 border border-sky-400/50 shadow-lg p-1 flex flex-col items-center gap-0.5 select-none"
        >
          <button
            type="button"
            aria-label="Alternar orientação ViewCube 3D (inclui Back)"
            onClick={() => (onCyclePreset ? onCyclePreset() : onSelectPreset('back'))}
            className="flex flex-col items-center justify-center cursor-pointer active:scale-95"
          >
            <svg
              ref={svgRef}
              width={sizePx}
              height={sizePx}
              viewBox={`0 0 ${sizePx} ${sizePx}`}
              data-dominant-preset={initialProjection.dominantPreset}
              className="overflow-visible"
            >
              <g ref={axesGroupRef} pointerEvents="none">
                {initialProjection.axes.map((ax) => (
                  <g key={ax.axis} data-axis-id={ax.axis}>
                    <line
                      x1={ax.x1}
                      y1={ax.y1}
                      x2={ax.x2}
                      y2={ax.y2}
                      stroke={ax.strokeHex}
                      strokeWidth={1.3}
                      strokeLinecap="round"
                    />
                  </g>
                ))}
              </g>
              <g ref={facesGroupRef}>
                {initialProjection.faces.map((face) => (
                  <g
                    key={face.id}
                    data-face-id={face.id}
                    display={face.normalZ > -0.02 ? 'inline' : 'none'}
                  >
                    <polygon
                      points={face.pointsAttr}
                      fill={face.fillHex}
                      stroke={face.strokeHex}
                      strokeWidth={1}
                      strokeLinejoin="round"
                    />
                    <text
                      x={face.centerX}
                      y={face.centerY}
                      fill={face.textHex}
                      fontSize={6.5}
                      fontWeight={700}
                      textAnchor="middle"
                      dominantBaseline="central"
                      pointerEvents="none"
                    >
                      {face.shortLabel}
                    </text>
                  </g>
                ))}
              </g>
            </svg>
            <span
              ref={labelBadgeRef}
              className="text-[9px] font-bold tracking-wider text-sky-200 leading-none pb-0.5"
            >
              {activePreset === 'isometric' ? 'ISO' : activePreset.slice(0, 5).toUpperCase()}
            </span>
          </button>
          <button
            type="button"
            aria-label="Vista Traseira (Back)"
            onClick={() => onSelectPreset('back')}
            className={`w-full py-0.5 rounded-md text-[8px] font-bold tracking-wider cursor-pointer transition-colors ${
              activePreset === 'back'
                ? 'bg-sky-500 text-slate-950'
                : 'bg-white/8 text-sky-300 hover:bg-sky-500/25'
            }`}
          >
            BACK
          </button>
        </div>
      );
    }

    return (
      <div
        data-testid="viewcube-3d-desktop"
        className="bg-[#141a26]/92 border border-sky-400/35 rounded-xl p-1.5 shadow-xl flex flex-col items-center gap-1 select-none"
      >
        <div className="flex items-center justify-between w-full px-1">
          <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
            Cubo 3D
          </span>
          <span
            ref={labelBadgeRef}
            data-testid="viewcube-dominant-label"
            className="text-[9px] font-mono font-bold text-sky-300"
          >
            {initialProjection.dominantLabel}
          </span>
        </div>

        <svg
          ref={svgRef}
          width={sizePx}
          height={sizePx}
          viewBox={`0 0 ${sizePx} ${sizePx}`}
          role="img"
          aria-label="Cubo de Perspectiva 3D interativo"
          data-dominant-preset={initialProjection.dominantPreset}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUpOrCancel}
          onPointerCancel={handlePointerUpOrCancel}
          onPointerLeave={() => {
            handlePointerUpOrCancel();
            setHoveredFace(null);
          }}
          className="cursor-grab active:cursor-grabbing overflow-visible"
        >
          <g ref={axesGroupRef} pointerEvents="none">
            {initialProjection.axes.map((ax) => (
              <g key={ax.axis} data-axis-id={ax.axis}>
                <line
                  x1={ax.x1}
                  y1={ax.y1}
                  x2={ax.x2}
                  y2={ax.y2}
                  stroke={ax.strokeHex}
                  strokeWidth={1.6}
                  strokeLinecap="round"
                />
                <text
                  x={ax.labelX}
                  y={ax.labelY}
                  fill={ax.strokeHex}
                  fontSize={8}
                  fontWeight={700}
                  textAnchor="middle"
                  dominantBaseline="central"
                >
                  {ax.axis}
                </text>
              </g>
            ))}
          </g>

          <g ref={facesGroupRef}>
            {initialProjection.faces.map((face) => {
              const isHovered = hoveredFace === face.id;
              const isSelected = activePreset === face.id;
              const def = VIEW_CUBE_FACE_DEFS.find((d) => d.id === face.id);
              const ariaLabel = `Vista ${def?.label ?? face.label}`;
              return (
                <g
                  key={face.id}
                  data-face-id={face.id}
                  role="button"
                  tabIndex={0}
                  aria-label={ariaLabel}
                  display={face.normalZ > -0.02 ? 'inline' : 'none'}
                  onPointerEnter={() => setHoveredFace(face.id)}
                  onPointerLeave={() =>
                    setHoveredFace((prev) => (prev === face.id ? null : prev))
                  }
                  onClick={() => handleFaceClick(face.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectPreset(face.id);
                    }
                  }}
                  className="cursor-pointer outline-none"
                >
                  <polygon
                    points={face.pointsAttr}
                    fill={isHovered ? '#0ea5e9' : face.fillHex}
                    stroke={isSelected ? '#38bdf8' : isHovered ? '#bae6fd' : face.strokeHex}
                    strokeWidth={isSelected || isHovered ? 1.8 : 1.1}
                    strokeLinejoin="round"
                  />
                  <text
                    x={face.centerX}
                    y={face.centerY}
                    fill={isHovered ? '#ffffff' : face.textHex}
                    fontSize={8.2}
                    fontWeight={800}
                    letterSpacing="0.04em"
                    textAnchor="middle"
                    dominantBaseline="central"
                    pointerEvents="none"
                  >
                    {face.shortLabel}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>

        <div className="grid grid-cols-3 gap-1 w-full">
          <button
            type="button"
            aria-label="Vista Frontal"
            onClick={() => onSelectPreset('front')}
            className={`px-1 py-1 rounded text-[9px] font-bold cursor-pointer transition-colors ${
              activePreset === 'front'
                ? 'bg-sky-500 text-slate-950'
                : 'bg-white/8 text-slate-200 hover:bg-sky-500/25'
            }`}
          >
            FRONT
          </button>
          <button
            type="button"
            aria-label="Vista Traseira (Back)"
            onClick={() => onSelectPreset('back')}
            className={`px-1 py-1 rounded text-[9px] font-bold cursor-pointer transition-colors ${
              activePreset === 'back'
                ? 'bg-sky-500 text-slate-950'
                : 'bg-white/8 text-slate-200 hover:bg-sky-500/25'
            }`}
          >
            BACK
          </button>
          <button
            type="button"
            aria-label={onToggleViewsMenu ? 'Abrir menu de vistas 3D' : 'Vista Isométrica'}
            onClick={() => {
              if (onToggleViewsMenu) {
                onToggleViewsMenu();
              } else {
                onSelectPreset('isometric');
              }
            }}
            className={`px-1 py-1 rounded text-[9px] font-bold cursor-pointer transition-colors ${
              viewsMenuOpen || (!onToggleViewsMenu && activePreset === 'isometric')
                ? 'bg-red-600 text-white'
                : 'bg-white/8 text-sky-300 hover:bg-white/15'
            }`}
          >
            {onToggleViewsMenu ? 'VIEWS' : 'ISO'}
          </button>
        </div>
      </div>
    );
  }
);

ViewCube3D.displayName = 'ViewCube3D';
