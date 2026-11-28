import {
	bookPageAtSlot,
	bookPageSlot,
	findTextInLibrary,
	naturalToSigned,
	normalizeLibrarySearchText,
	PAGE_SYMBOL_COUNT,
	PAGES_PER_ROOM,
	PAGES_PER_VOLUME,
	signedToNatural,
	type Book,
	type LibrarySearchMode
} from './books';

const prefix = '#book=';
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const digits = /^[A-Za-z0-9_-]+$/;
const modes: readonly LibrarySearchMode[] = ['characters', 'exact', 'words'];

export type BookSearchRecipe = { text: string; mode: LibrarySearchMode; firstLine: boolean };
type SharedBook = { book: Book; page: number; recipe?: BookSearchRecipe };

function encodeInteger(value: bigint) {
	let code = '';
	do {
		code = alphabet[Number(value & 63n)] + code;
		value >>= 6n;
	} while (value > 0n);
	return code;
}

function decodeInteger(code: string) {
	let value = 0n;
	for (const digit of code) value = (value << 6n) | BigInt(alphabet.indexOf(digit));
	return value;
}

export function bookShareHash(book: Book, page: number, recipe?: BookSearchRecipe) {
	const coordinates = [
		'p1',
		encodeInteger(signedToNatural(book.q)),
		encodeInteger(signedToNatural(book.r)),
		encodeInteger(bookPageSlot(book, page))
	].join('.');
	if (!recipe) return prefix + coordinates;

	const flags = modes.indexOf(recipe.mode) * 2 + Number(recipe.firstLine);
	const query = btoa(recipe.text).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
	const search = `s1.${alphabet[flags]}.${encodeInteger(BigInt(page - 1))}.${query}`;
	return prefix + (search.length < coordinates.length ? search : coordinates);
}

export function readBookShare(hash: string): SharedBook | null {
	if (!hash.startsWith(prefix)) return null;
	const [version, first, second, third, extra] = hash.slice(prefix.length).split('.', 5);
	if (
		extra !== undefined ||
		!digits.test(first ?? '') ||
		!digits.test(second ?? '') ||
		!digits.test(third ?? '')
	) {
		return null;
	}

	if (version === 'p1') {
		if (third.length > 4) return null;
		const slot = decodeInteger(third);
		if (slot >= PAGES_PER_ROOM) return null;
		return bookPageAtSlot(
			{
				q: naturalToSigned(decodeInteger(first)),
				r: naturalToSigned(decodeInteger(second))
			},
			slot
		);
	}

	if (
		version !== 's1' ||
		first.length !== 1 ||
		second.length > 2 ||
		third.length > Math.ceil((PAGE_SYMBOL_COUNT * 4) / 3)
	) {
		return null;
	}
	const flags = alphabet.indexOf(first);
	const mode = modes[flags >> 1];
	const page = Number(decodeInteger(second)) + 1;
	if (!mode || page > PAGES_PER_VOLUME) return null;
	const firstLine = Boolean(flags & 1);

	try {
		const text = atob(third.replaceAll('-', '+').replaceAll('_', '/'));
		const normalized = normalizeLibrarySearchText(text);
		if (normalized.error || normalized.text !== text) return null;
		const { book } = findTextInLibrary(text, mode, firstLine);
		return { book, page, recipe: { text, mode, firstLine } };
	} catch {
		return null;
	}
}
