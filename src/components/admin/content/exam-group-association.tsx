"use client";

import { useId, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { AdminSelect } from "@/components/admin/content/admin-select";
import { Banner } from "@/components/admin/content/content-parts";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import dialogStyles from "@/components/ui/dialog.module.css";
import { confirmExamGroupAction, searchAssociationPapersAction } from "@/lib/content/exam-group-actions";
import {
  expectedComponentsFromConfirmed,
  profileForSubject,
  customIdentity,
  selectableComponentsForConfirmedShape,
  suggestSittingComponents,
  validateExamAssociation,
  type AssociationPaper,
  type OrganisationProfileKey,
} from "@/lib/content/exam-organisation";
import { PAPER_SOURCE_CLASSIFICATIONS, type PaperSourceClassification } from "@/lib/content/paper-source";
import type { AdminSubjectRow } from "@/lib/content/manage-rules";
import styles from "@/components/admin/content/exam-paper.module.css";

type SearchPaper = AssociationPaper & {
  subjectId: string;
  linkedGroupId: string | null;
  linkedComponentKey: string | null;
  answerCount?: number | null;
};

type SearchFilters = {
  subjectId: string;
  year: string;
  session: string;
  countryCode: string;
  query: string;
};

const COMPONENT_KEYS = ["p1_part_a", "p1_part_b", "p1_complete", "p2_complete", "objective", "theory", "practical"] as const;

export function ExamGroupAssociation({
  canEdit,
  subjects,
  yearOptions,
}: {
  canEdit: boolean;
  subjects: AdminSubjectRow[];
  yearOptions: number[];
}) {
  const t = useTranslations("admin.examPapers");
  const router = useRouter();
  const ids = {
    subject: useId(),
    year: useId(),
    session: useId(),
    country: useId(),
    profile: useId(),
  };
  const [open, setOpen] = useState(false);
  const [subjectId, setSubjectId] = useState("");
  const [year, setYear] = useState("");
  const [session, setSession] = useState("");
  const [countryCode, setCountryCode] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [papers, setPapers] = useState<SearchPaper[]>([]);
  const [selectedPapers, setSelectedPapers] = useState<SearchPaper[]>([]);
  const [countries, setCountries] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [suggestions, setSuggestions] = useState<Array<{ key: string; papers: AssociationPaper[]; uncertain: boolean }>>([]);
  const [components, setComponents] = useState<Record<string, string>>({});
  const [profile, setProfile] = useState<OrganisationProfileKey>("standard_objective_theory");
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pending, start] = useTransition();

  const selected = selectedPapers.map((paper) => paper.id);
  const chosen = selectedPapers;
  const sittingSuggestions = useMemo(() => suggestSittingComponents(chosen), [chosen]);
  const validation = validateExamAssociation({
    profileKey: profile,
    papers: chosen,
    components,
    linkedPaperIds: chosen.filter((paper) => paper.linkedGroupId).map((paper) => paper.id),
  });
  const shapeKeys = selectableComponentsForConfirmedShape(
    profile,
    Object.values(components).filter(Boolean).length
      ? Object.values(components)
      : Object.values(sittingSuggestions).map((item) => item.componentKey ?? "").filter(Boolean),
  );

  const sessionLabel = (value: string | null | undefined) => {
    if (!value) return t("sessionMissing");
    if (value === "may_june" || value === "nov_dec" || value === "custom") return t(`sessions.${value}`);
    return value;
  };
  const componentText = (key: string) =>
    (COMPONENT_KEYS as readonly string[]).includes(key) ? t(`componentLabels.${key as (typeof COMPONENT_KEYS)[number]}`) : key;
  const issueText = (code: string) => t(`associateErrors.${code}` as "associateErrors.saveFailed");

  const currentFilters = (): SearchFilters => ({ subjectId, year, session, countryCode, query });

  const load = async (nextPage = page, filters: SearchFilters = currentFilters()) => {
    setLoading(true);
    const result = await searchAssociationPapersAction({
      subjectId: filters.subjectId || undefined,
      year: filters.year ? Number(filters.year) : null,
      session: filters.session || null,
      countryCode: filters.countryCode || null,
      q: filters.query,
      page: nextPage,
    });
    setLoading(false);
    if ("error" in result) {
      setError(issueText(typeof result.error === "string" ? result.error : "saveFailed"));
      return;
    }
    setPapers(result.papers as SearchPaper[]);
    setTotal(result.total);
    setSuggestions(result.suggestions);
    setCountries(result.countries);
    setPage(result.page);
  };

  const applyFilters = (patch: Partial<SearchFilters>) => {
    const next = { ...currentFilters(), ...patch };
    setSubjectId(next.subjectId);
    setYear(next.year);
    setSession(next.session);
    setCountryCode(next.countryCode);
    setQuery(next.query);
    setSelectedPapers([]);
    setComponents({});
    setPreview(false);
    setError(null);
    void load(1, next);
  };

  if (!canEdit) return null;

  const applySuggestion = (groupPapers: AssociationPaper[]) => {
    const nextPapers = groupPapers as SearchPaper[];
    const idsForGroup = nextPapers.map((paper) => paper.id);
    setSelectedPapers(nextPapers);
    const suggested = suggestSittingComponents(nextPapers);
    setComponents(Object.fromEntries(idsForGroup.map((id) => {
      const item = suggested[id];
      const unique = Object.values(suggested).filter((candidate) => candidate.componentKey === item?.componentKey).length === 1;
      return [id, item?.confident && unique ? item.componentKey ?? "" : ""];
    })));
    setProfile(profileForSubject(nextPapers[0]?.subjectName));
    setPapers((current) => {
      const known = new Set(current.map((paper) => paper.id));
      return [...nextPapers.filter((paper) => !known.has(paper.id)), ...current];
    });
    setPreview(false);
    setError(null);
  };

  const togglePaper = (paper: SearchPaper, checked: boolean) => {
    setPreview(false);
    setSelectedPapers((current) => {
      const next = checked ? [...current.filter((row) => row.id !== paper.id), paper] : current.filter((row) => row.id !== paper.id);
      if (checked) {
        if (customIdentity(paper)) {
          setProfile("custom");
          setComponents(Object.fromEntries(next.map(p => [p.id, customIdentity(p)?.key ?? ""])));
        } else if (!next.some(customIdentity)) setProfile(profileForSubject(paper.subjectName));
      }
      return next;
    });
  };

  return (
    <>
      <Button type="button" variant="secondary" data-testid="exam-organise-open" onClick={() => { setOpen(true); setNotice(null); setError(null); void load(1); }}>
        {t("organiseExaminations")}
      </Button>
      {notice ? <Banner tone="success">{notice}</Banner> : null}
      <Dialog
        open={open}
        title={t("associateTitle")}
        description={t("associateBody")}
        onClose={() => { if (!pending) setOpen(false); }}
        className={dialogStyles.dialogWide}
        closeOnBackdrop={!pending}
      >
        <div className={styles.associateModal} data-testid="exam-group-association">
          <div className={styles.associateFilters}>
            <label>
              <span id={ids.subject}>{t("fields.subject")}</span>
              <AdminSelect
                id={`${ids.subject}-select`}
                labelId={ids.subject}
                value={subjectId}
                allValue=""
                onChange={(value) => applyFilters({ subjectId: value })}
                options={[{ value: "", label: t("allSubjects") }, ...subjects.map((subject) => ({ value: subject.id, label: subject.name }))]}
                search={{ label: t("searchSubjects"), noMatches: t("noSubjects") }}
              />
            </label>
            <label>
              <span id={ids.year}>{t("fields.year")}</span>
              <AdminSelect
                id={`${ids.year}-select`}
                labelId={ids.year}
                value={year}
                allValue=""
                onChange={(value) => applyFilters({ year: value })}
                options={[{ value: "", label: t("allYears") }, ...yearOptions.map((value) => ({ value: String(value), label: String(value) }))]}
              />
            </label>
            <label>
              <span id={ids.session}>{t("fields.session")}</span>
              <AdminSelect
                id={`${ids.session}-select`}
                labelId={ids.session}
                value={session}
                allValue=""
                onChange={(value) => applyFilters({ session: value })}
                options={[
                  { value: "", label: t("allSessions") },
                  { value: "may_june", label: t("sessions.may_june") },
                  { value: "nov_dec", label: t("sessions.nov_dec") },
                  { value: "custom", label: t("sessions.custom") },
                ]}
              />
            </label>
            <label>
              <span id={ids.country}>{t("fields.country")}</span>
              <AdminSelect
                id={`${ids.country}-select`}
                labelId={ids.country}
                value={countryCode}
                allValue=""
                onChange={(value) => applyFilters({ countryCode: value })}
                options={[{ value: "", label: t("allCountries") }, ...countries.map((value) => ({ value, label: value }))]}
              />
            </label>
            <label className={styles.associateSearch}>
              <span>{t("search")}</span>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    applyFilters({ query });
                  }
                }}
              />
            </label>
            <Button type="button" variant="secondary" onClick={() => applyFilters({ query })}>{t("associateSearchAction")}</Button>
          </div>

          {suggestions.length ? (
            <section data-testid="exam-group-suggestions">
              <h3>{t("associateSuggestions")}</h3>
              <ul className={styles.associateSuggestionList}>
                {suggestions.map((suggestion) => (
                  <li key={suggestion.key}>
                    <button type="button" className={styles.associateSuggestion} onClick={() => applySuggestion(suggestion.papers)}>
                      <strong>{suggestion.papers[0]?.subjectName} · {suggestion.papers[0]?.year} · {sessionLabel(suggestion.papers[0]?.session)}{suggestion.papers[0]?.countryCode ? ` · ${suggestion.papers[0].countryCode}` : ""}</strong>
                      <span>{t("groupAvailable", { count: suggestion.papers.length })}</span>
                      {suggestion.uncertain ? <em>{t("associateNeedsVerification")}</em> : <em>{t("associateSuggestionReady")}</em>}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <div className={styles.associateTableWrap}>
            <table className={styles.associateTable}>
              <thead>
                <tr>
                  <th>{t("associateSelect")}</th>
                  <th>{t("fields.subject")}</th>
                  <th>{t("associateComponent")}</th>
                  <th>{t("questionsInPaper")}</th>
                  <th>{t("summaryDuration")}</th>
                  <th>{t("status")}</th>
                </tr>
              </thead>
              <tbody>
                {papers.map((paper) => (
                  <tr key={paper.id} data-linked={paper.linkedGroupId ? "true" : undefined}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={paper.title ?? paper.subjectName}
                        checked={selected.includes(paper.id)}
                        disabled={Boolean(paper.linkedGroupId)}
                        onChange={(event) => togglePaper(paper, event.target.checked)}
                      />
                    </td>
                    <td>
                      <strong>{paper.subjectName}</strong>
                      <div>{[paper.year, sessionLabel(paper.session), paper.countryCode, paper.title].filter(Boolean).join(" · ")}</div>
                      {sittingSuggestions[paper.id]?.evidence ? <small>{sittingSuggestions[paper.id]?.confident ? sittingSuggestions[paper.id]?.evidence : t("associateNeedsVerification")}</small> : null}
                    </td>
                    <td>
                      {selected.includes(paper.id) ? (
                        <>
                          <span id={`associate-component-${paper.id}-label`} className={styles.srOnly}>{t("associateComponent")}</span>
                          <AdminSelect
                            id={`associate-component-${paper.id}`}
                            labelId={`associate-component-${paper.id}-label`}
                            value={components[paper.id] ?? ""}
                            allValue=""
                            onChange={(value) => { setPreview(false); setComponents((current) => ({ ...current, [paper.id]: value })); }}
                            options={[{ value: "", label: t("associateChoose") }, ...(profile === "custom" && customIdentity(paper) ? [{ value: customIdentity(paper)!.key, label: customIdentity(paper)!.label }] : []), ...shapeKeys.map((key) => ({ value: key, label: componentText(key) }))]}
                          />
                        </>
                      ) : paper.linkedComponentKey ? componentText(paper.linkedComponentKey) : "—"}
                    </td>
                    <td>
                      {paper.questionCount == null ? t("associateCountUnavailable") : t("questionCount", { count: paper.questionCount })}
                      {paper.answerCount ? ` · ${t("associateRequired", { count: paper.answerCount })}` : ""}
                    </td>
                    <td>{paper.durationMinutes ? t("timeMinutes", { count: paper.durationMinutes }) : t("previewDurationMissing")}</td>
                    <td>{t(`statuses.${(paper.status ?? "draft") as "draft"}`)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {loading ? <p>{t("associateLoading")}</p> : null}
            {!loading && !papers.length ? <p>{t("associateNoPapers")}</p> : null}
          </div>
          <div className={styles.associatePager}>
            <Button type="button" variant="secondary" disabled={page <= 1 || loading} onClick={() => void load(page - 1)}>{t("previousPage")}</Button>
            <span>{t("associatePage", { page, total })}</span>
            <Button type="button" variant="secondary" disabled={page * 20 >= total || loading} onClick={() => void load(page + 1)}>{t("nextPage")}</Button>
          </div>

          {chosen.length ? <p>{t("associateSelected", { count: chosen.length })}</p> : null}

          <label>
            <span id={ids.profile}>{t("associateProfile")}</span>
            <AdminSelect
              id={`${ids.profile}-select`}
              labelId={ids.profile}
              value={profile}
              onChange={(value) => { setProfile(value as OrganisationProfileKey); setPreview(false); }}
              options={[
                { value: "english_language", label: t("profiles.english_language") },
                { value: "core_mathematics", label: t("profiles.core_mathematics") },
                { value: "integrated_science", label: t("profiles.integrated_science") },
                { value: "standard_objective_theory", label: t("profiles.standard_objective_theory") },
                { value: "custom", label: t("profiles.custom") },
              ]}
            />
          </label>

          {preview ? (
            <div className={styles.associatePreview} data-testid="exam-group-association-preview">
              <h3>{t("associatePreviewAction")}</h3>
              <p>{t("associatePreview", { count: validation.members.length })}</p>
              <p>{t("associateIdentity", { identity: [chosen[0]?.subjectName, chosen[0]?.year, sessionLabel(chosen[0]?.session), chosen[0]?.countryCode].filter(Boolean).join(" · ") })}</p>
              <p>{t("associateProfileValue", { profile: t(`profiles.${profile}`) })}</p>
              <ol>
                {validation.members.map((member) => {
                  const paper = chosen.find((row) => row.id === member.paperId);
                  return (
                    <li key={member.paperId}>
                      {member.componentOrder}. {member.componentLabel || componentText(member.componentKey)}
                      {paper?.paperType ? ` · ${t(`types.${paper.paperType as "objective"}`)}` : ""}
                      {` · ${paper?.questionCount == null ? t("associateCountUnavailable") : t("questionCount", { count: paper.questionCount })}`}
                      {paper?.answerCount ? ` · ${t("associateRequired", { count: paper.answerCount })}` : ""}
                      {paper?.durationMinutes ? ` · ${t("timeMinutes", { count: paper.durationMinutes })}` : ` · ${t("previewDurationMissing")}`}
                      {paper?.sourceClassification && (PAPER_SOURCE_CLASSIFICATIONS as readonly string[]).includes(paper.sourceClassification) ? ` · ${t(`sources.${paper.sourceClassification as PaperSourceClassification}`)}` : ""}
                      {paper?.status ? ` · ${t(`statuses.${paper.status as "draft"}`)}` : ""}
                    </li>
                  );
                })}
              </ol>
              {validation.totalDurationMinutes != null ? <p>{t("associateTotalDuration", { count: validation.totalDurationMinutes })}</p> : null}
              {validation.missing.length ? <p>{t("associateMissingComponents", { components: validation.missing.map((key) => componentText(key)).join(", ") })}</p> : null}
              {validation.issues.filter((issue) => issue.code !== "duration_missing").map((issue) => <p key={`${issue.code}-${issue.paperId ?? ""}`} role="alert">{issueText(issue.code)}</p>)}
              {validation.issues.filter((issue) => issue.code === "duration_missing").map((issue) => <p key={`duration-${issue.paperId}`}>{issueText("duration_missing")}</p>)}
            </div>
          ) : null}

          {error ? <p role="alert">{error}</p> : null}

          <div className={styles.associateFooter}>
            <Button type="button" variant="secondary" disabled={pending} onClick={() => setOpen(false)}>{t("cancel")}</Button>
            <Button type="button" variant="secondary" disabled={chosen.length < 2 || pending} onClick={() => { setPreview(true); setError(validation.ready ? null : issueText(validation.issues.find((issue) => issue.code !== "duration_missing")?.code ?? "need_component")); }}>{t("associatePreviewAction")}</Button>
            <Button
              type="button"
              disabled={!preview || !validation.ready || pending}
              data-testid="exam-group-association-confirm"
              onClick={() => start(async () => {
                setError(null);
                const result = await confirmExamGroupAction({
                  profileKey: profile,
                  expectedComponents: expectedComponentsFromConfirmed(profile, Object.values(components)),
                  members: validation.members,
                });
                if ("error" in result) {
                  setError(issueText(result.error ?? "saveFailed"));
                  return;
                }
                setOpen(false);
                setSelectedPapers([]);
                setComponents({});
                setPreview(false);
                setNotice(t("associateSaved"));
                router.refresh();
              })}
            >
              {pending ? t("saving") : t("associateConfirm")}
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
