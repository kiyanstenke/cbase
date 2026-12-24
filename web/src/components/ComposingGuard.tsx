"use client";

import { installComposingGuard } from "@/lib/composing";

// On loading, not in an effect: effects of components further down run earlier and would put their window listeners in front.
if (typeof window !== "undefined") installComposingGuard(window);

/** Enter while an input method composes never sends (lib/composing.ts). Renders nothing; first in the layout. */
export function ComposingGuard() { return null; }
