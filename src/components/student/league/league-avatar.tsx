/** A small illustrated face drawn from a number. Nothing is uploaded, downloaded or taken from a photo. */
const BACKDROPS = ["#cfe3fb", "#d5f0df", "#fbe9b7", "#f9d6cf", "#e2d9f7", "#cdeeee", "#fbdcea", "#dfe6ee"];
const SKIN = ["#5b3a29", "#7a4b32", "#8d5a3b", "#a56f4a", "#6b4230"];
const HAIR = ["#1d1512", "#2b1c16", "#3a241a"];
const SHIRTS = ["#01357b", "#219653", "#c0392b", "#b8860b", "#6d28d9", "#0f766e", "#be3c78", "#334155"];

export function LeagueAvatar({ seed, size = 36 }: { seed: number; size?: number }) {
  // Scrambles the number, so neighbouring seeds do not share a look.
  const mix = (salt: number) => {
    const value = Math.imul((seed + salt * 977) ^ ((seed + salt * 977) >>> 7), 2654435761) >>> 0;
    return (value ^ (value >>> 15)) >>> 0;
  };
  const pick = <T,>(list: readonly T[], salt: number) => list[mix(salt) % list.length] as T;
  const hair = pick(HAIR, 3);
  const skin = pick(SKIN, 2);
  const style = mix(5) % 6;
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false" style={{ borderRadius: "999px", flexShrink: 0 }}>
      <rect width="48" height="48" fill={pick(BACKDROPS, 1)} />
      {style === 1 ? <circle cx="24" cy="20" r="14.5" fill={hair} /> : null}
      {style === 2 ? <path d="M11 20a13 13 0 0 1 26 0v15H11z" fill={hair} /> : null}
      {style === 3 ? <circle cx="24" cy="7.5" r="5" fill={hair} /> : null}
      <path d="M7 50c0-9 7-14 17-14s17 5 17 14z" fill={pick(SHIRTS, 4)} />
      <rect x="20" y="29" width="8" height="9" rx="4" fill={skin} />
      <ellipse cx="24" cy="22" rx="10" ry="11" fill={skin} />
      {style === 4
        ? <path d="M13.5 20c-1-9 5-12 10.5-12s11.5 3 10.5 12c-5-5-16-5-21 0z" fill={pick(SHIRTS, 6)} />
        : <path d={style === 5 ? "M14 17c1-6 5-8.5 10-8.500s9 2.5 10 8.500c-6-2.5-14-2.5-20 0z" : "M13.5 20c-.5-8 4.5-11.5 10.5-11.500S35 12 34.5 20c-3-5.5-6-6.5-10.5-6.500S16.5 14.5 13.5 20z"} fill={hair} />}
      <circle cx="20" cy="22.5" r="1.5" fill="#1a1210" />
      <circle cx="28" cy="22.5" r="1.5" fill="#1a1210" />
      {seed % 3 === 0 ? <g fill="none" stroke="#1f2937" strokeWidth="1.1"><circle cx="20" cy="22.5" r="3.6" /><circle cx="28" cy="22.5" r="3.6" /><path d="M23.6 22.500h.8" /></g> : null}
      <path d={seed % 2 === 0 ? "M20 27.500c2 2.5 6 2.5 8 0" : "M20.5 27.500c1.5 1.5 5.5 1.5 7 0"} fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
