<script module lang="ts">
	export type ChatMessage = {
		id: string;
		userId: string;
		name: string;
		text: string;
		time: number;
	};
</script>

<script lang="ts">
	let {
		open = $bindable(false),
		wsStatus,
		activeUsers,
		displayPlayerName,
		chatMessages,
		clientId,
		onSend
	}: {
		open: boolean;
		wsStatus: 'offline' | 'connecting' | 'online';
		activeUsers: { id: string; name: string }[];
		displayPlayerName: string;
		chatMessages: ChatMessage[];
		clientId: string;
		onSend: (text: string) => boolean;
	} = $props();

	let chatLogElement = $state<HTMLDivElement | null>(null);
	let chatDraft = $state('');
	let canSendChat = $derived(wsStatus === 'online' && chatDraft.trim().length > 0);
	let connectionLabel = $derived(
		wsStatus === 'online' ? 'Live' : wsStatus === 'connecting' ? 'Connecting' : 'Offline'
	);

	$effect(() => {
		if (chatMessages.length && chatLogElement)
			chatLogElement.scrollTop = chatLogElement.scrollHeight;
	});

	function sendChat(event: SubmitEvent) {
		event.preventDefault();
		const text = chatDraft.trim();
		if (text && onSend(text)) chatDraft = '';
	}
</script>

<details class="room-panel hud-card" bind:open>
	<summary class="room-panel-head">
		<div>
			<span class="hud-title">Room chat</span>
			<div class="small">
				{connectionLabel} · {activeUsers.length + 1} reader{activeUsers.length === 0 ? '' : 's'}
			</div>
		</div>
		<span class:online={wsStatus === 'online'} class="status-dot" aria-hidden="true"></span>
		<span aria-hidden="true">{open ? '−' : '+'}</span>
	</summary>
	{#if open}
		<div class="reader-list" aria-label="readers in this room">
			<span class="reader-chip self">{displayPlayerName}</span>
			{#each activeUsers as user (user.id)}
				<span class="reader-chip">{user.name}</span>
			{/each}
		</div>
		<div class="chat-log" bind:this={chatLogElement} aria-live="polite">
			{#if chatMessages.length === 0}
				<div class="empty-chat">No messages in this room.</div>
			{:else}
				{#each chatMessages as message (message.id)}
					<div class:self-message={message.userId === clientId} class="chat-message">
						<div class="chat-meta">
							<span>{message.name}</span>
							<time datetime={new Date(message.time).toISOString()}>
								{new Date(message.time).toLocaleTimeString([], {
									hour: '2-digit',
									minute: '2-digit'
								})}
							</time>
						</div>
						<div>{message.text}</div>
					</div>
				{/each}
			{/if}
		</div>
		<form class="chat-form" onsubmit={sendChat}>
			<input
				type="text"
				bind:value={chatDraft}
				placeholder="Message this room"
				maxlength="500"
				autocomplete="off"
			/>
			<button type="submit" disabled={!canSendChat}>Send</button>
		</form>
	{/if}
</details>

<style>
	.room-panel {
		position: fixed;
		right: 14px;
		bottom: 14px;
		z-index: 6;
		width: min(380px, calc(100vw - 28px));
		box-sizing: border-box;
		max-height: min(510px, calc(100vh - 132px));
	}

	.room-panel[open] {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.room-panel-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
	}

	.status-dot {
		width: 12px;
		height: 12px;
		flex: 0 0 auto;
		border-radius: 999px;
		background: var(--danger);
		box-shadow: 0 0 16px rgba(255, 139, 123, 0.38);
	}

	.status-dot.online {
		background: var(--teal);
		box-shadow: 0 0 16px rgba(98, 198, 189, 0.5);
	}

	.reader-list {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.reader-chip.self {
		color: #d8fff9;
		border-color: rgba(98, 198, 189, 0.42);
	}

	.chat-log {
		min-height: 116px;
		max-height: 250px;
		overflow: auto;
		padding-right: 2px;
	}

	.empty-chat {
		color: var(--muted);
		font-size: 0.85rem;
		padding: 8px 0;
	}

	.chat-message {
		border-top: 1px solid rgba(215, 180, 106, 0.14);
		padding: 8px 0;
		color: #f6edd9;
		overflow-wrap: anywhere;
	}

	.chat-message.self-message {
		color: #d8fff9;
	}

	.chat-meta {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		margin-bottom: 3px;
		color: var(--muted);
		font-size: 0.74rem;
	}

	.chat-form {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 8px;
	}

	.chat-form input {
		width: 100%;
		min-width: 0;
	}

	@media (max-width: 820px) {
		.room-panel {
			left: 14px;
			right: 14px;
			width: auto;
			max-height: 270px;
		}

		.chat-log {
			max-height: 118px;
		}
	}
</style>
