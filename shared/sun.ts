// Single adapter over suncalc. suncalc ≥2.0 returns altitude and azimuth in
// degrees with azimuth clockwise from north (1.x used radians from south).
import * as SunCalc from 'suncalc';

export interface SunPosition {
  altitude: number; // radians above horizon
  azimuth: number; // radians clockwise from north
  east: number; // unit vector toward the sun
  north: number;
  up: number;
}

export function sunPosition(date: Date, lat: number, lon: number): SunPosition {
  const p = SunCalc.getPosition(date, lat, lon) as { altitude: number; azimuth: number };
  const altitude = (p.altitude * Math.PI) / 180;
  const azimuth = (p.azimuth * Math.PI) / 180;
  const ca = Math.cos(altitude);
  return { altitude, azimuth, east: Math.sin(azimuth) * ca, north: Math.cos(azimuth) * ca, up: Math.sin(altitude) };
}

export function sunTimes(date: Date, lat: number, lon: number): { sunrise: Date | null; sunset: Date | null; solarNoon: Date | null } {
  const t = SunCalc.getTimes(date, lat, lon) as unknown as Record<string, Date | undefined>;
  const ok = (d?: Date) => (d instanceof Date && !Number.isNaN(d.getTime()) ? d : null);
  return { sunrise: ok(t.sunrise), sunset: ok(t.sunset), solarNoon: ok(t.solarNoon) };
}
