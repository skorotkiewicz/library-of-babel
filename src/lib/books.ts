import { generate as randomWords } from 'random-words';
import { clamp, parseIntSafe } from './numbers';
import { fnv1a, mulberry32 } from './random';

export const SHELVES_PER_WALL = 5;
export const VOLUMES_PER_SHELF = 32;
export const PAGES_PER_VOLUME = 410;
export const BOOK_WALL_COUNT = 4;
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz, .';
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const PAGE_LINE_COUNT = 40;
export const PAGE_COLUMN_COUNT = 80;
export const PAGE_SYMBOL_COUNT = PAGE_LINE_COUNT * PAGE_COLUMN_COUNT;
const PAGE_RADIX = BigInt(ALPHABET.length);
const PAGE_HALF_SYMBOL_COUNT = PAGE_SYMBOL_COUNT / 2;
const PAGE_HALF_SPACE = PAGE_RADIX ** BigInt(PAGE_HALF_SYMBOL_COUNT);
const PAGE_SPACE = PAGE_HALF_SPACE * PAGE_HALF_SPACE;
export const PAGES_PER_ROOM = BigInt(
	BOOK_WALL_COUNT * SHELVES_PER_WALL * VOLUMES_PER_SHELF * PAGES_PER_VOLUME
);
const PAGE_LCG_A = PAGE_SPACE - (1n << 1024n) + 2n;
const PAGE_LCG_C = PAGE_SPACE - (1n << 768n) + 2n;
const PAGE_FEISTEL_KEYS = [
	0x9e3779b97f4a7c15n,
	0xbf58476d1ce4e5b9n,
	0x94d049bb133111ebn,
	0x2545f4914f6cdd1dn,
	0xda942042e4dd58b5n
];

export type Room = {
	q: bigint;
	r: bigint;
};

export type Book = Room & {
	wall: number;
	shelf: number;
	volume: number;
	title: string;
};

export type LibrarySearchMode = 'characters' | 'exact' | 'words';

type LibrarySearchResult = {
	book: Book;
	page: number;
};

let pageLcgAInverse: bigint | null = null;

export function makeTitle(address: string) {
	const random = mulberry32(fnv1a(`${address}|title`));
	const words = 1 + Math.floor(random() * 3);
	const output: string[] = [];
	for (let word = 0; word < words; word++) {
		const length = 3 + Math.floor(random() * 6);
		let text = '';
		for (let letter = 0; letter < length; letter++) {
			text += LETTERS[Math.floor(random() * LETTERS.length)];
		}
		output.push(text);
	}
	return output.join(' ');
}

export function generatePageText(book: Book, page: number) {
	let state = permutePageState(pageAddressIndex(book, page));
	const lines: string[] = [];
	for (let line = 0; line < PAGE_LINE_COUNT; line++) {
		let text = '';
		for (let column = 0; column < PAGE_COLUMN_COUNT; column++) {
			const index = Number(state % PAGE_RADIX);
			text += ALPHABET[index];
			state /= PAGE_RADIX;
		}
		lines.push(text);
	}
	return lines.join('\n');
}

function pageAddressIndex(book: Book, page: number) {
	const roomIndex = cantorPair(signedToNatural(book.q), signedToNatural(book.r));
	return (roomIndex * PAGES_PER_ROOM + bookPageSlot(book, page)) % PAGE_SPACE;
}

export function bookPageSlot(book: Book, page: number) {
	const wallIndex = BigInt(book.wall - 1);
	const shelfIndex = BigInt(book.shelf - 1);
	const volumeIndex = BigInt(book.volume - 1);
	const pageIndex = BigInt(clamp(parseIntSafe(page, 1), 1, PAGES_PER_VOLUME) - 1);
	return (
		((wallIndex * BigInt(SHELVES_PER_WALL) + shelfIndex) * BigInt(VOLUMES_PER_SHELF) +
			volumeIndex) *
			BigInt(PAGES_PER_VOLUME) +
		pageIndex
	);
}

export function findTextInLibrary(
	text: string,
	mode: LibrarySearchMode = 'characters',
	startOnFirstLine = false
) {
	const spare = PAGE_SYMBOL_COUNT - text.length;
	const offset = mode === 'exact' || startOnFirstLine ? 0 : searchOffset(text, spare);
	const pageText = buildSearchPage(text, mode, offset, spare);
	const pageState = encodeSearchPageState(pageText);
	return { ...decodePageAddress(invertPageState(pageState)), offset };
}

