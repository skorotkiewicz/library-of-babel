import type { Room } from './books';
import { fnv1a, mulberry32 } from './random';

export const BEATS_PER_BAR = 4;

export type PianoNote = { midi: number; beat: number; length: number; velocity: number };

// Am(add9), Fmaj7, Cmaj7, and G6, expressed as semitones above or below A2.
const chords = [
	{ bass: 0, voicing: [12, 15, 19, 14], melody: [24, 26, 27, 31, 36] },
	{ bass: -4, voicing: [8, 12, 15, 7], melody: [20, 24, 27, 31, 32] },
	{ bass: -9, voicing: [3, 7, 10, 14], melody: [19, 22, 26, 27, 31] },
	{ bass: -2, voicing: [10, 14, 17, 7], melody: [19, 22, 26, 29, 31] }
];

const contours = [
	[1, 3, 2],
	[1, 2, 4],
	[3, 1, 2],
	[2, 3, 1],
	[3, 2, 0]
];

const rhythms = [
	[
		[0.5, 1.1],
		[1.75, 0.85],
		[3, 0.7]
	],
	[
		[0.75, 0.65],
		[1.5, 1.1],
		[2.75, 0.95]
	],
	[
		[0.25, 1.35],
		[2, 0.4],
		[2.5, 1.15]
	],
	[
		[0.5, 0.6],
		[1.25, 0.6],
		[2, 1.7]
	]
];

const accompaniment = [
	{ beat: 0.13, length: 1.6, velocity: 0.36 },
	{ beat: 0.19, length: 1.45, velocity: 0.3 },
	{ beat: 1.5, length: 1.8, velocity: 0.32 },
	{ beat: 2.65, length: 1.05, velocity: 0.27 }
];
const tempos = [58, 60, 63, 66];

export function roomTheme({ q, r }: Room) {
	// Adjacent floors move by a fifth while keeping the piano in the same register.
	const offset = Number((((r * 7n + 5n) % 12n) + 12n) % 12n) - 5;
	const tonic = 45 + offset;
	const random = mulberry32(fnv1a(`${q},${r}|room-theme`));
	const bpm = tempos[Math.floor(random() * tempos.length)];
	const contourIndex = Math.floor(random() * contours.length);
	const rhythmIndex = Math.floor(random() * rhythms.length);

	const bars = Array.from({ length: 8 }, (_, bar): PianoNote[] => {
		const chord = chords[bar % chords.length];
		const notes: PianoNote[] = [{ midi: tonic + chord.bass, beat: 0, length: 2.6, velocity: 0.58 }];
		for (const [index, timing] of accompaniment.entries()) {
			notes.push({ midi: tonic + chord.voicing[index], ...timing });
		}

		if (bar === 7) {
			notes.push(
				{ midi: tonic + chord.melody[3], beat: 0.75, length: 0.85, velocity: 0.63 },
				{ midi: tonic + chord.melody[2], beat: 1.75, length: 1.5, velocity: 0.53 }
			);
		} else {
			const variation = bar % 4 === 2 ? 1 : 0;
			const contour = contours[(contourIndex + variation) % contours.length];
			const rhythm = rhythms[(rhythmIndex + variation) % rhythms.length];
			for (const [index, [beat, length]] of rhythm.entries()) {
				notes.push({
					midi: tonic + chord.melody[contour[index]],
					beat,
					length,
					velocity: 0.75 - index * 0.065
				});
			}
		}
		return notes.sort((a, b) => a.beat - b.beat);
	});

	return { tonic, bpm, bars };
}
