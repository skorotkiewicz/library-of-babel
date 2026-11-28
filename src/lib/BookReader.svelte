<script lang="ts">
	import { onMount, tick } from 'svelte';
	import {
		bookAddressString,
		generatePageText,
		PAGE_COLUMN_COUNT,
		PAGES_PER_VOLUME,
		type Book
	} from './books';
	import { bookShareHash, type BookSearchRecipe } from './book-share';
	import { clamp, parseIntSafe } from './numbers';

	let {
		book: currentBook,
		initialPage,
		initialSearch,
		initialSearchOffset,
		shareRecipe,
		onClose
	}: {
		book: Book;
		initialPage: number;
		initialSearch: string;
		initialSearchOffset?: number;
		shareRecipe?: BookSearchRecipe;
		onClose: () => void;
	} = $props();

	type TextMatch = {
		start: number;
		end: number;
	};

	type TextSegment = {
		text: string;
		hit: boolean;
		active?: boolean;
	};

	let bookModalMain = $state<HTMLDivElement | null>(null);
	let pageTextElement = $state<HTMLPreElement | null>(null);
	let closeBookButton = $state<HTMLButtonElement | null>(null);
	let findInput = $state<HTMLInputElement | null>(null);
	let findOpen = $state(false);
	type CopyKind = 'address' | 'link';
	let copied = $state<CopyKind | null>(null);
	let manualCopy = $state<{ kind: CopyKind; text: string } | null>(null);
	let currentBookPage = $state(1);
	let currentPageText = $state('');
	let searchQuery = $state('');
	let searchStatus = $state('');
	let searchMatches = $state<TextMatch[]>([]);
	let activeSearchMatch = $state(-1);
	let pageSegments = $state<TextSegment[]>([]);

	onMount(() => {
		currentBookPage = initialPage;
		searchQuery = initialSearch;
		renderPage(initialSearchOffset);
		closeBookButton?.focus();
	});

	function renderPage(searchOffset: number | undefined = undefined) {
		copied = null;
		manualCopy = null;
		currentBookPage = clamp(parseIntSafe(currentBookPage, 1), 1, PAGES_PER_VOLUME);
		currentPageText = generatePageText(currentBook, currentBookPage);
		activeSearchMatch = -1;
		const hasSearch = searchQuery.length > 0;
		renderSearchHighlights(hasSearch, searchOffset);
		if (!hasSearch || searchMatches.length === 0) {
			void tick().then(() => {
				if (bookModalMain) bookModalMain.scrollTop = 0;
			});
		}
	}

	function findTextMatches(text: string, query: string, searchOffset: number | undefined) {
		if (!query) return [];
		const haystack = text.replaceAll('\n', '').toLowerCase();
		const needle = query.toLowerCase();
		const preferred =
			searchOffset !== undefined && haystack.startsWith(needle, searchOffset)
				? searchOffset
				: Infinity;
		const matches: TextMatch[] = [];
		let start = 0;

		while (start < haystack.length) {
			let index = haystack.indexOf(needle, start);
			if (index === -1) break;
			if (index < preferred && preferred < index + needle.length) index = preferred;
			matches.push({
				start: pageTextIndex(index),
				end: pageTextIndex(index + needle.length - 1) + 1
			});
			start = index + Math.max(needle.length, 1);
		}

		return matches;
	}

	function pageTextIndex(offset: number) {
		return offset + Math.floor(offset / PAGE_COLUMN_COUNT);
	}

	function renderSearchHighlights(
		scrollToMatch = false,
		searchOffset: number | undefined = undefined
	) {
		searchMatches = findTextMatches(currentPageText, searchQuery, searchOffset);
		if (searchOffset !== undefined) {
			const target = pageTextIndex(searchOffset);
			activeSearchMatch = searchMatches.findIndex(({ start }) => start === target);
		}
		if (searchMatches.length === 0) activeSearchMatch = -1;
		if (searchMatches.length > 0 && activeSearchMatch === -1) activeSearchMatch = 0;
		if (activeSearchMatch >= searchMatches.length) activeSearchMatch = 0;

		const segments: TextSegment[] = [];
		let cursor = 0;
		for (const [index, match] of searchMatches.entries()) {
			if (match.start > cursor)
				segments.push({ text: currentPageText.slice(cursor, match.start), hit: false });
			segments.push({
				text: currentPageText.slice(match.start, match.end),
				hit: true,
				active: index === activeSearchMatch
			});
			cursor = match.end;
		}
		segments.push({ text: currentPageText.slice(cursor), hit: false });
		pageSegments = segments;
		updateSearchStatus();

		if (scrollToMatch && activeSearchMatch !== -1) {
			void tick().then(scrollActiveMatchIntoView);
		}
	}

	function updateSearchStatus() {
		if (!searchQuery) {
			searchStatus = '';
		} else if (searchMatches.length === 0) {
			searchStatus = '0 matches';
		} else {
			searchStatus = `${activeSearchMatch + 1} / ${searchMatches.length}`;
		}
	}

	function scrollActiveMatchIntoView() {
		const active = pageTextElement?.querySelector('.search-hit.active');
		active?.scrollIntoView({ block: 'center', inline: 'nearest' });
	}

	function moveSearchMatch(delta: number) {
		if (searchMatches.length === 0) return;
		activeSearchMatch = (activeSearchMatch + delta + searchMatches.length) % searchMatches.length;
		renderSearchHighlights(true);
	}

	function previousPage() {
		currentBookPage = clamp(currentBookPage - 1, 1, PAGES_PER_VOLUME);
		renderPage();
	}

	function nextPage() {
		currentBookPage = clamp(currentBookPage + 1, 1, PAGES_PER_VOLUME);
		renderPage();
	}

	function toggleFind() {
		findOpen = !findOpen;
		if (findOpen) void tick().then(() => findInput?.focus());
	}

	function setPageFromInput(input: HTMLInputElement) {
		currentBookPage = parseIntSafe(input.value, currentBookPage);
		renderPage();
		input.value = String(currentBookPage);
	}

	async function copyBookInfo(kind: CopyKind) {
		const page = currentBookPage;
		const text =
			kind === 'link'
				? window.location.origin +
					window.location.pathname +
					bookShareHash(currentBook, page, shareRecipe)
				: `${bookAddressString(currentBook, page)}\n${currentBook.title}`;
		try {
			await navigator.clipboard.writeText(text);
			if (page !== currentBookPage) return;
			manualCopy = null;
			copied = kind;
		} catch {
			if (page !== currentBookPage) return;
			manualCopy = { kind, text };
			copied = null;
		}
	}
