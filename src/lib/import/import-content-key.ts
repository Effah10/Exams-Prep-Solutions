/** Content identity used to tell a metadata-only stamp change from a real edit. */

type PartLike = { prompt?: string; suggestion?: { blocks?: { text?: string }[] } | null; parts?: PartLike[] };

function partText(parts: PartLike[] | undefined): string {
  if (!parts?.length) return "";
  return parts.map((part) => {
    const suggestion = (part.suggestion?.blocks ?? []).map((block) => block.text ?? "").join("\n");
    return `${part.prompt ?? ""}\n${suggestion}\n${partText(part.parts)}`;
  }).join("\n");
}

export function importItemContentKey(item: {
  reviewState: string;
  savedQuestionId?: string | null;
  working?: { questionText?: string | null } | null;
  theory?: { prompt?: string; parts?: PartLike[]; suggestedAnswer?: { blocks?: { text?: string }[] } | null } | null;
}): string {
  const theory = item.theory;
  const suggestion = (theory?.suggestedAnswer?.blocks ?? []).map((block) => block.text ?? "").join("\n");
  return [
    item.working?.questionText ?? "",
    theory?.prompt ?? "",
    suggestion,
    partText(theory?.parts),
  ].join("\u001f");
}
