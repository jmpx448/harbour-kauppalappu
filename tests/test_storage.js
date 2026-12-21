"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, fakeDatabase } = require("./load");

const S = load("storage.js");
const j = (x) => JSON.parse(JSON.stringify(x));

function fresh() {
    const db = fakeDatabase();
    S.init(db);
    return db;
}
const names = (db) => j(S.items(db)).map((t) => t.name);

test("init is repeatable and records the schema", () => {
    const db = fresh();
    S.init(db);
    const r = db.sqlite.prepare("SELECT value FROM settings WHERE name = 'schema'").all();
    assert.deepEqual(j(r), [{ value: "2" }]);
});

test("add: new item, empty input", () => {
    const db = fresh();
    const r = j(S.add(db, "2 l milk", 1000));
    assert.equal(r.status, "added");
    assert.equal(typeof r.id, "number");
    assert.deepEqual(j(S.items(db)), [{ id: r.id, name: "milk", quantity: "2 l", collected: 0, added: 1000, position: 1 }]);
    assert.equal(j(S.add(db, "   ", 1001)).status, "empty");
    assert.equal(S.items(db).length, 1);
});

test("add: same item already to buy → quantities merged, no duplicate", () => {
    const db = fresh();
    const a = j(S.add(db, "Milk 2", 1));
    const b = j(S.add(db, "MILK 3", 2));
    assert.deepEqual(b, { status: "merged", id: a.id });
    const t = S.items(db);
    assert.equal(t.length, 1);
    assert.equal(t[0].quantity, "5");
    assert.equal(t[0].name, "Milk", "merging does not change the name");
});

test("add: a collected item is put back to buy with the new quantity", () => {
    const db = fresh();
    const a = j(S.add(db, "Bread 2", 1));
    S.toggleCollected(db, a.id, 50);
    const b = j(S.add(db, "bread", 60));
    assert.deepEqual(b, { status: "restored", id: a.id });
    assert.deepEqual(j(S.items(db)), [{ id: a.id, name: "bread", quantity: "", collected: 0, added: 60, position: 1 }]);
});

test("stamp changes when items are added, ticked or their quantity changes", () => {
    const db = fresh();
    const s0 = S.stamp(db);
    assert.notEqual(s0, "");           // "" means "not read yet" in the app
    const a = j(S.add(db, "a", 1)).id;
    const s1 = S.stamp(db);
    assert.notEqual(s1, s0);
    S.toggleCollected(db, a, 10);
    const s2 = S.stamp(db);
    assert.notEqual(s2, s1);
    assert.equal(S.stamp(db), s2);
    S.toggleCollected(db, a, 20);
    S.add(db, "a 2", 30);              // merges into the same row: only the quantity changes
    assert.notEqual(S.stamp(db), s1);
});

test("toggleCollected back and forth, and ordering", () => {
    const db = fresh();
    const a = j(S.add(db, "a", 1)).id;
    const b = j(S.add(db, "b", 2)).id;
    j(S.add(db, "c", 3));
    S.toggleCollected(db, a, 10);
    S.toggleCollected(db, b, 20);
    assert.deepEqual(names(db), ["c", "b", "a"]);
    S.toggleCollected(db, a, 30);
    assert.deepEqual(names(db), ["a", "c", "b"]);
    assert.equal(S.items(db).find((t) => t.name === "a").collected, 0);
});

test("clearCollected removes only collected items and returns their count", () => {
    const db = fresh();
    const a = j(S.add(db, "a", 1)).id;
    const b = j(S.add(db, "b", 2)).id;
    j(S.add(db, "c", 3));
    S.toggleCollected(db, a, 10);
    S.toggleCollected(db, b, 11);
    assert.equal(S.clearCollected(db), 2);
    assert.deepEqual(names(db), ["c"]);
    assert.equal(S.clearCollected(db), 0);
});

test("edit: name and quantity, empty name rejected, key updated", () => {
    const db = fresh();
    const a = j(S.add(db, "milk", 1)).id;
    assert.equal(S.edit(db, a, "  Oat drink ", " 2 "), true);
    assert.deepEqual(j(S.items(db)).map((t) => [t.name, t.quantity]), [["Oat drink", "2"]]);
    assert.equal(S.edit(db, a, "   ", "3"), false);
    assert.equal(S.items(db)[0].name, "Oat drink");
    // New key: "oat drink" merges into the edited row.
    assert.equal(j(S.add(db, "oat drink 1", 2)).status, "merged");
});

