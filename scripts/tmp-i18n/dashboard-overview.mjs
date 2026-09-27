import { readFileSync, writeFileSync } from "node:fs";

const overview = {
  en: {
    subtitle: "Your platform at a glance.",
    metrics: {
      students: "Registered students",
      studentsHint: "All student accounts",
      paid: "Active paid subscriptions",
      published: "Published questions",
      awaiting: "Awaiting staff reply",
      awaitingHint: "Student spoke last",
      unavailable: "Unavailable",
      unavailableHint: "Couldn't load this figure",
    },
    primary: { addQuestion: "Add question", support: "Open support inbox", team: "Manage team" },
    attention: {
      emptyTitle: "You're all caught up",
      openInbox: "Open inbox",
    },
    quick: {
      title: "Quick actions",
      addQuestion: { title: "Add a question", hint: "Draft a new question for the bank." },
      subjects: { title: "Manage subjects", hint: "View and edit subject information." },
      support: { title: "Support inbox", hint: "Reply to student tickets." },
      team: { title: "Team & permissions", hint: "Manage administrators and their access." },
      audit: { title: "Audit history", hint: "Review recorded admin actions." },
    },
    content: {
      description: "Published and draft questions by subject.",
      manage: "Manage content",
      status: "Status",
      statusLabel: { empty: "No questions yet", draftsOnly: "Drafts only", live: "Published" },
      startNote: "Add your first questions to start building the question bank.",
    },
    activity: {
      title: "Recent activity",
      unknownAction: "Admin action",
      actions: {
        create_support_reply: "Replied to a support ticket",
        create_support_internal_note: "Added an internal note to a ticket",
        update_support_ticket: "Updated a support ticket",
        bootstrap_admin_membership: "Admin access configured",
      },
    },
  },
  fr: {
    subtitle: "Votre plateforme en un coup d’œil.",
    metrics: {
      students: "Élèves inscrits",
      studentsHint: "Tous les comptes élèves",
      paid: "Abonnements payants actifs",
      published: "Questions publiées",
      awaiting: "En attente de réponse",
      awaitingHint: "Dernier message de l’élève",
      unavailable: "Indisponible",
      unavailableHint: "Impossible de charger ce chiffre",
    },
    primary: { addQuestion: "Ajouter une question", support: "Ouvrir la boîte support", team: "Gérer l’équipe" },
    attention: {
      emptyTitle: "Tout est à jour",
      openInbox: "Ouvrir la boîte",
    },
    quick: {
      title: "Actions rapides",
      addQuestion: { title: "Ajouter une question", hint: "Rédiger une nouvelle question pour la banque." },
      subjects: { title: "Gérer les matières", hint: "Consulter et modifier les matières." },
      support: { title: "Boîte support", hint: "Répondre aux tickets des élèves." },
      team: { title: "Équipe et autorisations", hint: "Gérer les administrateurs et leurs accès." },
      audit: { title: "Historique d’audit", hint: "Consulter les actions enregistrées." },
    },
    content: {
      description: "Questions publiées et brouillons par matière.",
      manage: "Gérer le contenu",
      status: "Statut",
      statusLabel: { empty: "Aucune question", draftsOnly: "Brouillons uniquement", live: "Publiée" },
      startNote: "Ajoutez vos premières questions pour constituer la banque de questions.",
    },
    activity: {
      title: "Activité récente",
      unknownAction: "Action d’administration",
      actions: {
        create_support_reply: "A répondu à un ticket support",
        create_support_internal_note: "A ajouté une note interne à un ticket",
        update_support_ticket: "A mis à jour un ticket support",
        bootstrap_admin_membership: "Accès administrateur configuré",
      },
    },
  },
  it: {
    subtitle: "La tua piattaforma in sintesi.",
    metrics: {
      students: "Studenti registrati",
      studentsHint: "Tutti gli account studente",
      paid: "Abbonamenti a pagamento attivi",
      published: "Domande pubblicate",
      awaiting: "In attesa di risposta",
      awaitingHint: "Ultimo messaggio dello studente",
      unavailable: "Non disponibile",
      unavailableHint: "Impossibile caricare questo dato",
    },
    primary: { addQuestion: "Aggiungi domanda", support: "Apri assistenza", team: "Gestisci il team" },
    attention: {
      emptyTitle: "Tutto in ordine",
      openInbox: "Apri la casella",
    },
    quick: {
      title: "Azioni rapide",
      addQuestion: { title: "Aggiungi una domanda", hint: "Crea una nuova domanda per l’archivio." },
      subjects: { title: "Gestisci materie", hint: "Visualizza e modifica le materie." },
      support: { title: "Casella assistenza", hint: "Rispondi ai ticket degli studenti." },
      team: { title: "Team e autorizzazioni", hint: "Gestisci gli amministratori e i loro accessi." },
      audit: { title: "Cronologia audit", hint: "Consulta le azioni registrate." },
    },
    content: {
      description: "Domande pubblicate e bozze per materia.",
      manage: "Gestisci contenuti",
      status: "Stato",
      statusLabel: { empty: "Nessuna domanda", draftsOnly: "Solo bozze", live: "Pubblicata" },
      startNote: "Aggiungi le prime domande per iniziare a costruire l’archivio.",
    },
    activity: {
      title: "Attività recente",
      unknownAction: "Azione amministrativa",
      actions: {
        create_support_reply: "Ha risposto a un ticket di assistenza",
        create_support_internal_note: "Ha aggiunto una nota interna a un ticket",
        update_support_ticket: "Ha aggiornato un ticket di assistenza",
        bootstrap_admin_membership: "Accesso amministratore configurato",
      },
    },
  },
};

const removed = [
  ["shortcuts"],
  ["metrics", "openQuestions"],
  ["metrics", "openInbox"],
  ["content", "share"],
];

function merge(target, patch) {
  for (const [key, value] of Object.entries(patch)) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      target[key] = merge(target[key] && typeof target[key] === "object" ? target[key] : {}, value);
    } else {
      target[key] = value;
    }
  }
  return target;
}

for (const [locale, patch] of Object.entries(overview)) {
  const file = `messages/${locale}.json`;
  const raw = readFileSync(file, "utf8");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const json = JSON.parse(raw);
  const target = json.admin.overview;
  for (const path of removed) {
    const parent = path.slice(0, -1).reduce((node, key) => node?.[key], target);
    if (parent) delete parent[path[path.length - 1]];
  }
  merge(target, patch);
  writeFileSync(file, JSON.stringify(json, null, 2).replace(/\n/g, eol) + eol);
  console.log(`updated ${file}`);
}
