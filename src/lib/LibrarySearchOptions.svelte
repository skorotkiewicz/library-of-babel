<script lang="ts">
	import type { LibrarySearchMode } from './books';

	let { mode = $bindable() }: { mode: LibrarySearchMode } = $props();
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
