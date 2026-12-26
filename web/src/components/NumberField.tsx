"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A whole number between `min` and `max`. What is typed stays as typed; `onChange` gets every number that is in the range, and the rest,
 * brought into it, once the field is left: by blur, Enter, or because its sheet closes. Bringing it into the range on every key would turn
 * the first digit into the smallest number and hang the others behind it (120 became 3020). An emptied field keeps its value.
 */
export function NumberField({ value, min, max, onChange, ...rest }: Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "min" | "max" | "onChange" | "onBlur" | "onKeyDown"> & {
  value: number; min: number; max: number; onChange: (n: number) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const now = useRef<string | null>(null); // what stands there, also before the render
  const type = (text: string | null) => { now.current = text; setTyped(text); };
  const finish = () => {
    const text = now.current?.trim(), n = Math.round(Number(text));
    type(null);
    if (!text || !Number.isFinite(n)) return;
    const inRange = Math.min(max, Math.max(min, n));
    if (inRange !== value) onChange(inRange);
  };
  const last = useRef(finish);
  last.current = finish;
  useEffect(() => () => last.current(), []);
  return (
    <input {...rest} type="number" min={min} max={max} value={typed ?? value} onBlur={finish}
      onKeyDown={(e) => { if (e.key === "Enter") finish(); }}
      onChange={(e) => {
        type(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() && Number.isInteger(n) && n >= min && n <= max && n !== value) onChange(n);
      }} />
  );
}
