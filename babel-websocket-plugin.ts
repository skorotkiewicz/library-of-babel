import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import type { Plugin, PreviewServer, ViteDevServer } from 'vite';

const WS_PATH = '/babel-ws';
const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_TEXT_BYTES = 4096;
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
	socket: Socket;
	buffer: Buffer;
	position: Position;
	rotation: Rotation;
};

type WireMessage = {
	type?: unknown;
	room?: unknown;
	name?: unknown;
	position?: unknown;
	rotation?: unknown;
	text?: unknown;
};

const clients = new Map<string, Client>();
const rooms = new Map<string, Set<string>>();
const roomMessages = new Map<string, RoomMessage[]>();
const roomGuests = new Map<string, string[]>();

export function babelWebSocketPlugin(): Plugin {
	return {
		name: 'babel-room-websocket',
		configureServer: configureWebSocket,
		configurePreviewServer: configureWebSocket
	};
}

function configureWebSocket(
	server: Pick<ViteDevServer | PreviewServer, 'httpServer' | 'middlewares'>
) {
	if (!server.httpServer) return;

	server.middlewares.use((request, response, next) => {
		if (request.method !== 'HEAD' || !isBabelSocketRequest(request)) {
			next();
			return;
		}
		response.writeHead(204, { 'X-Babel-WebSocket': 'enabled', 'Cache-Control': 'no-store' });
		response.end();
	});

	server.httpServer.on('upgrade', (request, socket, head) => {
		if (!isBabelSocketRequest(request)) return;
		handleUpgrade(request, socket as Socket, head);
	});
}

function isBabelSocketRequest(request: IncomingMessage) {
	return request.url?.split('?', 1)[0] === WS_PATH;
}

function handleUpgrade(request: IncomingMessage, socket: Socket, head: Buffer) {
	const key = request.headers['sec-websocket-key'];
	if (typeof key !== 'string') {
		socket.destroy();
		return;
	}

	const accept = createHash('sha1').update(`${key}${WS_MAGIC}`).digest('base64');
	socket.write(
		[
			'HTTP/1.1 101 Switching Protocols',
			'Upgrade: websocket',
			'Connection: Upgrade',
			`Sec-WebSocket-Accept: ${accept}`,
			'',
			''
		].join('\r\n')
	);
	socket.setNoDelay(true);

	const client: Client = {
		id: randomUUID(),
		name: 'Reader',
		room: null,
		socket,
		buffer: head.length ? Buffer.from(head) : Buffer.alloc(0),
		position: { x: 0, y: 1.65, z: 3 },
		rotation: { yaw: Math.PI, pitch: 0 }
	};
	clients.set(client.id, client);

	socket.on('data', (chunk: Buffer) => handleData(client, chunk));
	socket.on('close', () => removeClient(client));
	socket.on('error', () => removeClient(client));

	if (client.buffer.length > 0) processBuffer(client);
}

function handleData(client: Client, chunk: Buffer) {
	client.buffer = Buffer.concat([client.buffer, chunk]);
	processBuffer(client);
}

function processBuffer(client: Client) {
	try {
		while (client.buffer.length > 0) {
			const frame = readFrame(client.buffer);
			if (!frame) return;
			client.buffer = client.buffer.subarray(frame.bytesConsumed);

			if (frame.opcode === 0x8) {
				client.socket.end();
				removeClient(client);
				return;
			}

			if (frame.opcode === 0x9) {
				writeFrame(client.socket, frame.payload, 0xa);
				continue;
			}

			if (frame.opcode !== 0x1) continue;
			if (frame.payload.length > MAX_TEXT_BYTES) {
				client.socket.destroy();
				removeClient(client);
				return;
			}

			handleClientMessage(client, frame.payload.toString('utf8'));
		}
	} catch {
		client.socket.destroy();
		removeClient(client);
	}
}

function readFrame(buffer: Buffer) {
	if (buffer.length < 2) return null;

	const first = buffer[0];
	const second = buffer[1];
	const fin = (first & 0x80) !== 0;
	const opcode = first & 0x0f;
	const masked = (second & 0x80) !== 0;
	let payloadLength = second & 0x7f;
	let offset = 2;

	if (!fin) throw new Error('Fragmented websocket frames are not supported.');

	if (payloadLength === 126) {
		if (buffer.length < offset + 2) return null;
		payloadLength = buffer.readUInt16BE(offset);
		offset += 2;
	} else if (payloadLength === 127) {
		if (buffer.length < offset + 8) return null;
		const bigLength = buffer.readBigUInt64BE(offset);
		if (bigLength > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Frame too large.');
		payloadLength = Number(bigLength);
		offset += 8;
	}

	if (!masked) throw new Error('Client websocket frame was not masked.');
	if (buffer.length < offset + 4 + payloadLength) return null;

	const mask = buffer.subarray(offset, offset + 4);
	offset += 4;
	const payload = Buffer.alloc(payloadLength);
	for (let index = 0; index < payloadLength; index++) {
		payload[index] = buffer[offset + index] ^ mask[index % 4];
	}

	return {
		opcode,
		payload,
		bytesConsumed: offset + payloadLength
	};
}

function writeJson(client: Client, payload: unknown) {
	writeFrame(client.socket, Buffer.from(JSON.stringify(payload)), 0x1);
}

function writeFrame(socket: Socket, payload: Buffer, opcode: number) {
	const length = payload.length;
	let header: Buffer;

	if (length <= 125) {
		header = Buffer.alloc(2);
		header[1] = length;
	} else if (length <= 65535) {
		header = Buffer.alloc(4);
		header[1] = 126;
		header.writeUInt16BE(length, 2);
	} else {
		header = Buffer.alloc(10);
		header[1] = 127;
		header.writeBigUInt64BE(BigInt(length), 2);
	}

	header[0] = 0x80 | opcode;
	socket.write(Buffer.concat([header, payload]));
}

function handleClientMessage(client: Client, text: string) {
	let message: WireMessage;
	try {
		message = JSON.parse(text) as WireMessage;
	} catch {
		return;
	}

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
	const guests = rememberGuest(room, name);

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
	broadcast(room, { type: 'guestbook', room, guests }, client.id);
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

	client.position = sanitizePosition(position, client.position);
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

function sanitizePosition(value: unknown, fallback: Position): Position {
	if (!isRecord(value)) return fallback;
	return {
		x: finiteNumber(value.x, fallback.x, -200, 200),
		y: finiteNumber(value.y, fallback.y, 0, 8),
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
