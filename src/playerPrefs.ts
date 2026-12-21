/**
 * 播放偏好：以宿主 config.json 的 player 段为权威，localStorage 只做首帧回填。
 *
 * 关键：SaveAppConfig 是**整份覆盖**。必须等 LoadAppConfig 成功且合并过后再写，
 * 否则会把窗口几何、下载目录、蜂巢等字段全清掉（内置皮肤也有同样的守卫）。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./bridge";
import type { AppConfig } from "./types";

const LOCAL_KEY = "aurora.player.prefs";
const SAVE_DELAY = 400;

export interface PlayerPrefs {
  rate: number;
  dmOn: boolean;
  volume: number;
  muted: boolean;
  quality: string;
}

const DEFAULTS: PlayerPrefs = { rate: 1, dmOn: true, volume: 0.7, muted: false, quality: "" };

function within(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

export function normalizePlayerPrefs(raw: Partial<PlayerPrefs> | null | undefined): PlayerPrefs {
  return {
    rate: within(raw?.rate, DEFAULTS.rate, 0.5, 3),
    dmOn: raw?.dmOn !== false,
    volume: within(raw?.volume, DEFAULTS.volume, 0, 1),
    muted: raw?.muted === true,
    quality: typeof raw?.quality === "string" ? raw.quality : "",
  };
}

function readLocal(): PlayerPrefs {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(LOCAL_KEY) || "{}");
    return normalizePlayerPrefs(parsed as Partial<PlayerPrefs>);
  } catch {
    return { ...DEFAULTS };
  }
}

/* 单例缓存：同一会话里多开播放页不重复读配置。 */
let configCache: AppConfig | null = null;
let configPromise: Promise<AppConfig> | null = null;
function loadConfigOnce(): Promise<AppConfig> {
  if (configCache) return Promise.resolve(configCache);
  if (!configPromise) {
    configPromise = api.config().then(
      (config) => {
        configCache = config && typeof config === "object" ? config : {};
        return configCache;
      },
      () => {
        configCache = {};
        return configCache;
      },
    );
  }
  return configPromise;
}

export function usePlayerPrefs() {
  const [prefs, setPrefs] = useState<PlayerPrefs>(readLocal);
  const [ready, setReady] = useState(false);
  const configRef = useRef<AppConfig | null>(null);
  const skipFirstSave = useRef(true);
  const saveTimer = useRef(0);

  useEffect(() => {
    let alive = true;
    void loadConfigOnce().then((config) => {
      if (!alive) return;
      configRef.current = config;
      const next = normalizePlayerPrefs((config.player ?? {}) as Partial<PlayerPrefs>);
      skipFirstSave.current = true;
      setPrefs(next);
      setReady(true);
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify(prefs)); } catch { /* 隐私模式忽略 */ }
  }, [prefs]);

  useEffect(() => {
    if (!ready) return;
    if (skipFirstSave.current) { skipFirstSave.current = false; return; }
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      const base = configRef.current;
      if (!base) return;
      void api.saveConfig({ ...base, player: { ...(base.player ?? {}), ...prefs } }).catch(() => {});
    }, SAVE_DELAY);
    return () => window.clearTimeout(saveTimer.current);
  }, [prefs, ready]);

  useEffect(() => () => window.clearTimeout(saveTimer.current), []);

  const update = useCallback((patch: Partial<PlayerPrefs>) => {
    setPrefs((prev) => ({ ...prev, ...patch }));
  }, []);

  return { prefs, update, ready };
}
