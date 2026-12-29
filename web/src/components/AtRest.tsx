"use client";

import { followFocus } from "@/lib/at-rest";

if (typeof window !== "undefined") followFocus(window);

/** The window nobody works in stands still and turns grey (lib/at-rest.ts). Renders nothing. */
export function AtRest() { return null; }
