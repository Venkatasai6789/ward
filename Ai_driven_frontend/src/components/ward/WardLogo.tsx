import React from 'react';

interface WardLogoProps {
  size?: number;
  className?: string;
}

/**
 * Concept B · Rampart W
 * Two mirrored rounded V-wings with a centered watchpoint sentinel dot.
 * Strictly single-color (currentColor) so it renders obsidian on alabaster
 * in light mode and warm alabaster on obsidian in dark mode.
 */
export const WardMark: React.FC<WardLogoProps> = ({ size = 24, className = '' }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 32 32"
    fill="none"
    aria-hidden="true"
    className={className}
  >
    <path
      d="M4.5 9.2L9.6 23.6L14 14.2"
      stroke="currentColor"
      strokeWidth="3.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M18 14.2L22.4 23.6L27.5 9.2"
      stroke="currentColor"
      strokeWidth="3.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="16" cy="8.5" r="2.7" fill="currentColor" />
  </svg>
);

export const WardWordmark: React.FC<{ markSize?: number; className?: string }> = ({
  markSize = 22,
  className = '',
}) => (
  <span className={`inline-flex items-center gap-2.5 select-none text-[var(--ink-primary)] ${className}`} translate="no">
    <WardMark size={markSize} />
    <span className="text-[17px] font-semibold tracking-[-0.03em] leading-none">Ward</span>
  </span>
);

/**
 * Soft pastel 4-point aura star emblem (Ref 2 aesthetic).
 * Reserved strictly for the AI Agent hero and active assistant messages.
 */
export const AgentAuraEmblem: React.FC<{ size?: number; className?: string }> = ({
  size = 64,
  className = '',
}) => (
  <div
    className={`relative inline-flex items-center justify-center ${className}`}
    style={{ width: size, height: size }}
    aria-hidden="true"
  >
    <div className="absolute inset-[-18%] rounded-full ward-aura-glow blur-md pointer-events-none" />
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className="relative">
      <defs>
        <linearGradient id="wardAuraGradA" x1="12" y1="10" x2="52" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F2A88D" />
          <stop offset="50%" stopColor="#E5B5C7" />
          <stop offset="100%" stopColor="#9B9EE6" />
        </linearGradient>
        <radialGradient id="wardAuraCore" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.95" />
          <stop offset="55%" stopColor="#F2A88D" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#9B9EE6" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path
        d="M32 4C34.8 20.5 43.5 29.2 60 32C43.5 34.8 34.8 43.5 32 60C29.2 43.5 20.5 34.8 4 32C20.5 29.2 29.2 20.5 32 4Z"
        fill="url(#wardAuraGradA)"
        fillOpacity="0.82"
      />
      <path
        d="M32 12L36.5 27.5L52 32L36.5 36.5L32 52L27.5 36.5L12 32L27.5 27.5L32 12Z"
        fill="url(#wardAuraCore)"
      />
      <path
        d="M32 14C33.8 24.2 39.8 30.2 50 32C39.8 33.8 33.8 39.8 32 50C30.2 39.8 24.2 33.8 14 32C24.2 30.2 30.2 24.2 32 14Z"
        stroke="currentColor"
        strokeOpacity="0.16"
        strokeWidth="0.75"
      />
    </svg>
  </div>
);
