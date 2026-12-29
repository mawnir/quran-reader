export interface WordMeaning {
    text: string;
    meaning: string;
    book: string;
}

interface WordMeaningsResponse {
    data?: Array<{
        book?: { name_ar?: string; name_en?: string };
        words?: Array<{ text?: string; meaning?: string }>;
    }>;
}

const QURANPEDIA_API_BASE = 'https://api.quranpedia.net/v2';

// Diacritics, Quranic annotation marks and tatweel (the dagger alef U+0670
// is handled separately because it may be written as a regular alef or omitted).
const ARABIC_MARKS = /[\u0610-\u061A\u064B-\u065F\u06D6-\u06ED\u0640\u08D3-\u08FF]/g;

const PREFIXES: Array<{ prefix: string; minRemaining: number }> = [
    { prefix: 'وال', minRemaining: 3 },
    { prefix: 'فال', minRemaining: 3 },
    { prefix: 'بال', minRemaining: 3 },
    { prefix: 'كال', minRemaining: 3 },
    { prefix: 'لل', minRemaining: 3 },
    { prefix: 'ال', minRemaining: 3 },
    { prefix: 'و', minRemaining: 2 },
    { prefix: 'ف', minRemaining: 2 },
    { prefix: 'ب', minRemaining: 3 },
    { prefix: 'ل', minRemaining: 3 },
    { prefix: 'ك', minRemaining: 3 },
];

const expandDaggerAlef = (value: string): string[] => {
    const index = value.indexOf('\u0670');
    if (index === -1) return [value];

    const before = value.slice(0, index);
    const after = value.slice(index + 1);
    const forms = new Set<string>();

    for (const suffix of expandDaggerAlef(after)) {
        forms.add(before + suffix);
        forms.add(before + '\u0627' + suffix);
    }

    return [...forms];
};

export const normalizeArabicWord = (value: string): string[] => {
    const base = value
        .replace(ARABIC_MARKS, '')
        .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627') // آ أ إ ٱ -> ا
        .replace(/[\u0624\u0626\u0621]/g, '') // ؤ ئ ء -> remove hamza seats
        .replace(/\u0649/g, '\u064A') // ى -> ي
        .replace(/\u0629/g, '\u0647') // ة -> ه
        .replace(/[^\p{L}\p{N}\u0670]+/gu, ' ')
        .trim();

    return expandDaggerAlef(base).filter(Boolean);
};

const addPrefixVariants = (variants: string[]): string[] => {
    const all = new Set(variants);
    const queue = [...variants];

    while (queue.length > 0) {
        const current = queue.pop()!;
        for (const { prefix, minRemaining } of PREFIXES) {
            if (current.length - prefix.length < minRemaining || !current.startsWith(prefix)) continue;
            const next = current.slice(prefix.length);
            if (!all.has(next)) {
                all.add(next);
                queue.push(next);
            }
        }
    }

    return all.size === variants.length ? variants : [...all];
};

const tokenize = (value: string): string[][] =>
    value
        .trim()
        .split(/\s+/)
        .map((token) => addPrefixVariants(normalizeArabicWord(token)))
        .filter((variants) => variants.length > 0);

const variantsOverlap = (a: string[], b: string[]): boolean =>
    a.some((variant) => b.includes(variant));

const compactForms = (tokens: string[][]): Set<string> => {
    let forms = new Set<string>(['']);

    for (const token of tokens) {
        const next = new Set<string>();
        for (const form of forms) {
            for (const variant of token) {
                const compact = variant.replace(/\s+/g, '');
                if (compact) next.add(form + compact);
            }
        }
        forms = next;
    }

    return forms;
};

const findEntryRanges = (
    entryTokens: string[][],
    verseTokens: string[][],
    compactCache: Map<string, Set<string>>,
): Array<[number, number]> => {
    const ranges: Array<[number, number]> = [];
    const entryLength = entryTokens.length;
    const verseLength = verseTokens.length;
    if (entryLength === 0 || verseLength === 0) return ranges;

    for (let start = 0; start + entryLength <= verseLength; start++) {
        const matches = entryTokens.every((token, offset) =>
            variantsOverlap(token, verseTokens[start + offset])
        );
        if (matches) ranges.push([start, start + entryLength - 1]);
    }
    if (ranges.length > 0) return ranges;

    // Some sources join words without spaces (e.g. "لاريب فيه"), so fall back
    // to comparing compact forms and allow the phrase to span one extra token.
    const entryCompact = compactForms(entryTokens);
    for (const length of [entryLength - 1, entryLength + 1]) {
        if (length < 1) continue;
        for (let start = 0; start + length <= verseLength; start++) {
            const key = `${start}:${length}`;
            let verseCompact = compactCache.get(key);
            if (!verseCompact) {
                verseCompact = compactForms(verseTokens.slice(start, start + length));
                compactCache.set(key, verseCompact);
            }
            for (const form of entryCompact) {
                if (verseCompact.has(form)) {
                    ranges.push([start, start + length - 1]);
                    break;
                }
            }
        }
        if (ranges.length > 0) return ranges;
    }

    return ranges;
};

