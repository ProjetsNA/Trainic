// Reads a saved ride's .fit back into per-second samples, laps and the FTP it was ridden at,
// for the ride page in History.

import { Decoder, Stream } from '@garmin/fitsdk';
import type { Sample } from './recorder';

export interface ReadRide {
  samples: Sample[];
  laps: number[]; // sample index where each lap after the first starts
  ftp: number | null;
}

interface FitRecord { timestamp: Date; power?: number; heartRate?: number; cadence?: number; speed?: number; distance?: number }
interface FitLap { startTime: Date }

export function readFit(bytes: Uint8Array): ReadRide {
  const { messages } = new Decoder(Stream.fromByteArray(Array.from(bytes))).read({ convertDateTimesToDates: true });
  const recs = (messages.recordMesgs ?? []) as FitRecord[];
  const samples: Sample[] = recs.map((r) => ({
    ts: r.timestamp.getTime(),
    power: r.power ?? null,
    cadence: r.cadence ?? null,
    hr: r.heartRate ?? null,
    speed: r.speed != null ? r.speed * 3.6 : null,
    dist: r.distance ?? 0,
  }));
  // Lap starts are written one second before their first sample.
  const laps = ((messages.lapMesgs ?? []) as FitLap[]).slice(1).map((l) => {
    const at = l.startTime.getTime() + 1000;
    return samples.findIndex((s) => s.ts >= at);
  }).filter((i) => i > 0);
  const session = (messages.sessionMesgs ?? [])[0] as { thresholdPower?: number } | undefined;
  return { samples, laps, ftp: session?.thresholdPower ?? null };
}
