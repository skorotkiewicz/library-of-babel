<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import * as THREE from 'three';
	import BookReader from '$lib/BookReader.svelte';
	import { readBookShare, type BookSearchRecipe } from '$lib/book-share';
	import LibrarySearchOptions from '$lib/LibrarySearchOptions.svelte';
	import RoomChat, { type ChatMessage } from '$lib/RoomChat.svelte';
	import StartMenu from '$lib/StartMenu.svelte';
	import TableDocumentReader from '$lib/TableDocumentReader.svelte';
	import {
		findTextInLibrary,
		makeTitle,
		normalizeLibrarySearchText,
		PAGE_COLUMN_COUNT,
		SHELVES_PER_WALL,
		VOLUMES_PER_SHELF,
		type Book,
		type LibrarySearchMode,
		type Room
	} from '$lib/books';
	import { clamp } from '$lib/numbers';
	import { fnv1a, mulberry32 } from '$lib/random';
	import { createRoomAudio } from '$lib/room-audio.svelte';
	import { hallStairLampX } from '$lib/audio-acoustics';
	import { HALL_HALF_LENGTH, moveInHallway, type HallSide } from '$lib/hallway';
	import { buildHallwayScene } from '$lib/hallway-scene';
	import { buildClosedDoorway, JAMB_REVEAL } from '$lib/closed-doorway';
	import { roomGazette, roomWelcomeNote, type TableDocumentKind } from '$lib/room-papers';
	import { createTableDocument, type TableDocumentHit } from '$lib/table-documents';
	import {
		createRoomNavigator,
		DOOR_APPROACH_DISTANCE,
		movementSeconds,
		PASSAGE_EXIT_DEPTH
	} from '$lib/navigation';

	const HEX_R = 11.4;
	const APOTHEM = HEX_R * Math.cos(Math.PI / 6);
	const WALL_HEIGHT = 6.2;
	const DOOR_WIDTH = 3.0;
	const DOOR_HEIGHT = 3.24;
	const EYE_HEIGHT = 1.65;
	const TABLE_HEIGHT = 0.92;
	const TABLE_THICKNESS = 0.12;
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
	const FIRST_SHELF_TOP = 0.63;
	const SHELF_SPACING = 0.88;
	const SHELF_THICKNESS = 0.12;
	const SHELF_BACK = 0.14;
	const SHELF_DEPTH = 0.78;
	const SHELF_FRONT = SHELF_BACK + SHELF_DEPTH;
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
	type BookData = Book & {
		type?: 'book';
		baseMaterial?: THREE.Material | THREE.Material[];
		spineMat?: THREE.MeshStandardMaterial;
	};

	type PortalData = {
		type: 'portal';
		side: number;
		label: string;
		woodwork: THREE.Mesh[];
	};

	type Hoverable = THREE.Mesh & {
		userData: BookData | PortalData | TableDocumentHit;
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

	type ServerMessage =
		| {
				type: 'welcome';
				id: string;
				room: string;
				users: RemoteUser[];
				messages: ChatMessage[];
				guests: string[];
		  }
		| { type: 'user_joined'; user: RemoteUser }
		| { type: 'user_left'; id: string }
		| { type: 'user_state'; user: RemoteUser }
		| { type: 'guestbook'; room: string; guests: string[] }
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
	let librarySearchButton = $state<HTMLButtonElement | null>(null);
	let librarySearchInput = $state<HTMLInputElement | null>(null);
	let jumpInput = $state<HTMLInputElement | null>(null);

	let startOpen = $state(true);
	let startQ = $state('0');
	let startR = $state('0');
	let playerName = $state('');
	let currentRoom = $state<Room>({ q: 0n, r: 0n });
	let hallway = $state<Room | null>(null);
	let bookSession = $state<{
		book: Book;
		page: number;
		search: string;
		searchOffset?: number;
		shareRecipe?: BookSearchRecipe;
	} | null>(null);
	let sharedReaderNeedsAudio = false;
	let bookOpen = $derived(bookSession !== null);
	let documentOpen = $state<TableDocumentKind | null>(null);
	let jumpOpen = $state(false);
	let jumpQ = $state('0');
	let jumpR = $state('0');
	let librarySearchQuery = $state('');
	let librarySearchMode = $state<LibrarySearchMode>('characters');
	let startOnFirstLine = $state(false);
	let librarySearchStatus = $state('');
	let hoverText = $state('');
	let hoverVisible = $state(false);
	let toastMessage = $state('');
	let toastVisible = $state(false);
	let realtimeEnabled = $state(false);
	let wsStatus = $state<'offline' | 'connecting' | 'online'>('offline');
	let guests = $state<string[]>([]);
	let activeUsers = $state<RemoteUser[]>([]);
	let chatMessages = $state<ChatMessage[]>([]);
	const audio = createRoomAudio(showToast);
	let stairLampX: number | null = null;

	let roomAddressText = $derived(
		`Q ${formatCoordinateCompact(currentRoom.q, 12)} · R ${formatCoordinateCompact(currentRoom.r, 12)}`
	);
	let hallwayAddressText = $derived(
		hallway
			? `R ${formatCoordinateCompact(hallway.r, 12)} · Q ${formatCoordinateCompact(hallway.q, 12)} → ${formatCoordinateCompact(hallway.q + 1n, 12)}`
			: ''
	);
	let realtimeAreaKey = $derived(roomWireKey(hallway ?? currentRoom, hallway !== null));
	let gazette = $derived(roomGazette(currentRoom));
	let hudPanel = $state<'search' | 'tools' | null>(null);
	let lookLocked = $state(false);
	let lookHint = $state('');
	let touchControls = $state(false);
	let chatOpen = $state(false);
	let canSearchLibrary = $derived(librarySearchQuery.trim().length > 0);
	let audioButtonLabel = $derived(
		audio.status === 'on'
			? 'Ambient sound on'
			: audio.status === 'starting'
				? 'Starting ambient sound'
				: audio.status === 'unavailable'
					? 'Ambient sound unavailable'
					: 'Ambient sound off'
	);
	let displayPlayerName = $derived(normalizedPlayerName());
	let scene!: THREE.Scene;
	let camera!: THREE.PerspectiveCamera;
	let renderer!: THREE.WebGLRenderer;
	let roomGroup!: THREE.Group;
	let remoteGroup!: THREE.Group;
	let chandelierLight!: THREE.PointLight;
	let roomLights!: THREE.Group;
	let matFloor!: THREE.MeshStandardMaterial;
	let matCeil!: THREE.MeshStandardMaterial;
	let matWall!: THREE.MeshStandardMaterial;
	let matShelf!: THREE.MeshStandardMaterial;
	let matTrim!: THREE.MeshStandardMaterial;
	let matRug!: THREE.MeshStandardMaterial;
	let matLampGlass!: THREE.MeshStandardMaterial;
	let matSconceBrass!: THREE.MeshStandardMaterial;
	let matSconceShade!: THREE.MeshStandardMaterial;
	let doorTargetMaterial!: THREE.MeshBasicMaterial;
	let highlightedDoorWood!: THREE.MeshStandardMaterial;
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
	let websocket: WebSocket | null = null;
	let clientId = $state('');
	let reconnectTimer = 0;
	let destroyed = false;
	let lastStateSentAt = 0;
	let lastStatePayload = '';
	onMount(() => {
		playerName = loadPlayerName();

		const last = loadLastRoom();
		if (last) {
			startQ = last.q.toString();
			startR = last.r.toString();
		}

		setupScene();
		if (!openSharedPage()) makeRoom(parseRoomCoordinate(startQ), parseRoomCoordinate(startR));
		frameId = requestAnimationFrame(animate);

		window.addEventListener('hashchange', openSharedPage);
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
		void detectRealtime();
	});

	onDestroy(() => {
		destroyed = true;
		window.clearTimeout(toastTimer);
		window.clearTimeout(reconnectTimer);
		cancelAnimationFrame(frameId);
		disconnectRealtime();
		audio.destroyRoomAudio();
		window.removeEventListener('hashchange', openSharedPage);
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
			doorTargetMaterial,
			matPaperEdge
		]);
		bookGeometry?.dispose();
		shelfGeometry?.dispose();
		wallGeometry?.dispose();
		trimGeometry?.dispose();
		portalGeometry?.dispose();
		highlightedDoorWood?.dispose();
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

		roomLights = new THREE.Group();
		scene.add(roomLights);
		chandelierLight = new THREE.PointLight(0xffca74, 4.1, 48, 1.6);
		chandelierLight.position.set(0, 4.55, 0);
		chandelierLight.castShadow = true;
		chandelierLight.shadow.autoUpdate = false;
		chandelierLight.shadow.mapSize.set(1024, 1024);
		chandelierLight.shadow.bias = -0.0008;
		roomLights.add(chandelierLight);

		const tableLight = new THREE.PointLight(0xffd9a0, 1.6, 14, 2.0);
		tableLight.position.set(0, 1.7, 0);
		roomLights.add(tableLight);

		const shelfFill = new THREE.PointLight(0xffe0ad, 1.1, 34, 1.35);
		shelfFill.position.set(0, 2.35, 0);
		roomLights.add(shelfFill);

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
		highlightedDoorWood = matShelf.clone();
		highlightedDoorWood.color.multiplyScalar(1.16);
		highlightedDoorWood.emissive.setHex(0x4a2f1b);
		highlightedDoorWood.emissiveIntensity = 0.08;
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
		doorTargetMaterial = new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide });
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
			],
			-DOOR_APPROACH_DISTANCE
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
		hallway = null;
		stairLampX = null;
		currentRoom = { q, r };
		clearRoom();
		roomLights.visible = true;
		bob = 0;
		stepDistance = 0;
		saveLastRoom(currentRoom);
		audio.transitionRoomAudio(currentRoom, 'room');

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

		const table = new THREE.Mesh(
			new THREE.CylinderGeometry(1.05, 1.05, TABLE_THICKNESS, 32),
			matShelf
		);
		table.position.y = TABLE_HEIGHT;
		table.castShadow = true;
		table.receiveShadow = true;
		roomGroup.add(table);
		selectionBlockers.push(table);
		addTableDocument('welcome', roomAddressText);
		addTableDocument('newspaper', gazette[0].book.title);
		if (realtimeEnabled) addTableDocument('guestbook', roomAddressText);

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

	function makeHallway(address: Room, playerX = 0) {
		hallway = address;
		clearRoom();
		roomLights.visible = false;
		updateHallAcoustics(address, playerX);
		const hall = buildHallwayScene(address, {
			wall: matWall,
			floor: matFloor,
			wood: matShelf,
			trim: matTrim,
			shade: matSconceShade,
			portal: doorTargetMaterial,
			portalGeometry,
			createLabelTexture,
			formatCoordinate: (value) => formatCoordinateCompact(value, 12)
		});
		const { normal } = sideInfo(0);
		hall.group.rotation.y = Math.atan2(normal.x, normal.z);
		for (const { end, mesh, woodwork } of hall.portals) {
			const side = end === 1 ? 0 : 3;
			const portal = mesh as Hoverable;
			portal.userData = { type: 'portal', side, label: portalLabel(side), woodwork };
			hoverables.push(portal);
		}
		selectionBlockers.push(...hall.blockers);
		roomGroup.add(hall.group);
		roomGroup.updateMatrixWorld(true);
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
		const wallStart = DOOR_WIDTH / 2 + JAMB_REVEAL;
		const halfRest = info.len / 2 - wallStart;
		const leftCenter = info.center.clone().addScaledVector(info.dir, -(wallStart + halfRest / 2));
		const rightCenter = info.center.clone().addScaledVector(info.dir, wallStart + halfRest / 2);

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
		lintel.scale.set(2 * wallStart, (WALL_HEIGHT - DOOR_HEIGHT) / WALL_HEIGHT, 1);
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

		const portal = new THREE.Mesh(portalGeometry, doorTargetMaterial) as unknown as Hoverable;
		portal.position.copy(info.center).addScaledVector(info.inward, 0.12);
		portal.position.y = DOOR_HEIGHT / 2;
		orientAlong(portal, info.dir);
		const { group: doorway, woodwork } = buildClosedDoorway(DOOR_WIDTH, DOOR_HEIGHT, {
			wood: matShelf,
			trim: matTrim
		});
		doorway.position.copy(info.center);
		doorway.rotation.y = Math.atan2(info.normal.x, info.normal.z);
		portal.userData = { type: 'portal', side: index, label: portalLabel(index), woodwork };
		roomGroup.add(doorway, portal);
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
		if (hallway) {
			const q = hallway.q + (index === 0 ? 1n : 0n);
			return `Room Q ${formatCoordinateCompact(q, coordinateLength)} · R ${formatCoordinateCompact(hallway.r, coordinateLength)}`;
		}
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

	function addTableDocument(kind: TableDocumentKind, subtitle: string) {
		const paper = createTableDocument(kind, TABLE_HEIGHT + TABLE_THICKNESS / 2, subtitle);
		roomGroup.add(paper);
		hoverables.push(paper);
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
				if (node instanceof THREE.InstancedMesh) node.dispose();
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
		return !startOpen && !bookOpen && !jumpOpen && !documentOpen;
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
			if (startOpen) return;
			if (bookOpen || jumpOpen || documentOpen) closeModals();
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
			if (!event.repeat && !audio.running) audio.startFootsteps();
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
		if (!audio.running) audio.startFootsteps();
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
		const delta = {
			x: (-sin * forward + cos * sideways) * speed,
			z: (-cos * forward - sin * sideways) * speed
		};
		if (hallway) {
			const start = toHallCoordinates(camera.position);
			const { position, elevation, exit } = moveInHallway(hallway, start, toHallCoordinates(delta));
			updateHallAcoustics(hallway, position.x);
			const eyeHeight = walkBob(Math.hypot(position.x - start.x, position.z - start.z), sprinting);
			placeInHallCoordinates(position.x, position.z, elevation + eyeHeight);
			if (exit?.kind === 'room') {
				travelThroughDoor(exit.end === 1 ? 0 : 3, position.x);
			} else if (exit?.kind === 'floor') {
				const address = { q: hallway.q, r: hallway.r + BigInt(exit.direction) };
				makeHallway(address, position.x);
				placeInHallCoordinates(position.x, position.z, eyeHeight);
				joinRealtimeRoom();
				sendLocalState(true);
				showToast(`Floor R ${formatCoordinateCompact(address.r)}`);
			}
			return;
		}

		const { position, crossing } = roomNavigator.move(camera.position, delta);
		const eyeHeight = walkBob(
			Math.hypot(position.x - camera.position.x, position.z - camera.position.z),
			sprinting
		);
		camera.position.set(position.x, eyeHeight, position.z);
		if (crossing) travelThroughDoor(crossing.side, crossing.along);
	}

	function walkBob(traveled: number, sprinting: boolean) {
		bob += traveled * 2.2;
		stepDistance += traveled;
		if (stepDistance > (sprinting ? 1.6 : 1.9)) {
			stepDistance = 0;
			audio.playFootstep(sprinting);
		}
		return EYE_HEIGHT + (reducedMotion ? 0 : Math.sin(bob) * 0.04);
	}

	function toHallCoordinates(point: { x: number; z: number }) {
		const { normal, dir } = sideInfo(0);
		return { x: -dir.x * point.x - dir.z * point.z, z: normal.x * point.x + normal.z * point.z };
	}

	function updateHallAcoustics(address: Room, x: number) {
		stairLampX = hallStairLampX(address, x);
		audio.transitionRoomAudio(address, stairLampX === null ? 'hallway' : 'stairs');
	}

	function updateStairLampSound() {
		if (stairLampX === null || !audio.enabled) return;
		const position = toHallCoordinates(camera.position);
		const right = toHallCoordinates({ x: Math.cos(yaw), z: -Math.sin(yaw) });
		const dx = stairLampX - position.x;
		const dz = -position.z;
		const distance = Math.hypot(dx, dz);
		const pan = (dx * right.x + dz * right.z) / Math.max(distance, 0.01);
		audio.updateStairLamp(distance, pan);
	}

	function placeInHallCoordinates(x: number, z: number, eyeHeight: number) {
		const { normal, dir } = sideInfo(0);
		camera.position.set(normal.x * z - dir.x * x, eyeHeight, normal.z * z - dir.z * x);
	}

	function travelThroughDoor(side: number, offset: number | undefined = undefined) {
		if (!isPassageSide(side) || !sceneIsActive()) return;
		const end: HallSide = side === 0 ? 1 : -1;
		const { normal } = sideInfo(0);
		const eyeHeight = EYE_HEIGHT + (reducedMotion ? 0 : Math.sin(bob) * 0.04);
		if (hallway) {
			const { q, r } = hallway;
			makeRoom(q + (end === 1 ? 1n : 0n), r);
			placeInHallCoordinates(offset ?? 0, -end * (APOTHEM - 1.3), eyeHeight);
		} else {
			const { q, r } = currentRoom;
			makeHallway({ q: q - (end === -1 ? 1n : 0n), r });
			placeInHallCoordinates(-end * (offset ?? 0), -end * (HALL_HALF_LENGTH - 0.95), eyeHeight);
		}
		if (offset === undefined) {
			yaw = Math.atan2(-end * normal.x, -end * normal.z);
			pitch = 0;
		}
		updateCameraRotation();
		joinRealtimeRoom();
		sendLocalState(true);
		showToast(
			hallway ? `Hallway · ${hallwayAddressText}` : `Entered ${roomAddressDisplay(currentRoom)}`
		);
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
			if (hovered.userData.type === 'portal') {
				for (const piece of hovered.userData.woodwork) piece.material = matShelf;
			}
			if (hovered.userData.type === 'document') hovered.userData.cover.emissiveIntensity = 0;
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
				for (const piece of hovered.userData.woodwork) piece.material = highlightedDoorWood;
				hoverText = `${hovered.userData.label} · ${touchControls ? 'Tap to enter' : 'Click or press E'}`;
			} else if (hovered.userData.type === 'document') {
				hovered.userData.cover.emissive.setHex(0x6a410f);
				hovered.userData.cover.emissiveIntensity = 0.65;
				hoverText = hovered.userData.title;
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
		// if (target.userData.type === 'portal' && first.distance > 3.2) return null;
		if (target.userData.type === 'document' && first.distance > 3.5) return null;
		const obstruction = raycaster.intersectObjects(selectionBlockers, false)[0];
		return obstruction && obstruction.distance + 0.01 < first.distance ? null : target;
	}

	function interact(pointer = pointerCenter) {
		if (!sceneIsActive()) return;
		camera.updateMatrixWorld();
		const target = pickTarget(pointer);
		if (target?.userData.type === 'book') openBook(target.userData);
		else if (target?.userData.type === 'portal') travelThroughDoor(target.userData.side);
		else if (target?.userData.type === 'document') {
			releaseLookLock();
			documentOpen = target.userData.kind;
		}
	}

	function openBook(
		book: Book,
		page = 1,
		search = '',
		searchOffset: number | undefined = undefined,
		shareRecipe: BookSearchRecipe | undefined = undefined
	) {
		releaseLookLock();
		keys.clear();
		documentOpen = null;
		bookSession = { book, page, search, searchOffset, shareRecipe };
	}

	function openSharedPage() {
		const shared = readBookShare(window.location.hash);
		if (!shared) return false;
		if (startOpen) sharedReaderNeedsAudio = true;
		startOpen = false;
		jumpToRoom(shared.book.q, shared.book.r);
		openBook(shared.book, shared.page, '', undefined, shared.recipe);
		connectRealtime();
		return true;
	}

	function closeModals() {
		if (sharedReaderNeedsAudio) {
			sharedReaderNeedsAudio = false;
			audio.startLibraryAudio();
		}
		bookSession = null;
		documentOpen = null;
		jumpOpen = false;
		keys.clear();
		void tick().then(() => librarySearchButton?.focus());
	}

	function enterLibrary() {
		startOpen = false;
		audio.startLibraryAudio();
		savePlayerName(playerName);
		jumpToRoom(parseRoomCoordinate(startQ), parseRoomCoordinate(startR));
		connectRealtime();
		if (!touchControls) requestLookLock();
		void tick().then(() => {
			if (!lookLocked) librarySearchButton?.focus();
		});
	}

	function openJumpModal() {
		releaseLookLock();
		keys.clear();
		const address = hallway ?? currentRoom;
		jumpQ = address.q.toString();
		jumpR = address.r.toString();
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

	function toggleHudPanel(panel: 'search' | 'tools') {
		hudPanel = hudPanel === panel ? null : panel;
		if (hudPanel === 'search') void tick().then(() => librarySearchInput?.focus());
	}

	function searchEntireLibrary(event: SubmitEvent) {
		event.preventDefault();
		const normalized = normalizeLibrarySearchText(librarySearchQuery);
		if (normalized.error) {
			librarySearchStatus = normalized.error;
			return;
		}

		try {
			const result = findTextInLibrary(normalized.text, librarySearchMode, startOnFirstLine);
			const { book, page } = result;
			librarySearchQuery = normalized.text;
			if (startOpen) {
				startOpen = false;
				audio.startLibraryAudio();
				savePlayerName(playerName);
				connectRealtime();
			}
			jumpToRoom(book.q, book.r);
			openBook(book, page, normalized.text, result.offset, {
				text: normalized.text,
				mode: librarySearchMode,
				firstLine: startOnFirstLine
			});
			librarySearchStatus = `Wall ${book.wall} · Shelf ${book.shelf} · Volume ${book.volume} · Page ${page}`;
			hudPanel = 'search';
			const line = Math.floor(result.offset / PAGE_COLUMN_COUNT) + 1;
			const column = (result.offset % PAGE_COLUMN_COUNT) + 1;
			showToast(`Found passage at line ${line}, column ${column}.`);
		} catch (error) {
			librarySearchStatus = error instanceof Error ? error.message : 'Library search failed.';
		}
	}

	async function detectRealtime() {
		try {
			const response = await fetch('/babel-ws', { method: 'HEAD', cache: 'no-store' });
			if (destroyed || response.headers.get('X-Babel-WebSocket') !== 'enabled') return;
			if (!hallway) {
				addTableDocument('guestbook', roomAddressText);
				roomGroup.updateMatrixWorld(true);
			}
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
		guests = [];
		clearRemoteUsers();
		if (destroyed || startOpen) return;
		window.clearTimeout(reconnectTimer);
		reconnectTimer = window.setTimeout(connectRealtime, 1200);
	}

	function joinRealtimeRoom() {
		clearRemoteUsers();
		chatMessages = [];
		guests = [];
		lastStatePayload = '';
		if (wsStatus !== 'online') return;
		sendRealtime({
			type: 'join',
			room: realtimeAreaKey,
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
			if (message.room !== realtimeAreaKey) return;
			clientId = message.id;
			clearRemoteUsers();
			for (const user of message.users) updateRemoteUser(user);
			chatMessages = message.messages;
			guests = message.guests ?? [];
			return;
		}

		if (message.type === 'guestbook') {
			if (message.room === realtimeAreaKey) guests = message.guests;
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
		}
	}

	function updateRemoteUser(user: RemoteUser) {
		if (user.id === clientId || user.room !== realtimeAreaKey) return;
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

	function sendChat(text: string) {
		if (wsStatus !== 'online') {
			showToast('Room chat is offline.');
			return false;
		}
		sendRealtime({ type: 'chat', text });
		return true;
	}

	function normalizedPlayerName() {
		const trimmed = playerName.trim();
		if (trimmed) return trimmed.slice(0, 32);
		return 'Reader';
	}

	function remoteColor(id: string) {
		return REMOTE_COLORS[fnv1a(id) % REMOTE_COLORS.length];
	}

	function roomWireKey(room: Room, inHallway: boolean) {
		const prefix = inHallway ? 'hall-v1' : 'room-v1';
		return `${prefix}:${fnv1a128(`${room.q},${room.r}`)}`;
	}

	function fnv1a128(str: string) {
		let hash = ROOM_KEY_HASH_OFFSET;
		for (let i = 0; i < str.length; i++) {
			hash ^= BigInt(str.charCodeAt(i));
			hash = (hash * ROOM_KEY_HASH_PRIME) & ROOM_KEY_HASH_MASK;
		}
		return hash.toString(16).padStart(32, '0');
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
		updateStairLampSound();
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
		<StartMenu
			bind:q={startQ}
			bind:r={startR}
			bind:playerName
			bind:query={librarySearchQuery}
			bind:searchMode={librarySearchMode}
			bind:startOnFirstLine
			searchStatus={librarySearchStatus}
			{realtimeEnabled}
			onEnter={enterLibrary}
			onSearch={searchEntireLibrary}
		/>
	{/if}

	{#if !startOpen}
		<div inert={bookOpen || jumpOpen || documentOpen !== null}>
			<div class="hud">
				<div class="hud-card">
					<div class="hud-header">
						<span class="hud-title">{hallway ? 'Hallway' : 'Room'}</span>
						<span class="address hud-location" aria-live="polite">
							{hallway ? hallwayAddressText : roomAddressText}
						</span>
					</div>
					<div class="hud-actions">
						<button
							type="button"
							aria-label={`Use previous door · ${portalLabel(3)}`}
							onclick={() => travelThroughDoor(3)}>← Prev</button
						>
						<button
							type="button"
							aria-label={`Use next door · ${portalLabel(0)}`}
							onclick={() => travelThroughDoor(0)}>Next →</button
						>
						<button
							type="button"
							bind:this={librarySearchButton}
							aria-label="Search the library"
							aria-expanded={hudPanel === 'search'}
							onclick={() => toggleHudPanel('search')}>Search</button
						>
						<button
							type="button"
							aria-expanded={hudPanel === 'tools'}
							onclick={() => toggleHudPanel('tools')}>Tools</button
						>
						<button
							class="hud-look-button"
							type="button"
							aria-label="Mouse look"
							aria-pressed={lookLocked}
							title={lookLocked ? 'Release mouse (Esc)' : 'Enable mouse look'}
							onclick={() => (lookLocked ? releaseLookLock() : requestLookLock())}
						>
							<span class="hud-look-icon" aria-hidden="true"></span>
						</button>
					</div>
					{#if lookHint}<p class="small hud-hint" role="status">{lookHint}</p>{/if}
					{#if hudPanel === 'search'}
						<form class="hud-panel library-search" onsubmit={searchEntireLibrary}>
							<input
								class="library-search-input"
								type="search"
								aria-label="Passage text"
								placeholder="Find a passage"
								bind:this={librarySearchInput}
								bind:value={librarySearchQuery}
								autocomplete="off"
							/>
							<LibrarySearchOptions bind:mode={librarySearchMode} bind:startOnFirstLine />
							<button type="submit" disabled={!canSearchLibrary}>Search all</button>
							{#if librarySearchStatus}
								<div class="small search-result-status" role="status">{librarySearchStatus}</div>
							{/if}
						</form>
					{:else if hudPanel === 'tools'}
						<div class="hud-panel">
							<div class="row">
								<button type="button" onclick={openJumpModal}>Jump to room</button>
								<button type="button" onclick={() => jumpToRoom(0n, 0n)}>Return to origin</button>
								<button
									type="button"
									onclick={() => (lookLocked ? releaseLookLock() : requestLookLock())}
									>{lookLocked ? 'Release mouse (Esc)' : 'Enable mouse look'}</button
								>
								<button
									type="button"
									aria-pressed={audio.enabled}
									disabled={audio.status === 'starting' || audio.status === 'unavailable'}
									onclick={audio.toggleRoomAudio}>{audioButtonLabel}</button
								>
								<button
									type="button"
									aria-pressed={audio.footstepsEnabled}
									onclick={audio.toggleFootsteps}>Footsteps</button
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
										<dd>Click or drag the scene, or use I J K L</dd>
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
							</details>
						</div>
					{/if}
				</div>
			</div>

			{#if realtimeEnabled}
				<RoomChat
					bind:open={chatOpen}
					{wsStatus}
					{activeUsers}
					{displayPlayerName}
					{chatMessages}
					{clientId}
					onSend={sendChat}
				/>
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

	{#if bookSession}
		{#key bookSession}
			<BookReader
				book={bookSession.book}
				initialPage={bookSession.page}
				initialSearch={bookSession.search}
				initialSearchOffset={bookSession.searchOffset}
				shareRecipe={bookSession.shareRecipe}
				onClose={closeModals}
			/>
		{/key}
	{/if}

	{#if documentOpen}
		<TableDocumentReader
			kind={documentOpen}
			{gazette}
			roomLabel={roomAddressText}
			welcomeNote={roomWelcomeNote(currentRoom)}
			{guests}
			connected={wsStatus === 'online'}
			onRead={openBook}
			onClose={closeModals}
		/>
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

	/*:global(button:focus-visible) {
		text-decoration: underline;
		text-decoration-thickness: 2px;
		text-underline-offset: 0.25em;*/
	:global(button:focus-visible),
	:global(input:focus-visible) {
		filter: brightness(1.3);
	}

	/*:global(input:focus-visible),*/
	:global(.library-shell summary:focus-visible) {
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

	:global(.library-shell .row) {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		align-items: center;
	}

	:global(.library-shell .modal-main label) {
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
		gap: 8px 12px;
		align-items: center;
		justify-content: space-between;
	}

	.library-search-input {
		width: 100%;
		min-width: 0;
	}

	:global(.library-shell .search-result-status) {
		flex-basis: 100%;
		overflow-wrap: anywhere;
	}

	.hud {
		position: fixed;
		left: 14px;
		top: 14px;
		z-index: 5;
		width: min(330px, calc(100vw - 28px));
		pointer-events: none;
	}

	.hud .hud-card {
		box-sizing: border-box;
		max-height: min(65dvh, 30rem);
		overflow: auto;
		padding: 10px;
	}

	:global(.library-shell .hud-card) {
		pointer-events: auto;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: var(--panel);
		box-shadow: 0 18px 60px rgba(0, 0, 0, 0.28);
		backdrop-filter: blur(10px);
		padding: 12px;
	}

	:global(.library-shell .hud-title) {
		color: var(--gold-2);
		font-weight: 700;
		letter-spacing: 0.03em;
	}

	:global(.library-shell .address) {
		font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
		color: #fff4d5;
		overflow-wrap: anywhere;
	}

	:global(.library-shell .small) {
		font-size: 0.78rem;
		color: var(--muted);
	}

	.hud-header {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 4px 8px;
	}

	.hud-location {
		font-size: 0.75rem;
	}

	.hud-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 8px;
	}

	.hud button {
		padding: 6px 10px;
		min-height: 36px;
		border: 0;
		border-radius: 5px;
		background: rgba(255, 245, 225, 0.055);
		box-shadow: none;
		font-size: 0.875rem;
	}

	.hud button:hover:not(:disabled),
	.hud button:focus-visible {
		background: rgba(255, 245, 225, 0.1);
	}

	.hud button[aria-expanded='true'],
	.hud button[aria-pressed='true'] {
		background: rgba(255, 223, 140, 0.14);
		color: var(--gold-2);
	}

	.hud .hud-look-button {
		display: inline-grid;
		place-items: center;
		width: 36px;
		padding: 0;
	}

	.hud-look-icon {
		box-sizing: border-box;
		width: 12px;
		height: 17px;
		border: 1px solid currentColor;
		border-radius: 6px;
		background: linear-gradient(currentColor, currentColor) center 3px / 1px 4px no-repeat;
	}

	.hud-hint {
		margin: 8px 0 0;
	}

	.help,
	.hud-panel {
		margin-top: 8px;
		padding-top: 8px;
		border-top: 1px solid var(--line);
	}

	.hud-panel {
		margin-top: 12px;
		padding-top: 12px;
	}

	:global(.library-shell summary) {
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

	:global(.library-shell .reader-chip),
	:global(.library-shell .pill) {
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

	:global(.library-shell .modal) {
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

	:global(.library-shell .modal-card) {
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

	:global(.library-shell .modal-head),
	:global(.library-shell .modal-foot) {
		padding: 14px 16px;
		display: flex;
		gap: 10px;
		align-items: center;
		justify-content: space-between;
		border-bottom: 1px solid var(--line);
	}

	:global(.library-shell .modal-head > div) {
		min-width: 0;
	}

	:global(.library-shell .modal-head button) {
		flex: 0 0 auto;
	}

	:global(.library-shell .modal-foot) {
		border-bottom: none;
		border-top: 1px solid var(--line);
	}

	:global(.library-shell .modal-main) {
		padding: 16px;
		overflow: auto;
		min-height: 0;
	}

	@media (max-width: 820px) {
		:global(.library-shell .hud-card) {
			box-sizing: border-box;
		}

		.hud .hud-card {
			max-height: calc(45dvh - 14px);
		}

		:global(.library-shell .modal-head),
		:global(.library-shell .modal-foot) {
			align-items: flex-start;
			flex-direction: column;
		}
	}
</style>
