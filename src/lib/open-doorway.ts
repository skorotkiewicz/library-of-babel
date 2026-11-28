import * as THREE from 'three';

type DoorwayMaterials = {
	wall: THREE.Material;
	floor: THREE.Material;
	wood: THREE.Material;
	trim: THREE.Material;
};

export function buildOpenDoorway(
	width: number,
	height: number,
	destination: 'hallway' | 'reading-room',
	{ wall, floor, wood, trim }: DoorwayMaterials
) {
	const doorway = new THREE.Group();
	doorway.name = 'Open wooden doorway';

	function box(
		parent: THREE.Group,
		material: THREE.Material,
		w: number,
		h: number,
		d: number,
		x: number,
		y: number,
		z: number
	) {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
		mesh.position.set(x, y, z);
		mesh.receiveShadow = true;
		parent.add(mesh);
	}

	const leafWidth = width / 2 - 0.055;
	const leafHeight = height - 0.085;
	for (const side of [-1, 1]) {
		const hinge = new THREE.Group();
		hinge.position.set(side * (width / 2 + 0.025), 0, 0.09);
		hinge.rotation.y = (side * Math.PI) / 2;
		doorway.add(hinge);

		const center = (-side * leafWidth) / 2;
		box(hinge, wood, leafWidth, leafHeight, 0.095, center, leafHeight / 2 + 0.04, 0);
		for (const face of [-1, 1]) {
			for (const y of [0.24, 0.74]) {
				box(
					hinge,
					floor,
					leafWidth - 0.24,
					leafHeight * 0.35,
					0.018,
					center,
					leafHeight * y,
					face * 0.052
				);
			}
			const pull = -side * (leafWidth - 0.18);
			box(hinge, trim, 0.065, 0.21, 0.027, pull, 1.11, face * 0.057);
			box(hinge, trim, 0.15, 0.037, 0.068, pull + side * 0.048, 1.11, face * 0.084);
		}
	}

	const hall = destination === 'hallway';
	const depth = hall ? 10 : 12;
	const outerWidth = hall ? 3.9 : 7.4;
	const ceiling = hall ? 3.35 : 6.2;
	box(doorway, floor, outerWidth, 0.15, depth, 0, -0.079, depth / 2);
	box(doorway, wall, outerWidth, 0.15, depth, 0, ceiling + 0.075, depth / 2);
	box(doorway, wall, outerWidth, ceiling, 0.16, 0, ceiling / 2, depth);
	for (const side of [-1, 1]) {
		const x = (side * outerWidth) / 2;
		box(doorway, wall, 0.15, ceiling, depth, x, ceiling / 2, depth / 2);
		box(doorway, wood, 0.13, 0.82, depth, x - side * 0.095, 0.41, depth / 2);
		if (!hall) {
			box(doorway, wood, 0.45, 3.75, 4.8, x - side * 0.3, 1.875, 4.4);
			for (let shelf = 0; shelf < 4; shelf++) {
				box(doorway, floor, 0.73, 0.065, 4.8, x - side * 0.45, 0.55 + shelf * 0.83, 4.4);
			}
			doorway.add(shelfBooks(x - side * 0.54));
		}
	}
	if (hall) {
		box(doorway, wood, 1.3, 2.8, 0.12, 0, 1.4, depth - 0.13);
		box(doorway, trim, 0.12, 0.05, 0.08, 0.46, 1.12, depth - 0.23);
	}
	return doorway;
}

function shelfBooks(x: number) {
	const colors = [0x743a31, 0x43564d, 0x624c73, 0x744f33, 0x334653];
	const booksPerShelf = 14;
	const books = new THREE.InstancedMesh(
		new THREE.BoxGeometry(0.31, 0.52, 0.25),
		new THREE.MeshStandardMaterial({ roughness: 0.87 }),
		booksPerShelf * 4
	);
	const matrix = new THREE.Matrix4();
	const color = new THREE.Color();
	for (let index = 0; index < books.count; index++) {
		const shelf = Math.floor(index / booksPerShelf);
		const z = 2.23 + (index % booksPerShelf) * 0.33;
		matrix.makeTranslation(x, 0.8425 + shelf * 0.83, z);
		books.setMatrixAt(index, matrix);
		books.setColorAt(index, color.setHex(colors[(index * 3 + shelf) % colors.length]));
	}
	books.receiveShadow = true;
	books.userData.disposeMaterial = true;
	return books;
}
