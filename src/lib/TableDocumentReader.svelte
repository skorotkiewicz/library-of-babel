<script lang="ts">
	import { onMount } from 'svelte';
	import { tableDocumentTitles, type TableDocumentKind, type roomPapers } from './room-papers';

	let {
		kind,
		papers,
		roomLabel,
		guests,
		connected,
		onClose
	}: {
		kind: TableDocumentKind;
		papers: ReturnType<typeof roomPapers>;
		roomLabel: string;
		guests: string[];
		connected: boolean;
		onClose: () => void;
	} = $props();

	let closeButton = $state<HTMLButtonElement | null>(null);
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
				<div class="document-room">{roomLabel}</div>
				{#if kind === 'welcome'}
					<h3>Welcome to this room</h3>
					<p>{papers.note}</p>
					<p class="signature">The Librarian</p>
				{:else if kind === 'newspaper'}
					{#each papers.articles as article (article.title)}
						<section>
							<h3>{article.title}</h3>
							<p>{article.body}</p>
						</section>
					{/each}
				{:else if !connected}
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

	ul {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
		gap: 0.25rem 1.25rem;
		padding-left: 1.3rem;
	}
</style>
