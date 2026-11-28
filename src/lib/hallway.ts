import type { Room } from './books';
import { DOOR_APPROACH_DISTANCE } from './navigation';

export const HALL_HALF_LENGTH = 7.6;
export const HALL_HALF_WIDTH = 1.95;
export const HALL_HEIGHT = 3.35;
export const STAIR_WIDTH = 2.15;
export const STAIR_RAMP_END = 4.8;
export const STAIR_LANDING_EDGE = 7.42;
export const FLOOR_RISE = 4.4;

const STAIR_SPACING = 4n;
const PLAYER_RADIUS = 0.34;
const DOOR_HALF_WIDTH = 1.5;
const MAX_STEP = 0.14;

export type HallSide = -1 | 1;
type Point = { x: number; z: number };
type HallExit = { kind: 'room'; end: HallSide } | { kind: 'floor'; direction: HallSide };

function sideOf(value: number): HallSide {
	return value < 0 ? -1 : 1;
}

export function stairUpSide({ q, r }: Room): HallSide | 0 {
	if (q % STAIR_SPACING !== 0n) return 0;
	return r % 2n === 0n ? 1 : -1;
}

export function stairwellInDirection(q: bigint, direction: HallSide) {
	const fromLower = ((q % STAIR_SPACING) + STAIR_SPACING) % STAIR_SPACING;
	return direction === -1 ? q - (fromLower || STAIR_SPACING) : q + STAIR_SPACING - fromLower;
}

export function moveInHallway(
	address: Room,
	start: Point,
	delta: Point
): { position: Point; elevation: number; exit?: HallExit } {
	const up = stairUpSide(address);
	const position = { ...start };
	const steps = Math.ceil(Math.hypot(delta.x, delta.z) / MAX_STEP);
	const doorClearance = DOOR_HALF_WIDTH - PLAYER_RADIUS;
	const roomExit = HALL_HALF_LENGTH - DOOR_APPROACH_DISTANCE;

	function walkable(x: number, z: number) {
		const across = Math.abs(x);
		const along = Math.abs(z);
		if (across <= HALL_HALF_WIDTH - PLAYER_RADIUS && along <= HALL_HALF_LENGTH - PLAYER_RADIUS) {
			return true;
		}
		if (across <= doorClearance && along <= roomExit + MAX_STEP) return true;
		if (
			!up ||
			across > HALL_HALF_WIDTH + STAIR_WIDTH - PLAYER_RADIUS ||
			along > STAIR_LANDING_EDGE - PLAYER_RADIUS
		) {
			return false;
		}
		if (across >= HALL_HALF_WIDTH + PLAYER_RADIUS) return true;
		const direction = sideOf(x) === up ? 1 : -1;
		return -direction * z >= STAIR_RAMP_END + PLAYER_RADIUS;
	}

	for (let step = 0; step < steps; step++) {
		const x = position.x + delta.x / steps;
		const z = position.z + delta.z / steps;
		if (walkable(x, position.z)) position.x = x;
		if (walkable(position.x, z)) position.z = z;

		if (Math.abs(position.z) >= roomExit) {
			return { position, elevation: 0, exit: { kind: 'room', end: sideOf(position.z) } };
		}
		if (up && Math.abs(position.x) >= HALL_HALF_WIDTH + PLAYER_RADIUS) {
			const direction = sideOf(position.x) === up ? 1 : -1;
			if (direction * position.z >= STAIR_RAMP_END + PLAYER_RADIUS) {
				return {
					position,
					elevation: direction * FLOOR_RISE,
					exit: { kind: 'floor', direction }
				};
			}
		}
	}

	const direction = sideOf(position.x) === up ? 1 : -1;
	const onStairs = up !== 0 && Math.abs(position.x) >= HALL_HALF_WIDTH;
	const progress = (direction * position.z + STAIR_RAMP_END) / (2 * STAIR_RAMP_END);
	const elevation = onStairs ? direction * FLOOR_RISE * Math.max(0, Math.min(1, progress)) : 0;
	return { position, elevation };
}
