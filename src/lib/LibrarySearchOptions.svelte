<script lang="ts">
	import type { LibrarySearchMode } from './books';

	let {
		mode = $bindable(),
		startOnFirstLine = $bindable()
	}: { mode: LibrarySearchMode; startOnFirstLine: boolean } = $props();
	const options = [
		{ value: 'exact', label: 'Exact match' },
		{ value: 'words', label: 'Random words' }
	] as const;
</script>

<div class="search-options">
	{#each options as option (option.value)}
		<label>
			<input
				type="checkbox"
				checked={mode === option.value}
				onchange={(event) => (mode = event.currentTarget.checked ? option.value : 'characters')}
			/>
			{option.label}
		</label>
	{/each}
	<label title={mode === 'exact' ? 'Exact match always starts on the first line' : undefined}>
		<input
			type="checkbox"
			checked={mode === 'exact' || startOnFirstLine}
			disabled={mode === 'exact'}
			onchange={(event) => (startOnFirstLine = event.currentTarget.checked)}
		/>
		Start on first line
	</label>
</div>

<style>
	.search-options {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 12px;
	}

	label {
		display: flex;
		align-items: center;
		gap: 7px;
		accent-color: var(--gold);
	}
</style>
