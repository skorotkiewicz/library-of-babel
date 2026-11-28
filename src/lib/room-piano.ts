import { Context, FMSynth, PolySynth } from 'tone/build/esm/classes.js';
import type { Room } from './books';
import { BEATS_PER_BAR, roomTheme } from './room-theme';

export function createPianoPlayer(audio: AudioContext) {
	// The instruments share the native context that already plays footsteps and ambience.
	const context = new Context({ context: audio, clockSource: 'timeout' });

	function play(output: AudioNode, room: Room) {
		const { bars, bpm } = roomTheme(room);
		const secondsPerBeat = 60 / bpm;
		const barSeconds = BEATS_PER_BAR * secondsPerBeat;
		const piano = new PolySynth({
			context,
			voice: FMSynth,
			maxPolyphony: 16,
			volume: -13,
			options: {
				harmonicity: 2.01,
				modulationIndex: 1.65,
				oscillator: { type: 'sine' },
				modulation: { type: 'sine' },
				envelope: { attack: 0.008, decay: 0.56, sustain: 0.17, release: 0.82 },
				modulationEnvelope: { attack: 0.004, decay: 0.2, sustain: 0.06, release: 0.35 }
			}
		});
		piano.connect(output);

		let barIndex = 0;
		let nextBar = context.now() + 0.03;
		let timer: number;

		function scheduleBar() {
			const start = Math.max(nextBar, context.now());
			for (const note of bars[barIndex]) {
				piano.triggerAttackRelease(
					440 * 2 ** ((note.midi - 69) / 12),
					note.length * secondsPerBeat,
					start + note.beat * secondsPerBeat,
					note.velocity
				);
			}
			barIndex = (barIndex + 1) % bars.length;
			nextBar = start + barSeconds;
			timer = context.setTimeout(scheduleBar, Math.max(0, nextBar - context.now() - 0.18));
		}
		scheduleBar();

		function stop() {
			context.clearTimeout(timer);
		}

		return {
			stop,
			dispose() {
				stop();
				piano.dispose();
			}
		};
	}

	return { play, dispose: () => context.dispose() };
}
