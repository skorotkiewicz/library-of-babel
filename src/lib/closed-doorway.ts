import * as THREE from 'three';

export const JAMB_REVEAL = 0.045;

type DoorwayMaterials = {
	wood: THREE.Material;
	trim: THREE.Material;
};

export function buildClosedDoorway(
	width: number,
	height: number,
	{ wood, trim }: DoorwayMaterials
) {
	const doorway = new THREE.Group();
	doorway.name = 'Closed wooden doors';
	const woodwork: THREE.Mesh[] = [];

	function box(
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
		doorway.add(mesh);
		return mesh;
	}

	const leafWidth = width / 2 - 0.024;
	const leafHeight = height - 0.085;
	const centerY = leafHeight / 2 + 0.04;
	for (const side of [-1, 1]) {
		const centerX = (side * width) / 4;
		woodwork.push(box(wood, leafWidth, leafHeight, 0.095, centerX, centerY, 0));
		for (const y of [0.24, 0.74]) {
			woodwork.push(
				box(wood, leafWidth - 0.24, leafHeight * 0.35, 0.018, centerX, leafHeight * y, -0.052)
			);
		}
		const handleX = side * 0.19;
		box(trim, 0.065, 0.21, 0.027, handleX, 1.11, -0.057);
		box(trim, 0.15, 0.037, 0.068, handleX + side * 0.048, 1.11, -0.084);
	}
	woodwork.push(box(wood, 0.04, leafHeight, 0.118, 0, centerY, 0));
	return { group: doorway, woodwork };
}
