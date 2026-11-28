import assert from 'node:assert/strict';
import test from 'node:test';
import { createRoomNavigator, movementSeconds } from '../src/lib/navigation.ts';

const room = createRoomNavigator(
	10,
	3,
	Array.from({ length: 6 }, (_, index) => {
		const angle = (index * Math.PI) / 3;
		const normal = { x: Math.cos(angle), z: Math.sin(angle) };
		return { normal, dir: { x: -normal.z, z: normal.x }, passage: index % 3 === 0, inset: 0.14 };
	}),
	[{ x: 0, z: 0, radius: 1.05 }]
);

test('movement uses real frame time and caps stalled frames', () => {
	assert.equal(movementSeconds(undefined, 10), 0);
	assert.equal(movementSeconds(10, 110), 0.05);
	assert.equal(movementSeconds(10, 18), 0.008);
	assert.equal(movementSeconds(30, 20), 0);
});

test('only the clear span of a passage crosses into a neighboring room', () => {
	assert.equal(room.move({ x: 8, z: 0.5 }, { x: 3, z: 0 }).crossing?.side, 0);
	assert.equal(room.move({ x: -8, z: -0.5 }, { x: -3, z: 0 }).crossing?.side, 3);
	const blocked = room.move({ x: 8, z: 1.35 }, { x: 3, z: 0 });
	assert.equal(blocked.crossing, undefined);
	assert.ok(blocked.position.x < 10);
});

test('the player slides along a wall and cannot walk through the table', () => {
	const wall = room.move({ x: 9, z: 2 }, { x: 2, z: 1 });
	assert.ok(wall.position.x < 10 && wall.position.z > 2.5);
	const table = room.move({ x: 0, z: 2 }, { x: 0, z: -4 });
	assert.ok(table.position.z > 1.05);
});

test('the jamb keeps sideways movement inside the opening during a crossing', () => {
	const result = room.move({ x: 10.15, z: 1.03 }, { x: 0.7, z: 0.5 });
	assert.equal(result.crossing?.side, 0);
	assert.ok(Math.abs(result.crossing!.along) < 1.5);
});
