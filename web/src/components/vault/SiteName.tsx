"use client";
// A website where a person decides about it: whole, never cut, with the part that says who it belongs to in stronger type. A page can put
// "accounts.example.com." in front of its own name and make the line as long as it likes; what counts stands at the end,
// and moves to the next line as one piece.
import { Fragment } from "react";
import { siteParts } from "@/lib/vault/sites";

export function SiteName({ site }: { site: string }) {
  const [before, end, after] = siteParts(site);
  return <span className="font-normal [overflow-wrap:anywhere]" data-site={site}>{before}<span className="inline-block max-w-full font-semibold" data-site-end>{end}</span>{after}</span>;
}

/** A sentence with websites in it. `say` puts the stand-ins it is given where the names belong. */
export function Sited({ sites, say }: { sites: string[]; say: (...marks: string[]) => string }) {
  const mark = (i: number) => String.fromCharCode(0xe000 + i);
  return <>{say(...sites.map((_, i) => mark(i))).split(/([\uE000-\uE00F])/).map((x, i) => {
    const site = sites.find((_, n) => mark(n) === x);
    return <Fragment key={i}>{site === undefined ? x : <SiteName site={site} />}</Fragment>;
  })}</>;
}
