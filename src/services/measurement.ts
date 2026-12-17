type Measurement = { time: string | Date; model: string; input: number; output: number; cached: number; usd: number | null };
export function sameMeterReading(a: Measurement, b: Measurement) {
  return +new Date(a.time) === +new Date(b.time) && a.model === b.model && a.input === b.input &&
    a.output === b.output && a.cached === b.cached && a.usd === b.usd;
}
