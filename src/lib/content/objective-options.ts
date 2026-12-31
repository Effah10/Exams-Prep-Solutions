// Ranges use one-based paper positions. Two sections can have identical printed numbers.
export function parseObjectiveOptions(value: string, count: number) {
  const used = new Set<number>();
  if (!value.trim()) return [];
  const groups = [];
  for (const line of value.trim().split(/\r?\n/)) {
    const match = /^([^:]{1,80}):(.+)$/.exec(line);
    if (!match || !match[1].trim()) return null;
    const options: [number, number][] = [];
    let size = 0;
    for (const part of match[2].split("|")) {
      const range = /^\s*(\d{1,5})\s*[-\u2013\u2014]\s*(\d{1,5})\s*$/.exec(part);
      if (!range) return null;
      const from = Number(range[1]);
      const to = Number(range[2]);
      if (from < 1 || to < from || to > count || (size && size !== to - from + 1)) return null;
      size = to - from + 1;
      for (let position = from; position <= to; position++) {
        if (used.has(position)) return null;
        used.add(position);
      }
      options.push([from, to]);
    }
    if (options.length < 2 || options.length > 12) return null;
    groups.push({label: match[1].trim(), options});
  }
  return groups.length <= 20 ? groups : null;
}
