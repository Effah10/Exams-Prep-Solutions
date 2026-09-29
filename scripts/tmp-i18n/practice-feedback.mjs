import { readFileSync, writeFileSync } from "node:fs";

const patch = {
  en: {
    progressChecked: "{checked} of {total} checked · {correct} correct",
    resumedNote: "Welcome back. Your checked answers are saved, so you are on the first question you have not checked yet.",
    check: "Check answer",
    checking: "Checking…",
    retryCheck: "Try checking again",
    feedbackCorrect: "Correct",
    feedbackIncorrect: "Not quite. The correct answer is {label}.",
    lockedNote: "Checked answers are final and count towards your result.",
    chooseFirst: "Choose an answer, then check it.",
    contentChangedNote: "Your teachers updated this question after you started. You are seeing the version you started with.",
    contentChangedReview: "This question was updated or withdrawn after you started. It was marked using the version you answered.",
    nextQuestion: "Next question",
    finish: "Finish practice",
    finishing: "Finishing…",
    finishNow: "Finish now",
    finishConfirmTitle: "Finish this practice?",
    finishConfirmBody:
      "{checked} checked. {unchecked, plural, =0 {Every question has been checked.} one {# question has not been checked and will count as unanswered.} other {# questions have not been checked and will count as unanswered.}}",
    navCorrect: "Question {number}, correct",
    navIncorrect: "Question {number}, incorrect",
    navUnchecked: "Question {number}, not checked yet",
    availabilityLoading: "Checking how many questions are available…",
    availableCount: "{count} questions are available for this selection.",
    retry: "Try again",
    retrying: "Trying again…",
    retryStart: "Try starting again",
    errorTitle: "Practice could not load",
    backToSubjects: "Back to subjects",
    errors: {
      check_failed: "We could not check that answer. Your choice is still selected, so try again.",
      answer_locked: "This answer has already been checked and cannot be changed.",
      check_unavailable: "Answer checking is not available yet. Please contact support.",
    },
  },
  fr: {
    progressChecked: "{checked} sur {total} vérifiées · {correct} correctes",
    resumedNote: "Bon retour. Vos réponses vérifiées sont enregistrées : vous reprenez à la première question non vérifiée.",
    check: "Vérifier la réponse",
    checking: "Vérification…",
    retryCheck: "Réessayer la vérification",
    feedbackCorrect: "Correct",
    feedbackIncorrect: "Pas tout à fait. La bonne réponse est {label}.",
    lockedNote: "Les réponses vérifiées sont définitives et comptent dans votre résultat.",
    chooseFirst: "Choisissez une réponse, puis vérifiez-la.",
    contentChangedNote: "Vos enseignants ont modifié cette question après votre début. Vous voyez la version de départ.",
    contentChangedReview: "Cette question a été modifiée ou retirée après votre début. Elle a été corrigée selon la version à laquelle vous avez répondu.",
    nextQuestion: "Question suivante",
    finish: "Terminer l’entraînement",
    finishing: "Finalisation…",
    finishNow: "Terminer maintenant",
    finishConfirmTitle: "Terminer cet entraînement ?",
    finishConfirmBody:
      "{checked} vérifiée(s). {unchecked, plural, =0 {Toutes les questions ont été vérifiées.} one {# question n’a pas été vérifiée et comptera comme sans réponse.} other {# questions n’ont pas été vérifiées et compteront comme sans réponse.}}",
    navCorrect: "Question {number}, correcte",
    navIncorrect: "Question {number}, incorrecte",
    navUnchecked: "Question {number}, pas encore vérifiée",
    availabilityLoading: "Vérification du nombre de questions disponibles…",
    availableCount: "{count} questions sont disponibles pour cette sélection.",
    retry: "Réessayer",
    retrying: "Nouvel essai…",
    retryStart: "Réessayer de commencer",
    errorTitle: "L’entraînement n’a pas pu se charger",
    backToSubjects: "Retour aux matières",
    errors: {
      check_failed: "Nous n’avons pas pu vérifier cette réponse. Votre choix est toujours sélectionné : réessayez.",
      answer_locked: "Cette réponse a déjà été vérifiée et ne peut pas être modifiée.",
      check_unavailable: "La vérification des réponses n’est pas encore disponible. Veuillez contacter l’assistance.",
    },
  },
  it: {
    progressChecked: "{checked} di {total} verificate · {correct} corrette",
    resumedNote: "Bentornato. Le risposte verificate sono salvate: riprendi dalla prima domanda non ancora verificata.",
    check: "Verifica risposta",
    checking: "Verifica in corso…",
    retryCheck: "Riprova la verifica",
    feedbackCorrect: "Corretto",
    feedbackIncorrect: "Non proprio. La risposta corretta è {label}.",
    lockedNote: "Le risposte verificate sono definitive e contano nel risultato.",
    chooseFirst: "Scegli una risposta, poi verificala.",
    contentChangedNote: "I tuoi insegnanti hanno modificato questa domanda dopo che hai iniziato. Vedi la versione iniziale.",
    contentChangedReview: "Questa domanda è stata modificata o ritirata dopo che hai iniziato. È stata corretta secondo la versione a cui hai risposto.",
    nextQuestion: "Domanda successiva",
    finish: "Termina l’esercitazione",
    finishing: "Chiusura in corso…",
    finishNow: "Termina ora",
    finishConfirmTitle: "Terminare questa esercitazione?",
    finishConfirmBody:
      "{checked} verificate. {unchecked, plural, =0 {Tutte le domande sono state verificate.} one {# domanda non è stata verificata e conterà come senza risposta.} other {# domande non sono state verificate e conteranno come senza risposta.}}",
    navCorrect: "Domanda {number}, corretta",
    navIncorrect: "Domanda {number}, errata",
    navUnchecked: "Domanda {number}, non ancora verificata",
    availabilityLoading: "Controllo delle domande disponibili…",
    availableCount: "{count} domande disponibili per questa selezione.",
    retry: "Riprova",
    retrying: "Nuovo tentativo…",
    retryStart: "Riprova ad iniziare",
    errorTitle: "Impossibile caricare l’esercitazione",
    backToSubjects: "Torna alle materie",
    errors: {
      check_failed: "Non è stato possibile verificare la risposta. La tua scelta resta selezionata: riprova.",
      answer_locked: "Questa risposta è già stata verificata e non può essere modificata.",
      check_unavailable: "La verifica delle risposte non è ancora disponibile. Contatta l’assistenza.",
    },
  },
};

for (const [locale, keys] of Object.entries(patch)) {
  const file = `messages/${locale}.json`;
  const raw = readFileSync(file, "utf8");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const json = JSON.parse(raw);
  const practice = json.student.practice;
  const { errors, ...rest } = keys;
  Object.assign(practice, rest);
  Object.assign(practice.errors, errors);
  writeFileSync(file, JSON.stringify(json, null, 2).replace(/\n/g, eol) + eol);
  console.log(`updated ${file}`);
}
