import type { QuoteRotation } from "./types";

export interface Quote {
	text: string;
	/** Optional attribution, taken from a trailing " — Author" or " -- Author". */
	source?: string;
}

/**
 * Reads a quote note into individual entries.
 *
 * Two shapes are accepted, so you can keep the file however you already write:
 *   - one entry per line (bullets, blockquotes and blank lines are tolerated)
 *   - multi-line entries separated by a `---` rule
 *
 * Headings and YAML frontmatter are ignored, so a quote file can still be a
 * normal note with a title at the top.
 */
export function parseQuotes(raw: string): Quote[] {
	const body = stripFrontmatter(raw).trim();
	if (!body) return [];

	const hasRules = /^---\s*$/m.test(body);
	const blocks = hasRules ? body.split(/^---\s*$/m) : body.split("\n");

	const quotes: Quote[] = [];
	for (const block of blocks) {
		const text = block
			.split("\n")
			.map((line) =>
				line
					.replace(/^\s*[-*+]\s+/, "") // list marker
					.replace(/^\s*>\s?/, "") // blockquote marker
					.trim(),
			)
			.filter((line) => line && !/^#{1,6}\s/.test(line))
			.join(" ")
			.trim();

		if (text) quotes.push(splitSource(text));
	}
	return quotes;
}

/**
 * Splits a trailing attribution. Only an em dash or a double hyphen counts —
 * a single hyphen appears mid-sentence far too often to be a safe delimiter.
 */
function splitSource(line: string): Quote {
	const idx = Math.max(line.lastIndexOf(" — "), line.lastIndexOf(" -- "));
	if (idx <= 0) return { text: line };

	const source = line
		.slice(idx)
		.replace(/^\s*(—|--)\s*/, "")
		.trim();

	return source ? { text: line.slice(0, idx).trim(), source } : { text: line };
}

/**
 * Chooses which quote to show. `offset` advances the selection so clicking can
 * step through the file without changing the mode.
 */
export function pickQuote(
	quotes: Quote[],
	rotation: QuoteRotation,
	offset = 0,
): Quote | null {
	if (!quotes.length) return null;

	if (rotation === "random") {
		return quotes[Math.floor(Math.random() * quotes.length)];
	}

	// Whole days since the epoch, in local time, so it turns over at midnight.
	const now = new Date();
	const days = Math.floor(
		new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 86_400_000,
	);
	return quotes[(((days + offset) % quotes.length) + quotes.length) % quotes.length];
}

/** Drops a leading YAML frontmatter block. */
function stripFrontmatter(text: string): string {
	if (!text.startsWith("---")) return text;
	const close = text.indexOf("\n---", 3);
	if (close < 0) return text;
	const lineEnd = text.indexOf("\n", close + 1);
	return lineEnd < 0 ? "" : text.slice(lineEnd + 1);
}

/**
 * The note written by "Starter quote file" in settings. Quotes are public
 * domain; the affirmations are original to this plugin. One per line, with
 * " — Author" for attribution, so it doubles as an example of the format.
 */
export const STARTER_QUOTES = `# Quotes

- Write it on your heart that every day is the best day in the year. — Ralph Waldo Emerson
- Nothing can bring you peace but yourself. — Ralph Waldo Emerson
- Adopt the pace of nature: her secret is patience. — Ralph Waldo Emerson
- We suffer more often in imagination than in reality. — Seneca
- While we are postponing, life speeds by. — Seneca
- It is not that we have a short time to live, but that we waste a lot of it. — Seneca
- Begin at once to live, and count each separate day as a separate life. — Seneca
- Very little is needed to make a happy life. — Marcus Aurelius
- Waste no more time arguing about what a good man should be. Be one. — Marcus Aurelius
- First say to yourself what you would be; and then do what you have to do. — Epictetus
- No man is free who is not master of himself. — Epictetus
- Our life is frittered away by detail. Simplify, simplify. — Henry David Thoreau
- Do what you can, with what you have, where you are. — Theodore Roosevelt
- The journey of a thousand miles begins with a single step. — Lao Tzu
- Well begun is half done. — Aristotle

- I am allowed to start small.
- Today, I'll do the next right thing.
- My pace is still progress.
- I can rest without quitting.
- I'm learning, and that's enough for today.
- Done is better than perfect.
- I choose what matters and let the rest go.
- One note at a time, I'm building something.
- I trust myself to figure it out.
- It's okay to change my mind.
- Small steps still move me forward.
- I don't have to have it all figured out to begin.
`;
