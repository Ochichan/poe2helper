import { useId } from 'react';
import type { TimelessFamily } from '../types/timeless';

export interface TimelessJewelEmblemProps {
  family: TimelessFamily;
  size?: number;
  className?: string;
}

/**
 * Faceted vector jewel crest distinguishing Heroic Tragedy (Kalguuran amber-gold)
 * and Undying Hate (Abyssal violet-void), inspired by in-game PoE2 timeless jewel art.
 */
export function TimelessJewelEmblem({ family, size = 18, className }: TimelessJewelEmblemProps) {
  const uid = useId().replace(/:/g, '');
  const isHeroic = family === 'heroic';
  const ringGrad = `tl-ring-${uid}`;
  const coreGrad = `tl-core-${uid}`;
  const specGrad = `tl-spec-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className={className}
      style={{ flexShrink: 0, display: 'block' }}
    >
      <defs>
        <linearGradient id={ringGrad} x1="4" y1="2" x2="24" y2="26" gradientUnits="userSpaceOnUse">
          {isHeroic ? (
            <>
              <stop offset="0%" stopColor="#fde6a8" />
              <stop offset="52%" stopColor="#d4a853" />
              <stop offset="100%" stopColor="#7a541a" />
            </>
          ) : (
            <>
              <stop offset="0%" stopColor="#e9d5ff" />
              <stop offset="52%" stopColor="#a78bfa" />
              <stop offset="100%" stopColor="#4c1d95" />
            </>
          )}
        </linearGradient>
        <radialGradient id={coreGrad} cx="38%" cy="32%" r="72%">
          {isHeroic ? (
            <>
              <stop offset="0%" stopColor="#fff4d2" />
              <stop offset="38%" stopColor="#e4b450" />
              <stop offset="82%" stopColor="#8f4f12" />
              <stop offset="100%" stopColor="#3b1d07" />
            </>
          ) : (
            <>
              <stop offset="0%" stopColor="#f3e8ff" />
              <stop offset="38%" stopColor="#9f7aea" />
              <stop offset="82%" stopColor="#5b21b6" />
              <stop offset="100%" stopColor="#200b42" />
            </>
          )}
        </radialGradient>
        <linearGradient id={specGrad} x1="8" y1="5" x2="18" y2="17" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.72" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* Subtle ambient outer halo */}
      <circle
        cx="14"
        cy="14"
        r="12.5"
        fill={isHeroic ? 'rgba(212, 168, 83, 0.14)' : 'rgba(167, 139, 250, 0.16)'}
      />

      {isHeroic ? (
        <>
          {/* Kalguuran octagonal gold bezel */}
          <polygon
            points="14,2 22.5,5.5 26,14 22.5,22.5 14,26 5.5,22.5 2,14 5.5,5.5"
            fill="#14110b"
            stroke={`url(#${ringGrad})`}
            strokeWidth="1.5"
          />
          {/* Sunburst inner facets */}
          <polygon
            points="14,5 20.5,8.2 22.5,14 20.5,19.8 14,23 7.5,19.8 5.5,14 7.5,8.2"
            fill={`url(#${coreGrad})`}
            stroke="rgba(255, 244, 210, 0.45)"
            strokeWidth="0.7"
          />
          <polygon points="14,5 18,14 14,17 10,14" fill={`url(#${specGrad})`} />
          <circle cx="14" cy="14" r="2.2" fill="#fff7df" fillOpacity="0.85" />
        </>
      ) : (
        <>
          {/* Abyssal fractured diamond-crest bezel */}
          <polygon
            points="14,1.8 24.4,9.6 21.8,23.2 14,26.2 6.2,23.2 3.6,9.6"
            fill="#110c1c"
            stroke={`url(#${ringGrad})`}
            strokeWidth="1.5"
          />
          {/* Abyssal crystal core */}
          <polygon
            points="14,4.8 21.2,10.5 19.2,20.8 14,23.2 8.8,20.8 6.8,10.5"
            fill={`url(#${coreGrad})`}
            stroke="rgba(233, 213, 255, 0.45)"
            strokeWidth="0.7"
          />
          <polygon points="14,4.8 18.6,12.2 14,15.8 9.4,12.2" fill={`url(#${specGrad})`} />
          <polygon points="14,11.2 16.4,14 14,18.2 11.6,14" fill="#f5ebff" fillOpacity="0.82" />
        </>
      )}
    </svg>
  );
}
