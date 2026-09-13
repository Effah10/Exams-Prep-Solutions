export type AiFeature = "tutor" | "mock-feedback" | "similar-question" | "study-recommendation";

export type AiRequest = {
  feature: AiFeature;
  studentId: string;
  prompt: string;
};

export interface AiProvider {
  generate(request: AiRequest): Promise<string>;
}
