<script lang="ts">
	import { onMount } from 'svelte';
	import { generatePageText, type Book } from './books';
	import { tableDocumentTitles, type GazetteClipping, type TableDocumentKind } from './room-papers';

	let {
		kind,
		gazette,
		roomLabel,
		welcomeNote,
		guests,
		connected,
		onRead,
		onClose
	}: {
		kind: TableDocumentKind;
		gazette: GazetteClipping[];
		roomLabel: string;
		welcomeNote: string;
		guests: string[];
		connected: boolean;
		onRead: (book: Book, page: number) => void;
		onClose: () => void;
	} = $props();

	let closeButton = $state<HTMLButtonElement | null>(null);
	let clippings = $derived(
		kind === 'newspaper'
			? gazette.map(({ book, page }) => ({
					book,
					page,
					excerpt: generatePageText(book, page).split('\n', 3).join('\n')
				}))
			: []
	);
	onMount(() => closeButton?.focus());
</script>

<div class="modal open" role="dialog" aria-modal="true" aria-labelledby="table-document-title">
	<div class="modal-card document-card">
		<header class="modal-head">
			<h2 class="hud-title" id="table-document-title">{tableDocumentTitles[kind]}</h2>
			<button type="button" bind:this={closeButton} onclick={onClose}>Close</button>
		</header>
		<div class="modal-main">
			<article class="document-paper">
				{#if kind === 'welcome'}<h3>Welcome to this room</h3>{/if}
				<div class="document-room">{roomLabel}</div>
				{#if kind === 'welcome'}
					<p>{welcomeNote}</p>
					<p class="signature">The Librarian</p>
				{:else if kind === 'newspaper'}
					{#each clippings as { book, page, excerpt } (`${book.wall}:${book.shelf}:${book.volume}`)}
						<section class="gazette-clipping">
							<h3>“{book.title}”</h3>
							<p class="clipping-address">
								Wall {book.wall} · Shelf {book.shelf} · Volume {book.volume}
							</p>
							<pre>{excerpt}</pre>
							<button type="button" onclick={() => onRead(book, page)}>Open page {page}</button>
						</section>
					{/each}
				{:else if kind === 'guestbook'}
					{#if !connected}
						<p>The guestbook is available when connected to the room.</p>
					{:else if guests.length}
						<h3>Recent visitors</h3>
						<ul>
							{#each guests as guest (guest)}
								<li>{guest}</li>
							{/each}
						</ul>
					{:else}
						<p>The guestbook is empty.</p>
					{/if}
				{/if}
			</article>
		</div>
	</div>
</div>

<style>
	.document-card {
		max-width: 42rem;
	}

	.document-card h2 {
		margin: 0;
	}

	.document-paper {
		padding: clamp(1rem, 5vw, 2.25rem);
		border: 1px solid #baa47e;
		background: radial-gradient(ellipse at top, #f8efd9, #e8d8b9);
		color: #30241b;
		font:
			1rem/1.6 Georgia,
			'Times New Roman',
			serif;
		overflow-wrap: anywhere;
	}

	.document-room {
		border-bottom: 1px solid #b49d7b;
		padding-bottom: 0.55rem;
		color: #654b37;
		font:
			0.82rem/1.4 ui-monospace,
			monospace;
	}

	.document-paper h3 {
		margin: 1rem 0 0.25rem;
		font-size: 1.2rem;
		line-height: 1.25;
	}

	p {
		margin: 0.65rem 0 0;
	}

	.signature {
		font-style: italic;
	}

	.gazette-clipping + .gazette-clipping {
		border-top: 1px solid #b49d7b;
		margin-top: 1rem;
	}

	.clipping-address {
		margin-top: 0;
		font-size: 0.85rem;
	}

	.gazette-clipping pre {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		font:
			0.85rem/1.5 ui-monospace,
			monospace;
	}

	.gazette-clipping button {
		border-color: #886e4d;
		background: transparent;
		color: #412d20;
	}

	.gazette-clipping button:hover {
		border-color: #412d20;
		background: #b49d7b38;
		color: #30241b;
	}

	ul {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
		gap: 0.25rem 1.25rem;
		padding-left: 1.3rem;
	}
</style>
