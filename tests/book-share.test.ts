import assert from 'node:assert/strict';
import test from 'node:test';
import { bookShareHash, readBookShare, type BookSearchRecipe } from '../src/lib/book-share.ts';
import { findTextInLibrary, generatePageText, makeTitle, type Book } from '../src/lib/books.ts';

function shelfBook(q: bigint, r: bigint): Book {
	return { q, r, wall: 4, shelf: 5, volume: 32, title: makeTitle(`${q},${r},4,5,32`) };
}

test('a share link preserves large signed coordinates and the exact page', () => {
	const book = shelfBook(-(2n ** 7760n + 5n), 2n ** 7761n + 17n);
	const hash = bookShareHash(book, 410);
	assert.ok(hash.length < 2700);
	assert.deepEqual(readBookShare(hash), { book: { ...book, type: 'book' }, page: 410 });
	assert.ok(bookShareHash(shelfBook(0n, -12n), 1).length < 25);
});

test('a search recipe restores the book even when the reader shares a different page', () => {
	for (const [mode, firstLine] of [
		['characters', false],
		['words', true],
		['exact', false]
	] as const) {
		const recipe: BookSearchRecipe = { text: 'a quiet room.', mode, firstLine };
		const { book, page } = findTextInLibrary(recipe.text, mode, firstLine);
		const chosenPage = page === 410 ? 409 : page + 1;
		const hash = bookShareHash(book, chosenPage, recipe);
		assert.ok(hash.length < 48);
		const shared = readBookShare(hash);
		assert.equal(shared?.book.q, book.q);
		assert.equal(shared?.book.r, book.r);
		assert.equal(shared?.book.title, book.title);
		assert.equal(shared?.page, chosenPage);
		assert.deepEqual(shared?.recipe, recipe);
		assert.equal(generatePageText(shared!.book, chosenPage), generatePageText(book, chosenPage));
	}
});

test('malformed links do not create a book', () => {
	for (const hash of [
		'#other',
		'#book=p2.A.A.A',
		'#book=p1.A.!.A',
		'#book=p1.A.A.____',
		'#book=s1.A.A.!'
	]) {
		assert.equal(readBookShare(hash), null);
	}
});
