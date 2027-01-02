"use client";

import { ChevronLeft, ChevronRight, LineChart, Settings2, Trophy } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";

import { PracticeLeague } from "@/components/student/league/practice-league";
import { RankingNicknameDialog } from "@/components/student/rankings/ranking-nickname-dialog";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { studentRoutes } from "@/lib/constants/routes";
import type { PracticeLeague as League } from "@/lib/student/league/league";
import { loadRankingPageAction } from "@/lib/student/rankings/actions";
import { buildLeaderboardDisplayRows, movementLabel } from "@/lib/student/rankings/display";
import {
  buildStandingsGroupKey,
  computeRankingMovement,
  mergeStandingsSnapshot,
  readPreviousStandings,
  standingsStorageKey,
  writePreviousStandings,
} from "@/lib/student/rankings/movement";
import { rankingPeriods } from "@/lib/student/rankings/period";
import type { RankingBoard, RankingPage, RankingQuery } from "@/lib/student/rankings/types";
import { groupPodium } from "@/lib/student/rankings/math";
import styles from "./rankings.module.css";

function formatPoints(value: number, locale: string) {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value);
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

function movementClass(movement: ReturnType<typeof computeRankingMovement>) {
  if (movement.kind === "up") return styles.moveUp;
  if (movement.kind === "down") return styles.moveDown;
  if (movement.kind === "new") return styles.moveNew;
  return styles.moveFlat;
}

