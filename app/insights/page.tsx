"use client";
import { useEffect } from "react";

/** Insights moved: market numbers are in the Command Center, strategist suggestions in Discovery Rules. */
export default function Insights() {
  useEffect(() => { location.replace("/sources#suggestions"); }, []);
  return <p className="muted">Opening Discovery Rules…</p>;
}
