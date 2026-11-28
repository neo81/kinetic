const normalize = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const stopWords = new Set(['con','de','en','el','la','los','las','with','the','of']);

export function matchesExercise(query: string, ...fields: (string | undefined)[]) {
  const tokens = normalize(query).split(' ').filter(token => token && !stopWords.has(token));
  if (!tokens.length) return false;
  return fields.some(field => {
    if (!field) return false;
    const name = normalize(field);
    return tokens.every(token => name.includes(token)) || name.replaceAll(' ', '').includes(tokens.join(''));
  });
}
