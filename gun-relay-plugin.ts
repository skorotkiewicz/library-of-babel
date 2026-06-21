import Gun from 'gun';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import type { Plugin } from 'vite';

type HttpServer = {
	on(
		event: 'request',
		listener: (request: IncomingMessage, response: ServerResponse) => void
	): void;
	on(
		event: 'upgrade',
		listener: (request: IncomingMessage, socket: Socket, head: Buffer) => void
	): void;
};

const attachedServers = new WeakSet<HttpServer>();

export function gunRelayPlugin(): Plugin {
	return {
		name: 'babel-gun-relay',
		configureServer: attachGunRelay,
		configurePreviewServer: attachGunRelay
	};
}

function attachGunRelay(server: { httpServer?: HttpServer | null }) {
	const httpServer = server.httpServer;
	if (!httpServer || attachedServers.has(httpServer)) return;

	attachedServers.add(httpServer);
	(Gun as unknown as (options: unknown) => unknown)({
		web: httpServer,
		file: false
	});
}
