import type { PracticeLeague } from "@/lib/student/league/league";

const NAMES = ["Comet Kofi", "Ada Atlas", "Quill Kamara", "Lamin Lyric", "Pepper Kollie", "Abena Abacus", "StarOne", "Tunde Tempo", "Maple Mensah", "Isatu Ink",
  "Fatou Focus", "Chalk Chidi", "Rocket Serwaa", "Sundial Sesay", "Bendu Breeze", "Yaw Yonder", "Ngozi Nova", "Musa Margin", "Efua Echo", "Orbit Okoro"];
const COUNTRIES = ["GH", "NG", "SL", "GM", "LR"];

/** Visual sample only. */
export const FIXTURE_LEAGUE: PracticeLeague = {
  joined: true,
  removed: false,
  hasNickname: true,
  resetsAt: "2027-01-11T00:00:00.000Z",
  serverTime: "2027-01-08T10:00:00.000Z",
  todayPoints: 45,
  dailyLimit: 200,
  rows: NAMES.map((nickname, index) => ({
    key: `fixture-${index}`,
    practice: index !== 6 && index !== 9,
    nickname,
    countryCode: COUNTRIES[index % COUNTRIES.length] ?? "GH",
    avatarSeed: 101 + index,
    points: 260 - index * 13,
    position: index + 1,
    isYou: index === 6,
    change: index === 6 ? 2 : (index % 3) - 1,
  })),
};
