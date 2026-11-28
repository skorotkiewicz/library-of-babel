<script lang="ts">
	import { onMount, tick } from 'svelte';
	import {
		bookAddressString,
		compactBookAddressString,
		generatePageText,
		PAGES_PER_VOLUME,
		type Book
	} from './books';
	import { clamp, parseIntSafe } from './numbers';

	let {
		book: currentBook,
		initialPage,
		initialSearch,
		onClose,
		showToast
	}: {
		book: Book;
		initialPage: number;
		initialSearch: string;
		onClose: () => void;
		showToast: (message: string) => void;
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
	let currentBookPage = $state(1);
	let currentPageText = $state('');
	let searchQuery = $state('');
	let searchStatus = $state('No search');
	let searchMatches = $state<TextMatch[]>([]);
	let activeSearchMatch = $state(-1);
	let pageSegments = $state<TextSegment[]>([]);
	let currentBookAddress = $derived(compactBookAddressString(currentBook, currentBookPage));

	onMount(() => {
		currentBookPage = initialPage;
		searchQuery = initialSearch;
		renderPage();
		closeBookButton?.focus();
	});

	function renderPage() {
		currentBookPage = clamp(parseIntSafe(currentBookPage, 1), 1, PAGES_PER_VOLUME);
		currentPageText = generatePageText(currentBook, currentBookPage);
		activeSearchMatch = -1;
		const hasSearch = searchQuery.length > 0;
		renderSearchHighlights(hasSearch);
		if (!hasSearch || searchMatches.length === 0) {
			void tick().then(() => {
				if (bookModalMain) bookModalMain.scrollTop = 0;
			});
		}
	}

	function findTextMatches(text: string, query: string) {
		if (!query) return [];
		const haystack = text.toLowerCase();
		const needle = query.toLowerCase();
		const matches: TextMatch[] = [];
		let start = 0;

		while (start < haystack.length) {
			const index = haystack.indexOf(needle, start);
			if (index === -1) break;
			matches.push({ start: index, end: index + needle.length });
			start = index + Math.max(needle.length, 1);
		}

		return matches;
	}

	function renderSearchHighlights(scrollToMatch = false) {
		searchMatches = findTextMatches(currentPageText, searchQuery);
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
			searchStatus = 'No search';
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

	async function copyCurrentAddress() {
		const text = `${bookAddressString(currentBook, currentBookPage)}\n${currentBook.title}`;
		try {
			await navigator.clipboard.writeText(text);
			showToast('Book address copied.');
		} catch {
			showToast(text);
		}
	}
</script>

<div class="modal open" role="dialog" aria-modal="true" aria-labelledby="book-title">
	<div class="modal-card">
		<div class="modal-head">
			<div>
				<div class="hud-title" id="book-title">“{currentBook.title}”</div>
				<div class="small address">{currentBookAddress}</div>
			</div>
			<button type="button" bind:this={closeBookButton} onclick={onClose}>Close</button>
		</div>
		<div class="modal-main" bind:this={bookModalMain}>
			<div class="row modal-tools">
				<span class="pill">Wall {currentBook.wall}</span>
				<span class="pill">Shelf {currentBook.shelf}</span>
				<span class="pill">Volume {currentBook.volume}</span>
				<label class="pill"
					>Page
					<input
						class="page-input"
						type="number"
						min="1"
						max={PAGES_PER_VOLUME}
						value={currentBookPage}
						oninput={(event) => {
							currentBookPage = parseIntSafe((event.currentTarget as HTMLInputElement).value, 1);
							renderPage();
						}}
					/></label
				>
			</div>
			<div class="row modal-tools" aria-label="page text search">
				<label class="pill"
					>Find
					<input
						class="search-input"
						type="search"
						placeholder="Text"
						autocomplete="off"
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
					/></label
				>
				<button
					type="button"
					disabled={searchMatches.length === 0}
					onclick={() => moveSearchMatch(-1)}
				>
					Previous match
				</button>
				<button
					type="button"
					disabled={searchMatches.length === 0}
					onclick={() => moveSearchMatch(1)}
				>
					Next match
				</button>
				<button
					type="button"
					disabled={searchQuery.length === 0}
					onclick={() => {
						searchQuery = '';
						activeSearchMatch = -1;
						renderSearchHighlights();
					}}>Clear</button
				>
				<span class="small search-status">{searchStatus}</span>
			</div>
			<pre
				class="page-text"
				bind:this={
					pageTextElement
				}>{#each pageSegments as segment, index (index)}{#if segment.hit}<mark
							class:active={segment.active}
							class="search-hit">{segment.text}</mark
						>{:else}{segment.text}{/if}{/each}</pre>
		</div>
		<div class="modal-foot">
			<div class="row">
				<button type="button" onclick={previousPage}>Previous page</button>
				<button type="button" onclick={nextPage}>Next page</button>
				<button type="button" onclick={copyCurrentAddress}>Copy address</button>
			</div>
			<span class="small">Alphabet: 26 letters, comma, period, and space.</span>
		</div>
	</div>
</div>

<style>
	.modal-tools {
		margin-bottom: 12px;
	}

	.page-input {
		width: 72px;
		padding: 6px 8px;
		text-align: center;
	}

	.search-input {
		width: min(280px, 42vw);
		padding: 6px 8px;
		text-align: left;
	}

	.search-status {
		min-width: 72px;
	}

	.page-text {
		margin: 0;
		white-space: pre-wrap;
		word-break: break-word;
		font-family:
			ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace;
		font-size: 0.9rem;
		line-height: 1.55;
		color: #f6edd9;
		background:
			linear-gradient(
				90deg,
				rgba(255, 255, 255, 0.035),
				transparent 18%,
				transparent 82%,
				rgba(255, 255, 255, 0.03)
			),
			rgba(255, 245, 210, 0.045);
		border: 1px solid rgba(255, 223, 140, 0.16);
		border-radius: 8px;
		padding: 16px;
	}

	.search-hit {
		background: rgba(255, 223, 140, 0.62);
		color: #231408;
		border-radius: 3px;
		padding: 0 1px;
	}

	.search-hit.active {
		background: var(--danger);
		color: #1d0804;
		box-shadow: 0 0 0 1px rgba(255, 245, 210, 0.5);
	}
</style>
