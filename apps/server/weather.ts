import { z } from "zod";
import type { Settings } from "../../packages/shared/model";

export type Weather = {
  t: "weather";
  temperature: number;
  code: number;
  ts: number;
  unit: "C" | "F";
};

const payload = z.object({
  current: z.object({
    time: z.number().int().positive(),
    temperature_2m: z.number().finite(),
    weather_code: z.number().int().min(0).max(99),
  }),
});

function source(settings: Settings): string | null {
  const { hud, weather } = settings.kiosk;
  if (!hud.weather || weather.lat === null || weather.lon === null) return null;
  const params = new URLSearchParams({
    latitude: String(weather.lat),
    longitude: String(weather.lon),
    current: "temperature_2m,weather_code",
    timeformat: "unixtime",
    temperature_unit: weather.unit === "F" ? "fahrenheit" : "celsius",
  });
  return "https://api.open-meteo.com/v1/forecast?" + params;
}

/** The getter returns a complete frame suitable for replay when a display connects. */
export function startWeather(
  getSettings: () => Settings,
  broadcast: (message: unknown) => void,
) {
  let latest: Weather | null = null;
  let previous: string | null = null;
  let nextPoll = 0;
  let controller: AbortController | undefined;
  async function refresh() {
    const settings = getSettings();
    const url = source(settings);
    if (url !== previous) {
      controller?.abort();
      controller = undefined;
      previous = url;
      nextPoll = 0;
      latest = null;
      broadcast({ t: "weather", temperature: null });
    }
    if (!url || controller || Date.now() < nextPoll) return;
    nextPoll = Date.now() + 600000;
    const request = new AbortController();
    controller = request;
    const timeout = setTimeout(() => request.abort(), 5000);
    try {
      const response = await fetch(url, { signal: request.signal });
      if (!response.ok) return;
      const { current } = payload.parse(await response.json());
      if (request.signal.aborted || source(getSettings()) !== url) return;
      latest = {
        t: "weather",
        temperature: current.temperature_2m,
        code: current.weather_code,
        ts: current.time * 1000,
        unit: settings.kiosk.weather.unit,
      };
      broadcast(latest);
    } catch {
      // Preserve the last observation through an intermittent weather-service failure.
    } finally {
      clearTimeout(timeout);
      if (request === controller) controller = undefined;
    }
  }
  const timer = setInterval(() => void refresh(), 1000);
  timer.unref();
  void refresh();
  return Object.assign(
    () => (source(getSettings()) === previous ? latest : null),
    {
      close: () => {
        clearInterval(timer);
        controller?.abort();
      },
    },
  );
}