/**
 * Fetches the Arabic word meanings for an ayah from Quranpedia.
 */
export async function fetchVerseWordMeanings(surah: number, ayah: number): Promise<WordMeaning[]> {
    const res = await fetch(`${QURANPEDIA_API_BASE}/ayahs/${surah}:${ayah}/word-meanings`);
    if (!res.ok) throw new Error('network');

    const payload = (await res.json()) as WordMeaningsResponse;
    if (!Array.isArray(payload?.data)) throw new Error('empty');

    return payload.data.flatMap((bookEntry) => {
        const book = bookEntry.book?.name_ar ?? bookEntry.book?.name_en ?? '';
        return (bookEntry.words ?? [])
            .filter((w): w is { text: string; meaning: string } =>
                typeof w.text === 'string' && w.text.trim() !== '' &&
                typeof w.meaning === 'string' && w.meaning.trim() !== ''
            )
            .map((w) => ({ text: w.text, meaning: w.meaning, book }));
    });
}

/**
 * Finds the best Arabic meaning entry matching the clicked Quranic word.
 * When the verse text is provided, entries are located in the verse so that
 * repeated words and multi-word phrases resolve to the right occurrence.
 * Single-word entries win over phrase entries, then shorter meanings are
 * preferred for the compact popover.
 */
export function findWordMeaning(
    entries: WordMeaning[],
    clickedWord: string,
    clickedIndex?: number,
    verseText?: string,
): WordMeaning | null {
    const targetVariants = addPrefixVariants(normalizeArabicWord(clickedWord));
    const targetCompactVariants = targetVariants
        .map((variant) => variant.replace(/\s+/g, ''))
        .filter((variant) => variant.length > 0);

    const canLocate = clickedIndex != null && clickedIndex >= 0 && !!verseText;
    const verseTokens = canLocate ? tokenize(verseText!) : [];
    const compactCache = new Map<string, Set<string>>();

    let best: { entry: WordMeaning; score: number } | null = null;

    for (const entry of entries) {
        const entryTokens = tokenize(entry.text);
        if (entryTokens.length === 0) continue;

        let score = -1;

        if (canLocate && verseTokens.length > 0) {
            const ranges = findEntryRanges(entryTokens, verseTokens, compactCache);
            if (ranges.length > 0) {
                const coversClickedWord = ranges.some(
                    ([start, end]) => clickedIndex! >= start && clickedIndex! <= end
                );
                // The entry belongs to another part of the verse: never reuse
                // its meaning for a different occurrence of the same word.
                if (!coversClickedWord) continue;
                const isSingleWord = entryTokens.length === 1 && ranges.some(
                    ([start, end]) => start === clickedIndex && end === clickedIndex
                );
                score = isSingleWord ? 4 : 3;
            }
        }

        if (score < 0) {
            const entryTokenVariants = new Set<string>();
            for (const token of entryTokens) {
                for (const variant of token) entryTokenVariants.add(variant);
            }
            const entryCompact = compactForms(entryTokens);

            if (targetVariants.some((variant) => entryTokenVariants.has(variant))) {
                score = 2;
            } else if (targetCompactVariants.some(
                (variant) => variant.length >= 3 &&
                    [...entryCompact].some((form) => form.includes(variant))
            )) {
                score = 1;
            }
        }

        if (score < 0) continue;

        if (
            !best ||
            score > best.score ||
            (score === best.score && entry.meaning.length < best.entry.meaning.length)
        ) {
            best = { entry, score };
        }
    }

    return best?.entry ?? null;
}

/**
 * Returns the word indices in a verse covered by any meaning entry, using
 * the same located-range matching as findWordMeaning. Used to underline
 * exactly the words that will resolve to a meaning when tapped.
 */
export function findMeaningWordIndices(entries: WordMeaning[], verseText: string): Set<number> {
    const verseTokens = tokenize(verseText);
    const compactCache = new Map<string, Set<string>>();
    const indices = new Set<number>();

    for (const entry of entries) {
        const entryTokens = tokenize(entry.text);
        if (entryTokens.length === 0) continue;
        for (const [start, end] of findEntryRanges(entryTokens, verseTokens, compactCache)) {
            for (let i = start; i <= end; i++) indices.add(i);
        }
    }

    return indices;
}
