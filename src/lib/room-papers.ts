import {
	BOOK_WALL_COUNT,
	makeTitle,
	PAGES_PER_VOLUME,
	SHELVES_PER_WALL,
	VOLUMES_PER_SHELF,
	type Book,
	type Room
} from './books';
import { fnv1a, mulberry32 } from './random';

export const tableDocumentTitles = {
	welcome: 'Welcome note',
	newspaper: 'The Library Gazette',
	guestbook: 'Guestbook'
};

export type TableDocumentKind = keyof typeof tableDocumentTitles;

export type GazetteClipping = {
	book: Book;
	page: number;
};

export function roomGazette({ q, r }: Room): GazetteClipping[] {
	const random = mulberry32(fnv1a(`${q},${r}|gazette`));
	const volumesPerWall = SHELVES_PER_WALL * VOLUMES_PER_SHELF;
	const volumes = Array.from({ length: BOOK_WALL_COUNT * volumesPerWall }, (_, index) => index);
	return Array.from({ length: 3 }, () => {
		const [index] = volumes.splice(Math.floor(random() * volumes.length), 1);
		const wall = Math.floor(index / volumesPerWall) + 1;
		const shelf = Math.floor((index % volumesPerWall) / VOLUMES_PER_SHELF) + 1;
		const volume = (index % VOLUMES_PER_SHELF) + 1;
		const page = Math.floor(random() * PAGES_PER_VOLUME) + 1;
		const title = makeTitle(`${q},${r},${wall},${shelf},${volume}`);
		return { book: { q, r, wall, shelf, volume, title }, page };
	});
}
