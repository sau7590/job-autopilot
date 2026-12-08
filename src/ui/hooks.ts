"use client";
import { useCallback, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/browser";

export function useSession() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => {
    supabase().auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase().auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  return session;
}

/** Fired when fresh data is likely (a scan just finished), so every live page reloads at once. */
export const REFRESH_EVENT = "jobs-autopilot:refresh";
export function refreshAll() { if (typeof window !== "undefined") window.dispatchEvent(new Event(REFRESH_EVENT)); }

/** How often live pages reload on their own while the tab is open. */
export const AUTO_REFRESH_MS = 2 * 60_000;

/**
 * Tiny data hook: runs a Supabase query and exposes reload.
 * Live by default: it reloads every couple of minutes while the tab is visible, when you come back to the tab,
 * and when a scan finishes. Pass { live: false } for data that fills a form you might be editing.
 */
export function useData<T>(load: () => PromiseLike<{ data: T | null; error: unknown }>, deps: unknown[] = [], opts: { live?: boolean } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    const r = await load();
    if (r.error) setError(String((r.error as { message?: string }).message ?? r.error));
    else setError(null);
    setData(r.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { reload(); }, [reload]);
  const live = opts.live !== false;
  useEffect(() => {
    if (!live) return;
    let last = Date.now();
    const again = () => { last = Date.now(); reload(); };
    const onVisible = () => { if (document.visibilityState === "visible" && Date.now() - last > 30_000) again(); };
    const timer = setInterval(() => { if (document.visibilityState === "visible") again(); }, AUTO_REFRESH_MS);
    window.addEventListener(REFRESH_EVENT, again);
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(timer); window.removeEventListener(REFRESH_EVENT, again); document.removeEventListener("visibilitychange", onVisible); };
  }, [reload, live]);
  return { data, error, reload };
}
