.pragma library
.import "logic.js" as Logic
// Storage in a QtQuick.LocalStorage database (SQLite). Every function takes the database
// as a parameter so that the tests can pass a stand-in backed by Node's SQLite (tests/).
//
// items.collected = 0 (not collected) or the time of collecting in milliseconds.
// items.position = the order the user has dragged the items to buy into.
// history remembers every item ever added, for suggestions.
// saved_lists / saved_items: lists put aside with "Save list" (the items to buy, in their
// order), to be added back to the list later. Schema 2 added them (CREATE IF NOT EXISTS,
// so a schema 1 database just gets the new tables).
//
// ⚠️ Qt 5.6's LocalStorage binds an empty string as NULL, and quantity is NOT NULL →
// every quantity binding goes through COALESCE(?, '') (on the phone, tapping a suggestion
// failed with "NOT NULL constraint failed"). tests/load.js mimics this.

var SCHEMA = 2;

function _rows(result) {
    var r = [];
    for (var i = 0; i < result.rows.length; ++i)
        r.push(result.rows.item(i));
    return r;
}

// A new or restored item goes to the end of the items to buy.
var _NEXT = "(SELECT COALESCE(MAX(position), 0) + 1 FROM items WHERE collected = 0)";

function init(db) {
    db.transaction(function (tx) {
        tx.executeSql("CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)");
        tx.executeSql("CREATE TABLE IF NOT EXISTS items ("
                      + "id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, name_key TEXT NOT NULL, "
                      + "quantity TEXT NOT NULL DEFAULT '', collected INTEGER NOT NULL DEFAULT 0, "
                      + "added INTEGER NOT NULL, position INTEGER NOT NULL DEFAULT 0)");
        tx.executeSql("CREATE TABLE IF NOT EXISTS history ("
                      + "name_key TEXT PRIMARY KEY, name TEXT NOT NULL, times INTEGER NOT NULL, "
                      + "last_used INTEGER NOT NULL)");
        tx.executeSql("CREATE TABLE IF NOT EXISTS saved_lists ("
                      + "id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, saved INTEGER NOT NULL)");
        tx.executeSql("CREATE TABLE IF NOT EXISTS saved_items ("
                      + "list_id INTEGER NOT NULL, position INTEGER NOT NULL, name TEXT NOT NULL, "
                      + "quantity TEXT NOT NULL DEFAULT '')");
        // Future schema upgrades: read the stored version here before overwriting it.
        tx.executeSql("INSERT OR REPLACE INTO settings (name, value) VALUES ('schema', ?)", [String(SCHEMA)]);
    });
}

function items(db) {
    var r = [];
    db.readTransaction(function (tx) {
        r = _rows(tx.executeSql("SELECT id, name, quantity, collected, added, position FROM items"));
    });
    return Logic.sortItems(r);
}

function history(db) {
    var r = [];
    db.readTransaction(function (tx) {
        r = _rows(tx.executeSql("SELECT name, times, last_used AS lastUsed FROM history"));
    });
    return r;
}

// Returns {status, id}: "empty" | "added" | "merged" (was already on the list to buy,
// quantities merged) | "restored" (was collected, put back to buy with the new quantity).
function add(db, input, now) {
    var p = Logic.parse(input);
    if (!p)
        return { status: "empty", id: -1 };
    var result = null;
    db.transaction(function (tx) {
        result = _put(tx, p, now, true);
    });
    return result;
}

