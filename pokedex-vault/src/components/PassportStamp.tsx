import { useId, type CSSProperties, type ReactNode, type SVGProps } from 'react';
import { cx } from '../lib/cx';
import {
  formatStampDate,
  formatStampDateParts,
  getRegionForPage,
  getRegionPageCount,
  type RegionInfo,
  type StampShape,
} from '../lib/regions';

/* ----------------------------- shape geometry ----------------------------- */

function polygonPoints(sides: number, radius: number, rotationDeg = -90): string {
  return Array.from({ length: sides }, (_, index) => {
    const angle = ((rotationDeg + (360 / sides) * index) * Math.PI) / 180;
    return `${(100 + radius * Math.cos(angle)).toFixed(2)} ${(100 + radius * Math.sin(angle)).toFixed(2)}`;
  }).join(' ');
}

function sunburstPoints(points: number, outerRadius: number, innerRadius: number): string {
  return Array.from({ length: points * 2 }, (_, index) => {
    const radius = index % 2 === 0 ? outerRadius : innerRadius;
    const angle = ((-90 + (360 / (points * 2)) * index) * Math.PI) / 180;
    return `${(100 + radius * Math.cos(angle)).toFixed(2)} ${(100 + radius * Math.sin(angle)).toFixed(2)}`;
  }).join(' ');
}

function circlePath(radius: number): string {
  return `M 100 ${100 - radius} a ${radius} ${radius} 0 1 0 0 ${radius * 2} a ${radius} ${radius} 0 1 0 0 ${-radius * 2} Z`;
}

function shieldPath(radius: number): string {
  const top = 100 - radius;
  const shoulder = 100 - radius * 0.76;
  const wide = 100 + radius * 0.92;
  const side = 100 + radius * 0.12;
  const low = 100 + radius * 0.62;
  const bottom = 100 + radius;
  return [
    `M 100 ${top.toFixed(2)}`,
    `L ${wide.toFixed(2)} ${shoulder.toFixed(2)}`,
    `L ${(100 + radius * 0.88).toFixed(2)} ${side.toFixed(2)}`,
    `C ${(100 + radius * 0.82).toFixed(2)} ${low.toFixed(2)} ${(100 + radius * 0.42).toFixed(2)} ${(100 + radius * 0.86).toFixed(2)} 100 ${bottom.toFixed(2)}`,
    `C ${(100 - radius * 0.42).toFixed(2)} ${(100 + radius * 0.86).toFixed(2)} ${(100 - radius * 0.82).toFixed(2)} ${low.toFixed(2)} ${(100 - radius * 0.88).toFixed(2)} ${side.toFixed(2)}`,
    `L ${(100 - radius * 0.92).toFixed(2)} ${shoulder.toFixed(2)}`,
    'Z',
  ].join(' ');
}

function shapePath(shape: StampShape, radius: number): string {
  switch (shape) {
    case 'circle':
      return circlePath(radius);
    case 'squircle': {
      const x = 100 - radius;
      const size = radius * 2;
      const r = radius * 0.34;
      return [
        `M ${x + r} ${x}`,
        `H ${x + size - r}`,
        `Q ${x + size} ${x} ${x + size} ${x + r}`,
        `V ${x + size - r}`,
        `Q ${x + size} ${x + size} ${x + size - r} ${x + size}`,
        `H ${x + r}`,
        `Q ${x} ${x + size} ${x} ${x + size - r}`,
        `V ${x + r}`,
        `Q ${x} ${x} ${x + r} ${x}`,
        'Z',
      ].join(' ');
    }
    case 'diamond':
      return `M 100 ${100 - radius} L ${100 + radius} 100 L 100 ${100 + radius} L ${100 - radius} 100 Z`;
    case 'octagon':
      return `M ${polygonPoints(8, radius, 22.5)} Z`;
    case 'pentagon':
      return `M ${polygonPoints(5, radius, -90)} Z`;
    case 'oval': {
      const rx = radius;
      const ry = radius * 0.84;
      return [
        `M 100 ${100 - ry}`,
        `C ${100 + rx * 0.62} ${100 - ry} ${100 + rx} ${100 - ry * 0.42} ${100 + rx} 100`,
        `C ${100 + rx} ${100 + ry * 0.42} ${100 + rx * 0.62} ${100 + ry} 100 ${100 + ry}`,
        `C ${100 - rx * 0.62} ${100 + ry} ${100 - rx} ${100 + ry * 0.42} ${100 - rx} 100`,
        `C ${100 - rx} ${100 - ry * 0.42} ${100 - rx * 0.62} ${100 - ry} 100 ${100 - ry}`,
        'Z',
      ].join(' ');
    }
    case 'hexagon':
      return `M ${polygonPoints(6, radius, 0)} Z`;
    case 'shield':
      return shieldPath(radius);
    case 'sunburst':
      return `M ${sunburstPoints(12, radius, radius * 0.84)} Z`;
  }
}

