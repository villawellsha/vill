/** Builds an Unsplash image URL from the part of a photo's address after "photo-". */
export const unsplash = (id: string) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=1200&q=80`;

/** Hosts next/image may optimise (keep in step with next.config.ts). */
export const OPTIMISED_HOSTS = ["images.unsplash.com"];