export function StudentRankingsView({
  status,
  initial,
  query,
  fixture = false,
  fixtureBoards,
  league = null,
  view = "exams",
}: {
  status: "ok" | "unavailable" | "error" | "forbidden";
  initial: RankingPage | null;
  query: RankingQuery;
  fixture?: boolean;
  fixtureBoards?: Record<string, RankingBoard>;
  /** Null when the weekly league is switched off: the page is then the examination rankings alone. */
  league?: League | null;
  view?: "league" | "exams";
}) {
  const t = useTranslations("student.rankings");
  const locale = useLocale();
  const [data, setData] = useState(initial);
  const [current, setCurrent] = useState(query);
  const [tab, setTab] = useState(league ? view : "exams");
  const [nicknameOpen, setNicknameOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [previousRanks, setPreviousRanks] = useState<Record<string, number>>({});
  const [, start] = useTransition();
  const requestId = useRef(0);
  const snapshotWritten = useRef(false);

  const board = data?.board ?? null;
  const papersForSubject = (data?.filters.papers ?? []).filter(
    (paper) => !current.subject || paper.subjectSlug === current.subject,
  );
  const selectedPaper = papersForSubject.find((paper) => paper.id === current.paper) ?? null;
  const cohorts = selectedPaper?.cohorts ?? [];

  const cohortId = board?.cohortId;
  const standingsKey = cohortId ? standingsStorageKey(buildStandingsGroupKey(cohortId, current.period)) : null;

  useEffect(() => {
    snapshotWritten.current = false;
    // Read before the next effect replaces the stored snapshot.
    const ranks = standingsKey ? readPreviousStandings(standingsKey) : {};
    queueMicrotask(() => setPreviousRanks(ranks));
  }, [standingsKey, board?.paperId, board?.page]);

  useEffect(() => {
    if (!standingsKey || !board || snapshotWritten.current) return;
    const merged = mergeStandingsSnapshot(
      readPreviousStandings(standingsKey),
      board.rows,
      board.you ? { entryId: board.you.entryId, rank: board.you.rank } : null,
    );
    writePreviousStandings(standingsKey, merged);
    snapshotWritten.current = true;
  }, [board, standingsKey]);

  const movementLabels = useMemo(
    () => ({
      new: t("movementNew"),
      unchanged: t("movementUnchanged"),
      up: (delta: number) => t("movementUp", { count: delta }),
      down: (delta: number) => t("movementDown", { count: delta }),
    }),
    [t],
  );

  const displayRows = useMemo(() => {
    if (!board) return [];
    return buildLeaderboardDisplayRows({
      realRows: board.rows,
      previousRanks,
      nicknameFallback: t("participant"),
    });
  }, [board, previousRanks, t]);

  const podiumPlaces = useMemo(() => {
    if (!board?.ready) return [];
    const rows = board.rows.filter((row) => row.rank >= 1 && row.rank <= 3);
    return groupPodium(rows).slice(0, 3);
  }, [board]);

  const youMovement = useMemo(() => {
    if (!board?.you?.rank) return null;
    return computeRankingMovement(previousRanks[board.you.entryId], board.you.rank);
  }, [board, previousRanks]);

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

  const emptyBody =
    !data.participation.participate || data.participation.withdrawn || !data.participation.nickname
      ? t("emptyReasonOptOut")
      : t("emptyBoardBody");
  const papersRanked = data.overview?.papersRanked ?? data.papers.length;
  const showEmptyHero = papersRanked === 0 && !board;

  const apply = (next: RankingQuery) => {
    const id = ++requestId.current;
    setCurrent(next);
    const params = new URLSearchParams();
    if (next.subject) params.set("subject", next.subject);
    if (next.paper) params.set("paper", next.paper);
    if (next.cohort) params.set("cohort", next.cohort);
    if (next.page > 1) params.set("page", String(next.page));
    if (next.period !== "all") params.set("period", next.period);
    if (league) params.set("view", "exams");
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
            period: next.period,
          });
        }
      } else {
        setMessage(t("refreshError"));
      }
    });
  };

  const show = (next: "league" | "exams") => {
    setTab(next);
    window.history.replaceState(null, "", `${window.location.pathname}?view=${next}`);
  };

  const paperTitle = board?.title || (board ? t("paperFallback", { year: board.year ?? "—" }) : "");

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div className={styles.titleRow}>
          <h1>{t("title")}</h1>
          <span className={styles.titleIcon} aria-hidden="true">
            <Trophy size={22} />
          </span>
        </div>
        <p className={styles.lede}>{t(tab === "league" ? "leagueDescription" : "descriptionShort")}</p>
        <div className={styles.headActions}>
          {league ? (
            <div className={styles.tabs} role="group" aria-label={t("viewLabel")}>
              {(["league", "exams"] as const).map((item) => (
                <button key={item} type="button" aria-pressed={tab === item} onClick={() => show(item)}>{t(`view.${item}`)}</button>
              ))}
            </div>
          ) : null}
          <div className={styles.actions}>
            <Button variant="secondary" className="!min-h-10" onClick={() => setNicknameOpen(true)}>
              <Settings2 size={16} aria-hidden="true" />
              {t("rankingSettings")}
            </Button>
            <Button href={fixture ? "/dev/student-progress" : studentRoutes.progress} variant="secondary" className="!min-h-10">
              <LineChart size={16} aria-hidden="true" />
              {t("backToProgress")}
            </Button>
          </div>
        </div>
      </header>

      {league && tab === "league" ? (
        <PracticeLeague
          initial={league}
          participation={data.participation}
          onParticipation={(participation) => setData({ ...data, participation: { ...data.participation, ...participation } })}
          fixture={fixture}
        />
      ) : showEmptyHero ? (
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
          <section className={styles.controls} aria-label={t("filters")}>
            <div className={styles.periodRow} role="group" aria-label={t("periodLabel")}>
              {rankingPeriods().map((period) => (
                <button
                  key={period}
                  type="button"
                  className={current.period === period ? styles.periodActive : styles.periodBtn}
                  aria-pressed={current.period === period}
                  onClick={() => apply({ ...current, period, page: 1 })}
                >
                  {t(`period.${period}`)}
                </button>
              ))}
            </div>
            <div className={styles.paperRow}>
              <label className={styles.compactLabel}>
                <span>{t("subject")}</span>
                <Select
                  value={current.subject}
                  onChange={(event) =>
                    apply({ subject: event.target.value, paper: "", cohort: "", page: 1, period: current.period })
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
              <label className={styles.compactLabel}>
                <span>{t("paper")}</span>
                <Select
                  value={selectedPaper?.id ?? board?.paperId ?? ""}
                  onChange={(event) =>
                    apply({
                      subject: current.subject,
                      paper: event.target.value,
                      cohort: "",
                      page: 1,
                      period: current.period,
                    })
                  }
                >
                  {papersForSubject.length === 0 ? <option value="">{t("choosePaper")}</option> : null}
                  {papersForSubject.map((paper) => {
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
                <label className={styles.compactLabel}>
                  <span>{t("cohort")}</span>
                  <Select
                    value={board?.cohortId ?? current.cohort}
                    onChange={(event) =>
                      apply({ ...current, cohort: event.target.value, page: 1, period: current.period })
                    }
                  >
                    {cohorts.map((cohort) => (
                      <option key={cohort.id} value={cohort.id}>
                        {t("versionOption", { version: cohort.version })}
                      </option>
                    ))}
                  </Select>
                </label>
              ) : null}
            </div>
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
              <section className={styles.positionStrip} aria-label={t("yourPositionLabel")}>
                <div className={styles.positionMain}>
                  {board.you?.ready && board.you.rank !== null ? (
                    <>
                      <span className={`${styles.rankBadge} ${medalClass(board.you.rank)}`}>#{board.you.rank}</span>
                      <p className={styles.positionCopy}>
                        {t("yourPositionRank", { rank: board.you.rank })}
                        {youMovement ? (
                          <span className={movementClass(youMovement)}>
                            {" "}
                            · {movementLabel(youMovement, movementLabels)}
                          </span>
                        ) : null}
                      </p>
                    </>
                  ) : board.you && !board.ready ? (
                    <p className={styles.positionCopy}>
                      {t("waitingWithScore", {
                        count: board.participants,
                        score: formatPoints(board.you.score, locale),
                      })}
                    </p>
                  ) : (
                    <p className={styles.positionCopy}>{t("standingNone")}</p>
                  )}
                </div>
                {board.you ? (
                  <p className={styles.positionPoints}>
                    {t("points", { value: formatPoints(board.you.score, locale) })}
                  </p>
                ) : null}
              </section>

              {board.you && board.you.visibility !== "visible" ? (
                <p className={styles.note}>{t(`visibility.${board.you.visibility}`)}</p>
              ) : null}
              {!board.ready ? (
                <p className={styles.note} role="status">
                  {t("waitingThreshold")}
                </p>
              ) : null}
              {board.you && !board.you.onThisCohort ? (
                <p className={styles.note}>{t("otherVersion", { version: board.you.version })}</p>
              ) : null}

              {board.ready && podiumPlaces.length > 0 ? (
                <section className={styles.podiumCompact} aria-label={t("podiumLabel")}>
                  {podiumPlaces.map((place) => {
                    const leader = place.entries[0];
                    if (!leader) return null;
                    return (
                      <article key={place.rank} className={styles.podiumSlot}>
                        <span className={`${styles.rankBadge} ${medalClass(place.rank)}`}>#{place.rank}</span>
                        <p className={styles.podiumName}>
                          {leader.isYou
                            ? t("youWithNickname", {
                                nickname: nicknameLabel(leader.nickname, leader.nicknameRedacted, t("participant")),
                              })
                            : nicknameLabel(leader.nickname, leader.nicknameRedacted, t("participant"))}
                        </p>
                        <p className={styles.podiumPoints}>
                          {t("points", { value: formatPoints(leader.score, locale) })}
                        </p>
                      </article>
                    );
                  })}
                </section>
              ) : null}

              <section className={styles.leaderboard} aria-labelledby="ranking-leaderboard">
                <div className={styles.boardHead}>
                  <h2 id="ranking-leaderboard">
                    {paperTitle
                      ? `${board.subjectName} — ${paperTitle}`
                      : board.subjectName}
                  </h2>
                  <p className={styles.boardCount}>
                    {t("leaderboardCount", { count: board.participants })}
                  </p>
                </div>
                {!board.ready ? (
                  <div className={styles.note} role="status">
                    <p>{t("waiting", { count: board.participants })}</p>
                  </div>
                ) : displayRows.length === 0 ? (
                  <p className={styles.note}>{t("pageEmpty")}</p>
                ) : (
                  <ol className={styles.list}>
                    {displayRows.map((entry) => (
                      <li
                        key={entry.key}
                        className={styles.row}
                        data-you={entry.isYou ? "true" : "false"}
                      >
                        <span className={`${styles.rankBadge} ${entry.rank ? medalClass(entry.rank) : styles.medalPlain}`}>
                          {entry.rank ?? "—"}
                        </span>
                        <span className={styles.nameCol}>
                          <span className={styles.name}>
                            {entry.isYou
                              ? t("youWithNickname", { nickname: entry.displayName })
                              : entry.displayName}
                          </span>
                          <span className={`${styles.movement} ${movementClass(entry.movement)}`}>
                            {movementLabel(entry.movement, movementLabels)}
                          </span>
                        </span>
                        <span className={styles.score}>{t("points", { value: formatPoints(entry.points, locale) })}</span>
                      </li>
                    ))}
                  </ol>
                )}
                {board.ready ? (
                  <div className={styles.pager}>
                    <p className={styles.meta}>
                      {t("range", { page: board.page, total: board.total })}
                    </p>
                    <div className={styles.actions}>
                      <Button
                        variant="secondary"
                        className="!min-h-9"
                        disabled={board.page <= 1 || busy}
                        onClick={() => apply({ ...current, page: board.page - 1 })}
                      >
                        <ChevronLeft size={16} aria-hidden="true" />
                        {t("previous")}
                      </Button>
                      <Button
                        variant="secondary"
                        className="!min-h-9"
                        disabled={board.page * board.pageSize >= board.total || busy}
                        onClick={() => apply({ ...current, page: board.page + 1 })}
                      >
                        {t("next")}
                        <ChevronRight size={16} aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                ) : null}
                <p className={styles.note}>{t("notNational")}</p>
              </section>
            </div>
          )}
        </>
      )}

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