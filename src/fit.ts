// Builds a FIT activity file (what Nolio, Strava, Garmin and others import).

import { Encoder, Profile, Utils } from '@garmin/fitsdk';
import type { RideData } from './recorder';
import { computeStats, type RideStats } from './stats';
import type { Settings } from './settings';
import type { Debrief } from './storage';

const fitTime = (ms: number): number => Utils.convertDateToDateTime(new Date(ms));
const round = (v: number | null) => (v === null ? undefined : Math.round(v));

export function buildFit(ride: RideData, stats: RideStats, settings: Settings, debrief?: Debrief): Uint8Array {
  const { samples } = ride;
  const events = [...ride.events];
  const first = samples[0].ts;
  const last = samples[samples.length - 1].ts;
  // A ride saved after a crash may still have its timer running.
  if (events.length === 0 || events[events.length - 1].type === 'start') events.push({ ts: last, type: 'stop' });
  if (events[0].type !== 'start') events.unshift({ ts: first, type: 'start' });

  const startTime = fitTime(events[0].ts);
  const endTime = fitTime(events[events.length - 1].ts);
  const totals = {
    startTime,
    totalElapsedTime: endTime - startTime,
    totalTimerTime: stats.seconds,
    totalDistance: samples[samples.length - 1].dist,
    avgPower: round(stats.avgPower),
    maxPower: round(stats.maxPower),
    normalizedPower: round(stats.np),
    avgHeartRate: round(stats.avgHr),
    maxHeartRate: round(stats.maxHr),
    avgCadence: round(stats.avgCadence),
    totalWork: Math.round(stats.kj * 1000),
    totalCalories: Math.round(stats.kj), // ~1 kcal per kJ of work at typical efficiency
    sport: 'cycling',
    subSport: 'indoorCycling',
  };

  const enc = new Encoder();
  const write = (mesgNum: number, mesg: Record<string, unknown>) => enc.onMesg(mesgNum, mesg);

  write(Profile.MesgNum.FILE_ID, {
    type: 'activity',
    manufacturer: 'development',
    product: 0,
    timeCreated: startTime,
    serialNumber: 1,
  });
  write(Profile.MesgNum.DEVICE_INFO, {
    deviceIndex: 'creator',
    manufacturer: 'development',
    product: 0,
    productName: 'Trainic',
    timestamp: startTime,
  });

  // Records and timer events, in time order.
  let e = 0;
  for (const s of samples) {
    while (e < events.length && events[e].ts <= s.ts) {
      write(Profile.MesgNum.EVENT, { timestamp: fitTime(events[e].ts), event: 'timer', eventType: events[e].type === 'start' ? 'start' : 'stopAll' });
      e++;
    }
    const rec: Record<string, unknown> = { timestamp: fitTime(s.ts), distance: s.dist };
    if (s.power !== null) rec.power = Math.round(s.power);
    if (s.cadence !== null) rec.cadence = Math.round(s.cadence);
    if (s.hr !== null) rec.heartRate = Math.round(s.hr);
    if (s.speed !== null) rec.speed = s.speed / 3.6;
    write(Profile.MesgNum.RECORD, rec);
  }
  for (; e < events.length; e++) {
    write(Profile.MesgNum.EVENT, { timestamp: fitTime(events[e].ts), event: 'timer', eventType: events[e].type === 'start' ? 'start' : 'stopAll' });
  }

  // Laps (free ride Lap button); without any, the whole ride is one lap.
  const starts = [0, ...(ride.laps ?? []).filter((i) => i > 0 && i < samples.length)];
  if (starts.length === 1) {
    write(Profile.MesgNum.LAP, { messageIndex: 0, timestamp: endTime, event: 'lap', eventType: 'stop', ...totals });
  } else {
    starts.forEach((from, i) => {
      const slice = samples.slice(from, starts[i + 1] ?? samples.length);
      const st = computeStats(slice, settings);
      const lapStart = fitTime(slice[0].ts - 1000);
      const lapEnd = i === starts.length - 1 ? endTime : fitTime(slice[slice.length - 1].ts);
      write(Profile.MesgNum.LAP, {
        messageIndex: i,
        timestamp: lapEnd,
        event: 'lap',
        eventType: 'stop',
        lapTrigger: i === starts.length - 1 ? 'sessionEnd' : 'manual',
        ...totals,
        startTime: i === 0 ? startTime : lapStart,
        totalElapsedTime: lapEnd - (i === 0 ? startTime : lapStart),
        totalTimerTime: st.seconds,
        totalDistance: slice[slice.length - 1].dist - (from ? samples[from - 1].dist : 0),
        avgPower: round(st.avgPower),
        maxPower: round(st.maxPower),
        normalizedPower: round(st.np),
        avgHeartRate: round(st.avgHr),
        maxHeartRate: round(st.maxHr),
        avgCadence: round(st.avgCadence),
        totalWork: Math.round(st.kj * 1000),
        totalCalories: Math.round(st.kj),
      });
    });
  }
  write(Profile.MesgNum.SESSION, {
    messageIndex: 0,
    timestamp: endTime,
    event: 'session',
    eventType: 'stop',
    firstLapIndex: 0,
    numLaps: starts.length,
    thresholdPower: settings.ftp,
    // Debrief, in the FIT fields made for it (feel 0-100, RPE x10). Apps that read them pick them up.
    ...(debrief?.feel != null ? { workoutFeel: debrief.feel } : {}),
    ...(debrief?.rpe != null ? { workoutRpe: debrief.rpe * 10 } : {}),
    trainingStressScore: stats.tss ?? undefined,
    intensityFactor: stats.intensity ?? undefined,
    ...totals,
  });
  write(Profile.MesgNum.ACTIVITY, {
    timestamp: endTime,
    numSessions: 1,
    type: 'manual',
    event: 'activity',
    eventType: 'stop',
    localTimestamp: endTime - new Date(last).getTimezoneOffset() * 60,
    totalTimerTime: stats.seconds,
  });

  return enc.close();
}
