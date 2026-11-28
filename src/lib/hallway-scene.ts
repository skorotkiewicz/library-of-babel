import * as THREE from 'three';
import type { Room } from './books';
import {
	FLOOR_RISE,
	HALL_HALF_LENGTH,
	HALL_HALF_WIDTH,
	HALL_HEIGHT,
	STAIR_LANDING_EDGE,
	STAIR_RAMP_END,
	STAIR_WIDTH,
	nearestStairwell,
	stairUpSide,
	type HallSide
} from './hallway';
import { fnv1a, mulberry32 } from './random';
import { buildClosedDoorway, JAMB_REVEAL } from './closed-doorway';

const SIDES = [-1, 1] as const;
const WALL_DEPTH = 0.18;
const FRAME_DEPTH = 0.14;
const DOOR_WIDTH = 3;
const DOOR_HEIGHT = 2.83;
const STAIR_ENTRY_HEIGHT = HALL_HEIGHT - 0.65;
const STAIR_TREADS = Math.ceil(FLOOR_RISE / 0.16);

type Dimensions = [x: number, y: number, z: number];

type HallwaySceneOptions = {
	wall: THREE.Material;
	floor: THREE.Material;
	wood: THREE.Material;
	trim: THREE.Material;
	shade: THREE.Material;
	portal: THREE.Material;
	portalGeometry: THREE.PlaneGeometry;
	createLabelTexture: (text: string, radius: number) => THREE.CanvasTexture;
	formatCoordinate: (coordinate: bigint) => string;
};

