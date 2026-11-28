import type { Room } from './books';
import { audioProfileFor, type AcousticSpace } from './audio-acoustics';
import { fnv1a, mulberry32 } from './random';
import type { createPianoPlayer } from './room-piano';

const ROOM_AUDIO_MASTER_LEVEL = 0.48;
const ROOM_AUDIO_FADE_SECONDS = 0.85;
const AMBIENT_MUTE_KEY = 'babel:ambientMuted';
const WOOD_SOUNDS = {
	step: {
		duration: 0.12,
		attack: 0.004,
		partials: [
			[82, 0.58, 0.034],
			[179, 0.24, 0.025],
			[430, 0.12, 0.012],
			[1060, 0.06, 0.006]
		]
	},
	knock: {
		duration: 0.26,
		attack: 0.003,
		partials: [
			[127, 0.54, 0.048],
			[263, 0.31, 0.037],
			[551, 0.12, 0.022]
		]
	},
	creak: {
		duration: 0.62,
		attack: 0.08,
		partials: [
			[162, 0.42, 0.22],
			[334, 0.31, 0.16],
			[513, 0.17, 0.135],
			[831, 0.09, 0.1]
		]
	}
} as const;
type WoodSound = keyof typeof WOOD_SOUNDS;
type PianoPlayer = ReturnType<typeof createPianoPlayer>;

type RoomAudioLayer = {
	input: GainNode;
	output: GainNode;
	timers: Set<number>;
	nodes: Set<AudioNode>;
	sources: Set<AudioScheduledSourceNode>;
	lamp?: { gain: GainNode; panner: StereoPannerNode };
	piano?: ReturnType<PianoPlayer['play']>;
	stopped: boolean;
};

