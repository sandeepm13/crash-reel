/** The black box as plain SVG: the fallback for phones, reduced motion and while 3D loads. */
export function StaticBox({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 320 220"
      className={className}
      role="img"
      aria-label="A black box flight recorder with a glowing waveform"
    >
      <defs>
        <linearGradient id="bbTop" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ff8a45" />
          <stop offset="1" stopColor="#e85a0c" />
        </linearGradient>
        <radialGradient id="bbGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#ff6a1a" stopOpacity="0.35" />
          <stop offset="1" stopColor="#ff6a1a" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="160" cy="120" rx="150" ry="95" fill="url(#bbGlow)" />
      <polygon points="60,80 220,60 260,100 100,120" fill="url(#bbTop)" />
      <polygon points="60,80 100,120 100,180 60,140" fill="#c64a08" />
      <polygon points="100,120 260,100 260,160 100,180" fill="#e0560f" />
      <polygon points="108,134 252,116 252,150 108,168" fill="#1b0d05" />
      <polyline
        points="114,152 132,152 140,138 150,164 160,142 170,158 180,148 192,152 252,134"
        fill="none"
        stroke="#ffd2b0"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}
