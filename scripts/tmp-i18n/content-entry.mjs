import { readFileSync, writeFileSync } from "node:fs";

const patches = {
  en: {
    meta: { addQuestions: "Add multiple questions" },
    admin: {
      manage: {
        common: { searchList: "Search list", noListMatches: "No matches" },
        topicForm: { sectionInfo: "Topic information", sectionOrganisation: "Organisation" },
      },
      questionBank: {
        editor: {
          searchList: "Search list",
          noListMatches: "No matches",
          inactiveTag: "Inactive",
          addAnother: {
            toggle: "Add another after saving",
            saveDraft: "Save draft and add another",
            publish: "Publish and add another",
            savedDraft: "Question saved as a draft.",
            savedPublished: "Question published.",
            alreadySaved: "This question had already been saved, so it was not added again.",
            openSaved: "Open saved question",
            sessionCount: "{count, plural, one {# question} other {# questions}} saved in this session.",
          },
        },
        batch: {
          open: "Add multiple questions",
          title: "Add multiple questions",
          subtitle: "Choose the subject and topic once, write several questions, then save them as drafts or publish the ones that are ready.",
          sharedTitle: "Shared details",
          sharedLocked: "These details apply to every entry and are fixed once the first entry is saved.",
          entriesTitle: "Entries ({count})",
          addEntry: "Add entry",
          emptyEntry: "Empty question",
          entriesHint: "Up to {max} entries. Select an entry to edit it, and tick entries that are ready to publish.",
          selectEntry: "Select entry {number} for publishing",
          removeEntry: "Remove entry {number}",
          removeConfirm: "Remove this entry? Its content will be lost.",
          openSaved: "Open",
          entryHeading: "Entry {number}",
          publishedLocked: "This entry is published. Open it from the question bank to make further changes.",
          barTitle: "Batch",
          barDrafts: "{count, plural, =0 {Nothing to save} one {# entry to save} other {# entries to save}}",
          barSelected: "{count, plural, =0 {none selected to publish} one {# selected to publish} other {# selected to publish}}",
          saveDrafts: "{count, plural, =0 {Save drafts} one {Save # draft} other {Save # drafts}}",
          publishSelected: "{count, plural, =0 {Publish selected} other {Publish # selected}}",
          publishNote: "Saving drafts never publishes. Only ticked entries that pass every publishing check are published.",
          states: {
            empty: "Empty",
            incomplete: "Needs details",
            draftOnly: "Draft only",
            publishReady: "Ready to publish",
            saving: "Saving…",
            savedDraft: "Saved as draft",
            published: "Published",
            changed: "Unsaved changes",
            failed: "Not saved",
          },
          summary: {
            saved: "{count, plural, =0 {No entries were saved.} one {# entry saved as a draft.} other {# entries saved as drafts.}}",
            published: "{count, plural, =0 {No entries were published.} one {# entry published.} other {# entries published.}}",
            failed: "{count, plural, one {Entry {list} was not saved.} other {Entries {list} were not saved.}} Their content has been kept.",
            skipped: "{count, plural, one {Entry {list} was skipped because it needs more details.} other {Entries {list} were skipped because they need more details.}} Open an entry to see what is missing.",
            retryHint: "Try again to save only the entries that failed. Entries already saved are not duplicated.",
          },
        },
      },
    },
  },
  fr: {
    meta: { addQuestions: "Ajouter plusieurs questions" },
    admin: {
      manage: {
        common: { searchList: "Rechercher dans la liste", noListMatches: "Aucun résultat" },
        topicForm: { sectionInfo: "Informations sur le thème", sectionOrganisation: "Organisation" },
      },
      questionBank: {
        editor: {
          searchList: "Rechercher dans la liste",
          noListMatches: "Aucun résultat",
          inactiveTag: "Inactif",
          addAnother: {
            toggle: "En ajouter une autre après l’enregistrement",
            saveDraft: "Enregistrer le brouillon et en ajouter une autre",
            publish: "Publier et en ajouter une autre",
            savedDraft: "Question enregistrée comme brouillon.",
            savedPublished: "Question publiée.",
            alreadySaved: "Cette question avait déjà été enregistrée ; elle n’a pas été ajoutée une seconde fois.",
            openSaved: "Ouvrir la question enregistrée",
            sessionCount: "{count, plural, one {# question enregistrée} other {# questions enregistrées}} pendant cette session.",
          },
        },
        batch: {
          open: "Ajouter plusieurs questions",
          title: "Ajouter plusieurs questions",
          subtitle: "Choisissez la matière et le thème une seule fois, rédigez plusieurs questions, puis enregistrez-les comme brouillons ou publiez celles qui sont prêtes.",
          sharedTitle: "Informations communes",
          sharedLocked: "Ces informations s’appliquent à toutes les entrées et sont figées dès que la première entrée est enregistrée.",
          entriesTitle: "Entrées ({count})",
          addEntry: "Ajouter une entrée",
          emptyEntry: "Question vide",
          entriesHint: "Jusqu’à {max} entrées. Sélectionnez une entrée pour la modifier et cochez celles qui sont prêtes à être publiées.",
          selectEntry: "Sélectionner l’entrée {number} pour la publication",
          removeEntry: "Supprimer l’entrée {number}",
          removeConfirm: "Supprimer cette entrée ? Son contenu sera perdu.",
          openSaved: "Ouvrir",
          entryHeading: "Entrée {number}",
          publishedLocked: "Cette entrée est publiée. Ouvrez-la depuis la banque de questions pour la modifier.",
          barTitle: "Lot",
          barDrafts: "{count, plural, =0 {Rien à enregistrer} one {# entrée à enregistrer} other {# entrées à enregistrer}}",
          barSelected: "{count, plural, =0 {aucune sélectionnée pour publication} one {# sélectionnée pour publication} other {# sélectionnées pour publication}}",
          saveDrafts: "{count, plural, =0 {Enregistrer les brouillons} one {Enregistrer # brouillon} other {Enregistrer # brouillons}}",
          publishSelected: "{count, plural, =0 {Publier la sélection} other {Publier la sélection (#)}}",
          publishNote: "L’enregistrement des brouillons ne publie jamais. Seules les entrées cochées qui passent toutes les vérifications de publication sont publiées.",
          states: {
            empty: "Vide",
            incomplete: "Informations manquantes",
            draftOnly: "Brouillon uniquement",
            publishReady: "Prête à publier",
            saving: "Enregistrement…",
            savedDraft: "Enregistrée comme brouillon",
            published: "Publiée",
            changed: "Modifications non enregistrées",
            failed: "Non enregistrée",
          },
          summary: {
            saved: "{count, plural, =0 {Aucune entrée n’a été enregistrée.} one {# entrée enregistrée comme brouillon.} other {# entrées enregistrées comme brouillons.}}",
            published: "{count, plural, =0 {Aucune entrée n’a été publiée.} one {# entrée publiée.} other {# entrées publiées.}}",
            failed: "{count, plural, one {L’entrée {list} n’a pas été enregistrée.} other {Les entrées {list} n’ont pas été enregistrées.}} Leur contenu a été conservé.",
            skipped: "{count, plural, one {L’entrée {list} a été ignorée car des informations manquent.} other {Les entrées {list} ont été ignorées car des informations manquent.}} Ouvrez une entrée pour voir ce qu’il manque.",
            retryHint: "Réessayez pour n’enregistrer que les entrées en échec. Les entrées déjà enregistrées ne sont pas dupliquées.",
          },
        },
      },
    },
  },
  it: {
    meta: { addQuestions: "Aggiungi più domande" },
    admin: {
      manage: {
        common: { searchList: "Cerca nell’elenco", noListMatches: "Nessun risultato" },
        topicForm: { sectionInfo: "Informazioni sull’argomento", sectionOrganisation: "Organizzazione" },
      },
      questionBank: {
        editor: {
          searchList: "Cerca nell’elenco",
          noListMatches: "Nessun risultato",
          inactiveTag: "Inattivo",
          addAnother: {
            toggle: "Aggiungine un’altra dopo il salvataggio",
            saveDraft: "Salva bozza e aggiungine un’altra",
            publish: "Pubblica e aggiungine un’altra",
            savedDraft: "Domanda salvata come bozza.",
            savedPublished: "Domanda pubblicata.",
            alreadySaved: "Questa domanda era già stata salvata, quindi non è stata aggiunta di nuovo.",
            openSaved: "Apri la domanda salvata",
            sessionCount: "{count, plural, one {# domanda salvata} other {# domande salvate}} in questa sessione.",
          },
        },
        batch: {
          open: "Aggiungi più domande",
          title: "Aggiungi più domande",
          subtitle: "Scegli materia e argomento una sola volta, scrivi più domande, poi salvale come bozze o pubblica quelle pronte.",
          sharedTitle: "Dettagli comuni",
          sharedLocked: "Questi dettagli valgono per tutte le voci e restano fissi dopo il salvataggio della prima voce.",
          entriesTitle: "Voci ({count})",
          addEntry: "Aggiungi voce",
          emptyEntry: "Domanda vuota",
          entriesHint: "Fino a {max} voci. Seleziona una voce per modificarla e spunta quelle pronte per la pubblicazione.",
          selectEntry: "Seleziona la voce {number} per la pubblicazione",
          removeEntry: "Rimuovi la voce {number}",
          removeConfirm: "Rimuovere questa voce? Il contenuto andrà perso.",
          openSaved: "Apri",
          entryHeading: "Voce {number}",
          publishedLocked: "Questa voce è pubblicata. Aprila dalla banca domande per ulteriori modifiche.",
          barTitle: "Gruppo",
          barDrafts: "{count, plural, =0 {Niente da salvare} one {# voce da salvare} other {# voci da salvare}}",
          barSelected: "{count, plural, =0 {nessuna selezionata per la pubblicazione} one {# selezionata per la pubblicazione} other {# selezionate per la pubblicazione}}",
          saveDrafts: "{count, plural, =0 {Salva bozze} one {Salva # bozza} other {Salva # bozze}}",
          publishSelected: "{count, plural, =0 {Pubblica selezionate} other {Pubblica # selezionate}}",
          publishNote: "Il salvataggio delle bozze non pubblica mai. Vengono pubblicate solo le voci spuntate che superano tutti i controlli di pubblicazione.",
          states: {
            empty: "Vuota",
            incomplete: "Dettagli mancanti",
            draftOnly: "Solo bozza",
            publishReady: "Pronta da pubblicare",
            saving: "Salvataggio…",
            savedDraft: "Salvata come bozza",
            published: "Pubblicata",
            changed: "Modifiche non salvate",
            failed: "Non salvata",
          },
          summary: {
            saved: "{count, plural, =0 {Nessuna voce è stata salvata.} one {# voce salvata come bozza.} other {# voci salvate come bozze.}}",
            published: "{count, plural, =0 {Nessuna voce è stata pubblicata.} one {# voce pubblicata.} other {# voci pubblicate.}}",
            failed: "{count, plural, one {La voce {list} non è stata salvata.} other {Le voci {list} non sono state salvate.}} Il loro contenuto è stato conservato.",
            skipped: "{count, plural, one {La voce {list} è stata saltata perché mancano dei dettagli.} other {Le voci {list} sono state saltate perché mancano dei dettagli.}} Apri una voce per vedere cosa manca.",
            retryHint: "Riprova per salvare solo le voci non riuscite. Le voci già salvate non vengono duplicate.",
          },
        },
      },
    },
  },
};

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

for (const [locale, patch] of Object.entries(patches)) {
  const file = `messages/${locale}.json`;
  const raw = readFileSync(file, "utf8");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const json = merge(JSON.parse(raw), patch);
  writeFileSync(file, JSON.stringify(json, null, 2).replace(/\n/g, eol) + eol);
  console.log(`updated ${file}`);
}
