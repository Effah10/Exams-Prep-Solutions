import { readFileSync, writeFileSync } from "node:fs";

const activity = {
  en: {
    description: "A log of important admin activity on your platform.",
    columns: { activity: "Activity", actor: "Actor", date: "Date" },
  },
  fr: {
    description: "Journal des principales actions d’administration sur votre plateforme.",
    columns: { activity: "Activité", actor: "Auteur", date: "Date" },
  },
  it: {
    description: "Registro delle principali attività amministrative sulla piattaforma.",
    columns: { activity: "Attività", actor: "Autore", date: "Data" },
  },
};

for (const [locale, patch] of Object.entries(activity)) {
  const file = `messages/${locale}.json`;
  const raw = readFileSync(file, "utf8");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const json = JSON.parse(raw);
  Object.assign(json.admin.overview.activity, patch);
  writeFileSync(file, JSON.stringify(json, null, 2).replace(/\n/g, eol) + eol);
  console.log(`updated ${file}`);
}