export function buildHallwayScene(address: Room, options: HallwaySceneOptions) {
	const { wall, floor, wood, trim, shade, portal, portalGeometry, formatCoordinate } = options;
	const group = new THREE.Group();
	const portals: { end: HallSide; mesh: THREE.Mesh; woodwork: THREE.Mesh[] }[] = [];
	const blockers: THREE.Mesh[] = [];
	const upSide = stairUpSide(address);

	function box(
		material: THREE.Material,
		size: Dimensions,
		position: Dimensions,
		blocksSight = false,
		slope = 0
	) {
		const geometry = new THREE.BoxGeometry(...size);
		if (slope) {
			// The sloped faces end directly over the landing edges.
			const vertices = geometry.attributes.position;
			for (let index = 0; index < vertices.count; index++) {
				vertices.setY(index, vertices.getY(index) + slope * vertices.getZ(index));
			}
			geometry.computeVertexNormals();
		}
		const mesh = new THREE.Mesh(geometry, material);
		mesh.position.set(...position);
		mesh.receiveShadow = true;
		group.add(mesh);
		if (blocksSight) blockers.push(mesh);
		return mesh;
	}

	function image(texture: THREE.CanvasTexture, width: number, height: number) {
		const mesh = new THREE.Mesh(
			new THREE.PlaneGeometry(width, height),
			new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false })
		);
		mesh.userData.disposeMaterial = true;
		group.add(mesh);
		return mesh;
	}

	function label(text: string, width: number, position: Dimensions, rotation: number) {
		const mesh = image(options.createLabelTexture(text, 8), width, width / 4);
		mesh.position.set(...position);
		mesh.rotation.y = rotation;
	}

	function wallSpan(side: HallSide, start: number, end: number, elevation = 0) {
		const length = end - start;
		const center = (start + end) / 2;
		const wallX = side * (HALL_HALF_WIDTH + WALL_DEPTH / 2);
		const panelX = side * (HALL_HALF_WIDTH - 0.016);
		box(
			wall,
			[WALL_DEPTH, HALL_HEIGHT, length],
			[wallX, elevation + HALL_HEIGHT / 2, center],
			true
		);
		box(wood, [0.062, 0.91, length], [panelX, elevation + 0.455, center]);
		box(wood, [0.15, 0.13, length], [panelX, elevation + 0.075, center]);
		box(wood, [0.13, 0.102, length], [panelX, elevation + 0.955, center]);
		box(trim, [0.08, 0.022, length], [panelX, elevation + 1.01, center]);
	}

	function addHallSurfaces(elevation: number) {
		const width = HALL_HALF_WIDTH * 2;
		const length = HALL_HALF_LENGTH * 2;
		box(floor, [width, 0.18, length], [0, elevation - 0.09, 0], true);
		box(wall, [width, 0.2, length], [0, elevation + HALL_HEIGHT + 0.1, 0], true);
	}

	function addSconce(side: HallSide, wallX: number, y: number, z: number) {
		box(wood, [0.07, 0.48, 0.25], [wallX - side * 0.025, y, z]);
		box(trim, [0.23, 0.046, 0.1], [wallX - side * 0.135, y - 0.13, z]);
		const lampX = wallX - side * 0.26;
		box(shade, [0.19, 0.24, 0.22], [lampX, y, z]);
		for (const cap of SIDES) {
			box(trim, [0.25, 0.05, 0.29], [lampX, y + cap * 0.138, z]);
		}
		const light = new THREE.PointLight(0xffbd78, 5.6, 7.8, 1.55);
		light.position.set(lampX - side * 0.052, y, z);
		group.add(light);
	}

	function addPicture(side: HallSide, z: number) {
		const wallX = side * HALL_HALF_WIDTH;
		const y = 1.92;
		box(wood, [0.102, 1.54, 1.26], [wallX - side * 0.041, y, z]);
		box(trim, [0.038, 1.42, 1.14], [wallX - side * 0.087, y, z]);
		const picture = image(createPictureTexture(side, address), 1.09, 1.37);
		picture.position.set(wallX - side * 0.108, y, z);
		picture.rotation.y = (-side * Math.PI) / 2;
	}

	function addEnd(end: HallSide, elevation = 0, interactive = true) {
		const z = end * HALL_HALF_LENGTH;
		const wallStart = DOOR_WIDTH / 2 + JAMB_REVEAL;
		const jambWidth = HALL_HALF_WIDTH - wallStart;
		for (const side of SIDES) {
			box(
				wall,
				[jambWidth, HALL_HEIGHT, WALL_DEPTH],
				[side * (wallStart + jambWidth / 2), elevation + HALL_HEIGHT / 2, z],
				true
			);
			box(
				wood,
				[FRAME_DEPTH, DOOR_HEIGHT, 0.27],
				[side * (DOOR_WIDTH / 2 + FRAME_DEPTH / 2), elevation + DOOR_HEIGHT / 2, z]
			);
		}
		box(
			wood,
			[DOOR_WIDTH + 2 * FRAME_DEPTH, HALL_HEIGHT - DOOR_HEIGHT, 0.27],
			[0, elevation + (HALL_HEIGHT + DOOR_HEIGHT) / 2, z],
			true
		);
		box(trim, [DOOR_WIDTH + 2 * FRAME_DEPTH, 0.026, 0.29], [0, elevation + DOOR_HEIGHT + 0.025, z]);
		const rotation = end === 1 ? Math.PI : 0;
		const { group: doorway, woodwork } = buildClosedDoorway(DOOR_WIDTH, DOOR_HEIGHT, {
			wood,
			trim
		});
		doorway.position.set(0, elevation, z);
		doorway.rotation.y = end === 1 ? 0 : Math.PI;
		group.add(doorway);
		if (interactive) {
			const mesh = new THREE.Mesh(portalGeometry, portal);
			mesh.position.set(0, elevation + DOOR_HEIGHT / 2, z - end * 0.12);
			mesh.scale.y = (DOOR_HEIGHT - 0.08) / portalGeometry.parameters.height;
			mesh.rotation.y = rotation;
			group.add(mesh);
			portals.push({ end, mesh, woodwork });
		}
		const target = end === 1 ? address.q + 1n : address.q;
		label(
			`READING ROOM Q ${formatCoordinate(target)}`,
			1.7,
			[0, elevation + 3.09, z - end * 0.147],
			rotation
		);
	}

	function addLandingHall(side: HallSide, end: HallSide, elevation: number) {
		const openingStart = end === 1 ? STAIR_RAMP_END : -STAIR_LANDING_EDGE;
		const openingEnd = end === 1 ? STAIR_LANDING_EDGE : -STAIR_RAMP_END;
		addHallSurfaces(elevation);
		wallSpan(side, -HALL_HALF_LENGTH, openingStart, elevation);
		wallSpan(side, openingEnd, HALL_HALF_LENGTH, elevation);
		const opposite = side === 1 ? -1 : 1;
		wallSpan(opposite, -HALL_HALF_LENGTH, HALL_HALF_LENGTH, elevation);
		addSconce(opposite, opposite * HALL_HALF_WIDTH, elevation + 2.42, end * 5.55);
		for (const cap of SIDES) addEnd(cap, elevation, false);
	}

	function addStairWing(side: HallSide, direction: HallSide) {
		const x = side * (HALL_HALF_WIDTH + STAIR_WIDTH / 2);
		const outerX = side * (HALL_HALF_WIDTH + STAIR_WIDTH);
		// Keep the sloped stair surfaces behind the flat hallway wall.
		const recess = 0.02;
		const deckWidth = STAIR_WIDTH - 2 * recess;
		const innerWallX = side * (HALL_HALF_WIDTH + WALL_DEPTH / 2 + recess);
		const run = STAIR_RAMP_END * 2;
		const rise = direction * FLOOR_RISE;
		const slope = FLOOR_RISE / run;
		const depth = run / STAIR_TREADS;
		const stepRise = FLOOR_RISE / STAIR_TREADS;
		const centerHeight = rise / 2;
		const landingDepth = STAIR_LANDING_EDGE - STAIR_RAMP_END;
		const entryEnd = direction === 1 ? -1 : 1;
		const entryZ = entryEnd * (STAIR_RAMP_END + landingDepth / 2);
		const railX = outerX - side * 0.145;

		box(wood, [deckWidth, 0.18, run], [x, centerHeight - 0.177, 0], true, slope);
		box(wall, [deckWidth, 0.16, run], [x, centerHeight + HALL_HEIGHT, 0], true, slope);
		for (const wallX of [outerX, innerWallX]) {
			box(
				wall,
				[WALL_DEPTH, HALL_HEIGHT, run],
				[wallX, centerHeight + HALL_HEIGHT / 2, 0],
				true,
				slope
			);
		}

		const treads = new THREE.InstancedMesh(
			new THREE.BoxGeometry(deckWidth, stepRise + 0.054, depth + 0.01),
			floor,
			STAIR_TREADS
		);
		const treadTransform = new THREE.Matrix4();
		for (let step = 0; step < STAIR_TREADS; step++) {
			const z = -STAIR_RAMP_END + depth * (step + 0.5);
			const treadHeight = Math.min(0, rise) + (step + 1) * stepRise;
			treadTransform.makeTranslation(x, treadHeight - (stepRise + 0.054) / 2, z);
			treads.setMatrixAt(step, treadTransform);
		}
		treads.receiveShadow = true;
		group.add(treads);
		blockers.push(treads);

		for (const end of SIDES) {
			const y = end === entryEnd ? 0 : rise;
			const z = end * (STAIR_RAMP_END + landingDepth / 2);
			box(floor, [STAIR_WIDTH, 0.15, landingDepth], [x, y - 0.075, z], true);
			box(wall, [STAIR_WIDTH, 0.16, landingDepth], [x, y + HALL_HEIGHT, z], true);
			box(wall, [WALL_DEPTH, HALL_HEIGHT, landingDepth], [outerX, y + HALL_HEIGHT / 2, z], true);
			box(
				wall,
				[deckWidth, HALL_HEIGHT, WALL_DEPTH],
				[x, y + HALL_HEIGHT / 2, end * STAIR_LANDING_EDGE],
				true
			);
			if (end !== entryEnd) addLandingHall(side, end, y);
			const floorNumber = end === entryEnd ? address.r : address.r + BigInt(direction);
			const otherFloor = end === entryEnd ? address.r + BigInt(direction) : address.r;
			const arrow = side === end ? '→' : '←';
			const signZ = end * (STAIR_RAMP_END + 0.58);
			const signY = y + HALL_HEIGHT - 0.37;
			const front = end === 1 ? Math.PI : 0;
			box(wood, [1.68, 0.45, 0.08], [x, signY, signZ], true);
			for (const hanger of SIDES) {
				box(trim, [0.035, 0.095, 0.035], [x + hanger * 0.58, y + HALL_HEIGHT - 0.102, signZ]);
			}
			label(
				`HALLWAY R ${formatCoordinate(floorNumber)} ${arrow}`,
				1.62,
				[x, signY, signZ - end * 0.042],
				front
			);
			label(
				`STAIRS ${otherFloor > floorNumber ? 'UP' : 'DOWN'} · R ${formatCoordinate(otherFloor)}`,
				1.62,
				[x, signY, signZ + end * 0.042],
				front + Math.PI
			);
		}

		box(wood, [0.087, 0.088, run], [railX, centerHeight + 0.97, 0], false, slope);
		for (let post = 0; post <= 6; post++) {
			const z = run * (post / 6 - 0.5);
			box(trim, [0.058, 0.8, 0.058], [railX, centerHeight + slope * z + 0.58, z]);
		}
		addSconce(side, outerX, centerHeight + 2.1, 0);

		const wallX = side * (HALL_HALF_WIDTH + WALL_DEPTH / 2);
		const height = HALL_HEIGHT - STAIR_ENTRY_HEIGHT;
		box(
			wood,
			[WALL_DEPTH, height, landingDepth],
			[wallX, STAIR_ENTRY_HEIGHT + height / 2, entryZ],
			true
		);
		for (const jamb of SIDES) {
			box(
				wood,
				[WALL_DEPTH + 0.09, STAIR_ENTRY_HEIGHT, 0.095],
				[wallX, STAIR_ENTRY_HEIGHT / 2, entryZ + jamb * (landingDepth / 2 + 0.046)],
				true
			);
		}
		const target = formatCoordinate(address.r + BigInt(direction));
		const signWidth = 1.76;
		label(
			`STAIRS ${direction === 1 ? 'UP' : 'DOWN'} · R ${target}`,
			signWidth,
			[side * (HALL_HALF_WIDTH - 0.012), STAIR_ENTRY_HEIGHT + signWidth / 8 + 0.03, entryZ],
			(-side * Math.PI) / 2
		);
	}

	addHallSurfaces(0);
	const nearest = nearestStairwell(address.q);
	for (const side of SIDES) {
		const wallX = side * HALL_HALF_WIDTH;
		box(wood, [0.18, 0.16, HALL_HALF_LENGTH * 2], [wallX, HALL_HEIGHT - 0.07, 0]);
		box(trim, [0.095, 0.027, HALL_HALF_LENGTH * 2], [wallX - side * 0.068, HALL_HEIGHT - 0.14, 0]);
		if (upSide) {
			const direction = side === upSide ? 1 : -1;
			const opening =
				direction === 1
					? [-STAIR_LANDING_EDGE, -STAIR_RAMP_END]
					: [STAIR_RAMP_END, STAIR_LANDING_EDGE];
			wallSpan(side, -HALL_HALF_LENGTH, opening[0]);
			wallSpan(side, opening[1], HALL_HALF_LENGTH);
			addStairWing(side, direction);
		} else {
			wallSpan(side, -HALL_HALF_LENGTH, HALL_HALF_LENGTH);
			const heading = nearest > address.q ? 1 : -1;
			const arrow = heading === side ? '→' : '←';
			label(
				`STAIRS Q ${formatCoordinate(nearest)} ${arrow}`,
				1.8,
				[wallX - side * 0.013, 1.76, side * 1.9],
				(-side * Math.PI) / 2
			);
		}
		addPicture(side, -side * 1.9);
		const lampEnd = upSide ? side * upSide : side;
		addSconce(side, wallX, 2.42, lampEnd * 5.55);
		addEnd(side);
	}

	return { group, portals, blockers };
}