test("remove", () => {
    const db = fresh();
    const a = j(S.add(db, "a", 1)).id;
    j(S.add(db, "b", 2));
    S.remove(db, a);
    assert.deepEqual(names(db), ["b"]);
});

test("history: count grows, latest spelling kept, forget removes", () => {
    const db = fresh();
    const a = j(S.add(db, "milk", 1)).id;
    S.toggleCollected(db, a, 2);
    S.clearCollected(db);
    j(S.add(db, "Milk", 3));
    j(S.add(db, "bread", 4));
    const h = j(S.history(db)).sort((x, y) => x.name.localeCompare(y.name, "en"));
    assert.deepEqual(h, [{ name: "bread", times: 1, lastUsed: 4 }, { name: "Milk", times: 2, lastUsed: 3 }]);
    S.forget(db, "MILK");
    assert.deepEqual(j(S.history(db)).map((x) => x.name), ["bread"]);
});

test("an error during a transaction rolls it back completely", () => {
    const db = fresh();
    j(S.add(db, "a", 1));
    assert.throws(() => db.transaction((tx) => {
        tx.executeSql("DELETE FROM items");
        tx.executeSql("SELECT * FROM no_such_table");
    }));
    assert.deepEqual(names(db), ["a"]);
});

test("a read transaction rejects writes (like Qt)", () => {
    const db = fresh();
    assert.throws(() => db.readTransaction((tx) => tx.executeSql("DELETE FROM items")), /Read-only/);
});

test("setOrder: the dragged order is kept, a new item goes last", () => {
    const db = fresh();
    const a = j(S.add(db, "a", 1)).id, b = j(S.add(db, "b", 2)).id, c = j(S.add(db, "c", 3)).id;
    S.setOrder(db, [c, a, b]);
    assert.deepEqual(names(db), ["c", "a", "b"]);
    j(S.add(db, "d", 4));
    assert.deepEqual(names(db), ["c", "a", "b", "d"]);
    // Collected and unticked again (tap) returns to its old place.
    S.toggleCollected(db, a, 5);
    assert.deepEqual(names(db), ["c", "b", "d", "a"]);
    S.toggleCollected(db, a, 6);
    assert.deepEqual(names(db), ["c", "a", "b", "d"]);
    // A collected item added again goes last.
    S.toggleCollected(db, c, 7);
    j(S.add(db, "c 2", 8));
    assert.deepEqual(names(db), ["a", "b", "d", "c"]);
});

test("settings: fallback when unset, stored value after setSetting, survives init", () => {
    const db = fresh();
    assert.equal(S.setting(db, "watch", "0"), "0");
    S.setSetting(db, "watch", "1");
    assert.equal(S.setting(db, "watch", "0"), "1");
    S.setSetting(db, "watch", "0");
    S.init(db);
    assert.equal(S.setting(db, "watch", "1"), "0");
    assert.equal(S.setting(db, "schema", ""), "2");
});

test("renameHistory: typo fixed, merged into an existing suggestion, rejected", () => {
    const db = fresh();
    const hist = () => j(S.history(db)).sort((x, y) => x.name.localeCompare(y.name, "en"));
    j(S.add(db, "Maito", 1));
    j(S.add(db, "Maito", 5));
    j(S.add(db, "Maits", 3));
    j(S.add(db, "Tomati", 4));
    // A new name → only the history changes, not the item on the list.
    assert.equal(S.renameHistory(db, "tomati", "  Tomaatti "), "renamed");
    assert.deepEqual(hist().map((x) => x.name), ["Maito", "Maits", "Tomaatti"]);
    assert.ok(names(db).includes("Tomati"));
    // Into an existing one → one row, times added up, the latest use kept.
    assert.equal(S.renameHistory(db, "Maits", "Maito"), "merged");
    assert.deepEqual(hist(), [{ name: "Maito", times: 3, lastUsed: 5 }, { name: "Tomaatti", times: 1, lastUsed: 4 }]);
    // Only the spelling changes (same key) → no merging with itself.
    assert.equal(S.renameHistory(db, "Maito", "MAITO"), "renamed");
    assert.deepEqual(hist()[0], { name: "MAITO", times: 3, lastUsed: 5 });
    // Empty name or a name that is not in the history → nothing changes.
    assert.equal(S.renameHistory(db, "Maito", "   "), "empty");
    assert.equal(S.renameHistory(db, "no such", "x"), "empty");
    assert.equal(hist().length, 2);
    // The new key is in use: adding the fixed name counts on the same row.
    j(S.add(db, "tomaatti", 9));
    assert.deepEqual(hist()[1], { name: "tomaatti", times: 2, lastUsed: 9 });
});

