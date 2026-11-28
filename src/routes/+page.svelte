<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import * as THREE from 'three';
	import { createRoomNavigator, movementSeconds, PASSAGE_EXIT_DEPTH } from '$lib/navigation';

	const HEX_R = 11.4;
	const APOTHEM = HEX_R * Math.cos(Math.PI / 6);
	const WALL_HEIGHT = 6.2;
	const DOOR_WIDTH = 3.0;
	const DOOR_HEIGHT = 3.24;
	const EYE_HEIGHT = 1.65;
	const MOUSE_LOOK_SPEED = 0.0022;
	const WALK_SPEED = 3.8;
	const SPRINT_SPEED = 6.4;
	const PLAY_KEYS = [
		'w',
		'a',
		's',
		'd',
		'arrowup',
		'arrowdown',
		'arrowleft',
		'arrowright',
		'shift',
		'i',
		'j',
		'k',
		'l'
	];
	const SHELVES_PER_WALL = 5;
	const FIRST_SHELF_TOP = 0.63;
	const SHELF_SPACING = 0.88;
	const SHELF_THICKNESS = 0.12;
	const SHELF_BACK = 0.14;
	const SHELF_DEPTH = 0.78;
	const SHELF_FRONT = SHELF_BACK + SHELF_DEPTH;
	const VOLUMES_PER_SHELF = 32;
	const PAGES_PER_VOLUME = 410;
	const ALPHABET = 'abcdefghijklmnopqrstuvwxyz, .';
	const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
	const PAGE_LINE_COUNT = 40;
	const PAGE_COLUMN_COUNT = 80;
	const PAGE_SYMBOL_COUNT = PAGE_LINE_COUNT * PAGE_COLUMN_COUNT;
	const PAGE_RADIX = BigInt(ALPHABET.length);
	const PAGE_HALF_SYMBOL_COUNT = PAGE_SYMBOL_COUNT / 2;
	const PAGE_HALF_SPACE = PAGE_RADIX ** BigInt(PAGE_HALF_SYMBOL_COUNT);
	const PAGE_SPACE = PAGE_HALF_SPACE * PAGE_HALF_SPACE;
	const PAGES_PER_ROOM = BigInt(4 * SHELVES_PER_WALL * VOLUMES_PER_SHELF * PAGES_PER_VOLUME);
	const PAGE_LCG_A = PAGE_SPACE - (1n << 1024n) + 2n;
	const PAGE_LCG_C = PAGE_SPACE - (1n << 768n) + 2n;
	const PAGE_FEISTEL_KEYS = [
		0x9e3779b97f4a7c15n,
		0xbf58476d1ce4e5b9n,
		0x94d049bb133111ebn,
		0x2545f4914f6cdd1dn,
		0xda942042e4dd58b5n
	];
	const PASSAGE_SIDES = [0, 3];
	const BOOK_SIDES = [1, 2, 4, 5];
	const SPINE_COLORS = [
		'#7a2420',
		'#1f4a6b',
		'#264f2c',
		'#6a5320',
		'#43306f',
		'#5e3320',
		'#2c2c38',
		'#6b2f48'
	];
	const REMOTE_COLORS = ['#62c6bd', '#f08a7d', '#86a8e7', '#d9b95e', '#8fcf70', '#d28bd6'];
	const ROOM_KEY_HASH_OFFSET = 0x6c62272e07bb014262b821756295c58dn;
	const ROOM_KEY_HASH_PRIME = 0x0000000001000000000000000000013bn;
	const ROOM_KEY_HASH_MASK = (1n << 128n) - 1n;
	const ROOM_AUDIO_MASTER_LEVEL = 0.24;
	const ROOM_AUDIO_FADE_SECONDS = 1.4;
	const ROOM_AUDIO_SCALES = [
		[0, 2, 3, 5, 7, 10],
		[0, 2, 4, 7, 9],
		[0, 3, 5, 6, 7, 10],
		[0, 2, 5, 7, 9],
		[0, 2, 4, 6, 8, 10]
	];

	type Room = {
		q: bigint;
		r: bigint;
	};

	type BookData = {
		type?: 'book';
		q: bigint;
		r: bigint;
		wall: number;
		shelf: number;
		volume: number;
		title: string;
		baseMaterial?: THREE.Material | THREE.Material[];
		spineMat?: THREE.MeshStandardMaterial;
	};

	type PortalData = {
		type: 'portal';
		side: number;
		label: string;
	};

	type Hoverable = THREE.Mesh & {
		userData: BookData | PortalData;
	};

	type TextMatch = {
		start: number;
		end: number;
	};

	type TextSegment = {
		text: string;
		hit: boolean;
		active?: boolean;
	};

	type LibrarySearchResult = {
		book: BookData;
		page: number;
	};

	type RemoteUser = {
		id: string;
		name: string;
		room: string | null;
		position: {
			x: number;
			y: number;
			z: number;
		};
		rotation: {
			yaw: number;
			pitch: number;
		};
	};

	type RemoteAvatar = {
		group: THREE.Group;
		target: THREE.Vector3;
		yaw: number;
	};

	type ChatMessage = {
		id: string;
		userId: string;
		name: string;
		text: string;
		time: number;
	};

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

	type ServerMessage =
		| {
				type: 'welcome';
				id: string;
				room: string;
				users: RemoteUser[];
				messages: ChatMessage[];
		  }
		| { type: 'user_joined'; user: RemoteUser }
		| { type: 'user_left'; id: string }
		| { type: 'user_state'; user: RemoteUser }
		| { type: 'chat'; message: ChatMessage };

	const axialDirections = [
		{ q: 1n, r: 0n, name: '+Q' },
		{ q: 0n, r: 1n, name: '+R' },
		{ q: -1n, r: 1n, name: '-Q +R' },
		{ q: -1n, r: 0n, name: '-Q' },
		{ q: 0n, r: -1n, name: '-R' },
		{ q: 1n, r: -1n, name: '+Q -R' }
	];

	let sceneHost = $state<HTMLDivElement | null>(null);
	let bookModalMain = $state<HTMLDivElement | null>(null);
	let pageTextElement = $state<HTMLPreElement | null>(null);
	let chatLogElement = $state<HTMLDivElement | null>(null);
	let enterButton = $state<HTMLButtonElement | null>(null);
	let startPanelHeading = $state<HTMLHeadingElement | null>(null);
	let lookButton = $state<HTMLButtonElement | null>(null);
	let closeBookButton = $state<HTMLButtonElement | null>(null);
	let jumpInput = $state<HTMLInputElement | null>(null);

	let startOpen = $state(true);
	let startView = $state<'menu' | 'search' | 'room'>('menu');
	let startQ = $state('0');
	let startR = $state('0');
	let playerName = $state('');
	let currentRoom = $state<Room>({ q: 0n, r: 0n });
	let jumpOpen = $state(false);
	let jumpQ = $state('0');
	let jumpR = $state('0');
	let bookOpen = $state(false);
	let currentBook = $state<BookData | null>(null);
	let currentBookPage = $state(1);
	let currentPageText = $state('');
	let librarySearchQuery = $state('');
	let librarySearchStatus = $state('');
	let searchQuery = $state('');
	let searchStatus = $state('No search');
	let searchMatches = $state<TextMatch[]>([]);
	let activeSearchMatch = $state(-1);
	let pageSegments = $state<TextSegment[]>([]);
	let hoverText = $state('');
	let hoverVisible = $state(false);
	let toastMessage = $state('');
	let toastVisible = $state(false);
	let realtimeEnabled = $state(false);
	let wsStatus = $state<'offline' | 'connecting' | 'online'>('offline');
	let activeUsers = $state<RemoteUser[]>([]);
	let chatMessages = $state<ChatMessage[]>([]);
	let chatDraft = $state('');
	let audioEnabled = $state(false);
	let footstepsEnabled = $state(true);
	let audioStatus = $state<'off' | 'starting' | 'on' | 'unavailable'>('off');

	let roomAddressText = $derived(roomAddressDisplay(currentRoom));
	let currentBookAddress = $derived(
		currentBook ? compactBookAddressString(currentBook, currentBookPage) : ''
	);
	let lookLocked = $state(false);
	let lookHint = $state('');
	let touchControls = $state(false);
	let chatOpen = $state(false);
	let canSearchLibrary = $derived(librarySearchQuery.trim().length > 0);
	let canSendChat = $derived(wsStatus === 'online' && chatDraft.trim().length > 0);
	let audioButtonLabel = $derived(
		audioStatus === 'on'
			? 'Ambient sound on'
			: audioStatus === 'starting'
				? 'Starting ambient sound'
				: audioStatus === 'unavailable'
					? 'Ambient sound unavailable'
					: 'Ambient sound off'
	);
	let displayPlayerName = $derived(normalizedPlayerName());
	let connectionLabel = $derived(
		wsStatus === 'online' ? 'Live' : wsStatus === 'connecting' ? 'Connecting' : 'Offline'
	);

	let scene!: THREE.Scene;
	let camera!: THREE.PerspectiveCamera;
	let renderer!: THREE.WebGLRenderer;
	let roomGroup!: THREE.Group;
	let remoteGroup!: THREE.Group;
	let chandelierLight!: THREE.PointLight;
	let matFloor!: THREE.MeshStandardMaterial;
	let matCeil!: THREE.MeshStandardMaterial;
	let matWall!: THREE.MeshStandardMaterial;
	let matShelf!: THREE.MeshStandardMaterial;
	let matTrim!: THREE.MeshStandardMaterial;
	let matRug!: THREE.MeshStandardMaterial;
	let matLampGlass!: THREE.MeshStandardMaterial;
	let matSconceBrass!: THREE.MeshStandardMaterial;
	let matSconceShade!: THREE.MeshStandardMaterial;
	let matPortal!: THREE.MeshStandardMaterial;
	let matPortalHover!: THREE.MeshStandardMaterial;
	let matPaperEdge!: THREE.MeshStandardMaterial;
	let bookGeometry!: THREE.BoxGeometry;
	let shelfGeometry!: THREE.BoxGeometry;
	let wallGeometry!: THREE.BoxGeometry;
	let trimGeometry!: THREE.BoxGeometry;
	let portalGeometry!: THREE.PlaneGeometry;
	let roomNavigator!: ReturnType<typeof createRoomNavigator>;
	let raycaster!: THREE.Raycaster;
	let pointerCenter!: THREE.Vector2;
	let hexVertices!: THREE.Vector3[];
	let sides!: {
		a: THREE.Vector3;
		b: THREE.Vector3;
		center: THREE.Vector3;
		dir: THREE.Vector3;
		normal: THREE.Vector3;
		inward: THREE.Vector3;
		len: number;
		angle: number;
	}[];

	const books: THREE.Mesh[] = [];
	const hoverables: Hoverable[] = [];
	const selectionBlockers: THREE.Mesh[] = [];
	const keys = new SvelteSet<string>();
	const touchKeys = new SvelteMap<number, string>();
	const remoteUsersById = new SvelteMap<string, RemoteUser>();
	const remoteAvatars = new SvelteMap<string, RemoteAvatar>();

	let hovered: Hoverable | null = null;
	let yaw = Math.PI;
	let pitch = 0;
	let bob = 0;
	let stepDistance = 0;
	let reducedMotion = false;
	let frameId = 0;
	let lastFrame: number | undefined;
	let pointerGesture: { id: number; x: number; y: number; distance: number } | undefined;
	let toastTimer = 0;
	let pageLcgAInverse: bigint | null = null;
	let websocket: WebSocket | null = null;
	let clientId = $state('');
	let reconnectTimer = 0;
	let destroyed = false;
	let lastStateSentAt = 0;
	let lastStatePayload = '';
	let audioContext: AudioContext | null = null;
	let audioMaster: GainNode | null = null;
	let footstepBuffer: AudioBuffer | null = null;
	let roomAudioLayer: RoomAudioLayer | null = null;

	onMount(() => {
		playerName = loadPlayerName();

		const last = loadLastRoom();
		if (last) {
			startQ = last.q.toString();
			startR = last.r.toString();
		}

		setupScene();
		resetSearch(true);
		makeRoom(parseRoomCoordinate(startQ), parseRoomCoordinate(startR));
		frameId = requestAnimationFrame(animate);

		window.addEventListener('keydown', handleKeydown);
		window.addEventListener('keyup', handleKeyup);
		window.addEventListener('mousemove', handleMouseMove);
		window.addEventListener('resize', handleResize);
		renderer.domElement.addEventListener('click', handleSceneClick);
		renderer.domElement.addEventListener('pointerdown', startLookDrag);
		renderer.domElement.addEventListener('pointermove', dragLook);
		renderer.domElement.addEventListener('pointerup', endLookDrag);
		renderer.domElement.addEventListener('pointercancel', cancelLookDrag);
		touchControls = window.matchMedia('(any-pointer: coarse)').matches;
		reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		window.addEventListener('blur', clearMovement);
		document.addEventListener('pointerlockchange', handleLookLock);
		document.addEventListener('pointerlockerror', lookCaptureFailed);
		enterButton?.focus();
		void detectRealtime();
	});

	onDestroy(() => {
		destroyed = true;
		window.clearTimeout(toastTimer);
		window.clearTimeout(reconnectTimer);
		cancelAnimationFrame(frameId);
		disconnectRealtime();
		destroyRoomAudio();
		releaseLookLock();
		document.removeEventListener('pointerlockchange', handleLookLock);
		document.removeEventListener('pointerlockerror', lookCaptureFailed);
		window.removeEventListener('blur', clearMovement);

		window.removeEventListener('keydown', handleKeydown);
		window.removeEventListener('keyup', handleKeyup);
		window.removeEventListener('mousemove', handleMouseMove);
		window.removeEventListener('resize', handleResize);
		renderer?.domElement.removeEventListener('click', handleSceneClick);
		renderer?.domElement.removeEventListener('pointerdown', startLookDrag);
		renderer?.domElement.removeEventListener('pointermove', dragLook);
		renderer?.domElement.removeEventListener('pointerup', endLookDrag);
		renderer?.domElement.removeEventListener('pointercancel', cancelLookDrag);

		clearRemoteUsers();
		clearRoom();
		disposeMaterial([
			matFloor,
			matCeil,
			matWall,
			matShelf,
			matTrim,
			matRug,
			matLampGlass,
			matSconceBrass,
			matSconceShade,
			matPortal,
			matPortalHover,
			matPaperEdge
		]);
		bookGeometry?.dispose();
		shelfGeometry?.dispose();
		wallGeometry?.dispose();
		trimGeometry?.dispose();
		portalGeometry?.dispose();
		renderer?.dispose();
		renderer?.domElement.remove();
	});

	function setupScene() {
		scene = new THREE.Scene();
		scene.background = new THREE.Color(0x140d07);
		scene.fog = new THREE.FogExp2(0x1a1009, 0.022);

		camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.05, 280);
		camera.position.set(0, EYE_HEIGHT, 3);
		camera.rotation.order = 'YXZ';

		renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
		renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
		renderer.setSize(window.innerWidth, window.innerHeight);
		renderer.outputColorSpace = THREE.SRGBColorSpace;
		renderer.toneMapping = THREE.ACESFilmicToneMapping;
		renderer.toneMappingExposure = 1.35;
		renderer.shadowMap.enabled = true;
		renderer.shadowMap.type = THREE.PCFSoftShadowMap;
		// eslint-disable-next-line svelte/no-dom-manipulating
		sceneHost?.appendChild(renderer.domElement);

		roomGroup = new THREE.Group();
		remoteGroup = new THREE.Group();
		scene.add(roomGroup);
		scene.add(remoteGroup);

		const hemi = new THREE.HemisphereLight(0xffe7c4, 0x2a160a, 1.35);
		scene.add(hemi);

		chandelierLight = new THREE.PointLight(0xffca74, 4.1, 48, 1.6);
		chandelierLight.position.set(0, 4.55, 0);
		chandelierLight.castShadow = true;
		chandelierLight.shadow.autoUpdate = false;
		chandelierLight.shadow.mapSize.set(1024, 1024);
		chandelierLight.shadow.bias = -0.0008;
		scene.add(chandelierLight);

		const tableLight = new THREE.PointLight(0xffd9a0, 1.6, 14, 2.0);
		tableLight.position.set(0, 1.7, 0);
		scene.add(tableLight);

		const shelfFill = new THREE.PointLight(0xffe0ad, 1.1, 34, 1.35);
		shelfFill.position.set(0, 2.35, 0);
		scene.add(shelfFill);

		matFloor = new THREE.MeshStandardMaterial({
			map: woodTexture(5, 0x91e10f5a),
			color: 0xb89066,
			roughness: 0.82,
			metalness: 0.04
		});
		matCeil = new THREE.MeshStandardMaterial({
			map: plasterTexture('#3a2a1c', 3, 0x3c170b),
			color: 0x8a6a48,
			roughness: 0.95
		});
		matWall = new THREE.MeshStandardMaterial({
			map: plasterTexture('#7a5530', 2, 0x7a5530),
			color: 0xb89064,
			roughness: 0.86
		});
		matShelf = new THREE.MeshStandardMaterial({
			map: woodTexture(2, 0x5e351d),
			color: 0x8a5e34,
			roughness: 0.66,
			metalness: 0.05
		});
		matTrim = new THREE.MeshStandardMaterial({ color: 0xc99a52, roughness: 0.42, metalness: 0.55 });
		matRug = new THREE.MeshStandardMaterial({ map: rugTexture(), roughness: 0.95 });
		matLampGlass = new THREE.MeshStandardMaterial({
			color: 0xffd79a,
			emissive: 0xffad65,
			emissiveIntensity: 1.55,
			roughness: 0.55
		});
		matSconceBrass = new THREE.MeshStandardMaterial({
			color: 0xa57c43,
			roughness: 0.45,
			metalness: 0.6
		});
		matSconceShade = new THREE.MeshStandardMaterial({
			color: 0x443a34,
			emissive: 0xffad65,
			roughness: 0.58
		});
		matPortal = new THREE.MeshStandardMaterial({
			color: 0xffd28a,
			emissive: 0xb86a18,
			emissiveIntensity: 0.9,
			transparent: true,
			opacity: 0.45,
			side: THREE.DoubleSide
		});
		matPortalHover = new THREE.MeshStandardMaterial({
			color: 0xffe7b5,
			emissive: 0xff9b2d,
			emissiveIntensity: 1.25,
			transparent: true,
			opacity: 0.62,
			side: THREE.DoubleSide
		});
		matPaperEdge = new THREE.MeshStandardMaterial({ color: 0xe8d9b0, roughness: 0.92 });

		raycaster = new THREE.Raycaster();
		pointerCenter = new THREE.Vector2(0, 0);
		bookGeometry = new THREE.BoxGeometry(0.42, 0.68, 0.3);
		// The first four faces share the paper material, and both covers share the spine.
		bookGeometry.clearGroups();
		bookGeometry.addGroup(0, 24, 0);
		bookGeometry.addGroup(24, 12, 1);
		shelfGeometry = new THREE.BoxGeometry(1, SHELF_THICKNESS, SHELF_DEPTH);
		wallGeometry = new THREE.BoxGeometry(1, WALL_HEIGHT, 0.28);
		trimGeometry = new THREE.BoxGeometry(1, 0.12, 0.18);
		portalGeometry = new THREE.PlaneGeometry(DOOR_WIDTH - 0.08, DOOR_HEIGHT - 0.08);

		hexVertices = Array.from({ length: 6 }, (_, i) => {
			const angle = Math.PI / 6 + i * (Math.PI / 3);
			return new THREE.Vector3(Math.cos(angle) * HEX_R, 0, Math.sin(angle) * HEX_R);
		});
		sides = Array.from({ length: 6 }, (_, i) => {
			const a = hexVertices[i];
			const b = hexVertices[(i + 1) % 6];
			const center = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
			const dir = new THREE.Vector3().subVectors(b, a).normalize();
			const normal = center.clone().normalize();
			const inward = normal.clone().multiplyScalar(-1);
			const len = a.distanceTo(b);
			const angle = Math.atan2(dir.z, dir.x);
			return { a, b, center, dir, normal, inward, len, angle };
		});
		roomNavigator = createRoomNavigator(
			APOTHEM,
			DOOR_WIDTH,
			sides.map((side, index) => ({
				...side,
				passage: isPassageSide(index),
				inset: isPassageSide(index) ? 0.14 : SHELF_FRONT
			})),
			[
				{ x: 0, z: 0, radius: 1.05 },
				{ x: -1.9, z: 0, radius: 0.34 },
				{ x: 1.9, z: 0, radius: 0.34 }
			]
		);
		updateCameraRotation();
	}

	function noise2(
		ctx: CanvasRenderingContext2D,
		width: number,
		height: number,
		amount: number,
		random = Math.random
	) {
		const image = ctx.getImageData(0, 0, width, height);
		const data = image.data;
		for (let i = 0; i < data.length; i += 4) {
			const noise = (random() - 0.5) * amount;
			data[i] = clamp(data[i] + noise, 0, 255);
			data[i + 1] = clamp(data[i + 1] + noise, 0, 255);
			data[i + 2] = clamp(data[i + 2] + noise, 0, 255);
		}
		ctx.putImageData(image, 0, 0);
	}

	function woodTexture(repeat = 4, seed = 0x12345678) {
		const random = mulberry32(seed);
		const canvas = document.createElement('canvas');
		canvas.width = 512;
		canvas.height = 512;
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Canvas 2D context unavailable.');

		ctx.fillStyle = '#3c2814';
		ctx.fillRect(0, 0, 512, 512);
		for (let plank = 0; plank < 8; plank++) {
			const y = plank * 64;
			const shade = 30 + Math.floor(random() * 26);
			ctx.fillStyle = `rgb(${shade + 36},${shade + 18},${Math.floor(shade * 0.5)})`;
			ctx.fillRect(0, y, 512, 62);
			for (let grain = 0; grain < 18; grain++) {
				ctx.strokeStyle = `rgba(20,12,5,${0.05 + random() * 0.12})`;
				ctx.lineWidth = 0.5 + random();
				ctx.beginPath();
				const grainY = y + random() * 62;
				ctx.moveTo(0, grainY);
				ctx.bezierCurveTo(
					170,
					grainY + (random() - 0.5) * 8,
					340,
					grainY + (random() - 0.5) * 8,
					512,
					grainY + (random() - 0.5) * 6
				);
				ctx.stroke();
			}
			ctx.fillStyle = 'rgba(0,0,0,0.35)';
			ctx.fillRect(0, y + 62, 512, 2);
		}
		noise2(ctx, 512, 512, 14, random);
		const texture = new THREE.CanvasTexture(canvas);
		texture.wrapS = THREE.RepeatWrapping;
		texture.wrapT = THREE.RepeatWrapping;
		texture.repeat.set(repeat, repeat);
		texture.anisotropy = 8;
		texture.colorSpace = THREE.SRGBColorSpace;
		return texture;
	}

	function plasterTexture(base = '#6b4a2c', repeat = 2, seed = 0x2468acef) {
		const random = mulberry32(seed);
		const canvas = document.createElement('canvas');
		canvas.width = 256;
		canvas.height = 256;
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Canvas 2D context unavailable.');

		ctx.fillStyle = base;
		ctx.fillRect(0, 0, 256, 256);
		for (let i = 0; i < 1400; i++) {
			ctx.fillStyle = `rgba(${random() < 0.5 ? '40,26,12' : '150,110,60'},${random() * 0.06})`;
			const radius = 4 + random() * 26;
			ctx.beginPath();
			ctx.arc(random() * 256, random() * 256, radius, 0, Math.PI * 2);
			ctx.fill();
		}
		noise2(ctx, 256, 256, 18, random);
		const texture = new THREE.CanvasTexture(canvas);
		texture.wrapS = THREE.RepeatWrapping;
		texture.wrapT = THREE.RepeatWrapping;
		texture.repeat.set(repeat, repeat);
		texture.anisotropy = 8;
		texture.colorSpace = THREE.SRGBColorSpace;
		return texture;
	}

	function rugTexture(seed = 0x369cf00d) {
		const random = mulberry32(seed);
		const canvas = document.createElement('canvas');
		canvas.width = 512;
		canvas.height = 512;
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Canvas 2D context unavailable.');

		const centerX = 256;
		const centerY = 256;
		ctx.fillStyle = '#5a1c1c';
		ctx.fillRect(0, 0, 512, 512);
		const rings = ['#7a2a26', '#caa24a', '#3a5d52', '#caa24a', '#7a2a26'];
		rings.forEach((color, index) => {
			ctx.strokeStyle = color;
			ctx.lineWidth = 14 - index;
			ctx.beginPath();
			ctx.arc(centerX, centerY, 230 - index * 42, 0, Math.PI * 2);
			ctx.stroke();
		});
		ctx.fillStyle = '#caa24a';
		for (let segment = 0; segment < 24; segment++) {
			const angle = (segment / 24) * Math.PI * 2 + (random() - 0.5) * 0.08;
			ctx.save();
			ctx.translate(centerX + Math.cos(angle) * 205, centerY + Math.sin(angle) * 205);
			ctx.rotate(angle);
			ctx.fillRect(-6, -6, 12, 12);
			ctx.restore();
		}
		ctx.fillStyle = '#caa24a';
		ctx.beginPath();
		ctx.arc(centerX, centerY, 24, 0, Math.PI * 2);
		ctx.fill();
		noise2(ctx, 512, 512, 10, random);
		const texture = new THREE.CanvasTexture(canvas);
		texture.anisotropy = 8;
		texture.colorSpace = THREE.SRGBColorSpace;
		return texture;
	}

	function spineTexture(title: string, hex: string) {
		const width = 64;
		const height = 256;
		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Canvas 2D context unavailable.');

		const gradient = ctx.createLinearGradient(0, 0, width, 0);
		gradient.addColorStop(0, '#000000');
		gradient.addColorStop(0.5, hex);
		gradient.addColorStop(1, '#000000');
		ctx.fillStyle = hex;
		ctx.fillRect(0, 0, width, height);
		ctx.globalAlpha = 0.35;
		ctx.fillStyle = gradient;
		ctx.fillRect(0, 0, width, height);
		ctx.globalAlpha = 1;
		ctx.fillStyle = '#caa24a';
		for (const y of [20, 36, 220, 236]) ctx.fillRect(6, y, width - 12, 2);

		ctx.save();
		ctx.translate(width / 2, height / 2);
		ctx.rotate(-Math.PI / 2);
		ctx.fillStyle = '#e7c25c';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.font = '700 15px Georgia, "Times New Roman", serif';
		let text = title.toUpperCase();
		while (ctx.measureText(text).width > 150 && text.length > 3) text = text.slice(0, -1);
		ctx.shadowColor = 'rgba(0,0,0,0.6)';
		ctx.shadowBlur = 2;
		ctx.fillText(text, 0, 0);
		ctx.restore();

		const texture = new THREE.CanvasTexture(canvas);
		texture.anisotropy = 8;
		texture.colorSpace = THREE.SRGBColorSpace;
		return texture;
	}

	function fnv1a(str: string) {
		let hash = 0x811c9dc5;
		for (let i = 0; i < str.length; i++) {
			hash ^= str.charCodeAt(i);
			hash = Math.imul(hash, 0x01000193);
		}
		return hash >>> 0;
	}

	function mulberry32(seed: number) {
		return function random() {
			let t = (seed += 0x6d2b79f5);
			t = Math.imul(t ^ (t >>> 15), t | 1);
			t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
			return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
		};
	}

	function makeTitle(address: string) {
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

	function generatePageText(book: BookData, page: number) {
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

	function pageAddressIndex(book: BookData, page: number) {
		const roomIndex = cantorPair(signedToNatural(book.q), signedToNatural(book.r));
		const wallIndex = BigInt(book.wall - 1);
		const shelfIndex = BigInt(book.shelf - 1);
		const volumeIndex = BigInt(book.volume - 1);
		const pageIndex = BigInt(clamp(parseIntSafe(page, 1), 1, PAGES_PER_VOLUME) - 1);
		const bookPageIndex =
			((wallIndex * BigInt(SHELVES_PER_WALL) + shelfIndex) * BigInt(VOLUMES_PER_SHELF) +
				volumeIndex) *
				BigInt(PAGES_PER_VOLUME) +
			pageIndex;

		return (roomIndex * PAGES_PER_ROOM + bookPageIndex) % PAGE_SPACE;
	}

	function findTextInLibrary(text: string): LibrarySearchResult {
		const pageState = encodeSearchPageState(text);
		const addressIndex = invertPageState(pageState);
		return decodePageAddress(addressIndex);
	}

	function encodeSearchPageState(text: string) {
		const random = mulberry32(fnv1a(`${text}|search-fill`));
		let state = 0n;
		let place = 1n;

		for (let position = 0; position < PAGE_SYMBOL_COUNT; position++) {
			const character =
				position < text.length ? text[position] : ALPHABET[Math.floor(random() * ALPHABET.length)];
			const index = BigInt(ALPHABET.indexOf(character));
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
		let bookPageIndex = index % PAGES_PER_ROOM;
		const roomIndex = index / PAGES_PER_ROOM;

		const page = Number(bookPageIndex % BigInt(PAGES_PER_VOLUME)) + 1;
		bookPageIndex /= BigInt(PAGES_PER_VOLUME);
		const volume = Number(bookPageIndex % BigInt(VOLUMES_PER_SHELF)) + 1;
		bookPageIndex /= BigInt(VOLUMES_PER_SHELF);
		const shelf = Number(bookPageIndex % BigInt(SHELVES_PER_WALL)) + 1;
		bookPageIndex /= BigInt(SHELVES_PER_WALL);
		const wall = Number(bookPageIndex) + 1;
		const [naturalQ, naturalR] = cantorUnpair(roomIndex);
		const q = naturalToSigned(naturalQ);
		const r = naturalToSigned(naturalR);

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

	function signedToNatural(value: bigint) {
		return value >= 0n ? value * 2n : -value * 2n - 1n;
	}

	function naturalToSigned(value: bigint) {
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

	function normalizeLibrarySearchText(input: string) {
		const text = input.toLowerCase().replace(/\s+/g, ' ').trim();
		if (!text) return { text, error: 'Enter text to search.' };
		if (text.length > PAGE_SYMBOL_COUNT) {
			return { text, error: `Search text must fit within ${PAGE_SYMBOL_COUNT} symbols.` };
		}

		const unsupported = [
			...new Set([...text].filter((character) => !ALPHABET.includes(character)))
		];
		if (unsupported.length > 0) {
			return {
				text,
				error: `Unsupported symbols for this library: ${unsupported.join(' ')}`
			};
		}

		return { text, error: '' };
	}

	function bookAddressString(book: BookData, page = currentBookPage) {
		const s = -book.q - book.r;
		return `hex(q:${book.q}, r:${book.r}, s:${s}) / wall:${book.wall} / shelf:${book.shelf} / volume:${book.volume} / page:${page}`;
	}

	function compactBookAddressString(book: BookData, page = currentBookPage) {
		const s = -book.q - book.r;
		return `hex(q:${formatCoordinatePrefix(book.q)}, r:${formatCoordinatePrefix(
			book.r
		)}, s:${formatCoordinatePrefix(s)}) / wall:${book.wall} / shelf:${book.shelf} / volume:${book.volume} / page:${page}`;
	}

	function sideInfo(index: number) {
		return sides[index];
	}

	function orientAlong(mesh: THREE.Object3D, dir: THREE.Vector3) {
		mesh.rotation.y = -Math.atan2(dir.z, dir.x);
	}

	function isPassageSide(index: number) {
		return PASSAGE_SIDES.includes(index);
	}

	function bookWallNumber(side: number) {
		return BOOK_SIDES.indexOf(side) + 1;
	}

	function putBox(
		mesh: THREE.Object3D,
		center: THREE.Vector3,
		dir: THREE.Vector3,
		y: number,
		inwardOffset = 0
	) {
		mesh.position.copy(center).addScaledVector(new THREE.Vector3(-dir.z, 0, dir.x), inwardOffset);
		mesh.position.y = y;
		orientAlong(mesh, dir);
	}

	function makeRoom(q: bigint, r: bigint) {
		currentRoom = { q, r };
		clearRoom();
		bob = 0;
		stepDistance = 0;
		saveLastRoom(currentRoom);
		if (audioStatus === 'on') transitionRoomAudio(currentRoom);

		const floor = new THREE.Mesh(new THREE.CylinderGeometry(HEX_R, HEX_R, 0.16, 6), matFloor);
		floor.position.y = -0.08;
		floor.receiveShadow = true;
		roomGroup.add(floor);

		const ceiling = new THREE.Mesh(new THREE.CylinderGeometry(HEX_R, HEX_R, 0.12, 6), matCeil);
		ceiling.position.y = WALL_HEIGHT + 0.06;
		roomGroup.add(ceiling);

		const rug = new THREE.Mesh(new THREE.CircleGeometry(3.6, 48), matRug);
		rug.rotation.x = -Math.PI / 2;
		rug.position.y = 0.012;
		rug.receiveShadow = true;
		roomGroup.add(rug);

		const table = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.05, 0.12, 32), matShelf);
		table.position.y = 0.92;
		table.castShadow = true;
		table.receiveShadow = true;
		roomGroup.add(table);
		selectionBlockers.push(table);

		const tableLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.86, 16), matShelf);
		tableLeg.position.y = 0.45;
		roomGroup.add(tableLeg);

		for (let stool = 0; stool < 2; stool++) {
			const angle = stool * Math.PI;
			const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.12, 20), matTrim);
			seat.position.set(Math.cos(angle) * 1.9, 0.54, Math.sin(angle) * 1.9);
			seat.castShadow = true;
			roomGroup.add(seat);
			selectionBlockers.push(seat);
			const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.5, 12), matShelf);
			leg.position.set(Math.cos(angle) * 1.9, 0.25, Math.sin(angle) * 1.9);
			roomGroup.add(leg);
		}

		const chandelier = new THREE.Group();
		chandelier.name = 'Library chandelier';
		chandelier.position.y = 4.55;
		const hubHeight = 0.5;
		const drop = WALL_HEIGHT - chandelier.position.y - hubHeight;
		const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, drop, 8), matTrim);
		chain.position.y = hubHeight + drop / 2;
		chandelier.add(chain);

		const ringRadius = 0.95;
		const ring = new THREE.Mesh(new THREE.TorusGeometry(ringRadius, 0.07, 12, 40), matTrim);
		ring.rotation.x = Math.PI / 2;
		ring.castShadow = true;
		chandelier.add(ring);
		const hub = new THREE.Vector3(0, hubHeight, 0);
		for (let i = 0; i < 3; i++) {
			const angle = (i * Math.PI * 2) / 3;
			const edge = new THREE.Vector3(Math.cos(angle) * ringRadius, 0, Math.sin(angle) * ringRadius);
			const support = new THREE.Vector3().subVectors(hub, edge);
			const arm = new THREE.Mesh(
				new THREE.CylinderGeometry(0.021, 0.021, support.length(), 8),
				matTrim
			);
			arm.position.lerpVectors(edge, hub, 0.5);
			arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), support.normalize());
			chandelier.add(arm);
		}
		for (let i = 0; i < 8; i++) {
			const angle = (i * Math.PI * 2) / 8;
			addCoveredLamp(chandelier, Math.cos(angle) * ringRadius, 0.07, Math.sin(angle) * ringRadius);
		}
		roomGroup.add(chandelier);

		for (let side = 0; side < 6; side++) buildWall(side, q, r);
		roomGroup.updateMatrixWorld(true);
		chandelierLight.shadow.needsUpdate = true;
	}

	function buildWall(index: number, q: bigint, r: bigint) {
		const info = sideInfo(index);
		if (isPassageSide(index)) {
			buildPassage(info, index);
		} else {
			buildBookWall(info, index, q, r);
		}
	}

	function buildPassage(info: (typeof sides)[number], index: number) {
		const halfRest = (info.len - DOOR_WIDTH) / 2;
		const leftCenter = info.center
			.clone()
			.addScaledVector(info.dir, -(DOOR_WIDTH / 2 + halfRest / 2));
		const rightCenter = info.center
			.clone()
			.addScaledVector(info.dir, DOOR_WIDTH / 2 + halfRest / 2);

		for (const center of [leftCenter, rightCenter]) {
			const panel = new THREE.Mesh(wallGeometry, matWall);
			panel.scale.set(halfRest, 1, 1);
			putBox(panel, center, info.dir, WALL_HEIGHT / 2);
			panel.castShadow = true;
			panel.receiveShadow = true;
			roomGroup.add(panel);
			selectionBlockers.push(panel);
		}

		const lintel = new THREE.Mesh(wallGeometry, matWall);
		lintel.scale.set(DOOR_WIDTH, (WALL_HEIGHT - DOOR_HEIGHT) / WALL_HEIGHT, 1);
		putBox(lintel, info.center, info.dir, (WALL_HEIGHT + DOOR_HEIGHT) / 2);
		lintel.castShadow = true;
		roomGroup.add(lintel);
		selectionBlockers.push(lintel);

		for (const side of [-1, 1]) {
			const post = new THREE.Mesh(wallGeometry, matTrim);
			post.scale.set(0.16, DOOR_HEIGHT / WALL_HEIGHT, 1.4);
			const postCenter = info.center
				.clone()
				.addScaledVector(info.dir, side * (DOOR_WIDTH / 2 + 0.08));
			putBox(post, postCenter, info.dir, DOOR_HEIGHT / 2);
			post.castShadow = true;
			roomGroup.add(post);
			selectionBlockers.push(post);
		}
		const header = new THREE.Mesh(trimGeometry, matTrim);
		header.scale.set(DOOR_WIDTH + 0.32, 1.2, 2.2);
		putBox(header, info.center, info.dir, DOOR_HEIGHT + 0.072);
		roomGroup.add(header);

		const threshold = new THREE.Mesh(
			new THREE.BoxGeometry(DOOR_WIDTH, 0.14, PASSAGE_EXIT_DEPTH + 0.12),
			matFloor
		);
		threshold.position.copy(info.center).addScaledVector(info.normal, PASSAGE_EXIT_DEPTH / 2);
		threshold.position.y = -0.071;
		orientAlong(threshold, info.dir);
		threshold.receiveShadow = true;
		roomGroup.add(threshold);

		const topTrim = new THREE.Mesh(trimGeometry, matTrim);
		topTrim.scale.set(info.len, 1, 1);
		putBox(topTrim, info.center.clone(), info.dir, WALL_HEIGHT - 0.12, 0.2);
		roomGroup.add(topTrim);

		const portal = new THREE.Mesh(portalGeometry, matPortal) as unknown as Hoverable;
		portal.position.copy(info.center).addScaledVector(info.normal, 0.04);
		portal.position.y = DOOR_HEIGHT / 2;
		orientAlong(portal, info.dir);
		portal.userData = { type: 'portal', side: index, label: portalLabel(index) };
		roomGroup.add(portal);
		hoverables.push(portal);

		const labelWidth = DOOR_WIDTH - 0.24;
		const label = new THREE.Mesh(
			new THREE.PlaneGeometry(labelWidth, labelWidth / 4),
			new THREE.MeshBasicMaterial({
				map: createLabelTexture(portalLabel(index, 12), 0),
				transparent: true,
				depthWrite: false
			})
		);
		putBox(
			label,
			info.center,
			info.dir,
			DOOR_HEIGHT + 0.53,
			wallGeometry.parameters.depth / 2 + 0.012
		);
		label.userData.disposeMaterial = true;
		roomGroup.add(label);
	}

	function addCoveredLamp(group: THREE.Group, x: number, y: number, z: number) {
		const base = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.065, 0.3), matTrim);
		base.position.set(x, y + 0.0325, z);
		const glass = new THREE.Mesh(new THREE.BoxGeometry(0.235, 0.28, 0.21), matLampGlass);
		glass.position.set(x, y + 0.205, z);
		const cap = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.06, 0.29), matTrim);
		cap.position.set(x, y + 0.375, z);
		group.add(base, glass, cap);
	}

	function buildSconce(info: (typeof sides)[number], along: number, y: number) {
		const sconce = new THREE.Group();
		sconce.name = 'Covered library sconce';
		const mount = info.center.clone().addScaledVector(info.dir, along);
		putBox(sconce, mount, info.dir, y, wallGeometry.parameters.depth / 2 - 0.005);

		const parts = [
			{ y: 0.07, z: 0.037, width: 0.23, height: 0.41, depth: 0.073 },
			{ y: 0, z: 0.145, width: 0.31, height: 0.074, depth: 0.28 },
			{ y: 0.06, z: 0.247, width: 0.29, height: 0.06, depth: 0.25 },
			{ y: 0.39, z: 0.247, width: 0.32, height: 0.057, depth: 0.25 }
		];
		for (const part of parts) {
			const mesh = new THREE.Mesh(
				new THREE.BoxGeometry(part.width, part.height, part.depth),
				matSconceBrass
			);
			mesh.position.set(0, part.y, part.z);
			sconce.add(mesh);
		}
		const shade = new THREE.Mesh(new THREE.BoxGeometry(0.235, 0.28, 0.21), matSconceShade);
		shade.position.set(0, 0.23, 0.247);
		const light = new THREE.PointLight(matSconceShade.emissive, 12, 7, 2);
		light.position.copy(shade.position);
		light.position.z += shade.geometry.parameters.depth / 3;
		sconce.add(shade, light);
		roomGroup.add(sconce);
	}

	function buildBookWall(info: (typeof sides)[number], index: number, q: bigint, r: bigint) {
		const wallNumber = bookWallNumber(index);
		const panel = new THREE.Mesh(wallGeometry, matWall);
		panel.scale.set(info.len, 1, 1);
		putBox(panel, info.center.clone(), info.dir, WALL_HEIGHT / 2);
		panel.castShadow = true;
		panel.receiveShadow = true;
		roomGroup.add(panel);
		selectionBlockers.push(panel);

		const topTrim = new THREE.Mesh(trimGeometry, matTrim);
		topTrim.scale.set(info.len, 1, 1);
		putBox(topTrim, info.center.clone(), info.dir, WALL_HEIGHT - 0.12, 0.2);
		roomGroup.add(topTrim);

		const bottomTrim = new THREE.Mesh(trimGeometry, matTrim);
		bottomTrim.scale.set(info.len, 1, 1);
		putBox(bottomTrim, info.center.clone(), info.dir, 0.18, 0.18);
		roomGroup.add(bottomTrim);

		const aboveShelves = FIRST_SHELF_TOP + (SHELVES_PER_WALL - 1) * SHELF_SPACING + 0.9;
		buildSconce(info, -info.len * 0.28, aboveShelves);
		buildSconce(info, info.len * 0.28, aboveShelves);

		for (let shelf = 1; shelf <= SHELVES_PER_WALL; shelf++) {
			const shelfTop = FIRST_SHELF_TOP + (shelf - 1) * SHELF_SPACING;
			const shelfMesh = new THREE.Mesh(shelfGeometry, matShelf);
			shelfMesh.scale.set(info.len * 0.9, 1, 1);
			putBox(
				shelfMesh,
				info.center,
				info.dir,
				shelfTop - SHELF_THICKNESS / 2,
				SHELF_BACK + SHELF_DEPTH / 2
			);
			shelfMesh.castShadow = true;
			shelfMesh.receiveShadow = true;
			roomGroup.add(shelfMesh);
			selectionBlockers.push(shelfMesh);

			for (let volume = 1; volume <= VOLUMES_PER_SHELF; volume++) {
				const u = THREE.MathUtils.lerp(
					-info.len * 0.43,
					info.len * 0.43,
					(volume - 0.5) / VOLUMES_PER_SHELF
				);
				const seed = fnv1a(`${q},${r},${index},${shelf},${volume}`);
				const width = 0.2 + ((seed >>> 3) % 8) * 0.01;
				const height = 0.52 + ((seed >>> 9) % 12) * 0.014;
				const depth = 0.24 + ((seed >>> 15) % 6) * 0.012;
				const title = makeTitle(`${q},${r},${wallNumber},${shelf},${volume}`);
				const spineHex = SPINE_COLORS[seed % SPINE_COLORS.length];
				const spineMat = new THREE.MeshStandardMaterial({
					map: spineTexture(title, spineHex),
					roughness: 0.6,
					metalness: 0.08
				});
				const faces = [matPaperEdge, spineMat];
				const book = new THREE.Mesh(bookGeometry, faces) as unknown as Hoverable;
				book.scale.set(width / 0.42, height / 0.68, depth / 0.3);
				const bookCenter = info.center
					.clone()
					.addScaledVector(info.dir, u)
					.addScaledVector(info.inward, 0.76);
				book.position.copy(bookCenter);
				book.position.y = shelfTop + height / 2;
				orientAlong(book, info.dir);
				book.castShadow = true;
				book.receiveShadow = true;
				book.userData = {
					type: 'book',
					q,
					r,
					wall: wallNumber,
					shelf,
					volume,
					title,
					baseMaterial: faces,
					spineMat
				};
				books.push(book);
				hoverables.push(book);
				roomGroup.add(book);
			}
		}
	}

	function portalLabel(index: number, coordinateLength = 22) {
		const direction = axialDirections[index];
		const passageNumber = PASSAGE_SIDES.indexOf(index) + 1;
		return `Passage ${passageNumber}: ${formatCoordinateCompact(
			currentRoom.q + direction.q,
			coordinateLength
		)}, ${formatCoordinateCompact(currentRoom.r + direction.r, coordinateLength)}`;
	}

	function createLabelTexture(text: string, radius: number) {
		const canvas = document.createElement('canvas');
		canvas.width = 512;
		canvas.height = 128;
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Canvas 2D context unavailable.');

		ctx.clearRect(0, 0, canvas.width, canvas.height);
		ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
		roundRect(ctx, 18, 18, canvas.width - 36, canvas.height - 36, radius);
		ctx.fill();
		ctx.strokeStyle = 'rgba(255,223,140,0.45)';
		ctx.lineWidth = 3;
		ctx.stroke();
		ctx.fillStyle = '#ffdf8c';
		ctx.font = '700 40px ui-monospace, SFMono-Regular, Menlo, monospace';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1, canvas.width - 64);

		const texture = new THREE.CanvasTexture(canvas);
		texture.anisotropy = 4;
		return texture;
	}

	function createTextSprite(text: string, size = 0.52) {
		const material = new THREE.SpriteMaterial({
			map: createLabelTexture(text, 28),
			transparent: true,
			depthWrite: false
		});
		const sprite = new THREE.Sprite(material);
		sprite.scale.set(4.4 * size, 1.1 * size, 1);
		return sprite;
	}

	function roundRect(
		ctx: CanvasRenderingContext2D,
		x: number,
		y: number,
		width: number,
		height: number,
		radius: number
	) {
		ctx.beginPath();
		ctx.moveTo(x + radius, y);
		ctx.arcTo(x + width, y, x + width, y + height, radius);
		ctx.arcTo(x + width, y + height, x, y + height, radius);
		ctx.arcTo(x, y + height, x, y, radius);
		ctx.arcTo(x, y, x + width, y, radius);
		ctx.closePath();
	}

	function clearRoom() {
		for (const book of books) disposeMaterial((book.userData as BookData).spineMat);
		const reusableGeometries: THREE.BufferGeometry[] = [
			bookGeometry,
			shelfGeometry,
			wallGeometry,
			trimGeometry,
			portalGeometry
		];

		while (roomGroup?.children.length) {
			const object = roomGroup.children[roomGroup.children.length - 1];
			roomGroup.remove(object);
			object.traverse((node) => {
				const mesh = node as THREE.Mesh;
				if (mesh.geometry && !reusableGeometries.includes(mesh.geometry)) {
					mesh.geometry.dispose();
				}
				if (node.userData.disposeMaterial) disposeMaterial((mesh as THREE.Mesh).material);
			});
		}

		books.length = 0;
		hoverables.length = 0;
		selectionBlockers.length = 0;
		hovered = null;
		hoverVisible = false;
	}

	function updateCameraRotation() {
		pitch = clamp(pitch, -1.4, 1.4);
		camera.rotation.y = yaw;
		camera.rotation.x = pitch;
	}

	function sceneIsActive() {
		return !startOpen && !bookOpen && !jumpOpen;
	}

	function requestLookLock() {
		if (!sceneIsActive() || lookLocked) return;
		if (!renderer.domElement.requestPointerLock) {
			lookCaptureFailed();
			return;
		}
		try {
			void renderer.domElement.requestPointerLock()?.catch(lookCaptureFailed);
		} catch {
			lookCaptureFailed();
		}
	}

	function lookCaptureFailed() {
		if (sceneIsActive() && !lookLocked) lookHint = 'Drag the scene or use I J K L to look.';
	}

	function clearMovement() {
		keys.clear();
		touchKeys.clear();
		pointerGesture = undefined;
	}

	function handleLookLock() {
		lookLocked = document.pointerLockElement === renderer.domElement;
		if (lookLocked) lookHint = '';
		else clearMovement();
	}

	function releaseLookLock() {
		clearMovement();
		if (document.pointerLockElement === renderer?.domElement) document.exitPointerLock?.();
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			if (startOpen && startView !== 'menu') showStartView('menu');
			else if (bookOpen || jumpOpen) closeModals();
			else releaseLookLock();
			return;
		}
		if (!sceneIsActive() || event.metaKey || event.ctrlKey || event.altKey) return;
		if (isTypingTarget(event.target)) {
			keys.clear();
			return;
		}
		const key = event.key.toLowerCase();
		if (key === 'e' && !event.repeat) interact();
		if (PLAY_KEYS.includes(key)) {
			if (!event.repeat && audioContext?.state !== 'running') startFootsteps();
			keys.add(key);
			event.preventDefault();
		}
	}

	function handleKeyup(event: KeyboardEvent) {
		keys.delete(event.key.toLowerCase());
	}

	function turn(dx: number, dy: number) {
		yaw -= dx;
		pitch -= dy;
		updateCameraRotation();
	}

	function handleMouseMove(event: MouseEvent) {
		if (sceneIsActive() && lookLocked) {
			turn(event.movementX * MOUSE_LOOK_SPEED, event.movementY * MOUSE_LOOK_SPEED);
		}
	}

	let dragged = false;
	function startLookDrag(event: PointerEvent) {
		if (!sceneIsActive() || event.button !== 0 || pointerGesture) return;
		dragged = false;
		if (lookLocked) return;
		pointerGesture = { id: event.pointerId, x: event.clientX, y: event.clientY, distance: 0 };
		renderer.domElement.setPointerCapture(event.pointerId);
	}

	function dragLook(event: PointerEvent) {
		if (pointerGesture?.id !== event.pointerId || !sceneIsActive() || lookLocked) return;
		const dx = event.clientX - pointerGesture.x;
		const dy = event.clientY - pointerGesture.y;
		pointerGesture.x = event.clientX;
		pointerGesture.y = event.clientY;
		pointerGesture.distance += Math.hypot(dx, dy);
		if (pointerGesture.distance > 5) {
			dragged = true;
			const speed = event.pointerType === 'mouse' ? MOUSE_LOOK_SPEED : 0.0042;
			turn(dx * speed, dy * speed);
		}
	}

	function endLookDrag(event: PointerEvent) {
		if (pointerGesture?.id === event.pointerId) pointerGesture = undefined;
	}

	function cancelLookDrag(event: PointerEvent) {
		endLookDrag(event);
		dragged = true;
	}

	function handleSceneClick(event: MouseEvent) {
		if (!sceneIsActive()) return;
		if (dragged) {
			dragged = false;
			return;
		}
		if (lookLocked) {
			interact();
			return;
		}
		const rect = renderer.domElement.getBoundingClientRect();
		interact(
			new THREE.Vector2(
				((event.clientX - rect.left) / rect.width) * 2 - 1,
				1 - ((event.clientY - rect.top) / rect.height) * 2
			)
		);
		if (!touchControls) requestLookLock();
	}

	function pressTouch(event: PointerEvent, key: string) {
		if (!sceneIsActive() || event.button !== 0) return;
		if (audioContext?.state !== 'running') startFootsteps();
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		touchKeys.set(event.pointerId, key);
	}

	function releaseTouch(event: PointerEvent) {
		touchKeys.delete(event.pointerId);
	}

	function nudgeTouch(event: MouseEvent, key: string) {
		if (event.detail !== 0 || !sceneIsActive()) return;
		const held = keys.has(key);
		keys.add(key);
		movePlayer(0.05);
		if (!held) keys.delete(key);
	}

	function pressed(key: string) {
		if (keys.has(key)) return true;
		for (const held of touchKeys.values()) if (held === key) return true;
		return false;
	}

	function handleResize() {
		camera.aspect = window.innerWidth / window.innerHeight;
		camera.updateProjectionMatrix();
		renderer.setSize(window.innerWidth, window.innerHeight);
	}

	function movePlayer(dt: number) {
		const turnX = Number(pressed('l')) - Number(pressed('j'));
		const turnY = Number(pressed('k')) - Number(pressed('i'));
		if (turnX || turnY) turn(turnX * dt * 1.7, turnY * dt * 1.45);

		const forward =
			Number(pressed('w') || pressed('arrowup')) - Number(pressed('s') || pressed('arrowdown'));
		const sideways =
			Number(pressed('d') || pressed('arrowright')) - Number(pressed('a') || pressed('arrowleft'));
		const moving = forward !== 0 || sideways !== 0;
		const sprinting = moving && pressed('shift');
		if (!moving || !dt) return;
		const speed = ((sprinting ? SPRINT_SPEED : WALK_SPEED) * dt) / Math.hypot(forward, sideways);
		const sin = Math.sin(yaw),
			cos = Math.cos(yaw);
		const { position, crossing } = roomNavigator.move(camera.position, {
			x: (-sin * forward + cos * sideways) * speed,
			z: (-cos * forward - sin * sideways) * speed
		});
		const traveled = Math.hypot(position.x - camera.position.x, position.z - camera.position.z);
		bob += traveled * 2.2;
		stepDistance += traveled;
		if (stepDistance > (sprinting ? 1.6 : 1.9)) {
			stepDistance = 0;
			playFootstep(sprinting);
		}
		camera.position.set(
			position.x,
			EYE_HEIGHT + (reducedMotion ? 0 : Math.sin(bob) * 0.04),
			position.z
		);
		if (crossing) enterNeighbor(crossing.side, crossing.along);
	}

	function enterNeighbor(side: number, along: number | undefined = undefined) {
		if (!isPassageSide(side) || !sceneIsActive()) return;
		const direction = axialDirections[side];
		const info = sideInfo(side);
		const nextQ = currentRoom.q + direction.q;
		const nextR = currentRoom.r + direction.r;
		makeRoom(nextQ, nextR);
		camera.position.copy(info.normal).multiplyScalar(-(APOTHEM - 1.3));
		camera.position.addScaledVector(info.dir, along ?? 0);
		camera.position.y = EYE_HEIGHT;
		if (along === undefined) {
			yaw = Math.atan2(-info.normal.x, -info.normal.z);
			pitch = 0;
		}
		updateCameraRotation();
		joinRealtimeRoom();
		sendLocalState(true);
		showToast(`Entered ${roomAddressDisplay({ q: nextQ, r: nextR })}`);
	}

	function jumpToRoom(q: bigint, r: bigint) {
		makeRoom(q, r);
		camera.position.set(0, EYE_HEIGHT, 3);
		yaw = Math.PI;
		pitch = 0;
		updateCameraRotation();
		joinRealtimeRoom();
		sendLocalState(true);
		showToast(`Entered ${roomAddressDisplay({ q, r })}`);
	}

	function updateHover(pointer = pointerCenter) {
		camera.updateMatrixWorld();
		const hit = pickTarget(pointer);

		if (hovered && hovered !== hit) {
			if (hovered.userData.type === 'book' && hovered.userData.spineMat) {
				hovered.userData.spineMat.emissive.setHex(0x000000);
				hovered.userData.spineMat.emissiveIntensity = 0;
				hovered.material = hovered.userData.baseMaterial ?? hovered.material;
			}
			if (hovered.userData.type === 'portal') hovered.material = matPortal;
		}

		hovered = hit;
		if (hovered) {
			if (hovered.userData.type === 'book' && hovered.userData.spineMat) {
				hovered.userData.spineMat.emissive.setHex(0x6a410f);
				hovered.userData.spineMat.emissiveIntensity = 0.85;
				hovered.material = hovered.userData.baseMaterial ?? hovered.material;
				const { title, wall, shelf, volume } = hovered.userData;
				hoverText = `“${title}” — Wall ${wall}, Shelf ${shelf}, Volume ${volume}`;
			} else if (hovered.userData.type === 'portal') {
				hovered.material = matPortalHover;
				hoverText = `${hovered.userData.label} · ${touchControls ? 'Walk through or tap' : 'Walk through or press E'}`;
			}
			hoverVisible = true;
		} else {
			hoverVisible = false;
		}
	}

	function pickTarget(pointer: THREE.Vector2) {
		raycaster.setFromCamera(pointer, camera);
		const first = raycaster.intersectObjects(hoverables, false)[0];
		if (!first) return null;
		const target = first.object as Hoverable;
		if (target.userData.type === 'portal' && first.distance > 3.2) return null;
		const obstruction = raycaster.intersectObjects(selectionBlockers, false)[0];
		return obstruction && obstruction.distance + 0.01 < first.distance ? null : target;
	}

	function interact(pointer = pointerCenter) {
		if (!sceneIsActive()) return;
		camera.updateMatrixWorld();
		const target = pickTarget(pointer);
		if (target?.userData.type === 'book') openBook(target.userData);
		else if (target?.userData.type === 'portal') enterNeighbor(target.userData.side);
	}

	function openBook(data: BookData, page = 1, initialSearch = '') {
		releaseLookLock();
		keys.clear();
		currentBook = { ...data };
		currentBookPage = page;
		searchQuery = initialSearch;
		if (!initialSearch) resetSearch(true);
		renderPage();
		bookOpen = true;
		void tick().then(() => closeBookButton?.focus());
	}

	function renderPage() {
		if (!currentBook) return;
		currentBookPage = clamp(parseIntSafe(currentBookPage, 1), 1, PAGES_PER_VOLUME);
		currentPageText = generatePageText(currentBook, currentBookPage);
		activeSearchMatch = -1;
		const hasSearch = searchQuery.length > 0;
		renderSearchHighlights(hasSearch);
		if (!hasSearch || searchMatches.length === 0) {
			void tick().then(() => {
				if (bookModalMain) bookModalMain.scrollTop = 0;
			});
		}
	}

	function findTextMatches(text: string, query: string) {
		if (!query) return [];
		const haystack = text.toLowerCase();
		const needle = query.toLowerCase();
		const matches: TextMatch[] = [];
		let start = 0;

		while (start < haystack.length) {
			const index = haystack.indexOf(needle, start);
			if (index === -1) break;
			matches.push({ start: index, end: index + needle.length });
			start = index + Math.max(needle.length, 1);
		}

		return matches;
	}

	function renderSearchHighlights(scrollToMatch = false) {
		searchMatches = findTextMatches(currentPageText, searchQuery);
		if (searchMatches.length === 0) activeSearchMatch = -1;
		if (searchMatches.length > 0 && activeSearchMatch === -1) activeSearchMatch = 0;
		if (activeSearchMatch >= searchMatches.length) activeSearchMatch = 0;

		const segments: TextSegment[] = [];
		let cursor = 0;
		for (const [index, match] of searchMatches.entries()) {
			if (match.start > cursor)
				segments.push({ text: currentPageText.slice(cursor, match.start), hit: false });
			segments.push({
				text: currentPageText.slice(match.start, match.end),
				hit: true,
				active: index === activeSearchMatch
			});
			cursor = match.end;
		}
		segments.push({ text: currentPageText.slice(cursor), hit: false });
		pageSegments = segments;
		updateSearchStatus();

		if (scrollToMatch && activeSearchMatch !== -1) {
			void tick().then(scrollActiveMatchIntoView);
		}
	}

	function updateSearchStatus() {
		if (!searchQuery) {
			searchStatus = 'No search';
		} else if (searchMatches.length === 0) {
			searchStatus = '0 matches';
		} else {
			searchStatus = `${activeSearchMatch + 1} / ${searchMatches.length}`;
		}
	}

	function resetSearch(clearInput = false) {
		if (clearInput) searchQuery = '';
		searchMatches = [];
		activeSearchMatch = -1;
		pageSegments = currentPageText ? [{ text: currentPageText, hit: false }] : [];
		updateSearchStatus();
	}

	function scrollActiveMatchIntoView() {
		const active = pageTextElement?.querySelector('.search-hit.active');
		active?.scrollIntoView({ block: 'center', inline: 'nearest' });
	}

	function moveSearchMatch(delta: number) {
		if (searchMatches.length === 0) return;
		activeSearchMatch = (activeSearchMatch + delta + searchMatches.length) % searchMatches.length;
		renderSearchHighlights(true);
	}

	function closeModals() {
		bookOpen = false;
		jumpOpen = false;
		keys.clear();
		void tick().then(() => lookButton?.focus());
	}

	function showStartView(view: typeof startView) {
		startView = view;
		void tick().then(() => {
			if (startOpen) (view === 'menu' ? enterButton : startPanelHeading)?.focus();
		});
	}

	function enterLibrary() {
		startOpen = false;
		startFootsteps();
		savePlayerName(playerName);
		jumpToRoom(parseRoomCoordinate(startQ), parseRoomCoordinate(startR));
		connectRealtime();
		if (!touchControls) requestLookLock();
		void tick().then(() => {
			if (!lookLocked) lookButton?.focus();
		});
	}

	function randomStartRoom() {
		startQ = String(Math.floor(Math.random() * 20001) - 10000);
		startR = String(Math.floor(Math.random() * 20001) - 10000);
	}

	function openJumpModal() {
		releaseLookLock();
		keys.clear();
		jumpQ = currentRoom.q.toString();
		jumpR = currentRoom.r.toString();
		jumpOpen = true;
		void tick().then(() => jumpInput?.focus());
	}

	function goJump() {
		jumpToRoom(
			parseRoomCoordinate(jumpQ, currentRoom.q),
			parseRoomCoordinate(jumpR, currentRoom.r)
		);
		closeModals();
	}

	function searchEntireLibrary(event: SubmitEvent) {
		event.preventDefault();
		const normalized = normalizeLibrarySearchText(librarySearchQuery);
		if (normalized.error) {
			librarySearchStatus = normalized.error;
			return;
		}

		try {
			const result = findTextInLibrary(normalized.text);
			librarySearchQuery = normalized.text;
			librarySearchStatus = `Found at ${compactBookAddressString(result.book, result.page)}`;
			if (startOpen) {
				startOpen = false;
				startFootsteps();
				savePlayerName(playerName);
				connectRealtime();
			}
			jumpToRoom(result.book.q, result.book.r);
			openBook(
				result.book,
				result.page,
				normalized.text.length <= PAGE_COLUMN_COUNT ? normalized.text : ''
			);
			showToast('Found passage at line 1, column 1.');
		} catch (error) {
			librarySearchStatus = error instanceof Error ? error.message : 'Library search failed.';
		}
	}

	function previousPage() {
		currentBookPage = clamp(currentBookPage - 1, 1, PAGES_PER_VOLUME);
		renderPage();
	}

	function nextPage() {
		currentBookPage = clamp(currentBookPage + 1, 1, PAGES_PER_VOLUME);
		renderPage();
	}

	async function copyCurrentAddress() {
		if (!currentBook) return;
		const text = `${bookAddressString(currentBook, currentBookPage)}\n${currentBook.title}`;
		try {
			await navigator.clipboard.writeText(text);
			showToast('Book address copied.');
		} catch {
			showToast(text);
		}
	}

	async function detectRealtime() {
		try {
			const response = await fetch('/babel-ws', { method: 'HEAD', cache: 'no-store' });
			if (destroyed || response.headers.get('X-Babel-WebSocket') !== 'enabled') return;
			realtimeEnabled = true;
			connectRealtime();
		} catch {
			// Solo play is available without the realtime server.
		}
	}

	function connectRealtime() {
		if (destroyed || startOpen || !realtimeEnabled) return;
		if (
			websocket &&
			(websocket.readyState === WebSocket.CONNECTING || websocket.readyState === WebSocket.OPEN)
		)
			return;

		window.clearTimeout(reconnectTimer);
		wsStatus = 'connecting';
		const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
		websocket = new WebSocket(`${protocol}//${window.location.host}/babel-ws`);

		websocket.addEventListener('open', () => {
			wsStatus = 'online';
			joinRealtimeRoom();
			sendLocalState(true);
		});

		websocket.addEventListener('message', (event) => handleRealtimeMessage(event));
		websocket.addEventListener('close', scheduleReconnect);
		websocket.addEventListener('error', () => {
			wsStatus = 'offline';
			websocket?.close();
		});
	}

	function disconnectRealtime() {
		websocket?.close();
		websocket = null;
		wsStatus = 'offline';
	}

	function scheduleReconnect() {
		websocket = null;
		wsStatus = 'offline';
		clientId = '';
		clearRemoteUsers();
		if (destroyed || startOpen) return;
		window.clearTimeout(reconnectTimer);
		reconnectTimer = window.setTimeout(connectRealtime, 1200);
	}

	function joinRealtimeRoom() {
		clearRemoteUsers();
		chatMessages = [];
		lastStatePayload = '';
		if (wsStatus !== 'online') return;
		sendRealtime({
			type: 'join',
			room: roomWireKey(currentRoom),
			name: normalizedPlayerName()
		});
	}

	function sendLocalState(force = false) {
		if (wsStatus !== 'online' || !websocket || websocket.readyState !== WebSocket.OPEN) return;
		const now = performance.now();
		if (!force && now - lastStateSentAt < 120) return;

		const payload = {
			type: 'state',
			position: {
				x: roundForWire(camera.position.x),
				y: roundForWire(camera.position.y),
				z: roundForWire(camera.position.z)
			},
			rotation: {
				yaw: roundForWire(yaw),
				pitch: roundForWire(pitch)
			}
		};
		const encoded = JSON.stringify(payload);
		if (!force && encoded === lastStatePayload) return;
		lastStatePayload = encoded;
		lastStateSentAt = now;
		websocket.send(encoded);
	}

	function sendRealtime(payload: unknown) {
		if (!websocket || websocket.readyState !== WebSocket.OPEN) return;
		websocket.send(JSON.stringify(payload));
	}

	function handleRealtimeMessage(event: MessageEvent<string>) {
		let message: ServerMessage;
		try {
			message = JSON.parse(event.data) as ServerMessage;
		} catch {
			return;
		}

		if (message.type === 'welcome') {
			clientId = message.id;
			clearRemoteUsers();
			for (const user of message.users) updateRemoteUser(user);
			chatMessages = message.messages;
			void tick().then(scrollChatToBottom);
			return;
		}

		if (message.type === 'user_joined') {
			updateRemoteUser(message.user);
			return;
		}

		if (message.type === 'user_left') {
			removeRemoteUser(message.id);
			return;
		}

		if (message.type === 'user_state') {
			updateRemoteUser(message.user);
			return;
		}

		if (message.type === 'chat') {
			chatMessages = [...chatMessages, message.message].slice(-80);
			void tick().then(scrollChatToBottom);
		}
	}

	function updateRemoteUser(user: RemoteUser) {
		if (user.id === clientId) return;
		remoteUsersById.set(user.id, user);
		activeUsers = [...remoteUsersById.values()].sort((a, b) => a.name.localeCompare(b.name));

		let avatar = remoteAvatars.get(user.id);
		if (!avatar) {
			avatar = createRemoteAvatar(user);
			remoteAvatars.set(user.id, avatar);
		}
		avatar.target.set(user.position.x, user.position.y, user.position.z);
		avatar.yaw = user.rotation.yaw;
		if (avatar.group.position.lengthSq() === 0) avatar.group.position.copy(avatar.target);
	}

	function createRemoteAvatar(user: RemoteUser): RemoteAvatar {
		const group = new THREE.Group();
		const color = new THREE.Color(remoteColor(user.id));
		const material = new THREE.MeshStandardMaterial({
			color,
			roughness: 0.58,
			metalness: 0.15,
			emissive: color.clone().multiplyScalar(0.16)
		});
		const darkMaterial = new THREE.MeshStandardMaterial({ color: 0x15110d, roughness: 0.7 });

		const body = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.36, 1.08, 18), material);
		body.position.y = -0.62;
		body.castShadow = true;
		group.add(body);

		const head = new THREE.Mesh(new THREE.SphereGeometry(0.25, 18, 14), material);
		head.position.y = 0.02;
		head.castShadow = true;
		group.add(head);

		const facing = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.08, 0.1), darkMaterial);
		facing.position.set(0, 0.04, -0.24);
		group.add(facing);

		const label = createTextSprite(user.name, 0.42);
		label.position.y = 0.62;
		label.userData = { disposeMaterial: true };
		group.add(label);

		group.userData = { disposeMaterial: true };
		remoteGroup.add(group);
		const avatar = {
			group,
			target: new THREE.Vector3(user.position.x, user.position.y, user.position.z),
			yaw: user.rotation.yaw
		};
		group.position.copy(avatar.target);
		group.rotation.y = avatar.yaw;
		return avatar;
	}

	function removeRemoteUser(id: string) {
		remoteUsersById.delete(id);
		activeUsers = [...remoteUsersById.values()].sort((a, b) => a.name.localeCompare(b.name));

		const avatar = remoteAvatars.get(id);
		if (!avatar) return;
		remoteGroup.remove(avatar.group);
		chandelierLight.shadow.needsUpdate = true;
		disposeObject(avatar.group);
		remoteAvatars.delete(id);
	}

	function clearRemoteUsers() {
		if (remoteAvatars.size > 0) chandelierLight.shadow.needsUpdate = true;
		for (const avatar of remoteAvatars.values()) {
			remoteGroup?.remove(avatar.group);
			disposeObject(avatar.group);
		}
		remoteAvatars.clear();
		remoteUsersById.clear();
		activeUsers = [];
	}

	function updateRemoteAvatars() {
		for (const avatar of remoteAvatars.values()) {
			avatar.group.position.lerp(avatar.target, 0.28);
			avatar.group.rotation.y += angleDelta(avatar.group.rotation.y, avatar.yaw) * 0.18;
		}
	}

	function sendChat(event: SubmitEvent) {
		event.preventDefault();
		const text = chatDraft.trim();
		if (!text) return;
		if (wsStatus !== 'online') {
			showToast('Room chat is offline.');
			return;
		}
		sendRealtime({ type: 'chat', text });
		chatDraft = '';
	}

	function scrollChatToBottom() {
		if (chatLogElement) chatLogElement.scrollTop = chatLogElement.scrollHeight;
	}

	function normalizedPlayerName() {
		const trimmed = playerName.trim();
		if (trimmed) return trimmed.slice(0, 32);
		return 'Reader';
	}

	function remoteColor(id: string) {
		return REMOTE_COLORS[fnv1a(id) % REMOTE_COLORS.length];
	}

	function roomWireKey(room: Room) {
		return `room-v1:${fnv1a128(`${room.q},${room.r}`)}`;
	}

	function fnv1a128(str: string) {
		let hash = ROOM_KEY_HASH_OFFSET;
		for (let i = 0; i < str.length; i++) {
			hash ^= BigInt(str.charCodeAt(i));
			hash = (hash * ROOM_KEY_HASH_PRIME) & ROOM_KEY_HASH_MASK;
		}
		return hash.toString(16).padStart(32, '0');
	}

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
		transitionRoomAudio(currentRoom);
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

	function roundForWire(value: number) {
		return Math.round(value * 1000) / 1000;
	}

	function angleDelta(from: number, to: number) {
		let delta = (to - from) % (Math.PI * 2);
		if (delta > Math.PI) delta -= Math.PI * 2;
		if (delta < -Math.PI) delta += Math.PI * 2;
		return delta;
	}

	function animate(now: number) {
		const dt = movementSeconds(lastFrame, now);
		lastFrame = now;

		if (sceneIsActive()) {
			movePlayer(dt);
			updateHover();
			sendLocalState();
		}
		updateRemoteAvatars();
		if (remoteAvatars.size > 0) chandelierLight.shadow.needsUpdate = true;
		renderer.render(scene, camera);
		frameId = requestAnimationFrame(animate);
	}

	function showToast(message: string) {
		toastMessage = message;
		toastVisible = true;
		window.clearTimeout(toastTimer);
		toastTimer = window.setTimeout(() => {
			toastVisible = false;
		}, 1900);
	}

	function clamp(value: number, min: number, max: number) {
		return Math.max(min, Math.min(max, value));
	}

	function parseIntSafe(value: unknown, fallback = 0) {
		const number = typeof value === 'number' ? value : Number.parseInt(String(value), 10);
		return Number.isFinite(number) ? Math.trunc(number) : fallback;
	}

	function roomAddressDisplay(room: Room) {
		return `Q ${formatCoordinateCompact(room.q)} · R ${formatCoordinateCompact(
			room.r
		)} · S ${formatCoordinateCompact(-room.q - room.r)}`;
	}

	function formatCoordinateCompact(value: bigint, maxLength = 22) {
		const text = value.toString();
		if (text.length <= maxLength) return text;
		const sign = text.startsWith('-') ? '-' : '';
		const unsigned = sign ? text.slice(1) : text;
		const headLength = Math.max(4, Math.floor((maxLength - sign.length - 3) / 2));
		const tailLength = Math.max(4, maxLength - sign.length - 3 - headLength);
		return `${sign}${unsigned.slice(0, headLength)}...${unsigned.slice(-tailLength)}`;
	}

	function formatCoordinatePrefix(value: bigint, digits = 3) {
		const text = value.toString();
		const sign = text.startsWith('-') ? '-' : '';
		const unsigned = sign ? text.slice(1) : text;
		if (unsigned.length <= digits) return text;
		return `${sign}${unsigned.slice(0, digits)}...`;
	}

	function parseRoomCoordinate(value: unknown, fallback = 0n) {
		const text = String(value).trim();
		if (!/^-?\d+$/.test(text)) return fallback;
		try {
			return BigInt(text);
		} catch {
			return fallback;
		}
	}

	function saveLastRoom(room: Room) {
		try {
			localStorage.setItem(
				'babel:lastRoom',
				JSON.stringify({ q: room.q.toString(), r: room.r.toString() })
			);
		} catch {
			// localStorage can be unavailable in private browsing contexts.
		}
	}

	function loadLastRoom(): Room | null {
		try {
			const stored = JSON.parse(localStorage.getItem('babel:lastRoom') || 'null') as {
				q?: unknown;
				r?: unknown;
			} | null;
			if (!stored) return null;
			return {
				q: parseRoomCoordinate(stored.q),
				r: parseRoomCoordinate(stored.r)
			};
		} catch {
			return null;
		}
	}

	function savePlayerName(name: string) {
		try {
			const savedName = name.trim().slice(0, 32) || loadPlayerName();
			playerName = savedName;
			localStorage.setItem('babel:playerName', savedName);
		} catch {
			// localStorage can be unavailable in private browsing contexts.
		}
	}

	function loadPlayerName() {
		try {
			const stored = localStorage.getItem('babel:playerName')?.trim();
			if (stored) return stored.slice(0, 32);
		} catch {
			// localStorage can be unavailable in private browsing contexts.
		}
		return `Reader ${Math.floor(Math.random() * 9000) + 1000}`;
	}

	function isTypingTarget(target: EventTarget | null) {
		return (
			target instanceof HTMLInputElement ||
			target instanceof HTMLTextAreaElement ||
			target instanceof HTMLSelectElement ||
			(target instanceof HTMLElement && target.isContentEditable)
		);
	}

	function disposeMaterial(material: unknown) {
		if (!material) return;
		if (Array.isArray(material)) {
			for (const item of material) disposeMaterial(item);
			return;
		}
		const item = material as THREE.Material & { map?: THREE.Texture };
		item.map?.dispose?.();
		item.dispose?.();
	}

	function disposeObject(object: THREE.Object3D) {
		object.traverse((node) => {
			const mesh = node as THREE.Mesh;
			mesh.geometry?.dispose?.();
			disposeMaterial(mesh.material);
		});
	}
