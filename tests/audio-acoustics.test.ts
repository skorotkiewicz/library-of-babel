import assert from 'node:assert/strict';
import test from 'node:test';
import { audioProfileFor, hallStairLampX } from '../src/lib/audio-acoustics.ts';

test('an address has a repeatable reading-room mood, including negative coordinates', () => {
	const room = { q: -839n, r: -13n };
	assert.deepEqual(audioProfileFor(room, 'room'), audioProfileFor({ ...room }, 'room'));

	const moods = new Set(
		Array.from(
			{ length: 16 },
			(_, q) => audioProfileFor({ q: BigInt(q), r: room.r }, 'room').ambientEffect
		)
	);
	assert.ok(moods.size > 1);
});

test('the hallway has a tighter footstep echo than its stairwell', () => {
	const address = { q: 0n, r: 0n };
	const room = audioProfileFor(address, 'room');
	const hallway = audioProfileFor(address, 'hallway');
	const stairs = audioProfileFor(address, 'stairs');
	assert.equal(hallway.ambientEffect, 'knocks');
	assert.equal(stairs.ambientEffect, 'lamp');
	assert.equal(room.stepEchoes.length, 0);
	assert.ok(hallway.stepEchoes.length > 0);
	assert.ok(stairs.stepEchoes.at(-1)!.delay > hallway.stepEchoes.at(-1)!.delay);
	assert.ok(stairs.reverbSeconds > hallway.reverbSeconds);
});

test('the stairwell sound activates in either wing and stays off in ordinary hallways', () => {
	assert.equal(hallStairLampX({ q: 0n, r: 0n }, 0), null);
	assert.equal(hallStairLampX({ q: 1n, r: 0n }, 3), null);
	assert.ok(hallStairLampX({ q: 0n, r: 0n }, 3)! > 3);
	assert.ok(hallStairLampX({ q: -4n, r: -1n }, -3)! < -3);
});
