import fs from "node:fs";

const strings = {
  en: "Invitations are unavailable until email delivery is set up for this site. No invitation can be created or sent yet.",
  fr: "Les invitations sont indisponibles tant que l’envoi d’e-mails n’est pas configuré pour ce site. Aucune invitation ne peut encore être créée ni envoyée.",
  it: "Gli inviti non sono disponibili finché l’invio delle email non è configurato per questo sito. Per ora non è possibile creare né inviare inviti.",
};

for (const [locale, text] of Object.entries(strings)) {
  const file = `messages/${locale}.json`;
  const json = JSON.parse(fs.readFileSync(file, "utf8"));
  const team = json.admin.team;
  const next = {};
  for (const [key, value] of Object.entries(team)) {
    if (key === "inviteUnavailable") continue;
    next[key] = value;
    if (key === "invite") next.inviteUnavailable = text;
  }
  json.admin.team = next;
  fs.writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`, "utf8");
  console.log(locale, "ok");
}
