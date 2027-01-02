import { useLocale } from "next-intl";

import { displayCountryName } from "@/i18n/display";

const STAR = "M0-5 1.18-1.62 4.76-1.55 1.9.62 2.94 4.05 0 2 -2.94 4.05 -1.9.62 -4.76-1.55 -1.18-1.620z";

/** Drawn here because Windows shows flag emoji as plain letters. */
const FLAGS: Record<string, React.ReactNode> = {
  GH: <><path fill="#ce1126" d="M0 0h30v6.670H0z" /><path fill="#fcd116" d="M0 6.670h30v6.670H0z" /><path fill="#006b3f" d="M0 13.330h30V20H0z" /><path transform="translate(15 10) scale(.66)" d={STAR} /></>,
  NG: <><path fill="#fff" d="M0 0h30v20H0z" /><path fill="#008751" d="M0 0h10v20H0zM20 0h10v20H20z" /></>,
  SL: <><path fill="#1eb53a" d="M0 0h30v6.670H0z" /><path fill="#fff" d="M0 6.670h30v6.670H0z" /><path fill="#0072c6" d="M0 13.330h30V20H0z" /></>,
  GM: <><path fill="#ce1126" d="M0 0h30v6.670H0z" /><path fill="#fff" d="M0 6.670h30v6.670H0z" /><path fill="#0c1c8c" d="M0 7.800h30v4.400H0z" /><path fill="#3a7728" d="M0 13.330h30V20H0z" /></>,
  LR: <><path fill="#fff" d="M0 0h30v20H0z" />{[0, 2, 4, 6, 8, 10].map((i) => <path key={i} fill="#bf0a30" d={`M0 ${i * 1.818}h30v1.818H0z`} />)}<path fill="#002868" d="M0 0h9.100v9.100H0z" /><path fill="#fff" transform="translate(4.55 4.7) scale(.7)" d={STAR} /></>,
};

export function LeagueFlag({ code }: { code: string }) {
  const locale = useLocale();
  const name = displayCountryName(code, locale) ?? code;
  return (
    <span role="img" aria-label={name} title={name} style={{ display: "inline-flex", flexShrink: 0, fontSize: "0.7rem" }}>
      {FLAGS[code] ? (
        <svg width="20" height="13.33" viewBox="0 0 30 20" aria-hidden="true" style={{ borderRadius: 2, boxShadow: "0 0 0 1px rgb(0 0 0 / 0.14)" }}>{FLAGS[code]}</svg>
      ) : code}
    </span>
  );
}