test("saveList: items to buy saved in their order and removed, collected stay", () => {
    const db = fresh();
    const a = j(S.add(db, "milk 2", 1)).id;
    j(S.add(db, "bread", 2));
    j(S.add(db, "eggs", 3));
    const c = j(S.add(db, "butter", 4)).id;
    S.toggleCollected(db, c, 5);
    S.setOrder(db, [S.items(db).find((t) => t.name === "eggs").id, a,
                    S.items(db).find((t) => t.name === "bread").id]);
    const r = j(S.saveList(db, "  Wednesday ", 100));
    assert.equal(r.status, "saved");
    assert.equal(r.count, 3);
    assert.deepEqual(names(db), ["butter"], "only the collected item is left");
    const l = j(S.savedLists(db));
    assert.equal(l.length, 1);
    assert.deepEqual([l[0].name, l[0].saved, l[0].count, l[0].names],
                     ["Wednesday", 100, 3, ["eggs", "milk", "bread"]]);
});

test("saveList: no name or nothing to buy saves nothing", () => {
    const db = fresh();
    assert.equal(j(S.saveList(db, "x", 1)).status, "nothing");
    j(S.add(db, "a", 1));
    assert.equal(j(S.saveList(db, "   ", 2)).status, "empty");
    assert.equal(S.items(db).length, 1);
    assert.equal(S.savedLists(db).length, 0);
});

test("savedLists: newest first", () => {
    const db = fresh();
    j(S.add(db, "a", 1));
    S.saveList(db, "first", 10);
    j(S.add(db, "b", 2));
    S.saveList(db, "second", 20);
    assert.deepEqual(j(S.savedLists(db)).map((l) => l.name), ["second", "first"]);
});

test("restoreList: items back after the items to buy, merged, history untouched, list gone", () => {
    const db = fresh();
    j(S.add(db, "milk 2", 1));
    j(S.add(db, "bread", 2));
    const id = j(S.saveList(db, "Wed", 10)).id;
    const before = j(S.history(db));
    j(S.add(db, "coffee", 20));
    j(S.add(db, "Milk 1", 21));
    assert.equal(S.restoreList(db, id, 30), 2);
    assert.deepEqual(j(S.items(db)).map((t) => [t.name, t.quantity]),
                     [["coffee", ""], ["Milk", "3"], ["bread", ""]]);
    assert.equal(S.savedLists(db).length, 0);
    const h = j(S.history(db));
    assert.equal(h.find((x) => x.name.toLowerCase() === "bread").times,
                 before.find((x) => x.name === "bread").times, "restoring does not count as using");
});

test("restoreList: a collected item on the list is put back to buy", () => {
    const db = fresh();
    j(S.add(db, "bread", 1));
    const id = j(S.saveList(db, "Wed", 10)).id;
    const b = j(S.add(db, "bread 2", 11)).id;
    S.toggleCollected(db, b, 12);
    S.restoreList(db, id, 20);
    assert.deepEqual(j(S.items(db)).map((t) => [t.name, t.quantity, t.collected]), [["bread", "", 0]]);
});

test("removeSavedList deletes the list and its items only", () => {
    const db = fresh();
    j(S.add(db, "a", 1));
    const x = j(S.saveList(db, "x", 10)).id;
    j(S.add(db, "b", 2));
    S.saveList(db, "y", 20);
    S.removeSavedList(db, x);
    assert.deepEqual(j(S.savedLists(db)).map((l) => [l.name, l.names]), [["y", ["b"]]]);
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM saved_items").get().n, 1);
});

test("a schema 1 database gets the saved list tables from init", () => {
    const db = fakeDatabase();
    db.sqlite.exec("CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)");
    db.sqlite.exec("INSERT INTO settings VALUES ('schema', '1')");
    S.init(db);
    j(S.add(db, "a", 1));
    assert.equal(j(S.saveList(db, "x", 2)).status, "saved");
    assert.equal(S.setting(db, "schema", ""), "2");
});
