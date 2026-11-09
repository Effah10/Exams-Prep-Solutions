/** Extra search strings for tutor subject menus. The saved value stays a catalogue id. */
export function tutorSubjectSearchAliases(name: string): string[] {
  const folded = name.trim().toLocaleLowerCase();
  const aliases: string[] = [];
  if (/\bgovernment\b/.test(folded)) aliases.push("gov");
  if (/\beconomics\b/.test(folded)) aliases.push("econ");
  if (/\bchemistry\b/.test(folded)) aliases.push("chem");
  if (/\bmathematics\s*\(elective\)|\belective\s+mathematics|\badditional\s+mathematics\b/.test(folded)) {
    aliases.push("add maths", "add math", "additional maths", "elective maths");
  } else if (/\bmathematics\b/.test(folded)) {
    aliases.push("maths", "math");
  } else if (/\bmaths\b/.test(folded)) {
    aliases.push("mathematics", "math");
  }
  return aliases;
}
