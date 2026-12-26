"use client";
// Who is signed in to the gateway, for components the gate itself uses, too (gateway.tsx → sign-in and password sheets → here).
import { createContext, useContext } from "react";
import type { VersionInfo } from "@/lib/about";

export interface GatewayUser { username: string; role: "admin" | "user" }
// `info`: the version fields of `/gw/info` (version, build, commit, release, api, gatewayVersion — each optional, an older
// gateway sends fewer). Shown under Settings → About (lib/about.ts); a missing field reads "unknown" there.
export interface GatewayCtx { user: GatewayUser; logout: () => void; info: VersionInfo }

export const GatewayContext = createContext<GatewayCtx | null>(null);
// null = local (no gateway) — all chrome elements stay invisible.
export const useGateway = () => useContext(GatewayContext);
