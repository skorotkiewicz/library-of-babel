import type { Room } from './books';
import { HALL_HALF_WIDTH, STAIR_WIDTH, stairUpSide } from './hallway';
import { fnv1a, mulberry32 } from './random';

export type AcousticSpace = 'room' | 'hallway' | 'stairs';

type AcousticProfile = {
	ambientEffect: 'creaks' | 'knocks' | 'lamp' | null;
	reverbSeconds: number;
	reverbLevel: number;
	stepFrequency: number;
	stepEchoes: readonly { delay: number; level: number }[];
};

const readingRoom: AcousticProfile = {
	ambientEffect: null,
	reverbSeconds: 0.65,
	reverbLevel: 0.12,
	stepFrequency: 500,
	stepEchoes: []
};

const roomMoods: readonly AcousticProfile[] = [
	readingRoom,
	{ ...readingRoom, reverbSeconds: 1.35, reverbLevel: 0.24 },
	{ ...readingRoom, ambientEffect: 'creaks', reverbSeconds: 1.05, reverbLevel: 0.18 }
];

const circulationProfiles: Record<'hallway' | 'stairs', AcousticProfile> = {
	hallway: {
		...readingRoom,
		ambientEffect: 'knocks',
		reverbSeconds: 0.9,
		reverbLevel: 0.24,
		stepFrequency: 950,
		stepEchoes: [{ delay: 0.09, level: 0.32 }]
	},
	stairs: {
		...readingRoom,
		ambientEffect: 'lamp',
		reverbSeconds: 2.4,
		reverbLevel: 0.36,
		stepFrequency: 1250,
		stepEchoes: [
			{ delay: 0.145, level: 0.38 },
			{ delay: 0.32, level: 0.2 }
		]
	}
};

export function audioProfileFor(room: Room, space: AcousticSpace): AcousticProfile {
	if (space !== 'room') return circulationProfiles[space];
	const random = mulberry32(fnv1a(`${room.q},${room.r}|acoustics`));
	return roomMoods[Math.floor(random() * roomMoods.length)];
}

export function hallStairLampX(address: Room, x: number) {
	if (Math.abs(x) < HALL_HALF_WIDTH || !stairUpSide(address)) return null;
	return Math.sign(x) * (HALL_HALF_WIDTH + STAIR_WIDTH);
}