// Adding inside a transaction, p = {name, quantity} already cleaned. remember = false
// leaves the history alone: putting a saved list back is not the user adding items again.
function _put(tx, p, now, remember) {
    var key = Logic.normalize(p.name);
    var result = null;
    var open = _rows(tx.executeSql(
        "SELECT id, quantity FROM items WHERE name_key = ? AND collected = 0 ORDER BY id LIMIT 1", [key]));
    if (open.length) {
        tx.executeSql("UPDATE items SET quantity = COALESCE(?, '') WHERE id = ?",
                      [Logic.mergeQuantities(open[0].quantity, p.quantity), open[0].id]);
        result = { status: "merged", id: open[0].id };
    } else {
        var collected = _rows(tx.executeSql(
            "SELECT id FROM items WHERE name_key = ? ORDER BY collected DESC, id DESC LIMIT 1", [key]));
        if (collected.length) {
            tx.executeSql("UPDATE items SET name = ?, quantity = COALESCE(?, ''), collected = 0, added = ?, "
                          + "position = " + _NEXT + " WHERE id = ?",
                          [p.name, p.quantity, now, collected[0].id]);
            result = { status: "restored", id: collected[0].id };
        } else {
            var r = tx.executeSql("INSERT INTO items (name, name_key, quantity, added, position) "
                                  + "VALUES (?, ?, COALESCE(?, ''), ?, " + _NEXT + ")",
                                  [p.name, key, p.quantity, now]);
            result = { status: "added", id: parseInt(r.insertId, 10) };
        }
    }
    // No upsert (ON CONFLICT needs SQLite 3.24; no guarantees from the Qt 5.6 driver).
    if (remember && tx.executeSql("UPDATE history SET name = ?, times = times + 1, last_used = ? "
                                  + "WHERE name_key = ?", [p.name, now, key]).rowsAffected === 0)
        tx.executeSql("INSERT INTO history (name_key, name, times, last_used) VALUES (?, ?, 1, ?)",
                      [key, p.name, now]);
    return result;
}

// A fingerprint of the items: it changes when another program (tools/lappu) adds, edits,
// removes, reorders or ticks items in the database. The list is short, so the whole of it is
// cheap enough to read every few seconds.
function stamp(db) {
    var s = "";
    db.readTransaction(function (tx) {
        var rows = tx.executeSql("SELECT id, name, quantity, collected, position FROM items "
                                 + "ORDER BY id").rows;
        // Starts with the count, so it is never "": the app uses "" for "not read yet", and an
        // empty list must not look like that (the first item added to it would not show).
        s = rows.length + "\n";
        for (var i = 0; i < rows.length; i++) {
            var r = rows.item(i);
            s += r.id + "\t" + r.name + "\t" + r.quantity + "\t" + r.collected + "\t"
                 + r.position + "\n";
        }
    });
    return s;
}

function toggleCollected(db, id, now) {
    db.transaction(function (tx) {
        tx.executeSql("UPDATE items SET collected = CASE collected WHEN 0 THEN ? ELSE 0 END WHERE id = ?",
                      [now, id]);
    });
}

// An empty name is rejected (returns false); otherwise name and quantity are replaced as given.
function edit(db, id, name, quantity) {
    var n = Logic.clean(name);
    if (n === "")
        return false;
    db.transaction(function (tx) {
        tx.executeSql("UPDATE items SET name = ?, name_key = ?, quantity = COALESCE(?, '') WHERE id = ?",
                      [n, Logic.normalize(n), Logic.clean(quantity), id]);
    });
    return true;
}

// After dragging: ids = the items to buy in their new order (1, 2, 3, …).
function setOrder(db, ids) {
    db.transaction(function (tx) {
        for (var i = 0; i < ids.length; ++i)
            tx.executeSql("UPDATE items SET position = ? WHERE id = ?", [i + 1, ids[i]]);
    });
}

function remove(db, id) {
    db.transaction(function (tx) {
        tx.executeSql("DELETE FROM items WHERE id = ?", [id]);
    });
}

function clearCollected(db) {
    var n = 0;
    db.transaction(function (tx) {
        n = tx.executeSql("DELETE FROM items WHERE collected != 0").rowsAffected;
    });
    return n;
}

function forget(db, name) {
    db.transaction(function (tx) {
        tx.executeSql("DELETE FROM history WHERE name_key = ?", [Logic.normalize(name)]);
    });
}

