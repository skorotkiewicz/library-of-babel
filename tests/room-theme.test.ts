import assert from 'node:assert/strict';
import test from 'node:test';
import { roomTheme } from '../src/lib/room-theme.ts';

test('returning to a room generates the same eight-bar score', () => {
	const address = { q: -(10n ** 90n), r: -3n };
	const theme = roomTheme(address);
	assert.deepEqual(theme, roomTheme({ ...address }));
	assert.equal(theme.bars.length, 8);
});

test('neighboring rooms share a key but can have different melodies', () => {
	const first = roomTheme({ q: 0n, r: 0n });
	const otherRooms = Array.from({ length: 8 }, (_, q) => roomTheme({ q: BigInt(q) + 1n, r: 0n }));
	assert.ok(otherRooms.every((theme) => theme.tonic === first.tonic));
	assert.ok(
		otherRooms.some((theme) => JSON.stringify(theme.bars[0]) !== JSON.stringify(first.bars[0]))
	);
	assert.notEqual(roomTheme({ q: 0n, r: 1n }).tonic, first.tonic);
});

test('the opening phrase returns over the chord progression', () => {
	const { bars, tonic } = roomTheme({ q: 0n, r: 0n });
	assert.deepEqual(
		bars.slice(0, 4).map((bar) => bar[0].midi - tonic),
		[0, -4, -9, -2]
	);
	assert.deepEqual(bars[0], bars[4]);
	assert.ok(bars.every((bar) => bar.every((note) => note.beat + note.length <= 4)));
});
