import { clearHits, countHits, recordHit } from "@/lib/repo/ratelimit";

/** True when `ip` has already used up `max` hits in the last `windowMs`. */
export async function isLimited(bucket: string, ip: string, max: number, windowMs: number): Promise<boolean> {
  return (await countHits(bucket, ip, Date.now() - windowMs)) >= max;
}
export async function hit(bucket: string, ip: string): Promise<void> {
  await recordHit(bucket, ip, Date.now());
}
export async function reset(bucket: string, ip: string): Promise<void> {
  await clearHits(bucket, ip);
}
