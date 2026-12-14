/** Motion tokens, mirrored in globals.css. Animate transform and opacity only. */
export const duration = { fast: 0.15, base: 0.24, slow: 0.4 } as const;
export const ease = [0.2, 0.8, 0.2, 1] as const;
export const spring = { type: "spring", stiffness: 300, damping: 30 } as const;
