"use client";

export function YearHero() {
  return <div className="year-hero">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcSet="/hero/2026-world.webp"/>
      {/* An animated image has no native video overlay or autoplay permission gate on iPhone. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/hero/2026-world-motion.webp" width="1320" height="600" decoding="async" fetchPriority="high"
        alt="2026 filled with a moving mosaic of city skylines, mountains, plants and fireworks from around the world"/>
    </picture>
  </div>;
}