function ShapeArt({
  shape,
  radius,
  ...rest
}: {
  shape: StampShape;
  radius: number;
} & SVGProps<SVGPathElement>): ReactNode {
  if (shape === 'oval') {
    return (
      <ellipse
        cx={100}
        cy={100}
        rx={radius}
        ry={radius * 0.84}
        {...(rest as SVGProps<SVGEllipseElement>)}
      />
    );
  }
  return <path d={shapePath(shape, radius)} {...rest} />;
}

/* ------------------------------ sealed random ------------------------------ */

function createRandom(seed: number): () => number {
  let state = (seed || 1) >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function stampSeed(base: number, timestamp: number): number {
  const time = Math.floor(timestamp / 60000);
  return (Math.imul(base + 17, 374761393) ^ Math.imul(time + 31, 668265263)) >>> 0;
}

/* --------------------------------- stamps --------------------------------- */

interface StampScene {
  rotation: number;
  opacity: number;
  brightness: number;
  saturation: number;
  offsetX: number;
  offsetY: number;
  scale: number;
  filterSeed: number;
}

function makeStampScene(seed: number, roughness = 1): StampScene {
  const random = createRandom(seed);
  let rotation = (random() * 2 - 1) * 5.2 * roughness;
  if (Math.abs(rotation) < 1.1) rotation = rotation < 0 ? -1.6 : 1.6;
  return {
    rotation,
    opacity: 0.84 + random() * 0.11,
    brightness: 0.94 + random() * 0.13,
    saturation: 0.9 + random() * 0.14,
    offsetX: (random() * 2 - 1) * 1.4,
    offsetY: (random() * 2 - 1) * 1.4,
    scale: 0.975 + random() * 0.05,
    filterSeed: Math.floor(random() * 900) + 1,
  };
}

function sceneStyle(scene: StampScene): CSSProperties {
  return {
    opacity: scene.opacity,
    filter: `brightness(${scene.brightness.toFixed(3)}) saturate(${scene.saturation.toFixed(3)})`,
    transform: `translate(${scene.offsetX.toFixed(2)}px, ${scene.offsetY.toFixed(2)}px) rotate(${scene.rotation.toFixed(2)}deg) scale(${scene.scale.toFixed(3)})`,
  };
}

interface StampDefsProps {
  filterId: string;
  arcId: string;
  seed: number;
  radius: number;
}

function StampDefs({ filterId, arcId, seed, radius }: StampDefsProps) {
  return (
    <defs>
      <filter id={filterId} x="-12%" y="-12%" width="124%" height="124%">
        <feTurbulence
          type="fractalNoise"
          baseFrequency="0.88"
          numOctaves="2"
          seed={seed}
          result="warp"
        />
        <feDisplacementMap
          in="SourceGraphic"
          in2="warp"
          scale="2.2"
          xChannelSelector="R"
          yChannelSelector="G"
        />
      </filter>
      <path
        id={arcId}
        d={`M 100 100 m -${radius} 0 a ${radius} ${radius} 0 1 1 ${radius * 2} 0`}
        fill="none"
      />
    </defs>
  );
}

interface StampArtProps {
  region: RegionInfo;
  completedAt: number;
  variant: 'page' | 'wing';
  pageCount?: number;
  seed: number;
}

function StampArt({ region, completedAt, variant, pageCount, seed }: StampArtProps) {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const filterId = `stamp-filter-${uid}`;
  const arcId = `stamp-arc-${uid}`;
  const date = formatStampDateParts(completedAt);
  const isWing = variant === 'wing';
  const rimRadius = isWing ? 68 : 67;
  const fontFamily = "'Manrope Variable', Manrope, ui-sans-serif, system-ui, sans-serif";
  const displayFamily = "'Fraunces Variable', Fraunces, Georgia, serif";

  return (
    <svg
      viewBox="0 0 200 200"
      className="block h-full w-full overflow-visible"
      role="img"
      aria-label={
        isWing
          ? `${region.name} Wing complete seal. All ${pageCount ?? getRegionPageCount(region)} pages stamped ${formatStampDate(completedAt)}.`
          : `${region.name} passport stamp. Completed ${formatStampDate(completedAt)}.`
      }
    >
      <StampDefs
        filterId={filterId}
        arcId={arcId}
        seed={seed % 997}
        radius={rimRadius}
      />
      <g
        filter={`url(#${filterId})`}
        fill="none"
        stroke={region.ink}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {isWing ? (
          <circle
            cx={100}
            cy={100}
            r={97}
            strokeWidth={1.6}
            strokeDasharray="2.5 5"
            opacity={0.65}
          />
        ) : null}

        <ShapeArt shape={region.shape} radius={isWing ? 92 : 90} strokeWidth={isWing ? 5.6 : 5.2} />
        <ShapeArt
          shape={region.shape}
          radius={isWing ? 82 : 80}
          strokeWidth={1.7}
          opacity={0.78}
        />

        {!isWing ? (
          <circle cx={100} cy={100} r={59} strokeWidth={1} opacity={0.45} />
        ) : (
          <circle cx={100} cy={101} r={58} strokeWidth={1.2} opacity={0.55} />
        )}

        {/* Region name sits on the upper rim. */}
        <text
          fill={region.ink}
          stroke="none"
          fontFamily={fontFamily}
          fontSize={isWing ? 18 : 17}
          fontWeight={800}
          letterSpacing={isWing ? 2.7 : 2.4}
        >
          <textPath href={`#${arcId}`} startOffset="50%" textAnchor="middle">
            {region.name.toUpperCase()}
          </textPath>
        </text>

        {isWing ? (
          <>
            <text
              x={100}
              y={86}
              textAnchor="middle"
              fill={region.ink}
              stroke="none"
              fontFamily={fontFamily}
              fontSize={9}
              fontWeight={800}
              letterSpacing={1.6}
            >
              WING COMPLETE
            </text>
            <line x1={74} y1={92} x2={126} y2={92} strokeWidth={1.2} opacity={0.65} />
            <text
              x={100}
              y={114}
              textAnchor="middle"
              fill={region.ink}
              stroke="none"
              fontFamily={displayFamily}
              fontSize={25}
              fontWeight={650}
              letterSpacing={-0.3}
            >
              {date.monthDay}
            </text>
            <text
              x={100}
              y={134}
              textAnchor="middle"
              fill={region.ink}
              stroke="none"
              fontFamily={fontFamily}
              fontSize={14.5}
              fontWeight={800}
              letterSpacing={1.7}
            >
              {date.year}
            </text>
            <text
              x={100}
              y={152}
              textAnchor="middle"
              fill={region.ink}
              stroke="none"
              fontFamily={fontFamily}
              fontSize={7.7}
              fontWeight={800}
              letterSpacing={1.2}
            >
              ✦ {pageCount ?? getRegionPageCount(region)} PAGES ✦
            </text>
          </>
        ) : (
          <>
            <text
              x={100}
              y={84}
              textAnchor="middle"
              fill={region.ink}
              stroke="none"
              fontFamily={fontFamily}
              fontSize={7.8}
              fontWeight={800}
              letterSpacing={1.8}
            >
              COMPLETED
            </text>
            <line x1={78} y1={89} x2={122} y2={89} strokeWidth={1.1} opacity={0.65} />
            <text
              x={100}
              y={110}
              textAnchor="middle"
              fill={region.ink}
              stroke="none"
              fontFamily={displayFamily}
              fontSize={21.5}
              fontWeight={650}
              letterSpacing={-0.3}
            >
              {date.monthDay}
            </text>
            <text
              x={100}
              y={128}
              textAnchor="middle"
              fill={region.ink}
              stroke="none"
              fontFamily={fontFamily}
              fontSize={13.5}
              fontWeight={800}
              letterSpacing={1.4}
            >
              {date.year}
            </text>
            <text
              x={100}
              y={145}
              textAnchor="middle"
              fill={region.ink}
              stroke="none"
              fontFamily={fontFamily}
              fontSize={6.2}
              fontWeight={800}
              letterSpacing={1.15}
            >
              POKÉDEX VAULT
            </text>
          </>
        )}
      </g>
    </svg>
  );
}

/* ------------------------------ public pieces ------------------------------ */

interface PassportStampProps {
  pageId: number;
  completedAt: number;
  size?: number;
  className?: string;
}

/**
 * A completed-page passport stamp. The region is decided by the page (dex)
 * number, and its shape, ink, angle, and ink strength vary like a hand press.
 */
export function PassportStamp({
  pageId,
  completedAt,
  size = 104,
  className,
}: PassportStampProps) {
  const region = getRegionForPage(pageId);
  const seed = stampSeed(pageId, completedAt);
  const scene = makeStampScene(seed, 1);

  return (
    <span
      className={cx('passport-stamp inline-block shrink-0', className)}
      style={{ width: size, height: size, ...sceneStyle(scene) }}
    >
      <StampArt region={region} completedAt={completedAt} variant="page" seed={seed} />
    </span>
  );
}

interface WingSealProps {
  region: RegionInfo;
  completedAt: number;
  pageCount?: number;
  size?: number;
  className?: string;
}

/** Large seal shown when every page in a region wing is complete. */
export function WingSeal({
  region,
  completedAt,
  pageCount = getRegionPageCount(region),
  size = 260,
  className,
}: WingSealProps) {
  const seed = stampSeed(region.start + 101, completedAt);
  const scene = makeStampScene(seed, 0.45);
  return (
    <span
      className={cx('wing-seal inline-block shrink-0', className)}
      style={{ width: size, height: size, ...sceneStyle(scene) }}
    >
      <StampArt
        region={region}
        completedAt={completedAt}
        variant="wing"
        pageCount={pageCount}
        seed={seed}
      />
    </span>
  );
}

interface RegionSealMarkProps {
  region: RegionInfo;
  size?: number;
  className?: string;
}

/**
 * Small single-colour region seal mark for the Vault grid and wing chips.
 * It keeps the region's own shape and ink without tiny date text.
 */
export function RegionSealMark({ region, size = 34, className }: RegionSealMarkProps) {
  return (
    <svg
      viewBox="0 0 200 200"
      width={size}
      height={size}
      className={cx('block shrink-0', className)}
      aria-hidden="true"
    >
      <ShapeArt shape={region.shape} radius={88} fill="rgba(11,19,21,0.72)" stroke={region.ink} strokeWidth={8} />
      <ShapeArt shape={region.shape} radius={72} fill="none" stroke={region.ink} strokeWidth={2.4} opacity={0.75} />
      <path
        d="M 68 100 L 91 122 L 134 78"
        fill="none"
        stroke={region.ink}
        strokeWidth={12}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

