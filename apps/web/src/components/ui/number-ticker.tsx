"use client";

import { animate, useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";

/** A number that counts to its new value. The first paint is already the final value. */
export function NumberTicker({
  value,
  decimals = 0,
  suffix = "",
  className,
}: {
  value: number;
  decimals?: number;
  suffix?: string;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const previous = useRef(value);
  const reduced = useReducedMotion();

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const format = (n: number) => `${n.toFixed(decimals)}${suffix}`;
    if (reduced || previous.current === value) {
      node.textContent = format(value);
      previous.current = value;
      return;
    }
    const controls = animate(previous.current, value, {
      duration: 0.4,
      ease: [0.2, 0.8, 0.2, 1],
      onUpdate: (n) => {
        node.textContent = format(n);
      },
    });
    previous.current = value;
    return () => controls.stop();
  }, [value, decimals, suffix, reduced]);

  return (
    <span ref={ref} className={className}>
      {`${value.toFixed(decimals)}${suffix}`}
    </span>
  );
}