</script>

<div class="reader" role="dialog" aria-modal="true" aria-labelledby="book-title">
	<header class="reader-header">
		<div class="reader-book">
			<h2 id="book-title">“{currentBook.title}”</h2>
			<span class="small">
				Wall {currentBook.wall} · Shelf {currentBook.shelf} · Volume {currentBook.volume}
			</span>
		</div>
		<div class="reader-actions">
			<button type="button" aria-expanded={findOpen} onclick={toggleFind}>Find</button>
			<button type="button" onclick={() => copyBookInfo('address')}>
				<span aria-live="polite">{copied === 'address' ? 'Address copied' : 'Copy address'}</span>
			</button>
			<button type="button" onclick={() => copyBookInfo('link')}>
				<span aria-live="polite">{copied === 'link' ? 'Link copied' : 'Copy page link'}</span>
			</button>
			<button type="button" bind:this={closeBookButton} onclick={onClose}>Back to library</button>
		</div>
	</header>

	{#if findOpen}
		<div class="reader-panel reader-find" role="search" aria-label="Find on this page">
			<input
				type="search"
				aria-label="Find on this page"
				placeholder="Find on this page"
				autocomplete="off"
				bind:this={findInput}
				bind:value={searchQuery}
				oninput={() => {
					activeSearchMatch = -1;
					renderSearchHighlights(true);
				}}
				onkeydown={(event) => {
					if (event.key !== 'Enter') return;
					event.preventDefault();
					moveSearchMatch(event.shiftKey ? -1 : 1);
				}}
			/>
			<div class="reader-actions">
				<span class="small search-status" role="status">{searchStatus}</span>
				<button
					type="button"
					aria-label="Previous match"
					title="Previous match"
					disabled={searchMatches.length === 0}
					onclick={() => moveSearchMatch(-1)}>‹</button
				>
				<button
					type="button"
					aria-label="Next match"
					title="Next match"
					disabled={searchMatches.length === 0}
					onclick={() => moveSearchMatch(1)}>›</button
				>
				<button
					type="button"
					disabled={searchQuery.length === 0}
					onclick={() => {
						searchQuery = '';
						activeSearchMatch = -1;
						renderSearchHighlights();
					}}>Clear</button
				>
			</div>
		</div>
	{/if}
	{#if manualCopy}
		<div class="reader-panel reader-copy">
			<label class="small">
				Select the {manualCopy.kind} to copy it.
				<textarea readonly rows="2" value={manualCopy.text}></textarea>
			</label>
		</div>
	{/if}

	<div class="reader-main" bind:this={bookModalMain}>
		<article class="book-page" aria-label={`Page ${currentBookPage}`}>
			<pre
				class="page-text"
				bind:this={
					pageTextElement
				}>{#each pageSegments as segment, index (index)}{#if segment.hit}<mark
							class:active={segment.active}
							class="search-hit">{segment.text}</mark
						>{:else}{segment.text}{/if}{/each}</pre>
			<footer class="page-number" aria-hidden="true">{currentBookPage}</footer>
		</article>
	</div>

	<nav class="reader-pagination" aria-label="Book pages">
		<button
			type="button"
			aria-label="Previous page"
			disabled={currentBookPage === 1}
			onclick={previousPage}>‹ Previous</button
		>
		<label class="page-picker">
			Page
			<input
				type="text"
				inputmode="numeric"
				value={currentBookPage}
				onchange={(event) => setPageFromInput(event.currentTarget)}
				onkeydown={(event) => {
					if (event.key !== 'Enter') return;
					event.preventDefault();
					setPageFromInput(event.currentTarget);
				}}
			/>
			<span>/ {PAGES_PER_VOLUME}</span>
		</label>
		<button
			type="button"
			aria-label="Next page"
			disabled={currentBookPage === PAGES_PER_VOLUME}
			onclick={nextPage}>Next ›</button
		>
	</nav>
</div>

<style>
	.reader {
		position: fixed;
		inset: 0;
		z-index: 40;
		display: flex;
		flex-direction: column;
		background: radial-gradient(ellipse at top, #251b12, #100c08 75%);
	}

	.reader-header,
	.reader-panel,
	.reader-pagination {
		box-sizing: border-box;
		width: min(100%, 58rem);
		margin-inline: auto;
		padding: 8px clamp(12px, 3vw, 20px);
	}

	.reader-header,
	.reader-actions,
	.reader-find,
	.reader-pagination,
	.page-picker {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.reader-header,
	.reader-actions,
	.reader-find {
		flex-wrap: wrap;
	}

	.reader-header {
		justify-content: space-between;
		border-bottom: 1px solid var(--line);
	}

	.reader-book {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 12px;
		min-width: 0;
	}

	.reader-header h2 {
		margin: 0;
		font:
			1.25rem Georgia,
			'Times New Roman',
			serif;
		color: var(--gold-2);
		overflow-wrap: anywhere;
	}

	.reader button {
		min-height: 40px;
		padding: 6px 10px;
		background: transparent;
		box-shadow: none;
		font-size: 0.875rem;
	}

	.reader button:hover:not(:disabled),
	.reader button[aria-expanded='true'] {
		background: rgba(255, 223, 140, 0.12);
	}

	.reader-panel {
		border-bottom: 1px solid var(--line);
		max-height: 34dvh;
		overflow: auto;
	}

	.reader-find input {
		flex: 1 1 12rem;
		min-width: 0;
	}

	.reader-find button[title] {
		min-width: 40px;
		font-size: 1.25rem;
	}

	.search-status {
		white-space: nowrap;
	}

	.reader-copy label {
		display: grid;
		gap: 8px;
	}

	.reader-copy textarea {
		box-sizing: border-box;
		width: 100%;
		background: var(--bg);
		color: var(--ink);
		border: 1px solid var(--line);
		padding: 8px;
	}

	.reader-main {
		flex: 1;
		min-height: 0;
		overflow: auto;
		padding: clamp(12px, 3vw, 24px);
	}

	.reader-pagination {
		justify-content: space-between;
		border-top: 1px solid var(--line);
	}

	.page-picker {
		gap: 5px;
		font-size: 0.875rem;
		color: var(--muted);
		white-space: nowrap;
	}

	.page-picker input {
		width: 3.25rem;
		padding: 7px 4px;
		text-align: center;
	}

	@media (max-width: 380px) {
		.reader-header {
			align-items: flex-start;
			flex-direction: column;
		}

		.reader-pagination {
			flex-wrap: wrap;
		}
	}

	.book-page {
		box-sizing: border-box;
		max-inline-size: 49rem;
		margin-inline: auto;
		padding: clamp(1.5rem, 5vw, 3.25rem) clamp(1.1rem, 4.6vw, 3rem) 1.5rem;
		border: 1px solid #baa47e;
		color: #30241b;
		background:
			linear-gradient(90deg, #64422526, transparent 3%, transparent 97%, #77512a17),
			radial-gradient(ellipse at 46% 32%, #f8efd9, #ede0c3 72%, #e1cda7);
		box-shadow:
			2px 2px 0 #bbab8c,
			4px 4px 0 #e1d2b4,
			5px 8px 18px #0005;
	}

	.page-text {
		max-inline-size: 80ch;
		margin: 0 auto;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		font-family: 'Courier Prime', 'Courier New', monospace;
		font-size: clamp(0.78rem, 1.55vw, 0.875rem);
		line-height: 1.6;
	}

	.page-number {
		margin: 1.8rem auto 0;
		color: #654b37;
		font:
			1rem Georgia,
			'Times New Roman',
			serif;
		text-align: center;
	}

	.search-hit {
		background: #efd076;
		color: #30241b;
	}

	.search-hit.active {
		background: #844024;
		color: #fff6e7;
	}
</style>
