"use client";

import {
  BarChart3,
  FileText,
  Medal,
  Star,
  Target,
  Trophy,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";

import { RankingChallengeCard } from "@/components/student/rankings/ranking-challenge-card";
import { RankingNicknameDialog } from "@/components/student/rankings/ranking-nickname-dialog";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { studentRoutes } from "@/lib/constants/routes";
import type { MotivationSummary } from "@/lib/student/motivation/types";
import { loadRankingPageAction } from "@/lib/student/rankings/actions";
import { buildRankingChallenge } from "@/lib/student/rankings/challenge";
import type { RankingBoard, RankingPage, RankingQuery } from "@/lib/student/rankings/types";
import { rankingHref } from "@/lib/student/rankings/links";
import styles from "./rankings.module.css";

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

export function StudentRankingsView({
  status,
  initial,
  query,
  motivation = null,
  fixture = false,
  fixtureBoards,
}: {
  status: "ok" | "unavailable" | "error" | "forbidden";
  initial: RankingPage | null;
  query: RankingQuery;
  motivation?: MotivationSummary | null;
  fixture?: boolean;
  fixtureBoards?: Record<string, RankingBoard>;
}) {
  const t = useTranslations("student.rankings");
  const locale = useLocale();
  const [data, setData] = useState(initial);
  const [current, setCurrent] = useState(() => {
    if (!initial?.board) return query;
    return {
      subject: query.subject || initial.board.subjectSlug,
      paper: query.paper || initial.board.paperId,
      cohort: query.cohort || initial.board.cohortId || "",
      page: query.page,
    };
  });
  const [yearFilter, setYearFilter] = useState(() => {
    const year = initial?.board?.year;
    return year ? String(year) : "";
  });
  const [nicknameOpen, setNicknameOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [, start] = useTransition();
  const requestId = useRef(0);

  const board = data?.board ?? null;
  const overview = data?.overview ?? null;
  const challenge = useMemo(
    () =>
      data
        ? buildRankingChallenge({
            motivation,
            overview: data.overview,
            board: data.board,
            papers: data.papers,
          })
        : null,
    [data, motivation],
  );
  const papersForSubject = (data?.filters.papers ?? []).filter(
    (paper) => !current.subject || paper.subjectSlug === current.subject,
  );
  const yearValues = new Set<number>();
  for (const paper of papersForSubject) {
    if (paper.year !== null) yearValues.add(paper.year);
  }
  const years = [...yearValues].sort((a, b) => b - a);
  const papers = papersForSubject.filter((paper) => !yearFilter || String(paper.year) === yearFilter);

  if (status !== "ok" || !data) {
    const key = status === "unavailable" ? "unavailable" : status === "forbidden" ? "forbidden" : "error";
    return (
      <div className={styles.page}>
        <header className={styles.head}>
          <div className={styles.titleRow}>
            <h1>{t("title")}</h1>
            <span className={styles.titleIcon} aria-hidden="true">
              <Trophy size={22} />
            </span>
          </div>
        </header>
        <section className={styles.state} role={status === "error" ? "alert" : "status"}>
          <h2>{t(`${key}Title`)}</h2>
          <p>{t(`${key}Body`)}</p>
        </section>
      </div>
    );
  }
  const selectedPaper = papers.find((paper) => paper.id === current.paper) ?? null;
  const cohorts = selectedPaper?.cohorts ?? [];
  const paperTitle =
    board?.title || (board ? t("paperFallback", { year: board.year ?? "—" }) : "");

  const apply = (next: RankingQuery, nextYear = yearFilter) => {
    const id = ++requestId.current;
    setCurrent(next);
    setYearFilter(nextYear);
    const params = new URLSearchParams();
    if (next.subject) params.set("subject", next.subject);
    if (next.paper) params.set("paper", next.paper);
    if (next.cohort) params.set("cohort", next.cohort);
    if (next.page > 1) params.set("page", String(next.page));
    const search = params.toString();
    const path = fixture ? window.location.pathname : studentRoutes.rankings;
    window.history.pushState(null, "", search ? `${path}?${search}` : path);
    if (fixture) {
      const fixtureBoard = next.paper
        ? fixtureBoards?.[next.cohort ? `${next.paper}:${next.cohort}` : next.paper] ??
          fixtureBoards?.[next.paper] ??
          null
        : null;
      setData({ ...data, board: fixtureBoard });
      return;
    }
    setBusy(true);
    void loadRankingPageAction(next).then((result) => {
      if (id !== requestId.current) return;
      setBusy(false);
      if (result.status === "ok") {
        setData(result.data);
        if (result.data.board) {
          setCurrent({
            subject: next.subject || result.data.board.subjectSlug,
            paper: next.paper || result.data.board.paperId,
            cohort: next.cohort || result.data.board.cohortId || "",
            page: next.page,
          });
          if (result.data.board.year !== null && !nextYear) {
            setYearFilter(String(result.data.board.year));
          }
        }
      } else {
        setMessage(t("refreshError"));
      }
    });
  };

  const scoreDelta =
    board?.you && board.average !== null ? Number((board.you.score - board.average).toFixed(2)) : null;
  const papersRanked = overview?.papersRanked ?? data.papers.length;
  const showEmptyHero = papersRanked === 0 && !board;
  const emptyBody = !data.participation.participate || data.participation.withdrawn || !data.participation.nickname
    ? t("emptyReasonOptOut")
    : t("emptyBoardBody");
  const leaderboardRows = board?.rows ?? [];
  const youIndex = leaderboardRows.findIndex((entry) => entry.isYou);
  const headLimit = 5;
  const splitForGap =
    board?.ready &&
    youIndex >= headLimit &&
    leaderboardRows[youIndex]!.rank > (leaderboardRows[headLimit - 1]?.rank ?? 0) + 1;
  const headRows = splitForGap ? leaderboardRows.slice(0, headLimit) : leaderboardRows;
  const tailRows = splitForGap ? leaderboardRows.slice(youIndex) : [];

  const renderRow = (entry: (typeof leaderboardRows)[number]) => (
    <li key={entry.entryId} className={styles.row} data-you={entry.isYou ? "true" : "false"}>
      <span className={`${styles.rankBadge} ${medalClass(entry.rank)}`}>{entry.rank}</span>
      <span className={styles.name}>
        {entry.isYou
          ? t("youWithNickname", {
              nickname: nicknameLabel(entry.nickname, entry.nicknameRedacted, t("participant")),
            })
          : nicknameLabel(entry.nickname, entry.nicknameRedacted, t("participant"))}
      </span>
      <span className={styles.score}>{t("percent", { value: formatScore(entry.score, locale) })}</span>
    </li>
  );

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div className={styles.titleRow}>
          <h1>{t("title")}</h1>
          <span className={styles.titleIcon} aria-hidden="true">
            <Trophy size={22} />
          </span>
        </div>
        <p className={styles.lede}>{t("descriptionShort")}</p>
      </header>

      <section className={styles.summaryStrip} aria-label={t("overviewLabel")}>
        <article className={styles.summaryCard}>
          <span className={`${styles.summaryIcon} ${styles.tintGold}`} aria-hidden="true">
            <Trophy size={18} />
          </span>
          <div>
            <p className={styles.summaryLabel}>{t("bestRank")}</p>
            <p className={styles.summaryValue}>
              {overview?.best ? `#${overview.best.rank}` : t("none")}
            </p>
            {overview?.best ? (
              <p className={styles.summaryHint}>
                {t("bestRankHint", {
                  paper: overview.best.title || overview.best.subjectName,
                  count: overview.best.participants,
                })}
              </p>
            ) : null}
          </div>
        </article>
        <article className={styles.summaryCard}>
          <span className={`${styles.summaryIcon} ${styles.tintBlue}`} aria-hidden="true">
            <FileText size={18} />
          </span>
          <div>
            <p className={styles.summaryLabel}>{t("papersRanked")}</p>
            <p className={styles.summaryValue}>{overview?.papersRanked ?? data.papers.length}</p>
          </div>
        </article>
        <article className={styles.summaryCard}>
          <span className={`${styles.summaryIcon} ${styles.tintGreen}`} aria-hidden="true">
            <BarChart3 size={18} />
          </span>
          <div>
            <p className={styles.summaryLabel}>{t("bestTopPercent")}</p>
            <p className={styles.summaryValue}>
              {overview?.best?.topPercent != null
                ? t("topPercentValue", { value: overview.best.topPercent })
                : t("none")}
            </p>
          </div>
        </article>
        <article className={styles.summaryCard}>
          <span className={`${styles.summaryIcon} ${styles.tintBlue}`} aria-hidden="true">
            <Users size={18} />
          </span>
          <div className={styles.nicknameCard}>
            <div>
              <p className={styles.summaryLabel}>{t("nickname")}</p>
              <p className={styles.summaryValue}>
                {data.participation.nickname || overview?.nickname || t("nicknameUnset")}
              </p>
            </div>
            <Button
              variant="brandOutline"
              className={`!min-h-9 ${styles.settingsBtn}`}
              onClick={() => setNicknameOpen(true)}
            >
              {t("rankingSettings")}
            </Button>
          </div>
        </article>
      </section>

      {challenge ? <RankingChallengeCard challenge={challenge} /> : null}

      {showEmptyHero ? (
        <section className={styles.emptyHero} aria-labelledby="rankings-empty">
          <span className={styles.emptyArt} aria-hidden="true">
            <Trophy size={28} strokeWidth={1.75} />
          </span>
          <h2 id="rankings-empty">{t("emptyBoardTitle")}</h2>
          <p>{emptyBody}</p>
          <Button href={studentRoutes.exams} className="!min-h-10">
            {t("openExams")}
          </Button>
        </section>
      ) : (
        <>
      <section className={styles.filterBar} aria-label={t("filters")}>
        <label>
          <span>{t("subject")}</span>
          <Select
            value={current.subject}
            onChange={(event) =>
              apply({ subject: event.target.value, paper: "", cohort: "", page: 1 }, "")
            }
          >
            <option value="">{t("allSubjects")}</option>
            {data.filters.subjects.map((subject) => (
              <option key={subject.slug} value={subject.slug}>
                {subject.name}
              </option>
            ))}
          </Select>
        </label>
        <label>
          <span>{t("year")}</span>
          <Select
            value={yearFilter}
            onChange={(event) => {
              const nextYear = event.target.value;
              const first = papersForSubject.find(
                (paper) => !nextYear || String(paper.year) === nextYear,
              );
              apply(
                {
                  subject: current.subject,
                  paper: first?.id ?? "",
                  cohort: "",
                  page: 1,
                },
                nextYear,
              );
            }}
          >
            <option value="">{t("allYears")}</option>
            {years.map((year) => (
              <option key={year} value={String(year)}>
                {year}
              </option>
            ))}
          </Select>
        </label>
        <label>
          <span>{t("paper")}</span>
          <Select
            value={selectedPaper?.id ?? board?.paperId ?? ""}
            onChange={(event) =>
              apply({
                subject: current.subject,
                paper: event.target.value,
                cohort: "",
                page: 1,
              })
            }
          >
            {papers.length === 0 ? <option value="">{t("choosePaper")}</option> : null}
            {papers.map((paper) => {
              const title = paper.title || t("paperFallback", { year: paper.year ?? "—" });
              const typeLabel =
                paper.paperType === "theory"
                  ? t("paperTypeTheory")
                  : paper.paperType === "objective"
                    ? t("paperTypeObjective")
                    : null;
              return (
                <option key={paper.id} value={paper.id}>
                  {typeLabel ? t("paperOption", { title, type: typeLabel }) : title}
                </option>
              );
            })}
          </Select>
        </label>
        {cohorts.length > 1 ? (
          <label>
            <span>{t("cohort")}</span>
            <Select
              value={board?.cohortId ?? current.cohort}
              onChange={(event) => apply({ ...current, cohort: event.target.value, page: 1 })}
            >
              {cohorts.map((cohort) => (
                <option key={cohort.id} value={cohort.id}>
                  {t("versionOption", { version: cohort.version })}
                </option>
              ))}
            </Select>
          </label>
        ) : null}
      </section>

      {!board ? (
        <section className={styles.emptyHero} aria-labelledby="rankings-board-empty">
          <span className={styles.emptyArt} aria-hidden="true">
            <Trophy size={28} strokeWidth={1.75} />
          </span>
          <h2 id="rankings-board-empty">{t("emptyBoardTitle")}</h2>
          <p>{t("emptyBoardBody")}</p>
          <Button href={studentRoutes.exams} className="!min-h-10">
            {t("openExams")}
          </Button>
        </section>
      ) : (
        <div className={busy ? styles.busy : undefined} aria-busy={busy}>
          <section className={styles.selectedPaper}>
            <div className={styles.selectedHead}>
              <span className={`${styles.selectedIcon} ${styles.tintBlue}`} aria-hidden="true">
                <Medal size={20} />
              </span>
              <div>
                <h2>
                  {board.subjectName}
                  {paperTitle ? ` — ${paperTitle}` : ""}
                </h2>
                <p className={styles.meta}>
                  {t("amongStudents", { count: board.participants })}
                  {board.versionCount > 1
                    ? ` · ${t("versionOption", { version: board.version ?? "—" })}`
                    : ""}
                </p>
              </div>
            </div>
            <div className={styles.metricTiles}>
              <article className={styles.metricTile}>
                <span className={`${styles.metricIcon} ${styles.tintGreen}`} aria-hidden="true">
                  <Target size={16} />
                </span>
                <div>
                  <p className={styles.metricLabel}>{t("yourScore")}</p>
                  <p className={styles.metricValue}>
                    {board.you
                      ? t("percent", { value: formatScore(board.you.score, locale) })
                      : t("none")}
                  </p>
                </div>
              </article>
              <article className={styles.metricTile}>
                <span className={`${styles.metricIcon} ${styles.tintBlue}`} aria-hidden="true">
                  <BarChart3 size={16} />
                </span>
                <div>
                  <p className={styles.metricLabel}>{t("yourRank")}</p>
                  <p className={styles.metricValue}>
                    {board.you?.ready && board.you.rank !== null
                      ? t("rankOf", { rank: board.you.rank, count: board.participants })
                      : board.you && !board.ready
                        ? t("rankWaiting")
                        : t("none")}
                  </p>
                </div>
              </article>
              <article className={styles.metricTile}>
                <span className={`${styles.metricIcon} ${styles.tintPurple}`} aria-hidden="true">
                  <Users size={16} />
                </span>
                <div>
                  <p className={styles.metricLabel}>{t("percentile")}</p>
                  <p className={styles.metricValue}>
                    {board.you?.ready && board.you.topPercent !== null
                      ? t("topPercentValue", { value: board.you.topPercent })
                      : t("none")}
                  </p>
                </div>
              </article>
              <article className={styles.metricTile}>
                <span className={`${styles.metricIcon} ${styles.tintGold}`} aria-hidden="true">
                  <Star size={16} />
                </span>
                <div>
                  <p className={styles.metricLabel}>{t("averageScore")}</p>
                  <p className={styles.metricValue}>
                    {board.average === null
                      ? t("none")
                      : t("percent", { value: formatScore(board.average, locale) })}
                  </p>
                </div>
              </article>
            </div>
            {board.you && board.you.visibility !== "visible" ? (
              <p className={styles.note}>{t(`visibility.${board.you.visibility}`)}</p>
            ) : null}
            {!board.ready ? (
              <>
                <p className={styles.note}>
                  {board.you
                    ? t("waitingWithScore", {
                        count: board.participants,
                        score: formatScore(board.you.score, locale),
                      })
                    : t("waiting", { count: board.participants })}
                </p>
                <p className={styles.note}>{t("waitingThreshold")}</p>
              </>
            ) : null}
            {board.you && !board.you.onThisCohort ? (
              <p className={styles.note}>{t("otherVersion", { version: board.you.version })}</p>
            ) : null}
          </section>

          <div className={styles.boardGrid}>
            <section className={styles.leaderboard} aria-labelledby="ranking-leaderboard">
              <div className={styles.boardHead}>
                <h2 id="ranking-leaderboard">{t("leaderboardTitle")}</h2>
                <p className={styles.boardCount}>
                  {t("leaderboardCount", { count: board.participants })}
                </p>
              </div>
              {!board.ready ? (
                <div className={styles.note} role="status">
                  <p>
                    <strong>{t("waitingTitle")}</strong>
                  </p>
                  <p>
                    {board.you
                      ? t("waitingWithScore", {
                          count: board.participants,
                          score: formatScore(board.you.score, locale),
                        })
                      : t("waiting", { count: board.participants })}
                  </p>
                  <p>{t("waitingThreshold")}</p>
                </div>
              ) : board.rows.length === 0 ? (
                <p className={styles.note}>{t("pageEmpty")}</p>
              ) : (
                <ol className={styles.list}>
                  {headRows.map(renderRow)}
                  {splitForGap ? (
                    <li className={styles.gapRow} aria-hidden="true">
                      <span className={styles.gapEllipsis}>{t("gapEllipsis")}</span>
                    </li>
                  ) : null}
                  {tailRows.map(renderRow)}
                </ol>
              )}
              {board.ready ? (
                <div className={styles.pager}>
                  <p className={styles.meta}>
                    {t("range", { page: board.page, total: board.total })}
                  </p>
                  <div className={styles.actions}>
                    <Button
                      variant="brandOutline"
                      className="!min-h-9"
                      disabled={board.page <= 1 || busy}
                      onClick={() => apply({ ...current, page: board.page - 1 })}
                    >
                      {t("previous")}
                    </Button>
                    <Button
                      variant="brandOutline"
                      className="!min-h-9"
                      disabled={board.page * board.pageSize >= board.total || busy}
                      onClick={() => apply({ ...current, page: board.page + 1 })}
                    >
                      {t("next")}
                    </Button>
                  </div>
                </div>
              ) : null}
            </section>

            <aside className={styles.insights} aria-labelledby="ranking-insights">
              <h2 id="ranking-insights">{t("insightsTitle")}</h2>
              {scoreDelta !== null && board.you?.visibility === "visible" ? (
                <p className={`${styles.insight} ${styles.insightGreen}`}>
                  {scoreDelta === 0
                    ? t("insightEqualAverage")
                    : scoreDelta > 0
                      ? t("insightAboveAverage", { value: formatScore(scoreDelta, locale) })
                      : t("insightBelowAverage", {
                          value: formatScore(Math.abs(scoreDelta), locale),
                        })}
                </p>
              ) : board.you ? (
                <p className={`${styles.insight} ${styles.insightBlue}`}>{t("insightNoStanding")}</p>
              ) : null}
              <p className={`${styles.insight} ${styles.insightBlue}`}>{t("insightFirstAttempt")}</p>
              <p className={`${styles.insight} ${styles.insightPurple}`}>
                {t("insightPractice")}{" "}
                <Link href={studentRoutes.revisionPlan} className={styles.insightLink}>
                  {t("keepPracticing")}
                </Link>
              </p>
              <p className={styles.note}>{t("notNational")}</p>
            </aside>
          </div>
        </div>
      )}
        </>
      )}

      {!showEmptyHero && data.papers.length > 0 ? (
      <section className={styles.rankedPapers} aria-labelledby="ranked-papers">
        <h2 id="ranked-papers">{t("rankedPapersTitle")}</h2>
          <div className={styles.papersTableWrap}>
            <table className={styles.papersTable}>
              <thead>
                <tr>
                  <th scope="col">{t("subject")}</th>
                  <th scope="col">{t("year")}</th>
                  <th scope="col">{t("paper")}</th>
                  <th scope="col">{t("yourScore")}</th>
                  <th scope="col">{t("yourRank")}</th>
                  <th scope="col">{t("participants")}</th>
                </tr>
              </thead>
              <tbody>
                {data.papers.map((paper) => {
                  const href = rankingHref({
                    subject: paper.subjectSlug,
                    paper: paper.paperId,
                    cohort: paper.cohortId,
                  });
                  const filterPaper = data.filters.papers.find((item) => item.id === paper.paperId);
                  const paperTitle = paper.title || t("paperFallback", { year: paper.year ?? "—" });
                  const typeLabel =
                    filterPaper?.paperType === "theory"
                      ? t("paperTypeTheory")
                      : filterPaper?.paperType === "objective"
                        ? t("paperTypeObjective")
                        : null;
                  return (
                    <tr key={paper.entryId}>
                      <td>{paper.subjectName}</td>
                      <td>{paper.year ?? t("none")}</td>
                      <td>
                        <Link href={href} className={styles.paperLink}>
                          {typeLabel ? t("paperOption", { title: paperTitle, type: typeLabel }) : paperTitle}
                        </Link>
                      </td>
                      <td className={styles.scoreCell}>
                        {t("percent", { value: formatScore(paper.score, locale) })}
                      </td>
                      <td>
                        {paper.ready && paper.rank !== null ? (
                          <Link href={href} className={styles.rankLink}>
                            #{paper.rank}
                          </Link>
                        ) : (
                          t("rankWaiting")
                        )}
                      </td>
                      <td>{paper.participants}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
      </section>
      ) : null}

      {message ? (
        <p className={styles.note} role="status">
          {message}
        </p>
      ) : null}

      <RankingNicknameDialog
        open={nicknameOpen}
        onClose={() => setNicknameOpen(false)}
        participation={data.participation}
        fixture={fixture}
        onSaved={(participation) => {
          setData({
            ...data,
            participation: { ...data.participation, ...participation },
            overview: data.overview
              ? {
                  ...data.overview,
                  nickname: participation.nickname,
                  participate: participation.participate,
                  withdrawn: participation.withdrawn,
                }
              : data.overview,
          });
          start(() => undefined);
        }}
      />
    </div>
  );
}