</script>

<svelte:head>
	<title>Library of Babel</title>
</svelte:head>

<div class="library-shell">
	<div class="scene-host" bind:this={sceneHost}></div>

	{#if startOpen}
		<div class="start" role="dialog" aria-modal="true" aria-labelledby="start-title">
			<section class="start-card">
				<h1 id="start-title">Library<br />of Babel</h1>
				{#if startView === 'menu'}
					<p class="subtitle">Explore hexagonal rooms and open books on the shelves.</p>
					<div class="start-menu">
						<button
							class="primary-action"
							type="button"
							bind:this={enterButton}
							onclick={enterLibrary}
						>
							Enter the library
						</button>
						<button type="button" onclick={() => showStartView('search')}>Find a passage</button>
						<button type="button" onclick={() => showStartView('room')}
							>Choose a starting room</button
						>
					</div>
				{:else}
					<h2 class="hud-title" tabindex="-1" bind:this={startPanelHeading}>
						{startView === 'search' ? 'Find a passage' : 'Choose a starting room'}
					</h2>
					{#if startView === 'search'}
						<form class="start-fields" onsubmit={searchEntireLibrary}>
							<label>
								Passage text
								<input
									type="search"
									bind:value={librarySearchQuery}
									autocomplete="off"
									maxlength={PAGE_SYMBOL_COUNT}
								/>
							</label>
							<button class="primary-action" type="submit" disabled={!canSearchLibrary}
								>Find and open book</button
							>
							<div class="small search-result-status" role="status">{librarySearchStatus}</div>
						</form>
					{:else}
						<form
							class="start-fields"
							onsubmit={(event) => {
								event.preventDefault();
								enterLibrary();
							}}
						>
							<div class="start-coordinates">
								<label>Room Q <input type="text" bind:value={startQ} /></label>
								<label>Room R <input type="text" bind:value={startR} /></label>
							</div>
							<button type="button" onclick={randomStartRoom}>Pick a random room</button>
							{#if realtimeEnabled}
								<label>
									Reader name
									<input
										type="text"
										bind:value={playerName}
										maxlength="32"
										autocomplete="nickname"
									/>
								</label>
							{/if}
							<button class="primary-action" type="submit">Enter this room</button>
						</form>
					{/if}
					<button class="start-back" type="button" onclick={() => showStartView('menu')}
						>Back to menu</button
					>
				{/if}
			</section>
		</div>
	{/if}

	{#if !startOpen}
		<div inert={bookOpen || jumpOpen}>
			<div class="hud">
				<div class="hud-card">
					<div class="hud-title">Current room</div>
					<div class="address" aria-live="polite">{roomAddressText}</div>
					<div class="row hud-actions">
						<button
							type="button"
							aria-label={`Previous room · ${portalLabel(3)}`}
							onclick={() => enterNeighbor(3)}>← Previous room</button
						>
						<button
							type="button"
							aria-label={`Next room · ${portalLabel(0)}`}
							onclick={() => enterNeighbor(0)}>Next room →</button
						>
					</div>
					<div class="row hud-actions">
						<button
							type="button"
							bind:this={lookButton}
							onclick={() => (lookLocked ? releaseLookLock() : requestLookLock())}
							>{lookLocked ? 'Release mouse (Esc)' : 'Enable mouse look'}</button
						>
					</div>
					{#if lookHint}<p class="small" role="status">{lookHint}</p>{/if}
					<details class="room-tools">
						<summary>Room tools</summary>
						<div class="row hud-actions">
							<button type="button" onclick={openJumpModal}>Jump to room</button>
							<button
								class="audio-button"
								type="button"
								aria-pressed={audioEnabled}
								disabled={audioStatus === 'starting' || audioStatus === 'unavailable'}
								onclick={toggleRoomAudio}>{audioButtonLabel}</button
							>
						</div>
						<details class="room-search">
							<summary>Search the library</summary>
							<form class="library-search" onsubmit={searchEntireLibrary}>
								<label
									>Find
									<input
										class="library-search-input"
										type="search"
										bind:value={librarySearchQuery}
										placeholder="Text in the library"
										autocomplete="off"
										maxlength={PAGE_SYMBOL_COUNT}
									/></label
								>
								<button type="submit" disabled={!canSearchLibrary}>Search all</button>
								<div class="small search-result-status">{librarySearchStatus}</div>
							</form>
						</details>
						<details class="help">
							<summary>Controls</summary>
							<dl class="control-guide">
								<div>
									<dt>Move</dt>
									<dd>WASD or arrows</dd>
								</div>
								<div>
									<dt>Sprint</dt>
									<dd>Hold Shift while moving</dd>
								</div>
								<div>
									<dt>Look</dt>
									<dd>Drag the scene, capture the mouse, or use I J K L</dd>
								</div>
								<div>
									<dt>Use</dt>
									<dd>Press E, click, or tap a book or passage</dd>
								</div>
								<div>
									<dt>Release mouse</dt>
									<dd>Esc</dd>
								</div>
							</dl>
							<div class="row">
								<button type="button" onclick={() => jumpToRoom(0n, 0n)}>Return to origin</button>
								<button type="button" aria-pressed={footstepsEnabled} onclick={toggleFootsteps}
									>Footsteps</button
								>
								<button
									type="button"
									aria-pressed={touchControls}
									onclick={() => {
										clearMovement();
										touchControls = !touchControls;
									}}>On-screen movement</button
								>
							</div>
						</details>
					</details>
				</div>
			</div>

			{#if realtimeEnabled}
				<details class="room-panel hud-card" bind:open={chatOpen}>
					<summary class="room-panel-head">
						<div>
							<span class="hud-title">Room chat</span>
							<div class="small">
								{connectionLabel} · {activeUsers.length + 1} reader{activeUsers.length === 0
									? ''
									: 's'}
							</div>
						</div>
						<span class:online={wsStatus === 'online'} class="status-dot" aria-hidden="true"></span>
						<span aria-hidden="true">{chatOpen ? '−' : '+'}</span>
					</summary>
					{#if chatOpen}
						<div class="reader-list" aria-label="readers in this room">
							<span class="reader-chip self">{displayPlayerName}</span>
							{#each activeUsers as user (user.id)}
								<span class="reader-chip">{user.name}</span>
							{/each}
						</div>
						<div class="chat-log" bind:this={chatLogElement} aria-live="polite">
							{#if chatMessages.length === 0}
								<div class="empty-chat">No messages in this room.</div>
							{:else}
								{#each chatMessages as message (message.id)}
									<div class:self-message={message.userId === clientId} class="chat-message">
										<div class="chat-meta">
											<span>{message.name}</span>
											<time datetime={new Date(message.time).toISOString()}>
												{new Date(message.time).toLocaleTimeString([], {
													hour: '2-digit',
													minute: '2-digit'
												})}
											</time>
										</div>
										<div>{message.text}</div>
									</div>
								{/each}
							{/if}
						</div>
						<form class="chat-form" onsubmit={sendChat}>
							<input
								type="text"
								bind:value={chatDraft}
								placeholder="Message this room"
								maxlength="500"
								autocomplete="off"
							/>
							<button type="submit" disabled={!canSendChat}>Send</button>
						</form>
					{/if}
				</details>
			{/if}

			{#if touchControls && !chatOpen}
				<div class="touch-controls" role="group" aria-label="On-screen movement and interaction">
					<div class="dpad">
						{#each [{ key: 'w', name: 'Forward', arrow: '↑' }, { key: 'a', name: 'Left', arrow: '←' }, { key: 's', name: 'Backward', arrow: '↓' }, { key: 'd', name: 'Right', arrow: '→' }] as control (control.key)}
							<button
								class={control.key}
								type="button"
								aria-label={control.name}
								onpointerdown={(event) => pressTouch(event, control.key)}
								onpointerup={releaseTouch}
								onpointercancel={releaseTouch}
								onclick={(event) => nudgeTouch(event, control.key)}
								onlostpointercapture={releaseTouch}>{control.arrow}</button
							>
						{/each}
					</div>
					<button type="button" onclick={() => interact()}>Use</button>
				</div>
			{/if}

			<div class="crosshair" aria-hidden="true"></div>
			<div class:show={hoverVisible} class="hover-label">{hoverText}</div>
			<div class:show={toastVisible} class="toast">{toastMessage}</div>
		</div>
	{/if}

	{#if bookOpen && currentBook}
		<div class="modal open" role="dialog" aria-modal="true" aria-labelledby="book-title">
			<div class="modal-card">
				<div class="modal-head">
					<div>
						<div class="hud-title" id="book-title">“{currentBook.title}”</div>
						<div class="small address">{currentBookAddress}</div>
					</div>
					<button type="button" bind:this={closeBookButton} onclick={closeModals}>Close</button>
				</div>
				<div class="modal-main" bind:this={bookModalMain}>
					<div class="row modal-tools">
						<span class="pill">Wall {currentBook.wall}</span>
						<span class="pill">Shelf {currentBook.shelf}</span>
						<span class="pill">Volume {currentBook.volume}</span>
						<label class="pill"
							>Page
							<input
								class="page-input"
								type="number"
								min="1"
								max={PAGES_PER_VOLUME}
								value={currentBookPage}
								oninput={(event) => {
									currentBookPage = parseIntSafe(
										(event.currentTarget as HTMLInputElement).value,
										1
									);
									renderPage();
								}}
							/></label
						>
					</div>
					<div class="row modal-tools" aria-label="page text search">
						<label class="pill"
							>Find
							<input
								class="search-input"
								type="search"
								placeholder="Text"
								autocomplete="off"
								bind:value={searchQuery}
								oninput={() => {
									activeSearchMatch = -1;
									renderSearchHighlights(true);
								}}
								onkeydown={(event) => {
									if (event.key !== 'Enter') return;
									event.preventDefault();
									moveSearchMatch(event.shiftKey ? -1 : 1);
								}}
							/></label
						>
						<button
							type="button"
							disabled={searchMatches.length === 0}
							onclick={() => moveSearchMatch(-1)}
						>
							Previous match
						</button>
						<button
							type="button"
							disabled={searchMatches.length === 0}
							onclick={() => moveSearchMatch(1)}
						>
							Next match
						</button>
						<button
							type="button"
							disabled={searchQuery.length === 0}
							onclick={() => {
								searchQuery = '';
								activeSearchMatch = -1;
								renderSearchHighlights();
							}}>Clear</button
						>
						<span class="small search-status">{searchStatus}</span>
					</div>
					<pre
						class="page-text"
						bind:this={
							pageTextElement
						}>{#each pageSegments as segment, index (index)}{#if segment.hit}<mark
									class:active={segment.active}
									class="search-hit">{segment.text}</mark
								>{:else}{segment.text}{/if}{/each}</pre>
				</div>
				<div class="modal-foot">
					<div class="row">
						<button type="button" onclick={previousPage}>Previous page</button>
						<button type="button" onclick={nextPage}>Next page</button>
						<button type="button" onclick={copyCurrentAddress}>Copy address</button>
					</div>
					<span class="small">Alphabet: 26 letters, comma, period, and space.</span>
				</div>
			</div>
		</div>
	{/if}

	{#if jumpOpen}
		<div class="modal open" role="dialog" aria-modal="true" aria-labelledby="jump-title">
			<div class="modal-card jump-card">
				<div class="modal-head">
					<div>
						<div class="hud-title" id="jump-title">Enter a specific hex room</div>
						<div class="small">Type axial hex coordinates. S is calculated as -Q-R.</div>
					</div>
					<button type="button" onclick={closeModals}>Close</button>
				</div>
				<div class="modal-main">
					<div class="row">
						<label
							>Q <input
								class="coordinate-input"
								type="text"
								bind:value={jumpQ}
								bind:this={jumpInput}
							/></label
						>
						<label>R <input class="coordinate-input" type="text" bind:value={jumpR} /></label>
						<button type="button" onclick={goJump}>Enter</button>
					</div>
				</div>
			</div>
		</div>
	{/if}
</div>

<style>
	:global(:root) {
		color-scheme: dark;
		--bg: #080706;
		--panel: rgba(16, 13, 10, 0.84);
		--panel-strong: rgba(28, 22, 15, 0.94);
		--gold: #d7b46a;
		--gold-2: #ffdf8c;
		--ink: #f5ead4;
		--muted: #b6a78a;
		--line: rgba(215, 180, 106, 0.28);
		--teal: #62c6bd;
		--danger: #ff8b7b;
	}

	:global(html),
	:global(body) {
		margin: 0;
		height: 100%;
		overflow: hidden;
		background: radial-gradient(circle at 50% 30%, #251a10 0%, #0b0805 55%, #020201 100%);
		font-family:
			ui-sans-serif,
			system-ui,
			-apple-system,
			BlinkMacSystemFont,
			'Segoe UI',
			sans-serif;
		color: var(--ink);
	}

	:global(button),
	:global(input),
	:global(select) {
		box-sizing: border-box;
		font: inherit;
		border-radius: 8px;
		border: 1px solid var(--line);
		background: rgba(255, 255, 255, 0.06);
		color: var(--ink);
		padding: 10px 12px;
		outline: none;
	}

	:global(button) {
		cursor: pointer;
		background: linear-gradient(180deg, rgba(255, 222, 150, 0.19), rgba(120, 83, 32, 0.22));
		box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.04) inset;
	}

	:global(button:hover:not(:disabled)) {
		border-color: rgba(255, 223, 140, 0.7);
		color: #fff8e8;
	}

	:global(button:disabled) {
		cursor: default;
		opacity: 0.45;
		color: var(--muted);
	}

	:global(button:focus-visible) {
		text-decoration: underline;
		text-decoration-thickness: 2px;
		text-underline-offset: 0.25em;
	}

	:global(input:focus-visible),
	summary:focus-visible {
		outline: 2px solid var(--gold-2);
		outline-offset: 3px;
	}

	.library-shell {
		position: fixed;
		inset: 0;
		overflow: hidden;
		background: #080706;
	}

	.scene-host {
		position: fixed;
		inset: 0;
	}

	.scene-host :global(canvas) {
		display: block;
		touch-action: none;
	}

	.start {
		position: fixed;
		inset: 0;
		z-index: 20;
		display: grid;
		place-items: center;
		background:
			radial-gradient(circle at 50% 35%, rgba(126, 89, 36, 0.22), transparent 36%),
			linear-gradient(180deg, rgba(0, 0, 0, 0.35), rgba(0, 0, 0, 0.92));
		backdrop-filter: blur(5px);
		padding: 16px;
		overflow: auto;
	}

	.start-card {
		width: min(480px, calc(100vw - 32px));
		box-sizing: border-box;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: linear-gradient(180deg, rgba(33, 25, 16, 0.94), rgba(12, 10, 8, 0.94));
		box-shadow:
			0 30px 120px rgba(0, 0, 0, 0.55),
			0 0 80px rgba(215, 180, 106, 0.08) inset;
		padding: 28px;
	}

	.primary-action {
		background: var(--gold-2);
		color: #24170c;
		font-weight: 700;
	}

	.primary-action:hover:not(:disabled) {
		color: #24170c;
		background: #ffe9b3;
	}

	h1 {
		margin: 0 0 10px;
		letter-spacing: 0.06em;
		font-size: 4rem;
		line-height: 0.92;
		font-family: Georgia, 'Times New Roman', serif;
		color: var(--gold-2);
		text-shadow: 0 0 18px rgba(255, 223, 140, 0.18);
	}

	.subtitle {
		margin: 0 0 22px;
		max-width: 64ch;
		color: var(--muted);
		line-height: 1.5;
	}

	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		align-items: center;
	}

	.start-menu,
	.start-fields,
	.start-fields label,
	.start-coordinates {
		display: grid;
		gap: 10px;
	}

	.start-coordinates {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}

	.start-fields input {
		width: 100%;
		min-width: 0;
	}

	.start-menu button,
	.start-fields button,
	.start-back {
		min-height: 44px;
	}

	.start-back {
		margin-top: 12px;
	}

	.modal-main label {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		color: var(--ink);
	}

	.coordinate-input {
		width: 116px;
		text-align: center;
	}

	.library-search {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		align-items: center;
		margin-top: 10px;
	}

	.library-search label {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		min-width: min(100%, 270px);
	}

	.library-search-input {
		width: min(260px, 100%);
		text-align: left;
	}

	.search-result-status {
		flex-basis: 100%;
		overflow-wrap: anywhere;
	}

	.hud {
		position: fixed;
		left: 14px;
		top: 14px;
		z-index: 5;
		width: min(390px, calc(100vw - 28px));
		pointer-events: none;
	}

	.hud-card {
		pointer-events: auto;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: var(--panel);
		box-shadow: 0 18px 60px rgba(0, 0, 0, 0.28);
		backdrop-filter: blur(10px);
		padding: 12px;
	}

	.hud-title {
		color: var(--gold-2);
		font-weight: 700;
		letter-spacing: 0.03em;
	}

	.address {
		font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
		color: #fff4d5;
		overflow-wrap: anywhere;
	}

	.small {
		font-size: 0.78rem;
		color: var(--muted);
	}

	.hud-actions {
		margin-top: 10px;
	}

	.audio-button {
		min-width: 120px;
	}

	.audio-button[aria-pressed='true'] {
		border-color: rgba(98, 198, 189, 0.66);
		color: #d8fff9;
		background: linear-gradient(180deg, rgba(98, 198, 189, 0.2), rgba(20, 80, 74, 0.26));
	}

	.help,
	.room-search,
	.room-tools {
		margin-top: 12px;
		padding-top: 10px;
		border-top: 1px solid var(--line);
	}

	summary {
		cursor: pointer;
		color: var(--gold-2);
	}

	.control-guide {
		display: grid;
		gap: 5px;
		margin: 10px 0;
		font-size: 0.85rem;
	}

	.control-guide div {
		display: grid;
		grid-template-columns: 6rem 1fr;
		gap: 0.5rem;
	}

	.control-guide dd {
		margin: 0;
		color: var(--muted);
	}

	.touch-controls {
		position: fixed;
		inset: auto 14px 76px;
		display: flex;
		align-items: end;
		justify-content: space-between;
		z-index: 7;
		pointer-events: none;
	}

	.touch-controls button {
		pointer-events: auto;
		touch-action: none;
		user-select: none;
		min-width: 46px;
		min-height: 46px;
		background: var(--panel-strong);
	}

	.dpad {
		display: grid;
		grid-template-columns: repeat(3, 46px);
		grid-template-areas: '. forward .' 'left back right';
		gap: 4px;
	}

	.dpad .w {
		grid-area: forward;
	}
	.dpad .a {
		grid-area: left;
	}
	.dpad .s {
		grid-area: back;
	}
	.dpad .d {
		grid-area: right;
	}

	.room-panel {
		position: fixed;
		right: 14px;
		bottom: 14px;
		z-index: 6;
		width: min(380px, calc(100vw - 28px));
		box-sizing: border-box;
		max-height: min(510px, calc(100vh - 132px));
	}

	.room-panel[open] {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.room-panel-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
	}

	.status-dot {
		width: 12px;
		height: 12px;
		flex: 0 0 auto;
		border-radius: 999px;
		background: var(--danger);
		box-shadow: 0 0 16px rgba(255, 139, 123, 0.38);
	}

	.status-dot.online {
		background: var(--teal);
		box-shadow: 0 0 16px rgba(98, 198, 189, 0.5);
	}

	.reader-list {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.reader-chip,
	.pill {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		border: 1px solid var(--line);
		border-radius: 999px;
		padding: 6px 10px;
		color: var(--muted);
		background: rgba(255, 255, 255, 0.035);
		font-size: 0.78rem;
		min-width: 0;
	}

	.reader-chip.self {
		color: #d8fff9;
		border-color: rgba(98, 198, 189, 0.42);
	}

	.chat-log {
		min-height: 116px;
		max-height: 250px;
		overflow: auto;
		padding-right: 2px;
	}

	.empty-chat {
		color: var(--muted);
		font-size: 0.85rem;
		padding: 8px 0;
	}

	.chat-message {
		border-top: 1px solid rgba(215, 180, 106, 0.14);
		padding: 8px 0;
		color: #f6edd9;
		overflow-wrap: anywhere;
	}

	.chat-message.self-message {
		color: #d8fff9;
	}

	.chat-meta {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		margin-bottom: 3px;
		color: var(--muted);
		font-size: 0.74rem;
	}

	.chat-form {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 8px;
	}

	.chat-form input {
		width: 100%;
		min-width: 0;
	}

	.crosshair {
		position: fixed;
		left: 50%;
		top: 50%;
		z-index: 3;
		width: 18px;
		height: 18px;
		transform: translate(-50%, -50%);
		pointer-events: none;
		opacity: 0.85;
	}

	.crosshair::before,
	.crosshair::after {
		content: '';
		position: absolute;
		background: rgba(255, 237, 196, 0.86);
		box-shadow: 0 0 8px rgba(255, 223, 140, 0.38);
	}

	.crosshair::before {
		width: 18px;
		height: 1px;
		top: 8px;
		left: 0;
	}

	.crosshair::after {
		width: 1px;
		height: 18px;
		top: 0;
		left: 8px;
	}

	.hover-label {
		position: fixed;
		left: 50%;
		bottom: 72px;
		z-index: 4;
		transform: translateX(-50%);
		pointer-events: none;
		opacity: 0;
		transition: opacity 120ms ease;
		border: 1px solid var(--line);
		border-radius: 999px;
		background: rgba(9, 7, 5, 0.78);
		padding: 8px 12px;
		color: var(--gold-2);
		font-size: 0.82rem;
		box-shadow: 0 18px 60px rgba(0, 0, 0, 0.28);
		max-width: calc(100vw - 32px);
		text-align: center;
	}

	.hover-label.show {
		opacity: 1;
	}

	.toast {
		position: fixed;
		bottom: 18px;
		left: 50%;
		z-index: 30;
		transform: translateX(-50%);
		border: 1px solid var(--line);
		border-radius: 999px;
		background: var(--panel-strong);
		padding: 10px 16px;
		color: var(--ink);
		opacity: 0;
		pointer-events: none;
		transition:
			opacity 220ms ease,
			transform 220ms ease;
		box-shadow: 0 20px 70px rgba(0, 0, 0, 0.36);
		text-align: center;
		max-width: calc(100vw - 40px);
	}

	.toast.show {
		opacity: 1;
		transform: translateX(-50%) translateY(-4px);
	}

	.modal {
		position: fixed;
		inset: 0;
		z-index: 40;
		display: flex;
		align-items: center;
		justify-content: center;
		background: rgba(0, 0, 0, 0.64);
		backdrop-filter: blur(5px);
		padding: 16px;
	}

	.modal-card {
		width: min(1040px, calc(100vw - 32px));
		max-height: min(880px, calc(100vh - 32px));
		overflow: hidden;
		display: flex;
		flex-direction: column;
		border: 1px solid rgba(255, 223, 140, 0.32);
		border-radius: 8px;
		background: linear-gradient(180deg, rgba(31, 24, 16, 0.98), rgba(9, 7, 5, 0.98));
		box-shadow:
			0 36px 160px rgba(0, 0, 0, 0.62),
			0 0 0 1px rgba(255, 255, 255, 0.05) inset;
	}

	.jump-card {
		max-width: 520px;
	}

	.modal-head,
	.modal-foot {
		padding: 14px 16px;
		display: flex;
		gap: 10px;
		align-items: center;
		justify-content: space-between;
		border-bottom: 1px solid var(--line);
	}

	.modal-head > div {
		min-width: 0;
	}

	.modal-head button {
		flex: 0 0 auto;
	}

	.modal-foot {
		border-bottom: none;
		border-top: 1px solid var(--line);
	}

	.modal-main {
		padding: 16px;
		overflow: auto;
		min-height: 0;
	}

	.modal-tools {
		margin-bottom: 12px;
	}

	.page-input {
		width: 72px;
		padding: 6px 8px;
		text-align: center;
	}

	.search-input {
		width: min(280px, 42vw);
		padding: 6px 8px;
		text-align: left;
	}

	.search-status {
		min-width: 72px;
	}

	.page-text {
		margin: 0;
		white-space: pre-wrap;
		word-break: break-word;
		font-family:
			ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace;
		font-size: 0.9rem;
		line-height: 1.55;
		color: #f6edd9;
		background:
			linear-gradient(
				90deg,
				rgba(255, 255, 255, 0.035),
				transparent 18%,
				transparent 82%,
				rgba(255, 255, 255, 0.03)
			),
			rgba(255, 245, 210, 0.045);
		border: 1px solid rgba(255, 223, 140, 0.16);
		border-radius: 8px;
		padding: 16px;
	}

	.search-hit {
		background: rgba(255, 223, 140, 0.62);
		color: #231408;
		border-radius: 3px;
		padding: 0 1px;
	}

	.search-hit.active {
		background: var(--danger);
		color: #1d0804;
		box-shadow: 0 0 0 1px rgba(255, 245, 210, 0.5);
	}

	@media (max-width: 820px) {
		h1 {
			font-size: 2.75rem;
		}

		.hud-card {
			box-sizing: border-box;
		}

		.hud .hud-card {
			max-height: calc(45dvh - 14px);
			overflow: auto;
		}

		.room-panel {
			left: 14px;
			right: 14px;
			width: auto;
			max-height: 270px;
		}

		.chat-log {
			max-height: 118px;
		}

		.modal-head,
		.modal-foot {
			align-items: flex-start;
			flex-direction: column;
		}
	}
</style>
