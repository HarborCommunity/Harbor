import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub";
import { bookEntry, bookFileUri, bookFileName } from "../src/lib/ebook/book-folder";
import { addEBookFolder, listEBookSources, removeEBookSource } from "../src/lib/ebook/sources";

test("Android book entries retain provider IDs and use display names for opaque documents", () => {
  const uri = "content://books/tree/44/document/65%23a";
  const name = "Mötley #1 (vol. 2).PDF";
  const file = bookEntry({ uri, name, isDirectory: false });
  assert.equal(file.isFile, true);
  assert.match(file.path, /\.pdf$/i);
  assert.equal(bookFileName(file.path), name);
  assert.equal(bookFileUri(file.path), uri);
  const folder = bookEntry({ uri, name: "Volumes", isDirectory: true });
  assert.equal(folder.path, uri);
  assert.equal(folder.isFile, false);
  const desktop = "C:\\Books\\vol #1.epub";
  assert.equal(bookFileUri(desktop), desktop);
  assert.equal(bookFileName(desktop), "vol #1.epub");
});

test("picking the same Android folder twice keeps one named local source", () => {
  const tree = "content://books/tree/321";
  assert.ok(addEBookFolder(tree, "My books"));
  assert.ok(addEBookFolder(tree, "My books"));
  const entries = listEBookSources().filter((source) => source.location === tree);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].name, "My books");
  removeEBookSource(entries[0].id);
  assert.ok(!listEBookSources().some((source) => source.location === tree));
});
