import { readFileSync, writeFileSync } from "node:fs";

const REMOVE = null;

const removed = {
  practice: { summaryFeedback: REMOVE, reasonAccess: REMOVE, reasonAccessUnknown: REMOVE, noTopics: REMOVE },
  dashboard: { keepGoingEyebrow: REMOVE, practiseLede: REMOVE, practiseLedeReturning: REMOVE, practiseOtherPins: REMOVE },
};

const patches = {
  en: {
    student: {
      practice: {
        ...removed.practice,
        crumbSetup: "Practice setup",
        crumbSession: "Practice",
        crumbResults: "Results",
        emptyTitle: "No practice questions yet",
        emptyBody: "No published objective questions are available for this subject yet. Check back soon.",
        onlyTopic: "This is the only topic with published objective questions.",
        timingLabel: "Timing",
        chooseToSave: "Choose an answer, then save it.",
        lastQuestionHint: "That was the last question. Finish when you are ready.",
        onlyQuestionHint: "Finish when you are ready to see your result.",
        sessionPanelLabel: "Session progress",
        progressAnswered: "{answered} of {total} answered",
        progressLabel: "Practice progress",
        legendSaved: "Saved",
        scoreHeading: "Your score",
        practiseAgain: "Practise again",
        dashboardLink: "Go to dashboard",
        expandAll: "Expand all",
        collapseAll: "Collapse all",
        reviewNumber: "Question {number}",
        yourAnswerCorrect: "Your answer (correct)",
      },
      dashboard: {
        ...removed.dashboard,
        practiceAvailableEyebrow: "Practice available",
        practiseReady: "{count, plural, one {# objective question is ready to practise.} other {# objective questions are ready to practise.}}",
        practiseOtherSubjects: "{count, plural, one {# other subject also has practice available.} other {# other subjects also have practice available.}}",
        browseTitle: "Browse subjects",
        browseLede: "No subject has practice questions ready yet. Explore the catalogue to see what is available.",
        browseCta: "Browse subjects",
      },
      subjects: {
        practiceAvailableBody: "Untimed practice. You can leave and resume at any time.",
      },
    },
  },
  fr: {
    student: {
      practice: {
        ...removed.practice,
        crumbSetup: "Préparation de l’entraînement",
        crumbSession: "Entraînement",
        crumbResults: "Résultats",
        emptyTitle: "Pas encore de questions d’entraînement",
        emptyBody: "Aucune question objective publiée n’est encore disponible pour cette matière. Revenez bientôt.",
        onlyTopic: "C’est le seul thème avec des questions objectives publiées.",
        timingLabel: "Durée",
        chooseToSave: "Choisissez une réponse, puis enregistrez-la.",
        lastQuestionHint: "C’était la dernière question. Terminez quand vous êtes prêt.",
        onlyQuestionHint: "Terminez quand vous êtes prêt à voir votre résultat.",
        sessionPanelLabel: "Progression de la séance",
        progressAnswered: "{answered} sur {total} répondues",
        progressLabel: "Progression de l’entraînement",
        legendSaved: "Enregistrée",
        scoreHeading: "Votre score",
        practiseAgain: "S’entraîner à nouveau",
        dashboardLink: "Aller au tableau de bord",
        expandAll: "Tout déplier",
        collapseAll: "Tout replier",
        reviewNumber: "Question {number}",
        yourAnswerCorrect: "Votre réponse (correcte)",
      },
      dashboard: {
        ...removed.dashboard,
        practiceAvailableEyebrow: "Entraînement disponible",
        practiseReady: "{count, plural, one {# question objective est prête pour l’entraînement.} other {# questions objectives sont prêtes pour l’entraînement.}}",
        practiseOtherSubjects: "{count, plural, one {# autre matière propose aussi un entraînement.} other {# autres matières proposent aussi un entraînement.}}",
        browseTitle: "Parcourir les matières",
        browseLede: "Aucune matière n’a encore de questions d’entraînement prêtes. Explorez le catalogue pour voir ce qui est disponible.",
        browseCta: "Parcourir les matières",
      },
      subjects: {
        practiceAvailableBody: "Entraînement sans minuteur. Vous pouvez partir et reprendre à tout moment.",
      },
    },
  },
  it: {
    student: {
      practice: {
        ...removed.practice,
        crumbSetup: "Impostazione della pratica",
        crumbSession: "Pratica",
        crumbResults: "Risultati",
        emptyTitle: "Nessuna domanda di pratica per ora",
        emptyBody: "Non ci sono ancora domande a scelta multipla pubblicate per questa materia. Torna presto.",
        onlyTopic: "È l’unico argomento con domande a scelta multipla pubblicate.",
        timingLabel: "Tempo",
        chooseToSave: "Scegli una risposta, poi salvala.",
        lastQuestionHint: "Era l’ultima domanda. Termina quando sei pronto.",
        onlyQuestionHint: "Termina quando sei pronto a vedere il risultato.",
        sessionPanelLabel: "Avanzamento della sessione",
        progressAnswered: "{answered} di {total} con risposta",
        progressLabel: "Avanzamento della pratica",
        legendSaved: "Salvata",
        scoreHeading: "Il tuo punteggio",
        practiseAgain: "Esercitati di nuovo",
        dashboardLink: "Vai alla dashboard",
        expandAll: "Espandi tutto",
        collapseAll: "Comprimi tutto",
        reviewNumber: "Domanda {number}",
        yourAnswerCorrect: "La tua risposta (corretta)",
      },
      dashboard: {
        ...removed.dashboard,
        practiceAvailableEyebrow: "Pratica disponibile",
        practiseReady: "{count, plural, one {# domanda a scelta multipla è pronta per la pratica.} other {# domande a scelta multipla sono pronte per la pratica.}}",
        practiseOtherSubjects: "{count, plural, one {Anche # altra materia ha la pratica disponibile.} other {Anche altre # materie hanno la pratica disponibile.}}",
        browseTitle: "Sfoglia le materie",
        browseLede: "Nessuna materia ha ancora domande di pratica pronte. Esplora il catalogo per vedere cosa è disponibile.",
        browseCta: "Sfoglia le materie",
      },
      subjects: {
        practiceAvailableBody: "Pratica senza timer. Puoi uscire e riprendere in qualsiasi momento.",
      },
    },
  },
};

function merge(target, patch) {
  for (const [key, value] of Object.entries(patch)) {
    if (value === REMOVE) {
      delete target[key];
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      target[key] = merge(target[key] && typeof target[key] === "object" ? target[key] : {}, value);
    } else {
      target[key] = value;
    }
  }
  return target;
}

for (const [locale, patch] of Object.entries(patches)) {
  const file = `messages/${locale}.json`;
  const raw = readFileSync(file, "utf8");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const json = merge(JSON.parse(raw), patch);
  writeFileSync(file, JSON.stringify(json, null, 2).replace(/\n/g, eol) + eol);
  console.log(`updated ${file}`);
}
