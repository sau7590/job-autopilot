"use client";
import { useEffect } from "react";

/** Jobs now live in the Command Center. Old links (/jobs?tab=…, /jobs#id) keep working. */
export default function Jobs() {
  useEffect(() => { location.replace(`/${location.search}${location.hash}`); }, []);
  return <p className="muted">Opening the Command Center…</p>;
}