function searchOffset(text: string, spare: number) {
	if (spare < 2) return 0;
	const margin = Math.max(1, Math.floor(spare / 4));
	const random = mulberry32(fnv1a(`${text}|search-offset`));
	return margin + Math.floor(random() * (spare - 2 * margin + 1));
}

function buildSearchPage(text: string, mode: LibrarySearchMode, offset: number, spare: number) {
	if (mode === 'exact') return text.padEnd(PAGE_SYMBOL_COUNT, ' ');
	if (mode === 'words') {
		const suffixLength = spare - offset;
		const prefix = offset ? wordPadding(offset - 1, `${text}|before`) + ' ' : '';
		const suffix = suffixLength ? ' ' + wordPadding(suffixLength - 1, `${text}|after`) : '';
		return prefix + text + suffix;
	}

	const random = mulberry32(fnv1a(`${text}|search-fill`));
	const filler = Array.from(
		{ length: spare },
		() => ALPHABET[Math.floor(random() * ALPHABET.length)]
	).join('');
	return filler.slice(0, offset) + text + filler.slice(offset);
}

function wordPadding(length: number, seed: string) {
	if (length === 0) return '';
	const words = randomWords({ exactly: Math.ceil(length / 2), minLength: 2, join: ' ', seed });
	if (words.length <= length) return words.padEnd(length, ' ');
	const end = words[length] === ' ' ? length : words.lastIndexOf(' ', length - 1);
	return words.slice(0, Math.max(0, end)).padEnd(length, ' ');
}

function encodeSearchPageState(pageText: string) {
	let state = 0n;
	let place = 1n;

	for (let position = 0; position < PAGE_SYMBOL_COUNT; position++) {
		const index = BigInt(ALPHABET.indexOf(pageText[position]));
		state += index * place;
		place *= PAGE_RADIX;
	}

	return state;
}

function permutePageState(index: bigint) {
	let state = (PAGE_LCG_A * index + PAGE_LCG_C) % PAGE_SPACE;
	let left = state / PAGE_HALF_SPACE;
	let right = state % PAGE_HALF_SPACE;

	for (const key of PAGE_FEISTEL_KEYS) {
		const mixed = positiveMod(left + pageRoundFunction(right, key), PAGE_HALF_SPACE);
		left = right;
		right = mixed;
	}

	return left * PAGE_HALF_SPACE + right;
}

function invertPageState(pageState: bigint) {
	let left = pageState / PAGE_HALF_SPACE;
	let right = pageState % PAGE_HALF_SPACE;

	for (let index = PAGE_FEISTEL_KEYS.length - 1; index >= 0; index--) {
		const key = PAGE_FEISTEL_KEYS[index];
		const previousLeft = positiveMod(right - pageRoundFunction(left, key), PAGE_HALF_SPACE);
		right = left;
		left = previousLeft;
	}

	const lcgState = left * PAGE_HALF_SPACE + right;
	return positiveMod(
		getPageLcgAInverse() * positiveMod(lcgState - PAGE_LCG_C, PAGE_SPACE),
		PAGE_SPACE
	);
}

function decodePageAddress(index: bigint): LibrarySearchResult {
	const [q, r] = cantorUnpair(index / PAGES_PER_ROOM);
	return bookPageAtSlot({ q: naturalToSigned(q), r: naturalToSigned(r) }, index % PAGES_PER_ROOM);
}

export function bookPageAtSlot({ q, r }: Room, bookPageIndex: bigint): LibrarySearchResult {
	const page = Number(bookPageIndex % BigInt(PAGES_PER_VOLUME)) + 1;
	bookPageIndex /= BigInt(PAGES_PER_VOLUME);
	const volume = Number(bookPageIndex % BigInt(VOLUMES_PER_SHELF)) + 1;
	bookPageIndex /= BigInt(VOLUMES_PER_SHELF);
	const shelf = Number(bookPageIndex % BigInt(SHELVES_PER_WALL)) + 1;
	bookPageIndex /= BigInt(SHELVES_PER_WALL);
	const wall = Number(bookPageIndex) + 1;

	const book = {
		type: 'book' as const,
		q,
		r,
		wall,
		shelf,
		volume,
		title: makeTitle(`${q},${r},${wall},${shelf},${volume}`)
	};

	return { book, page };
}

