import { afterEach, expect, test, vi } from "vitest";
import { defaults } from "../../packages/shared/model";
import { startWeather } from "./weather";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("polls configured coordinates, retains the last observation on failure and clears it when disabled", async () => {
  vi.useFakeTimers();
  const settings = defaults("demo00000001"),
    broadcast = vi.fn();
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          current: { temperature_2m: 74.2, weather_code: 1, time: 1700000000 },
        }),
      ),
    )
    .mockRejectedValue(Error("Offline"));
  vi.stubGlobal("fetch", fetcher);
  const latest = startWeather(() => settings, broadcast);
  try {
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetcher).not.toHaveBeenCalled();
    settings.kiosk.hud.weather = true;
    settings.kiosk.weather = { lat: 19.07, lon: 72.87, unit: "F" };
    await vi.advanceTimersByTimeAsync(1000);
    const request = new URL(fetcher.mock.calls[0][0]);
    expect(request.searchParams.get("temperature_unit")).toBe("fahrenheit");
    expect(request.searchParams.get("latitude")).toBe("19.07");
    expect(latest()).toEqual({
      t: "weather",
      temperature: 74.2,
      code: 1,
      ts: 1700000000000,
      unit: "F",
    });
    await vi.advanceTimersByTimeAsync(599000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(latest()?.temperature).toBe(74.2);
    settings.kiosk.hud.weather = false;
    await vi.advanceTimersByTimeAsync(1000);
    expect(latest()).toBeNull();
  } finally {
    latest.close();
  }
});
