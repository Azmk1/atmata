import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorMessage, isTauri } from "../lib/api";
import { DEFAULT_SETTINGS } from "../lib/defaults";
import type { AppSettings } from "../lib/types";

export function useAppSettings() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(settings);
  latest.current = settings;

  useEffect(() => {
    if (!isTauri()) {
      setLoaded(true);
      return;
    }
    let cancelled = false;
    api
      .settingsGet()
      .then((s) => {
        if (!cancelled) setSettings(s);
      })
      .catch((e) => {
        if (!cancelled) setError(errorMessage(e));
      })
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /// Applies a partial change, persists it, and reverts the UI if saving fails.
  const update = useCallback(
    async (next: AppSettings): Promise<string | null> => {
      const previous = latest.current;
      setSettings(next);
      if (!isTauri()) return null;
      try {
        await api.settingsSave(next);
        setError(null);
        return null;
      } catch (e) {
        setSettings(previous);
        // A rejected save is reported by the calling page, which shows the reason next to
        // the field. It is not a load failure, so `error` (used for load problems) is left alone.
        return errorMessage(e);
      }
    },
    [],
  );

  return { settings, update, loaded, error };
}
