import type en from "../messages/en.json";

type Actions = keyof typeof en.admin.overview.activity.actions;
type HasDelete = "delete_draft_question" extends Actions ? true : false;
const _check: HasDelete = true;