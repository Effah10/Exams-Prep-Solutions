"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import {
  addExamGroupMemberAction,
  confirmExamGroupAction,
  loadImportGroupChecklistAction,
} from "@/lib/content/exam-group-actions";
import { componentLabelForProfile, expectedComponentsFromConfirmed, selectableComponentsForProfile, type OrganisationProfileKey } from "@/lib/content/exam-organisation";
import styles from "@/components/admin/import/import.module.css";

export function ImportGroupChecklist({ paperId }: { paperId: string | null }) {
  const t = useTranslations("admin.import");
  const router = useRouter();
  const [data, setData] = useState<Awaited<ReturnType<typeof loadImportGroupChecklistAction>> | null>(null);
  const [componentKey, setComponentKey] = useState("");
  const [peers, setPeers] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    if (!paperId) return;
    void loadImportGroupChecklistAction(paperId).then((result) => {
      setData(result);
      if (!("error" in result) && result.suggestionKey) setComponentKey(result.suggestionKey);
    });
  }, [paperId]);
  if (!paperId || !data || "error" in data) return null;
  const profile = data.profile as OrganisationProfileKey;
  const alreadyLinked = data.linkedPaperIds.includes(paperId);
  const missing = data.expectedKeys.filter((key) => !data.linkedPaperIds.length || !data.expected.find((item) => item.key === key)?.linked);

  return (
    <section className={styles.setupPanel} data-testid="import-group-checklist">
      <h2>{t("groupChecklistTitle")}</h2>
      <p>{t("groupChecklistBody")}</p>
      {data.suggestion ? <p>{t("groupChecklistSuggested", { component: data.suggestion })}</p> : null}
      {data.compatibleCount ? <p>{t("groupChecklistCompatible", { count: data.compatibleCount })}</p> : <p>{t("groupChecklistNone")}</p>}
      <ul>
        {data.expected.map((item) => (
          <li key={item.key}>
            {componentLabelForProfile(profile, item.key)}: {t(`groupChecklistState.${item.state}`)}
          </li>
        ))}
      </ul>
      {!alreadyLinked && !data.persisted?.startsWith("custom:") && data.expectedKeys.length ? (
        <div>
          <label>
            {t("groupChecklistConfirmComponent")}
            <select disabled={Boolean(data.persisted)} value={componentKey} onChange={(event) => setComponentKey(event.target.value)} data-testid="import-component-confirm">
              <option value="">{t("groupChecklistChoose")}</option>
              {selectableComponentsForProfile(profile).map((key) => (
                <option key={key} value={key}>{componentLabelForProfile(profile, key)}</option>
              ))}
            </select>
          </label>
          {!data.confirmedGroupId ? data.candidates.filter((candidate) => candidate.id !== paperId).map((candidate) => (
            <label key={candidate.id}>
              {candidate.title || candidate.paperType || candidate.id}
              <select
                value={peers[candidate.id] ?? ""}
                onChange={(event) => setPeers((current) => ({ ...current, [candidate.id]: event.target.value }))}
              >
                <option value="">{t("groupChecklistChoose")}</option>
                {selectableComponentsForProfile(profile).map((key) => (
                  <option key={key} value={key}>{componentLabelForProfile(profile, key)}</option>
                ))}
              </select>
            </label>
          )) : null}
          <button
            type="button"
            disabled={pending || !componentKey}
            data-testid="import-component-associate"
            onClick={() => start(async () => {
              if (data.confirmedGroupId) {
                const order = Math.max(1, data.expectedKeys.indexOf(componentKey) + 1);
                const result = await addExamGroupMemberAction({
                  groupId: data.confirmedGroupId,
                  paperId,
                  componentKey,
                  componentLabel: componentLabelForProfile(profile, componentKey),
                  componentOrder: order,
                });
                setNotice("error" in result ? t("groupChecklistFailed") : t("groupChecklistSaved"));
              } else {
                const members = [
                  { paperId, componentKey, componentLabel: componentLabelForProfile(profile, componentKey), componentOrder: Math.max(1, data.expectedKeys.indexOf(componentKey) + 1) },
                  ...Object.entries(peers)
                    .filter(([, key]) => key && key !== componentKey)
                    .map(([id, key]) => ({
                      paperId: id,
                      componentKey: key,
                      componentLabel: componentLabelForProfile(profile, key),
                      componentOrder: Math.max(1, data.expectedKeys.indexOf(key) + 1),
                    })),
                ];
                const unique = members.filter((member, index) => members.findIndex((item) => item.componentKey === member.componentKey) === index);
                if (unique.length < 2) {
                  setNotice(t("groupChecklistNeedPeer"));
                  return;
                }
                const result = await confirmExamGroupAction({
                  profileKey: profile,
                  expectedComponents: expectedComponentsFromConfirmed(profile, [componentKey, ...Object.values(peers)]),
                  members: unique,
                });
                setNotice("error" in result ? t("groupChecklistFailed") : t("groupChecklistSaved"));
              }
              router.refresh();
              void loadImportGroupChecklistAction(paperId).then(setData);
            })}
          >
            {t("groupChecklistAssociate")}
          </button>
        </div>
      ) : null}
      {missing.length && alreadyLinked ? <p>{t("groupChecklistMissingRemain")}</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
    </section>
  );
}
