import { randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';

export const ROOM_SOCKET_PATH = '/babel-ws';
export const MAX_ROOM_MESSAGE_BYTES = 4096;
export const REALTIME_ENABLED_HEADERS = {
	'X-Babel-WebSocket': 'enabled',
	'Cache-Control': 'no-store'
};
const ROOM_HISTORY_LIMIT = 60;
const ROOM_GUEST_LIMIT = 32;
const GUESTBOOK_ROOM_LIMIT = 256;

type Position = {
	x: number;
	y: number;
	z: number;
};

type Rotation = {
	yaw: number;
	pitch: number;
};

type RoomMessage = {
	id: string;
	userId: string;
	name: string;
	text: string;
	time: number;
};

type Client = {
	id: string;
	name: string;
	room: string | null;
	socket: WebSocket;
	position: Position;
	rotation: Rotation;
};

const clients = new Map<string, Client>();
const rooms = new Map<string, Set<string>>();
const roomMessages = new Map<string, RoomMessage[]>();
const roomGuests = new Map<string, string[]>();

export function connectRoomSocket(socket: WebSocket) {
	const client: Client = {
		id: randomUUID(),
		name: 'Reader',
		room: null,
		socket,
		position: { x: 0, y: 1.65, z: 3 },
		rotation: { yaw: Math.PI, pitch: 0 }
	};
	clients.set(client.id, client);
	socket.on('message', (data, isBinary) => {
		if (!isBinary) handleClientMessage(client, data.toString());
	});
	socket.on('close', () => removeClient(client));
	socket.on('error', () => {
		removeClient(client);
		socket.terminate();
	});
}

function writeJson(client: Client, payload: unknown) {
	if (client.socket.readyState === client.socket.OPEN) {
		client.socket.send(JSON.stringify(payload));
	}
}

function handleClientMessage(client: Client, text: string) {
	let message: unknown;
	try {
		message = JSON.parse(text);
	} catch {
		return;
	}

	if (!isRecord(message)) return;

	if (message.type === 'join') {
		joinRoom(client, sanitizeRoom(message.room), sanitizeName(message.name));
		return;
	}

	if (message.type === 'state') {
		updateClientState(client, message.position, message.rotation);
		return;
	}

	if (message.type === 'chat') {
		postRoomMessage(client, message.text);
	}
}

function joinRoom(client: Client, room: string, name: string) {
	if (client.room && client.room !== room) leaveRoom(client);
	client.name = name;
	client.room = room;

	let members = rooms.get(room);
	if (!members) {
		members = new Set();
		rooms.set(room, members);
	}
	members.add(client.id);
	const guests = room.startsWith('hall-v1:') ? [] : rememberGuest(room, name);

	const users = [...members]
		.map((id) => clients.get(id))
		.filter((member): member is Client => Boolean(member))
		.filter((member) => member.id !== client.id)
		.map(snapshotClient);

	writeJson(client, {
		type: 'welcome',
		id: client.id,
		room,
		users,
		messages: roomMessages.get(room) ?? [],
		guests
	});
	broadcast(room, { type: 'user_joined', user: snapshotClient(client) }, client.id);
	if (guests.length) broadcast(room, { type: 'guestbook', room, guests }, client.id);
}

function rememberGuest(room: string, name: string) {
	const earlier = roomGuests.get(room) ?? [];
	const guests = [name, ...earlier.filter((guest) => guest !== name)].slice(0, ROOM_GUEST_LIMIT);
	roomGuests.delete(room);
	roomGuests.set(room, guests);
	if (roomGuests.size > GUESTBOOK_ROOM_LIMIT) {
		const oldest = roomGuests.keys().next().value;
		if (oldest !== undefined) roomGuests.delete(oldest);
	}
	return guests;
}

function leaveRoom(client: Client) {
	if (!client.room) return;

	const room = client.room;
	const members = rooms.get(room);
	members?.delete(client.id);
	if (members?.size === 0) {
		rooms.delete(room);
		roomMessages.delete(room);
	}

	client.room = null;
	broadcast(room, { type: 'user_left', id: client.id }, client.id);
}

function removeClient(client: Client) {
	if (!clients.has(client.id)) return;
	leaveRoom(client);
	clients.delete(client.id);
}

function updateClientState(client: Client, position: unknown, rotation: unknown) {
	if (!client.room) return;

	client.position = sanitizePosition(position, client.position, client.room.startsWith('hall-v1:'));
	client.rotation = sanitizeRotation(rotation, client.rotation);
	broadcast(client.room, { type: 'user_state', user: snapshotClient(client) }, client.id);
}

function postRoomMessage(client: Client, value: unknown) {
	if (!client.room || typeof value !== 'string') return;

	const text = value.replace(/\s+/g, ' ').trim().slice(0, 500);
	if (!text) return;

	const message: RoomMessage = {
		id: randomUUID(),
		userId: client.id,
		name: client.name,
		text,
		time: Date.now()
	};

	const history = roomMessages.get(client.room) ?? [];
	history.push(message);
	roomMessages.set(client.room, history.slice(-ROOM_HISTORY_LIMIT));
	broadcast(client.room, { type: 'chat', message });
}

function broadcast(room: string, payload: unknown, exceptId?: string) {
	const members = rooms.get(room);
	if (!members) return;

	for (const id of members) {
		if (id === exceptId) continue;
		const client = clients.get(id);
		if (client) writeJson(client, payload);
	}
}

function snapshotClient(client: Client) {
	return {
		id: client.id,
		name: client.name,
		room: client.room,
		position: client.position,
		rotation: client.rotation
	};
}

function sanitizeRoom(value: unknown) {
	return typeof value === 'string' && value.length > 0 ? value.slice(0, 80) : '0,0';
}

function sanitizeName(value: unknown) {
	if (typeof value !== 'string') return 'Reader';
	const name = value.replace(/\s+/g, ' ').trim().slice(0, 32);
	return name || 'Reader';
}

function sanitizePosition(value: unknown, fallback: Position, hallway: boolean): Position {
	if (!isRecord(value)) return fallback;
	return {
		x: finiteNumber(value.x, fallback.x, -200, 200),
		y: finiteNumber(value.y, fallback.y, hallway ? -8 : 0, 8),
		z: finiteNumber(value.z, fallback.z, -200, 200)
	};
}

function sanitizeRotation(value: unknown, fallback: Rotation): Rotation {
	if (!isRecord(value)) return fallback;
	return {
		yaw: finiteNumber(value.yaw, fallback.yaw, -Math.PI * 8, Math.PI * 8),
		pitch: finiteNumber(value.pitch, fallback.pitch, -Math.PI, Math.PI)
	};
}

function finiteNumber(value: unknown, fallback: number, min: number, max: number) {
	if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
	return Math.max(min, Math.min(max, value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}