function createPictureTexture(side: HallSide, { q, r }: Room) {
	const random = mulberry32(fnv1a(`${q},${r}|hallway-picture|${side}`));
	const canvas = document.createElement('canvas');
	canvas.width = 256;
	canvas.height = 320;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Canvas 2D context unavailable.');

	const palette =
		side === -1
			? ['#c2a47a', '#957655', '#544536', '#211e1b', '#e5c289']
			: ['#ad9c78', '#687064', '#374943', '#242f2d', '#d4b576'];
	const [mount, stone, shadow, ink, light] = palette;
	ctx.fillStyle = mount;
	ctx.fillRect(0, 0, 256, 320);
	ctx.strokeStyle = ink;
	ctx.lineWidth = 1;
	ctx.strokeRect(10, 11, 236, 298);
	ctx.save();
	ctx.beginPath();
	ctx.rect(18, 20, 220, 280);
	ctx.clip();
	ctx.fillStyle = stone;
	ctx.fillRect(18, 20, 220, 280);

	// Successive arches and their floor seams converge toward the distant opening.
	const vanishingX = (side === -1 ? 110 : 147) + Math.round((random() - 0.5) * 30);
	for (let depth = 7; depth >= 0; depth--) {
		const scale = 0.73 ** depth;
		const width = 206 * scale;
		const center = vanishingX + (128 - vanishingX) * scale;
		const crown = 161 - 147 * scale;
		const base = 165 + 150 * scale;
		const spring = crown + width * 0.47;
		ctx.beginPath();
		ctx.moveTo(center - width / 2, base);
		ctx.lineTo(center - width / 2, spring);
		ctx.bezierCurveTo(center - width / 2, crown, center - width / 4, crown, center, crown);
		ctx.bezierCurveTo(
			center + width / 4,
			crown,
			center + width / 2,
			crown,
			center + width / 2,
			spring
		);
		ctx.lineTo(center + width / 2, base);
		ctx.lineWidth = Math.max(3, width * 0.074);
		ctx.strokeStyle = depth % 2 ? shadow : ink;
		ctx.stroke();
		ctx.lineWidth = Math.max(1, width * 0.009);
		ctx.strokeStyle = light;
		ctx.stroke();
	}
	ctx.strokeStyle = shadow;
	ctx.lineWidth = 1.1;
	for (let x = -60; x <= 320; x += 28) {
		ctx.beginPath();
		ctx.moveTo(vanishingX + (x - vanishingX) * 0.1, 179);
		ctx.lineTo(x, 300);
		ctx.stroke();
	}
	for (let row = 1; row < 8; row++) {
		const y = 179 + row * row * 2.7;
		ctx.beginPath();
		ctx.moveTo(128 - (y - 179) * 1.01, y);
		ctx.lineTo(128 + (y - 179) * 1.01, y);
		ctx.stroke();
	}

	ctx.globalAlpha = 0.17;
	for (let grain = 0; grain < 4600; grain++) {
		ctx.fillStyle = random() < 0.5 ? ink : light;
		ctx.fillRect(18 + random() * 220, 20 + random() * 280, 1, 1 + random() * 1.7);
	}
	ctx.restore();

	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.anisotropy = 4;
	return texture;
}