// Fixing a suggestion (a typo in the history). Returns "empty" (rejected, nothing changed),
// "renamed", or "merged": the new name was already a suggestion, so the two become one with
// the times added up — "Maits" fixed to "Maito" must not leave two Maitos. Items on the list
// are not touched: they are edited on the list.
function renameHistory(db, oldName, newName) {
    var n = Logic.clean(newName);
    if (n === "")
        return "empty";
    var oldKey = Logic.normalize(oldName), newKey = Logic.normalize(n);
    var result = "empty";
    db.transaction(function (tx) {
        var old = _rows(tx.executeSql("SELECT times, last_used FROM history WHERE name_key = ?", [oldKey]));
        if (!old.length)
            return;
        var target = newKey === oldKey ? []
            : _rows(tx.executeSql("SELECT times FROM history WHERE name_key = ?", [newKey]));
        if (target.length) {
            tx.executeSql("UPDATE history SET name = ?, times = times + ?, last_used = MAX(last_used, ?) "
                          + "WHERE name_key = ?", [n, old[0].times, old[0].last_used, newKey]);
            tx.executeSql("DELETE FROM history WHERE name_key = ?", [oldKey]);
            result = "merged";
        } else {
            tx.executeSql("UPDATE history SET name_key = ?, name = ? WHERE name_key = ?", [newKey, n, oldKey]);
            result = "renamed";
        }
    });
    return result;
}

// Save list: the items to buy go to a saved list called name, in their order, and leave the
// list; collected items stay. Returns {status, id, count}: "empty" (no name) | "nothing"
// (nothing to buy) | "saved".
function saveList(db, name, now) {
    var n = Logic.clean(name);
    if (n === "")
        return { status: "empty", id: -1, count: 0 };
    var result = { status: "nothing", id: -1, count: 0 };
    db.transaction(function (tx) {
        var open = _rows(tx.executeSql("SELECT id, name, quantity FROM items WHERE collected = 0 "
                                       + "ORDER BY position, id"));
        if (!open.length)
            return;
        var id = parseInt(tx.executeSql("INSERT INTO saved_lists (name, saved) VALUES (?, ?)",
                                        [n, now]).insertId, 10);
        for (var i = 0; i < open.length; ++i) {
            tx.executeSql("INSERT INTO saved_items (list_id, position, name, quantity) "
                          + "VALUES (?, ?, ?, COALESCE(?, ''))", [id, i + 1, open[i].name, open[i].quantity]);
        }
        tx.executeSql("DELETE FROM items WHERE collected = 0");
        result = { status: "saved", id: id, count: open.length };
    });
    return result;
}

// The saved lists, newest first: [{id, name, saved, count, names}], names = the item names
// in order, for showing what is on the list.
function savedLists(db) {
    var r = [];
    db.readTransaction(function (tx) {
        r = _rows(tx.executeSql("SELECT id, name, saved FROM saved_lists ORDER BY saved DESC, id DESC"));
        for (var i = 0; i < r.length; ++i) {
            var items = _rows(tx.executeSql("SELECT name FROM saved_items WHERE list_id = ? ORDER BY position",
                                            [r[i].id]));
            r[i].count = items.length;
            r[i].names = items.map(function (t) { return t.name; });
        }
    });
    return r;
}

// A saved list back on the list: its items are added after the items to buy, merged as
// adding them by hand would (same item to buy → quantities merged), without counting them
// as used again in the history. The saved list is then gone. Returns the number of items.
function restoreList(db, id, now) {
    var n = 0;
    db.transaction(function (tx) {
        var items = _rows(tx.executeSql("SELECT name, quantity FROM saved_items WHERE list_id = ? "
                                        + "ORDER BY position", [id]));
        for (var i = 0; i < items.length; ++i) {
            var p = { name: Logic.clean(items[i].name), quantity: Logic.clean(items[i].quantity) };
            if (p.name !== "") {
                _put(tx, p, now, false);
                ++n;
            }
        }
        tx.executeSql("DELETE FROM saved_items WHERE list_id = ?", [id]);
        tx.executeSql("DELETE FROM saved_lists WHERE id = ?", [id]);
    });
    return n;
}

function removeSavedList(db, id) {
    db.transaction(function (tx) {
        tx.executeSql("DELETE FROM saved_items WHERE list_id = ?", [id]);
        tx.executeSql("DELETE FROM saved_lists WHERE id = ?", [id]);
    });
}

// User settings in the settings table (values are strings; "schema" is reserved).
function setting(db, name, fallback) {
    var r = [];
    db.readTransaction(function (tx) {
        r = _rows(tx.executeSql("SELECT value FROM settings WHERE name = ?", [name]));
    });
    return r.length ? r[0].value : fallback;
}

function setSetting(db, name, value) {
    db.transaction(function (tx) {
        tx.executeSql("INSERT OR REPLACE INTO settings (name, value) VALUES (?, ?)", [name, String(value)]);
    });
}
