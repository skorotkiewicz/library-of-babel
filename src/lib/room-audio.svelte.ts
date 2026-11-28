import type { Room } from './books';
import { fnv1a, mulberry32 } from './random';

const ROOM_AUDIO_MASTER_LEVEL = 0.24;
const ROOM_AUDIO_FADE_SECONDS = 1.4;
const ROOM_AUDIO_SCALES = [
	[0, 2, 3, 5, 7, 10],
	[0, 2, 4, 7, 9],
	[0, 3, 5, 6, 7, 10],
	[0, 2, 5, 7, 9],
	[0, 2, 4, 6, 8, 10]
];

type RoomAudioLayer = {
	input: GainNode;
	output: GainNode;
	timers: number[];
	nodes: Set<AudioNode>;
	sources: Set<AudioScheduledSourceNode>;
	stopped: boolean;
};

type RoomAudioPalette = {
	scale: number[];
	rootMidi: number;
	noteSeconds: number;
	motif: number[];
	panPhase: number;
};

export function createRoomAudio(getRoom: () => Room, showToast: (message: string) => void) {
	let audioEnabled = $state(false);
	let footstepsEnabled = $state(true);
	let audioStatus = $state<'off' | 'starting' | 'on' | 'unavailable'>('off');

	let audioContext: AudioContext | null = null;
	let audioMaster: GainNode | null = null;
	let footstepBuffer: AudioBuffer | null = null;
	let roomAudioLayer: RoomAudioLayer | null = null;

	function toggleRoomAudio() {
		if (audioStatus === 'starting' || audioStatus === 'unavailable') return;

		if (audioEnabled) {
			audioEnabled = false;
			audioStatus = 'off';
			fadeAudioMaster(0, 0.45);
			if (roomAudioLayer) {
				stopRoomAudioLayer(roomAudioLayer, 0.7);
				roomAudioLayer = null;
			}
			showToast('Room audio muted.');
			return;
		}

		audioEnabled = true;
		audioStatus = 'starting';
		void startRoomAudio();
	}

	async function startRoomAudio() {
		const context = ensureAudioContext();
		if (!context || !audioMaster) {
			audioEnabled = false;
			audioStatus = 'unavailable';
			showToast('Audio is not available here.');
			return;
		}

		try {
			await context.resume();
		} catch {
			audioEnabled = false;
			audioStatus = 'off';
			showToast('Audio could not start.');
			return;
		}

		audioStatus = 'on';
		fadeAudioMaster(ROOM_AUDIO_MASTER_LEVEL, 0.65);
		transitionRoomAudio(getRoom());
		showToast('Room audio on.');
	}

	function startFootsteps() {
		if (!footstepsEnabled) return;
		try {
			const context = ensureAudioContext();
			if (context && context.state !== 'running') void context.resume().catch(() => undefined);
		} catch {
			// Movement works when a browser cannot create a Web Audio context.
		}
	}

	function toggleFootsteps() {
		footstepsEnabled = !footstepsEnabled;
		if (footstepsEnabled) startFootsteps();
	}

	function playFootstep(sprinting: boolean) {
		const context = audioContext;
		if (!footstepsEnabled || !context || context.state !== 'running') return;
		const now = context.currentTime;
		const duration = 0.12;
		const step = context.createBufferSource();
		footstepBuffer ??= createNoiseBuffer(context, duration, Math.random);
		step.buffer = footstepBuffer;
		const filter = context.createBiquadFilter();
		filter.type = 'lowpass';
		filter.frequency.value = 325;
		const gain = context.createGain();
		gain.gain.setValueAtTime((sprinting ? 0.36 : 0.29) * 0.68, now);
		gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
		step.connect(filter);
		filter.connect(gain);
		gain.connect(context.destination);
		step.onended = () => {
			step.disconnect();
			filter.disconnect();
			gain.disconnect();
		};
		step.start(now);
		step.stop(now + duration);
	}

	function ensureAudioContext() {
		if (audioContext && audioContext.state !== 'closed') return audioContext;

		const browserWindow = window as Window &
			typeof globalThis & { webkitAudioContext?: typeof AudioContext };
		const AudioContextCtor = browserWindow.AudioContext ?? browserWindow.webkitAudioContext;
		if (!AudioContextCtor) return null;

		audioContext = new AudioContextCtor();
		audioMaster = audioContext.createGain();
		audioMaster.gain.value = 0;
		audioMaster.connect(audioContext.destination);
		return audioContext;
	}

	function fadeAudioMaster(level: number, seconds: number) {
		if (!audioContext || !audioMaster) return;
		const now = audioContext.currentTime;
		audioMaster.gain.cancelScheduledValues(now);
		audioMaster.gain.setTargetAtTime(level, now, Math.max(0.03, seconds / 3));
	}

	function transitionRoomAudio(room: Room) {
		if (!audioEnabled || audioStatus !== 'on') return;
		const context = ensureAudioContext();
		if (!context || !audioMaster) return;

		const previous = roomAudioLayer;
		const next = createRoomAudioLayer(room);

		const now = context.currentTime;
		next.output.gain.setValueAtTime(0, now);
		next.output.gain.linearRampToValueAtTime(1, now + ROOM_AUDIO_FADE_SECONDS);
		if (previous) stopRoomAudioLayer(previous, ROOM_AUDIO_FADE_SECONDS);
	}

	function createRoomAudioLayer(room: Room): RoomAudioLayer {
		if (!audioContext || !audioMaster) throw new Error('Audio context is not ready.');

		const address = `${room.q},${room.r}`;
		const random = mulberry32(fnv1a(`${address}|audio`));
		const textureRandom = mulberry32(fnv1a(`${address}|audio-texture`));
		const impulseRandom = mulberry32(fnv1a(`${address}|audio-impulse`));
		const layer: RoomAudioLayer = {
			input: audioContext.createGain(),
			output: audioContext.createGain(),
			timers: [],
			nodes: new Set(),
			sources: new Set(),
			stopped: false
		};
		rememberAudioNode(layer, layer.input);
		rememberAudioNode(layer, layer.output);

		const dry = rememberAudioNode(layer, audioContext.createGain());
		const wet = rememberAudioNode(layer, audioContext.createGain());
		const reverb = rememberAudioNode(layer, audioContext.createConvolver());
		dry.gain.value = 0.82;
		wet.gain.value = 0.28 + random() * 0.16;
		reverb.buffer = createRoomImpulse(audioContext, impulseRandom, 2.5 + random() * 1.6, 2.2);

		layer.input.connect(dry);
		dry.connect(layer.output);
		layer.input.connect(reverb);
		reverb.connect(wet);
		wet.connect(layer.output);
		layer.output.connect(audioMaster);

		const palette = createRoomAudioPalette(random);
		startRoomDrone(layer, palette, random);
		startRoomAir(layer, textureRandom);
		roomAudioLayer = layer;
		scheduleRoomMelody(layer, palette, random);
		schedulePaperTexture(layer, textureRandom);
		return layer;
	}

	function createRoomAudioPalette(random: () => number): RoomAudioPalette {
		const scale =
			ROOM_AUDIO_SCALES[Math.floor(random() * ROOM_AUDIO_SCALES.length)] ?? ROOM_AUDIO_SCALES[0];
		const motifLength = 5 + Math.floor(random() * 5);
		const motif: number[] = [];
		for (let index = 0; index < motifLength; index++) {
			motif.push(Math.floor(random() * scale.length));
		}

		return {
			scale,
			rootMidi: 38 + Math.floor(random() * 17),
			noteSeconds: 3.6 + random() * 2.9,
			motif,
			panPhase: random() * Math.PI * 2
		};
	}

	function startRoomDrone(layer: RoomAudioLayer, palette: RoomAudioPalette, random: () => number) {
		if (!audioContext) return;

		const filter = rememberAudioNode(layer, audioContext.createBiquadFilter());
		const panner = rememberAudioNode(layer, audioContext.createStereoPanner());
		filter.type = 'lowpass';
		filter.frequency.value = 620 + random() * 520;
		filter.Q.value = 0.58;
		panner.pan.value = -0.18 + random() * 0.36;
		filter.connect(panner);
		panner.connect(layer.input);

		const baseFrequency = midiToFrequency(palette.rootMidi - 12);
		const partials: { ratio: number; gain: number; type: OscillatorType }[] = [
			{ ratio: 0.5, gain: 0.028, type: 'sine' },
			{ ratio: 0.75, gain: 0.014, type: 'triangle' },
			{ ratio: 1, gain: 0.009, type: 'sine' }
		];

		for (const partial of partials) {
			const oscillator = audioContext.createOscillator();
			const gain = audioContext.createGain();
			oscillator.type = partial.type;
			oscillator.frequency.value = baseFrequency * partial.ratio;
			oscillator.detune.value = (random() - 0.5) * 8;
			gain.gain.value = partial.gain;
			oscillator.connect(gain);
			gain.connect(filter);
			trackAudioSource(layer, oscillator, [gain]);
			oscillator.start();
		}

		const lfo = audioContext.createOscillator();
		const lfoGain = audioContext.createGain();
		lfo.type = 'sine';
		lfo.frequency.value = 0.012 + random() * 0.025;
		lfoGain.gain.value = 0.16 + random() * 0.18;
		lfo.connect(lfoGain);
		lfoGain.connect(panner.pan);
		trackAudioSource(layer, lfo, [lfoGain]);
		lfo.start();
	}

	function startRoomAir(layer: RoomAudioLayer, random: () => number) {
		if (!audioContext) return;

		const source = audioContext.createBufferSource();
		const filter = audioContext.createBiquadFilter();
		const gain = audioContext.createGain();
		const panner = audioContext.createStereoPanner();
		source.buffer = createNoiseBuffer(audioContext, 3, random);
		source.loop = true;
		filter.type = 'bandpass';
		filter.frequency.value = 700 + random() * 1400;
		filter.Q.value = 0.45 + random() * 0.75;
		gain.gain.value = 0.0045 + random() * 0.0045;
		panner.pan.value = -0.28 + random() * 0.56;
		source.connect(filter);
		filter.connect(gain);
		gain.connect(panner);
		panner.connect(layer.input);
		trackAudioSource(layer, source, [filter, gain, panner]);
		source.start();
	}

	function scheduleRoomMelody(
		layer: RoomAudioLayer,
		palette: RoomAudioPalette,
		random: () => number,
		step = 0
	) {
		if (layer.stopped || roomAudioLayer !== layer || !audioEnabled) return;
		const wait =
			(step === 0 ? 0.35 + random() * 0.75 : palette.noteSeconds * (0.75 + random() * 0.5)) * 1000;
		const timer = window.setTimeout(() => {
			playRoomNote(layer, palette, random, step);
			scheduleRoomMelody(layer, palette, random, step + 1);
		}, wait);
		layer.timers.push(timer);
	}

	function playRoomNote(
		layer: RoomAudioLayer,
		palette: RoomAudioPalette,
		random: () => number,
		step: number
	) {
		const degree = palette.motif[step % palette.motif.length] ?? 0;
		const octave = random() > 0.72 ? 12 : 0;
		const midi = palette.rootMidi + palette.scale[degree] + octave;
		const pan = Math.sin(palette.panPhase + step * 1.37) * (0.38 + random() * 0.22);
		const duration = 2.2 + random() * 2.6;
		playSoftTone(layer, midiToFrequency(midi), duration, pan, 0.017 + random() * 0.013);

		if (step % 4 === 0) {
			playSoftTone(
				layer,
				midiToFrequency(palette.rootMidi - 12),
				duration + 1.4,
				-pan * 0.45,
				0.008
			);
		}
	}

	function playSoftTone(
		layer: RoomAudioLayer,
		frequency: number,
		duration: number,
		pan: number,
		peak: number
	) {
		if (!audioContext || layer.stopped) return;

		const start = audioContext.currentTime + 0.03;
		const oscillator = audioContext.createOscillator();
		const filter = audioContext.createBiquadFilter();
		const gain = audioContext.createGain();
		const panner = audioContext.createStereoPanner();
		oscillator.type = 'sine';
		oscillator.frequency.setValueAtTime(frequency, start);
		filter.type = 'lowpass';
		filter.frequency.setValueAtTime(1500 + frequency * 0.9, start);
		filter.Q.value = 0.52;
		gain.gain.setValueAtTime(0.0001, start);
		gain.gain.linearRampToValueAtTime(peak, start + 0.12);
		gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
		panner.pan.setValueAtTime(pan, start);
		oscillator.connect(filter);
		filter.connect(gain);
		gain.connect(panner);
		panner.connect(layer.input);
		trackAudioSource(layer, oscillator, [filter, gain, panner]);
		oscillator.start(start);
		oscillator.stop(start + duration + 0.08);
	}

	function schedulePaperTexture(layer: RoomAudioLayer, random: () => number) {
		if (layer.stopped || roomAudioLayer !== layer || !audioEnabled) return;
		const timer = window.setTimeout(
			() => {
				playPaperTick(layer, random);
				schedulePaperTexture(layer, random);
			},
			1800 + random() * 5200
		);
		layer.timers.push(timer);
	}

	function playPaperTick(layer: RoomAudioLayer, random: () => number) {
		if (!audioContext || layer.stopped) return;

		const start = audioContext.currentTime + 0.02;
		const duration = 0.055 + random() * 0.11;
		const source = audioContext.createBufferSource();
		const filter = audioContext.createBiquadFilter();
		const gain = audioContext.createGain();
		const panner = audioContext.createStereoPanner();
		source.buffer = createNoiseBuffer(audioContext, duration, random);
		filter.type = 'highpass';
		filter.frequency.setValueAtTime(900 + random() * 1700, start);
		filter.Q.value = 0.34;
		gain.gain.setValueAtTime(0.0001, start);
		gain.gain.linearRampToValueAtTime(0.009 + random() * 0.013, start + 0.008);
		gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
		panner.pan.setValueAtTime(-0.8 + random() * 1.6, start);
		source.connect(filter);
		filter.connect(gain);
		gain.connect(panner);
		panner.connect(layer.input);
		trackAudioSource(layer, source, [filter, gain, panner]);
		source.start(start);
		source.stop(start + duration + 0.03);
	}

	function rememberAudioNode<T extends AudioNode>(layer: RoomAudioLayer, node: T) {
		layer.nodes.add(node);
		return node;
	}

	function trackAudioSource(
		layer: RoomAudioLayer,
		source: AudioScheduledSourceNode,
		nodes: AudioNode[]
	) {
		layer.sources.add(source);
		layer.nodes.add(source);
		for (const node of nodes) layer.nodes.add(node);
		source.onended = () => {
			layer.sources.delete(source);
			for (const node of [source, ...nodes]) {
				disconnectAudioNode(node);
				layer.nodes.delete(node);
			}
		};
	}

	function stopRoomAudioLayer(layer: RoomAudioLayer, fadeSeconds: number) {
		if (layer.stopped) return;
		layer.stopped = true;
		for (const timer of layer.timers) window.clearTimeout(timer);
		layer.timers = [];

		if (!audioContext) {
			disconnectRoomAudioLayer(layer);
			return;
		}

		const now = audioContext.currentTime;
		layer.output.gain.cancelScheduledValues(now);
		layer.output.gain.setTargetAtTime(0, now, Math.max(0.03, fadeSeconds / 3));
		for (const source of layer.sources) {
			try {
				source.stop(now + fadeSeconds + 0.08);
			} catch {
				// Some one-shot sources may already have stopped naturally.
			}
		}

		window.setTimeout(() => disconnectRoomAudioLayer(layer), (fadeSeconds + 0.2) * 1000);
	}

	function destroyRoomAudio() {
		if (roomAudioLayer) {
			const layer = roomAudioLayer;
			roomAudioLayer = null;
			layer.stopped = true;
			for (const timer of layer.timers) window.clearTimeout(timer);
			for (const source of layer.sources) {
				try {
					source.stop();
				} catch {
					// Already stopped sources do not need cleanup beyond disconnect.
				}
			}
			disconnectRoomAudioLayer(layer);
		}

		if (audioContext && audioContext.state !== 'closed') void audioContext.close();
		audioContext = null;
		audioMaster = null;
		footstepBuffer = null;
	}

	function disconnectRoomAudioLayer(layer: RoomAudioLayer) {
		for (const source of layer.sources) disconnectAudioNode(source);
		for (const node of layer.nodes) disconnectAudioNode(node);
		layer.sources.clear();
		layer.nodes.clear();
	}

	function disconnectAudioNode(node: AudioNode) {
		try {
			node.disconnect();
		} catch {
			// A node can be disconnected by its onended cleanup before layer cleanup runs.
		}
	}

	function createRoomImpulse(
		context: AudioContext,
		random: () => number,
		seconds: number,
		decay: number
	) {
		const length = Math.max(1, Math.floor(context.sampleRate * seconds));
		const impulse = context.createBuffer(2, length, context.sampleRate);
		for (let channel = 0; channel < impulse.numberOfChannels; channel++) {
			const data = impulse.getChannelData(channel);
			for (let index = 0; index < length; index++) {
				const envelope = (1 - index / length) ** decay;
				data[index] = (random() * 2 - 1) * envelope;
			}
		}
		return impulse;
	}

	function createNoiseBuffer(context: AudioContext, seconds: number, random: () => number) {
		const length = Math.max(1, Math.floor(context.sampleRate * seconds));
		const buffer = context.createBuffer(1, length, context.sampleRate);
		const data = buffer.getChannelData(0);
		for (let index = 0; index < length; index++) {
			data[index] = random() * 2 - 1;
		}
		return buffer;
	}

	function midiToFrequency(note: number) {
		return 440 * 2 ** ((note - 69) / 12);
	}

	return {
		get enabled() {
			return audioEnabled;
		},
		get status() {
			return audioStatus;
		},
		get footstepsEnabled() {
			return footstepsEnabled;
		},
		get running() {
			return audioContext?.state === 'running';
		},
		toggleRoomAudio,
		transitionRoomAudio,
		startFootsteps,
		toggleFootsteps,
		playFootstep,
		destroyRoomAudio
	};
}
