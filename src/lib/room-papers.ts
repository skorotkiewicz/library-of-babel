import type { Room } from './books';
import { fnv1a, mulberry32 } from './random';

export const tableDocumentTitles = {
	welcome: 'Welcome note',
	newspaper: 'The Library Gazette',
	guestbook: 'Guestbook'
};

export type TableDocumentKind = keyof typeof tableDocumentTitles;

const notes = [
	'Take any book you like. Please leave the shelves in the order you found them.',
	'The lamp over the table is meant to stay lit. If it goes out, wait a moment.',
	'If you find a passage worth keeping, copy its address before you leave.',
	'Feel free to rest here. The next room will still be there when you stand up.',
	'Please return borrowed books to this room, even if the next room looks the same.',
	'Some readers come back to the same table for years. They say a familiar chair helps.'
];

const reports = [
	{
		title: 'A book cart returns empty',
		body: (hour: number) =>
			`The cart came back on its own ${hour} minutes after the evening round. Its wheels were warm. The attendant on duty has asked for the same cart tomorrow.`
	},
	{
		title: 'Readers dispute a sunrise',
		body: (count: number) =>
			`${count} readers reported sunlight on a shelf this morning. They agreed on the time and disagreed on the direction. The window has yet to be located.`
	},
	{
		title: 'A quiet hour becomes permanent',
		body: 'Staff intended to set aside one hour for silent reading. The sign is still up. Nobody has been able to find the clock it referred to.'
	},
	{
		title: 'An index points back to itself',
		body: (count: number) =>
			`An index was withdrawn after all ${count} entries referred readers to its first page. A replacement is available at the same address.`
	},
	{
		title: 'The west lamp is back in service',
		body: 'The maintenance clerk found a note tucked into the fitting. It thanked her for a repair she had not yet made.'
	},
	{
		title: 'A second set of footprints',
		body: 'A cleaner found two sets of prints in fresh dust. The second set followed the first until they both stopped at a shelf.'
	},
	{
		title: 'A request for the last page',
		body: (count: number) =>
			`A reader has asked to see the last page in the library for the ${count}th time. Staff have agreed to forward the request to the next room.`
	},
	{
		title: 'Unclaimed property at the desk',
		body: 'The lost property desk has a brass key, a folded map, and a bookmark with tomorrow’s date. Readers must describe an item to claim it.'
	}
];

export function roomPapers(room: Room) {
	const random = mulberry32(fnv1a(`${room.q},${room.r}|table-papers`));
	const note = notes[Math.floor(random() * notes.length)];
	const localReports = [...reports];
	const articles = Array.from({ length: 3 }, () => {
		const index = Math.floor(random() * localReports.length);
		const report = localReports.splice(index, 1)[0];
		const detail = 4 + Math.floor(random() * 7);
		return {
			title: report.title,
			body: typeof report.body === 'string' ? report.body : report.body(detail)
		};
	});
	return { note, articles };
}
