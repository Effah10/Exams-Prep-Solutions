"use client";

import { ObjectiveQuestionCard, type QuestionCardOption } from "@/components/student/objective/objective-session";
import { buildResolveAssetUrl } from "@/lib/content/eps-assets";

export function PreviewObjectiveCard({ id, heading, text, options, assets }: {
  id: string;
  heading: string;
  text: string;
  options: QuestionCardOption[];
  assets: Record<string, string>;
}) {
  return (
    <div data-testid="paper-preview-question">
      <ObjectiveQuestionCard
        headingId={id} heading={heading} questionText={text} groupLabel={heading}
        options={options} optionState={() => "idle"} checkedOptionId={null}
        active disabled onSelect={() => {}} onActivate={() => {}}
        resolveAssetUrl={buildResolveAssetUrl(assets)}
      />
    </div>
  );
}
