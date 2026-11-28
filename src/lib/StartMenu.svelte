<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { PAGE_SYMBOL_COUNT } from './books';

	let {
		q = $bindable(),
		r = $bindable(),
		playerName = $bindable(),
		query = $bindable(),
		exactMatch = $bindable(),
		searchStatus,
		realtimeEnabled,
		onEnter,
		onSearch
	}: {
		q: string;
		r: string;
		playerName: string;
		query: string;
		exactMatch: boolean;
		searchStatus: string;
		realtimeEnabled: boolean;
		onEnter: () => void;
		onSearch: (event: SubmitEvent) => void;
	} = $props();

	let startView = $state<'menu' | 'search' | 'room'>('menu');
	let enterButton = $state<HTMLButtonElement | null>(null);
	let startPanelHeading = $state<HTMLHeadingElement | null>(null);
	let canSearchLibrary = $derived(query.trim().length > 0);

	onMount(() => enterButton?.focus());

	function handleKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && startView !== 'menu') showStartView('menu');
	}

	function showStartView(view: typeof startView) {
		startView = view;
		void tick().then(() => {
			(view === 'menu' ? enterButton : startPanelHeading)?.focus();
		});
	}

	function randomStartRoom() {
		q = String(Math.floor(Math.random() * 20001) - 10000);
		r = String(Math.floor(Math.random() * 20001) - 10000);
	}
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="start" role="dialog" aria-modal="true" aria-labelledby="start-title">
	<section class="start-card">
		<h1 id="start-title">Library<br />of Babel</h1>
		{#if startView === 'menu'}
			<p class="subtitle">Explore hexagonal rooms and open books on the shelves.</p>
			<div class="start-menu">
				<button class="primary-action" type="button" bind:this={enterButton} onclick={onEnter}>
					Enter the library
				</button>
				<button type="button" onclick={() => showStartView('search')}>Find a passage</button>
				<button type="button" onclick={() => showStartView('room')}>Choose a starting room</button>
			</div>
		{:else}
			<h2 class="hud-title" tabindex="-1" bind:this={startPanelHeading}>
				{startView === 'search' ? 'Find a passage' : 'Choose a starting room'}
			</h2>
			{#if startView === 'search'}
				<form class="start-fields" onsubmit={onSearch}>
					<label>
						Passage text
						<input
							type="search"
							bind:value={query}
							autocomplete="off"
							maxlength={PAGE_SYMBOL_COUNT}
						/>
					</label>
					<label class="exact-match-option">
						<input type="checkbox" bind:checked={exactMatch} />
						Exact match
					</label>
					<button class="primary-action" type="submit" disabled={!canSearchLibrary}
						>Find and open book</button
					>
					<div class="small search-result-status" role="status">{searchStatus}</div>
				</form>
			{:else}
				<form
					class="start-fields"
					onsubmit={(event) => {
						event.preventDefault();
						onEnter();
					}}
				>
					<div class="start-coordinates">
						<label>Room Q <input type="text" bind:value={q} /></label>
						<label>Room R <input type="text" bind:value={r} /></label>
					</div>
					<button type="button" onclick={randomStartRoom}>Pick a random room</button>
					{#if realtimeEnabled}
						<label>
							Reader name
							<input type="text" bind:value={playerName} maxlength="32" autocomplete="nickname" />
						</label>
					{/if}
					<button class="primary-action" type="submit">Enter this room</button>
				</form>
			{/if}
			<button class="start-back" type="button" onclick={() => showStartView('menu')}
				>Back to menu</button
			>
		{/if}
	</section>
</div>

<style>
	.start {
		position: fixed;
		inset: 0;
		z-index: 20;
		display: grid;
		place-items: center;
		background:
			radial-gradient(circle at 50% 35%, rgba(126, 89, 36, 0.22), transparent 36%),
			linear-gradient(180deg, rgba(0, 0, 0, 0.35), rgba(0, 0, 0, 0.92));
		backdrop-filter: blur(5px);
		padding: 16px;
		overflow: auto;
	}

	.start-card {
		width: min(480px, calc(100vw - 32px));
		box-sizing: border-box;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: linear-gradient(180deg, rgba(33, 25, 16, 0.94), rgba(12, 10, 8, 0.94));
		box-shadow:
			0 30px 120px rgba(0, 0, 0, 0.55),
			0 0 80px rgba(215, 180, 106, 0.08) inset;
		padding: 28px;
	}

	.primary-action {
		background: var(--gold-2);
		color: #24170c;
		font-weight: 700;
	}

	.primary-action:hover:not(:disabled) {
		color: #24170c;
		background: #ffe9b3;
	}

	h1 {
		margin: 0 0 10px;
		letter-spacing: 0.06em;
		font-size: 4rem;
		line-height: 0.92;
		font-family: Georgia, 'Times New Roman', serif;
		color: var(--gold-2);
		text-shadow: 0 0 18px rgba(255, 223, 140, 0.18);
	}

	.subtitle {
		margin: 0 0 22px;
		max-width: 64ch;
		color: var(--muted);
		line-height: 1.5;
	}

	.start-menu,
	.start-fields,
	.start-fields label:not(.exact-match-option),
	.start-coordinates {
		display: grid;
		gap: 10px;
	}

	.start-coordinates {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}

	.start-fields input:not([type='checkbox']) {
		width: 100%;
		min-width: 0;
	}

	.start-menu button,
	.start-fields button,
	.start-back {
		min-height: 44px;
	}

	.start-back {
		margin-top: 12px;
	}

	@media (max-width: 820px) {
		h1 {
			font-size: 2.75rem;
		}
	}
</style>
