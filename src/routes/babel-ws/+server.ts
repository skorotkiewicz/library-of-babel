import { upgradeWebSocket } from '@vercel/functions';
import { env } from '$env/dynamic/private';
import {
	connectRoomSocket,
	MAX_ROOM_MESSAGE_BYTES,
	REALTIME_ENABLED_HEADERS
} from '$lib/server/room-websocket';
import type { RequestHandler } from './$types';

function realtimeEnabled() {
	return env.VERCEL === '1' && env.BABEL_WEBSOCKET === '1';
}

function capabilityResponse() {
	return new Response(null, {
		status: 204,
		headers: realtimeEnabled() ? REALTIME_ENABLED_HEADERS : { 'Cache-Control': 'no-store' }
	});
}

export const HEAD: RequestHandler = capabilityResponse;

export const GET: RequestHandler = ({ request }) => {
	if (!realtimeEnabled() || request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
		return capabilityResponse();
	}
	return upgradeWebSocket(connectRoomSocket, { maxPayload: MAX_ROOM_MESSAGE_BYTES });
};
