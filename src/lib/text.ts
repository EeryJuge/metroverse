/** Name key for matching stations across lines and sources (case, accents, Turkish ı, "metro"/"station" words). */
export function normalizeName(n: string): string {
  return n
    .toLocaleLowerCase('en')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\(.*?\)/g, ' ')
    .replace(/\b(metro|subway|station|istasyonu|u-bahn|underground)\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
