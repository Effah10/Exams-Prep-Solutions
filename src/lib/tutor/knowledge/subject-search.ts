/** Extra search strings for tutor subject menus. The saved value stays a catalogue id. */
export function tutorSubjectSearchAliases(name: string): string[] {
  const folded = name.trim().toLocaleLowerCase();
  const aliases: string[] = [];
  if (/\bgovernment\b/.test(folded)) aliases.push("gov");
  if (/\badditional\s+mathematics\b/.test(folded)) {
    aliases.push("add maths", "add math", "additional maths");
  } else if (/\bmathematics\b/.test(folded)) {
    aliases.push("maths", "math");
  } else if (/\bmaths\b/.test(folded)) {
    aliases.push("mathematics", "math");
  }
  return aliases;
}