export function createRoomAudio(showToast: (message: string) => void) {
	let audioEnabled = $state(false);
	let footstepsEnabled = $state(true);
	let audioStatus = $state<'off' | 'starting' | 'on' | 'unavailable'>('off');

	let audioContext: AudioContext | null = null;
	let audioMaster: GainNode | null = null;
	let footstepBuffer: AudioBuffer | null = null;
	let roomAudioLayer: RoomAudioLayer | null = null;
	let pianoPlayer: PianoPlayer | null = null;
	let room: Room = { q: 0n, r: 0n };
	let space: AcousticSpace = 'room';
	let profile = audioProfileFor(room, space);

	function toggleRoomAudio() {
		if (audioStatus === 'starting' || audioStatus === 'unavailable') return;

		if (audioEnabled) {
			saveAmbientMute(true);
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

		saveAmbientMute(false);
		void startRoomAudio(true);
	}

	function saveAmbientMute(muted: boolean) {
		try {
			localStorage.setItem(AMBIENT_MUTE_KEY, muted ? '1' : '0');
		} catch {
			// The toggle still works for this visit when storage is unavailable.
		}
	}

	function startLibraryAudio() {
		try {
			if (localStorage.getItem(AMBIENT_MUTE_KEY) === '1') {
				startFootsteps();
				return;
			}
		} catch {
			// Fall back to the default when storage is unavailable.
		}
		void startRoomAudio(false);
	}

	async function startRoomAudio(notify: boolean) {
		if (audioStatus !== 'off') return;
		audioEnabled = true;
		audioStatus = 'starting';
		let context: AudioContext | null;
		try {
			context = ensureAudioContext();
		} catch {
			context = null;
		}
		if (!context || !audioMaster) {
			audioEnabled = false;
			audioStatus = 'unavailable';
			if (notify) showToast('Audio is not available here.');
			return;
		}

		try {
			await context.resume();
		} catch {
			if (audioContext !== context) return;
			audioEnabled = false;
			audioStatus = 'off';
			if (notify) showToast('Audio could not start.');
			return;
		}

		if (audioContext !== context) return;
		audioStatus = 'on';
		fadeAudioMaster(ROOM_AUDIO_MASTER_LEVEL, 0.65);
		refreshRoomAudio();
		if (notify) showToast('Room audio on.');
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
		const level = (sprinting ? 0.36 : 0.29) * 0.68;
		playStepSound(context, now, level, profile.stepFrequency);
		for (const { delay, level: reflection } of profile.stepEchoes) {
			playStepSound(context, now + delay, level * reflection, profile.stepFrequency * 0.75);
		}
	}

	function playStepSound(context: AudioContext, time: number, level: number, frequency: number) {
		const step = context.createBufferSource();
		footstepBuffer ??= createWoodSoundBuffer(context, 'step', 1);
		step.buffer = footstepBuffer;
		const filter = context.createBiquadFilter();
		filter.type = 'lowpass';
		filter.frequency.value = frequency;
		const gain = context.createGain();
		gain.gain.setValueAtTime(level, time);
		gain.gain.exponentialRampToValueAtTime(0.001, time + footstepBuffer.duration);
		step.connect(filter);
		filter.connect(gain);
		gain.connect(context.destination);
		step.onended = () => {
			step.disconnect();
			filter.disconnect();
			gain.disconnect();
		};
		step.start(time);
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

	function transitionRoomAudio(address: Room, nextSpace: AcousticSpace) {
		if (room.q === address.q && room.r === address.r && space === nextSpace) return;
		const sameStairwell = room.q === address.q && space === 'stairs' && nextSpace === 'stairs';
		room = address;
		space = nextSpace;
		profile = audioProfileFor(room, space);
		if (!sameStairwell) refreshRoomAudio();
	}

	function refreshRoomAudio() {
		if (!audioEnabled || audioStatus !== 'on') return;
		const context = audioContext;
		if (!context || !audioMaster) return;

		const previous = roomAudioLayer;
		const next = createRoomAudioLayer();

		next.output.gain.setTargetAtTime(1, context.currentTime, ROOM_AUDIO_FADE_SECONDS / 3);
		if (previous) stopRoomAudioLayer(previous, ROOM_AUDIO_FADE_SECONDS);
	}

	function createRoomAudioLayer(): RoomAudioLayer {
		if (!audioContext || !audioMaster) throw new Error('Audio context is not ready.');

		const address = `${space}|${room.q},${room.r}`;
		const random = mulberry32(fnv1a(`${address}|audio`));
		const impulseRandom = mulberry32(fnv1a(`${address}|audio-impulse`));
		const layer: RoomAudioLayer = {
			input: audioContext.createGain(),
			output: audioContext.createGain(),
			timers: new Set(),
			nodes: new Set(),
			sources: new Set(),
			stopped: false
		};
		rememberAudioNode(layer, layer.input);
		rememberAudioNode(layer, layer.output);
		layer.output.gain.value = 0;

		const dry = rememberAudioNode(layer, audioContext.createGain());
		const wet = rememberAudioNode(layer, audioContext.createGain());
		const reverb = rememberAudioNode(layer, audioContext.createConvolver());
		dry.gain.value = 0.9;
		wet.gain.value = profile.reverbLevel;
		reverb.normalize = false;
		reverb.buffer = createRoomImpulse(audioContext, impulseRandom, profile.reverbSeconds);

		layer.input.connect(dry);
		dry.connect(layer.output);
		layer.input.connect(reverb);
		reverb.connect(wet);
		wet.connect(layer.output);
		layer.output.connect(audioMaster);

		roomAudioLayer = layer;
		if (space === 'room') void startPiano(layer, room, audioContext);
		if (profile.ambientEffect === 'creaks') scheduleWoodSound(layer, random, 'creak', true);
		if (profile.ambientEffect === 'knocks') scheduleWoodSound(layer, random, 'knock', true);
		if (profile.ambientEffect === 'lamp') startStairLamp(layer);
		return layer;
	}

	async function startPiano(layer: RoomAudioLayer, address: Room, context: AudioContext) {
		try {
			const { createPianoPlayer } = await import('./room-piano');
			if (layer.stopped || roomAudioLayer !== layer || audioContext !== context) return;
			pianoPlayer ??= createPianoPlayer(context);
			layer.piano = pianoPlayer.play(layer.input, address);
		} catch (error) {
			console.warn('Could not play the room theme.', error);
		}
	}

	function startStairLamp(layer: RoomAudioLayer) {
		if (!audioContext) return;
		const hum = audioContext.createOscillator();
		const gain = audioContext.createGain();
		const panner = audioContext.createStereoPanner();
		hum.type = 'triangle';
		hum.frequency.value = 120;
		gain.gain.value = 0;
		hum.connect(gain);
		gain.connect(panner);
		panner.connect(layer.input);
		trackAudioSource(layer, hum, [gain, panner]);
		layer.lamp = { gain, panner };
		hum.start();
	}

	function updateStairLamp(distance: number, pan: number) {
		const lamp = roomAudioLayer?.lamp;
		if (!audioContext || !lamp) return;
		const now = audioContext.currentTime;
		lamp.gain.gain.setTargetAtTime(0.11 / (1 + distance * distance * 0.55), now, 0.08);
		lamp.panner.pan.setTargetAtTime(pan * 0.8, now, 0.08);
	}

	function scheduleWoodSound(
		layer: RoomAudioLayer,
		random: () => number,
		sound: 'creak' | 'knock',
		first = false
	) {
		if (layer.stopped || roomAudioLayer !== layer || !audioEnabled) return;
		const timer = window.setTimeout(
			() => {
				layer.timers.delete(timer);
				playWoodSound(layer, random, sound);
				scheduleWoodSound(layer, random, sound);
			},
			first ? 1300 + random() * 1500 : 15000 + random() * 25000
		);
		layer.timers.add(timer);
	}

	function playWoodSound(layer: RoomAudioLayer, random: () => number, sound: 'creak' | 'knock') {
		if (!audioContext || layer.stopped) return;

		const start = audioContext.currentTime + 0.02;
		const source = audioContext.createBufferSource();
		const gain = audioContext.createGain();
		const panner = audioContext.createStereoPanner();
		source.buffer = createWoodSoundBuffer(audioContext, sound, 0.85 + random() * 0.3);
		gain.gain.value = 0.075 + random() * 0.035;
		panner.pan.setValueAtTime(-0.8 + random() * 1.6, start);
		source.connect(gain);
		gain.connect(panner);
		panner.connect(layer.input);
		trackAudioSource(layer, source, [gain, panner]);
		source.start(start);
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
		layer.piano?.stop();
		for (const timer of layer.timers) window.clearTimeout(timer);
		layer.timers.clear();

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

		if (pianoPlayer) pianoPlayer.dispose();
		else if (audioContext && audioContext.state !== 'closed') void audioContext.close();
		pianoPlayer = null;
		audioContext = null;
		audioMaster = null;
		footstepBuffer = null;
	}

	function disconnectRoomAudioLayer(layer: RoomAudioLayer) {
		layer.piano?.dispose();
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

	function createRoomImpulse(context: AudioContext, random: () => number, seconds: number) {
		const length = Math.max(1, Math.floor(context.sampleRate * seconds));
		const impulse = context.createBuffer(2, length, context.sampleRate);
		const reflections = Math.ceil(seconds * 32);
		for (let channel = 0; channel < impulse.numberOfChannels; channel++) {
			const data = impulse.getChannelData(channel);
			for (let tap = 0; tap < reflections; tap++) {
				const progress = (tap + 0.35 + random() * 0.5) / reflections;
				const polarity = random() < 0.5 ? -1 : 1;
				data[Math.floor(progress * length)] = polarity * 0.26 * (1 - progress) ** 2.2;
			}
		}
		return impulse;
	}

	function createWoodSoundBuffer(context: AudioContext, sound: WoodSound, pitch: number) {
		const { duration, attack, partials } = WOOD_SOUNDS[sound];
		const length = Math.ceil(context.sampleRate * duration);
		const buffer = context.createBuffer(1, length, context.sampleRate);
		const data = buffer.getChannelData(0);
		const creaks = sound === 'creak';
		for (let index = 0; index < length; index++) {
			const time = index / context.sampleRate;
			const phaseTime = creaks ? time * (1 - time * 0.24) : time;
			const vibration = creaks ? 0.66 + 0.34 * Math.sin(2 * Math.PI * (17 + 27 * time) * time) : 1;
			let resonances = 0;
			for (const [frequency, level, decay] of partials) {
				const phase = 2 * Math.PI * frequency * pitch * phaseTime;
				resonances += Math.sin(phase) * level * Math.exp(-time / decay);
			}
			const envelope = Math.min(1, time / attack, (duration - time) / 0.025);
			data[index] = resonances * vibration * envelope;
		}
		return buffer;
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
		startLibraryAudio,
		transitionRoomAudio,
		updateStairLamp,
		startFootsteps,
		toggleFootsteps,
		playFootstep,
		destroyRoomAudio
	};
}
