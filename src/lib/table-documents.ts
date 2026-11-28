import * as THREE from 'three';
import { tableDocumentTitles, type TableDocumentKind } from './room-papers';

const placements = {
	welcome: { x: -0.46, z: 0.23, angle: 0.2, width: 0.36, depth: 0.44, thickness: 0.01 },
	newspaper: { x: 0.25, z: 0.3, angle: -0.12, width: 0.53, depth: 0.62, thickness: 0.019 },
	guestbook: { x: 0.04, z: -0.46, angle: 0.08, width: 0.42, depth: 0.49, thickness: 0.05 }
};

export type TableDocumentHit = {
	type: 'document';
	kind: TableDocumentKind;
	title: string;
	cover: THREE.MeshStandardMaterial;
	disposeMaterial: true;
};

function coverTexture(kind: TableDocumentKind, subtitle: string) {
	const canvas = document.createElement('canvas');
	canvas.width = 256;
	canvas.height = 320;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Canvas 2D context unavailable.');

	const guestbook = kind === 'guestbook';
	ctx.fillStyle = guestbook ? '#562c26' : kind === 'newspaper' ? '#ddc8a0' : '#f1dfb5';
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	ctx.strokeStyle = guestbook ? '#c59755' : '#8b6d46';
	ctx.strokeRect(12, 12, 232, 296);
	ctx.fillStyle = guestbook ? '#e7c58a' : '#412d20';
	ctx.textAlign = 'center';
	ctx.font = 'bold 31px Georgia, serif';
	ctx.fillText(tableDocumentTitles[kind], 128, 69, 210);
	ctx.font = '15px Georgia, serif';
	ctx.fillText(subtitle, 128, 106, 210);

	if (!guestbook) {
		ctx.fillRect(22, 124, 212, 2);
		ctx.globalAlpha = 0.35;
		const columns = kind === 'newspaper' ? 2 : 1;
		const columnWidth = 212 / columns;
		for (let column = 0; column < columns; column++) {
			for (let row = 0; row < 10; row++) {
				const width = columnWidth - (row % 3 === 2 ? 24 : 8);
				ctx.fillRect(22 + column * columnWidth, 143 + row * 14, width, 2);
			}
		}
	}

	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	return texture;
}

export function createTableDocument(kind: TableDocumentKind, surface: number, subtitle: string) {
	const { x, z, angle, width, depth, thickness } = placements[kind];
	const geometry = new THREE.BoxGeometry(width, thickness, depth);
	geometry.clearGroups();
	geometry.addGroup(0, 12, 0);
	geometry.addGroup(12, 6, 1);
	geometry.addGroup(18, 18, 0);

	const edges = new THREE.MeshStandardMaterial({ color: 0xb59c75, roughness: 0.94 });
	const cover = new THREE.MeshStandardMaterial({
		map: coverTexture(kind, subtitle),
		roughness: 0.9
	});
	const paper = new THREE.Mesh(geometry, [edges, cover]) as THREE.Mesh<
		THREE.BoxGeometry,
		THREE.MeshStandardMaterial[]
	> & { userData: TableDocumentHit };
	paper.position.set(x, surface + thickness / 2, z);
	paper.rotation.y = angle;
	paper.receiveShadow = true;
	paper.name = tableDocumentTitles[kind];
	paper.userData = { type: 'document', kind, title: paper.name, cover, disposeMaterial: true };
	return paper;
}
