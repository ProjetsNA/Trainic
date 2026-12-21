// The workouts the screenshot checks ride, as .zwo files (what Nolio exports).

const zwo = (name: string, body: string) =>
  `<workout_file><name>${name}</name><sportType>bike</sportType><workout>${body}</workout></workout_file>`;

/** 38 min, 3 lines: warm-up, 3 x (5 min / 3 min), cool-down. */
export const SHORT = zwo('VO2 3x5', `
  <Warmup Duration="480" PowerLow="0.5" PowerHigh="0.75"/>
  <IntervalsT Repeat="3" OnDuration="300" OnPower="1.05" OffDuration="180" OffPower="0.55"/>
  <Cooldown Duration="360" PowerLow="0.6" PowerHigh="0.45"/>`);

/** 1h50, 12 lines: the kind of plan that once squeezed the gauge to a third of its size. */
export const LONG = zwo('Long mixed 12 blocks', `
  <Warmup Duration="600" PowerLow="0.45" PowerHigh="0.7"/>
  <SteadyState Duration="60" Power="1.0"/>
  <SteadyState Duration="120" Power="0.55"/>
  <SteadyState Duration="60" Power="1.1"/>
  <SteadyState Duration="300" Power="0.6"/>
  <IntervalsT Repeat="3" OnDuration="480" OnPower="0.9" OffDuration="240" OffPower="0.55"/>
  <SteadyState Duration="600" Power="0.65"/>
  <IntervalsT Repeat="4" OnDuration="120" OnPower="1.15" OffDuration="120" OffPower="0.5"/>
  <SteadyState Duration="900" Power="0.75" Cadence="95"/>
  <Ramp Duration="300" PowerLow="0.8" PowerHigh="1.0"/>
  <IntervalsT Repeat="6" OnDuration="30" OnPower="1.3" OffDuration="30" OffPower="0.5"/>
  <SteadyState Duration="600" Power="0.6"/>
  <Cooldown Duration="600" PowerLow="0.6" PowerHigh="0.4"/>`);

/** A Nolio session with no steps: a name and a length, ridden as a free ride. */
export const NO_STEPS = zwo('Endurance 1h', `<FreeRide Duration="3600"/>`);

/** The `#w=` link Trainic reads (base64url of the file). */
export const link = (file: string) => `#w=${Buffer.from(file).toString('base64url')}`;
