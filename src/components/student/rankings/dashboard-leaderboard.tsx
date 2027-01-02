import { Button } from "@/components/ui/button";
import { Trophy } from "@/components/ui/server-icons";
import { getLocale, getTranslations } from "next-intl/server";

import { rankingHref } from "@/lib/student/rankings/links";
import type { RankingBoard, RankingSummary } from "@/lib/student/rankings/types";
import { studentRoutes } from "@/lib/constants/routes";
import styles from "./rankings.module.css";
import dash from "@/components/student/student-portal.module.css";

function formatScore(value: number, locale: string) {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
}

function nicknameLabel(nickname: string | null, redacted: boolean, fallback: string) {
  if (redacted || !nickname) return fallback;
  return nickname;
}

function medalClass(rank: number) {
  if (rank === 1) return styles.medalGold;
  if (rank === 2) return styles.medalSilver;
  if (rank === 3) return styles.medalBronze;
  return styles.medalPlain;
}

export async function DashboardLeaderboard({
  summary,
  board,
  openHref,
}: {
  summary: RankingSummary | null;
  board: RankingBoard | null;
  openHref?: string;
}) {
  const t = await getTranslations("student.rankings");
  const locale = await getLocale();
  const recent = summary?.recent ?? null;
  const href =
    openHref ??
    (board
      ? rankingHref({
          subject: board.subjectSlug,
          paper: board.paperId,
          cohort: board.cohortId ?? undefined,
        })
      : recent
        ? rankingHref({
            subject: recent.subjectSlug,
            paper: recent.paperId,
            cohort: recent.cohortId,
          })
        : rankingHref());

  const title = board
    ? `${board.subjectName}${board.title ? ` – ${board.title}` : ""}`
    : recent
      ? `${recent.subjectName}${recent.title ? ` – ${recent.title}` : ""}`
      : t("summaryEmptyTitle");

  const allRows = board?.ready ? board.rows : [];
  const previewRows = allRows.slice(0, 3);
  const you =
    board?.you && board.you.visibility === "visible" && board.you.ready
      ? board.you
      : null;
  const youInPreview = previewRows.some((row) => row.isYou);
  const showYouGap =
    Boolean(you && !youInPreview && you.rank !== null) &&
    (previewRows[previewRows.length - 1]?.rank ?? 0) + 1 < (you?.rank ?? 0);

  return (
    <section className={dash.dashLeaderboard} aria-labelledby="dashboard-leaderboard">
      <div className={dash.dashLeaderboardHead}>
        <div className={dash.dashLeaderboardTitle}>
          <span className={dash.dashTrophy} aria-hidden="true">
            <Trophy size={16} />
          </span>
          <h2 id="dashboard-leaderboard">{t("leaderboardTitle")}</h2>
        </div>
      </div>
      <p className={dash.dashLeaderboardPaper}>{title}</p>

      {!board && !recent ? (
        <div className={dash.dashLeaderboardEmpty}>
          <p>{t("summaryEmpty")}</p>
          <Button href={studentRoutes.exams} className="!min-h-10 justify-self-start">{t("openExams")}</Button>
        </div>
      ) : null}

      {board && !board.ready ? (
        <p className={dash.dashLeaderboardNote}>
          {board.you
            ? t("waitingWithScore", {
                count: board.participants,
                score: formatScore(board.you.score, locale),
              })
            : recent
              ? t("waitingWithScore", {
                  count: board.participants,
                  score: formatScore(recent.score, locale),
                })
              : t("waiting", { count: board.participants })}
        </p>
      ) : null}

      {!board && recent && recent.visibility === "visible" && !recent.ready ? (
        <p className={dash.dashLeaderboardNote}>
          {t("waitingWithScore", {
            count: recent.participants,
            score: formatScore(recent.score, locale),
          })}
        </p>
      ) : null}

      {recent && recent.visibility !== "visible" ? (
        <p className={dash.dashLeaderboardNote}>{t(`visibility.${recent.visibility}`)}</p>
      ) : null}

      {previewRows.length > 0 ? (
        <ol className={styles.list}>
          {previewRows.map((entry) => (
            <li
              key={entry.entryId}
              className={styles.row}
              data-you={entry.isYou ? "true" : "false"}
            >
              <span className={`${styles.rankBadge} ${medalClass(entry.rank)}`}>{entry.rank}</span>
              <span className={styles.name}>
                {entry.isYou
                  ? t("youWithNickname", {
                      nickname: nicknameLabel(entry.nickname, entry.nicknameRedacted, t("participant")),
                    })
                  : nicknameLabel(entry.nickname, entry.nicknameRedacted, t("participant"))}
              </span>
              <span className={styles.score}>
                {t("percent", { value: formatScore(entry.score, locale) })}
              </span>
            </li>
          ))}
          {showYouGap ? (
            <li className={styles.gapRow} aria-hidden="true">
              <span className={styles.gapEllipsis}>{t("gapEllipsis")}</span>
            </li>
          ) : null}
          {you && !youInPreview && you.rank !== null ? (
            <li className={styles.row} data-you="true">
              <span className={`${styles.rankBadge} ${medalClass(you.rank)}`}>{you.rank}</span>
              <span className={styles.name}>
                {t("youWithNickname", {
                  nickname: nicknameLabel(you.nickname, you.nicknameRedacted, t("participant")),
                })}
              </span>
              <span className={styles.score}>
                {t("percent", { value: formatScore(you.score, locale) })}
              </span>
            </li>
          ) : null}
        </ol>
      ) : null}

      {!board?.ready && recent?.ready && recent.rank !== null ? (
        <p className={dash.dashLeaderboardNote}>
          {t("compactStanding", {
            rank: recent.rank,
            score: formatScore(recent.score, locale),
          })}
        </p>
      ) : null}
      <Button href={href} variant="secondary" className="!min-h-10 justify-self-start">{t("viewFullRankings")}</Button>
    </section>
  );
}
