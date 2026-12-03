/** Name key for matching stations across lines and sources (case, accents, Turkish ı, "metro"/"station" words). */
export function normalizeName(n: string): string {
  return n
    .toLocaleLowerCase('en')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    // Words that describe the mode or the stop, not the place ("Aksaray Tramvay Durağı", "Aksaray M1").
    .replace(/\b(metro|metrosu|subway|station|stations|istasyonu|istasyon|u bahn|underground|tramvay|tram|duragi|durak|stop|peron|marmaray|metrobus|metrobusu|fenikuler|funicular|teleferik)\b/g, ' ')
    .replace(/\b[mtfb]\d{1,2}[a-z]?\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
