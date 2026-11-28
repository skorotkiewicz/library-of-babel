type Point = { x: number; z: number };
type Side = { normal: Point; dir: Point; passage: boolean; inset: number };
type Obstacle = Point & { radius: number };
type Crossing = { side: number; along: number };

const PLAYER_RADIUS = 0.34;
const MAX_STEP = 0.14;
export const PASSAGE_EXIT_DEPTH = 0.5;
export const DOOR_APPROACH_DISTANCE = 0.28;

const dot = (a: Point, b: Point) => a.x * b.x + a.z * b.z;

export function movementSeconds(previous: number | undefined, now: number) {
	return previous === undefined ? 0 : Math.max(0, Math.min(0.05, (now - previous) / 1000));
}

export function createRoomNavigator(
	apothem: number,
	doorWidth: number,
	sides: Side[],
	obstacles: Obstacle[],
	passageExitDepth = PASSAGE_EXIT_DEPTH
) {
	const clearance = doorWidth / 2 - PLAYER_RADIUS;

	function move(start: Point, delta: Point): { position: Point; crossing?: Crossing } {
		const position = { x: start.x, z: start.z };
		const steps = Math.ceil(Math.hypot(delta.x, delta.z) / MAX_STEP);
		for (let step = 0; step < steps; step++) {
			const previous = { ...position };
			position.x += delta.x / steps;
			position.z += delta.z / steps;

			for (let pass = 0; pass < 5; pass++) {
				for (const { normal, dir, passage, inset } of sides) {
					const wall = apothem - inset - PLAYER_RADIUS;
					const excess = dot(position, normal) - wall;
					if (excess <= 0) continue;
					const along = dot(position, dir);
					if (passage && Math.abs(along) <= clearance) continue;
					if (
						passage &&
						dot(previous, normal) > wall &&
						Math.abs(dot(previous, dir)) <= clearance
					) {
						// A player already inside the opening slides past the jamb.
						const overhang = along - Math.sign(along) * (clearance - 0.00001);
						position.x -= dir.x * overhang;
						position.z -= dir.z * overhang;
					} else {
						position.x -= normal.x * excess;
						position.z -= normal.z * excess;
					}
				}
				for (const obstacle of obstacles) {
					const x = position.x - obstacle.x;
					const z = position.z - obstacle.z;
					const distance = Math.hypot(x, z);
					const radius = obstacle.radius + PLAYER_RADIUS;
					if (distance >= radius) continue;
					position.x = obstacle.x + (distance === 0 ? 1 : x / distance) * radius;
					position.z = obstacle.z + (distance === 0 ? 0 : z / distance) * radius;
				}
			}

			for (const [side, { normal, dir, passage }] of sides.entries()) {
				if (!passage || dot(position, normal) < apothem + passageExitDepth) continue;
				const along = dot(position, dir);
				if (Math.abs(along) <= clearance) return { position, crossing: { side, along } };
			}
		}
		return { position };
	}
	return { move };
}