function pageRoundFunction(value: bigint, key: bigint) {
	let mixed = positiveMod(value + key, PAGE_HALF_SPACE);
	mixed = positiveMod(mixed * (PAGE_LCG_A % PAGE_HALF_SPACE) + PAGE_LCG_C + key, PAGE_HALF_SPACE);
	mixed ^= mixed >> 97n;
	mixed = positiveMod(mixed * 0x9e3779b97f4a7c15n + key, PAGE_HALF_SPACE);
	mixed ^= mixed >> 53n;
	return positiveMod(mixed, PAGE_HALF_SPACE);
}

function getPageLcgAInverse() {
	pageLcgAInverse ??= modularInverse(PAGE_LCG_A, PAGE_SPACE);
	return pageLcgAInverse;
}

function modularInverse(value: bigint, modulus: bigint) {
	let previousCoefficient = 0n;
	let coefficient = 1n;
	let previousRemainder = modulus;
	let remainder = positiveMod(value, modulus);

	while (remainder !== 0n) {
		const quotient = previousRemainder / remainder;
		[previousCoefficient, coefficient] = [
			coefficient,
			previousCoefficient - quotient * coefficient
		];
		[previousRemainder, remainder] = [remainder, previousRemainder - quotient * remainder];
	}

	if (previousRemainder !== 1n) {
		throw new Error('Page permutation is not invertible.');
	}

	return positiveMod(previousCoefficient, modulus);
}

export function signedToNatural(value: bigint) {
	return value >= 0n ? value * 2n : -value * 2n - 1n;
}

export function naturalToSigned(value: bigint) {
	return value % 2n === 0n ? value / 2n : -(value + 1n) / 2n;
}

function cantorPair(a: bigint, b: bigint) {
	const sum = a + b;
	return (sum * (sum + 1n)) / 2n + b;
}

function cantorUnpair(value: bigint): [bigint, bigint] {
	const diagonal = (integerSqrt(8n * value + 1n) - 1n) / 2n;
	const diagonalStart = (diagonal * (diagonal + 1n)) / 2n;
	const b = value - diagonalStart;
	return [diagonal - b, b];
}

function integerSqrt(value: bigint) {
	if (value < 0n) throw new Error('Cannot take square root of a negative bigint.');
	if (value < 2n) return value;

	let estimate = 1n << BigInt(Math.ceil(value.toString(2).length / 2));
	while (true) {
		const next = (estimate + value / estimate) >> 1n;
		if (next >= estimate) return estimate;
		estimate = next;
	}
}

function positiveMod(value: bigint, modulus: bigint) {
	const result = value % modulus;
	return result >= 0n ? result : result + modulus;
}

export function normalizeLibrarySearchText(input: string) {
	const text = [...input.toLowerCase().replace(/\s/g, ' ')]
		.filter((character) => ALPHABET.includes(character))
		.join('')
		.replace(/ +/g, ' ')
		.trim();
	if (!text) return { text, error: 'Enter a letter, comma, or period to search.' };
	if (text.length > PAGE_SYMBOL_COUNT) {
		return { text, error: `Search text must fit within ${PAGE_SYMBOL_COUNT} symbols.` };
	}

	return { text, error: '' };
}

export function bookAddressString(book: Book, page: number) {
	const s = -book.q - book.r;
	return `hex(q:${book.q}, r:${book.r}, s:${s}) / wall:${book.wall} / shelf:${book.shelf} / volume:${book.volume} / page:${page}`;
}

export function compactBookAddressString(book: Book, page: number) {
	const s = -book.q - book.r;
	return `hex(q:${formatCoordinatePrefix(book.q)}, r:${formatCoordinatePrefix(
		book.r
	)}, s:${formatCoordinatePrefix(s)}) / wall:${book.wall} / shelf:${book.shelf} / volume:${book.volume} / page:${page}`;
}

function formatCoordinatePrefix(value: bigint, digits = 3) {
	const text = value.toString();
	const sign = text.startsWith('-') ? '-' : '';
	const unsigned = sign ? text.slice(1) : text;
	if (unsigned.length <= digits) return text;
	return `${sign}${unsigned.slice(0, digits)}...`;
}
