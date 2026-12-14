import { clearHits, countHits, recordHit } from "@/lib/repo/ratelimit";

/** True when `ip` has already used up `max` hits in the last `windowMs`. */
export function isLimited(bucket: string, ip: string, max: number, windowMs: number): boolean {
  return countHits(bucket, ip, Date.now() - windowMs) >= max;
}
export function hit(bucket: string, ip: string): void {
  recordHit(bucket, ip, Date.now());
}
export function reset(bucket: string, ip: string): void {
  clearHits(bucket, ip);
}
