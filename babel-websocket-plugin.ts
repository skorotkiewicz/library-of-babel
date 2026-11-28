import type { Plugin, PreviewServer, ViteDevServer } from 'vite';
import { WebSocketServer } from 'ws';
import {
	connectRoomSocket,
	MAX_ROOM_MESSAGE_BYTES,
	REALTIME_ENABLED_HEADERS,
	ROOM_SOCKET_PATH
} from './src/lib/server/room-websocket.ts';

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
	const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_ROOM_MESSAGE_BYTES });

	server.middlewares.use((request, response, next) => {
		if (request.method !== 'HEAD' || request.url?.split('?', 1)[0] !== ROOM_SOCKET_PATH) {
			next();
			return;
		}
		response.writeHead(204, REALTIME_ENABLED_HEADERS);
		response.end();
	});

	server.httpServer.on('upgrade', (request, socket, head) => {
		if (request.url?.split('?', 1)[0] !== ROOM_SOCKET_PATH) return;
		sockets.handleUpgrade(request, socket, head, connectRoomSocket);
	});
	server.httpServer.once('close', () => sockets.close());
}
