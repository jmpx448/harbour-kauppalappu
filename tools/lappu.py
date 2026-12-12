#!/usr/bin/env python3
# Command line access to the Kauppalappu shopping list: list the items to buy, add items.
# Runs ON THE PHONE (Sailfish ships python3 and its sqlite3 module, but no sqlite3 command);
# tools/lappu on the laptop pipes this file over ssh, so nothing is installed on the phone.
#
#   lappu.py                      list the items to buy
#   lappu.py milk 2 l             add one item (the same parsing as the app's input field)
#   lappu.py milk 2 l, bread      several items, separated by a comma and a space
#                                 ("1,5 l" has no space after the comma, so it stays whole)
#
# parse/clean/normalize/merge_quantities and add() are ports of qml/js/logic.js and
# storage.js add(). tests/test_lappu.js runs the same inputs through both and compares,
# so a change in the JS that is not made here fails `make test`.
#
# With LAPPU_CACHE=1 (set by tools/lappu) the list is followed by a line with only the
# record separator (\x1e) and the data for the bash completion (tools/lappu-completion.bash):
# "H<tab>key<tab>name" for the history, most often and most recently bought first (the order
# of logic.js suggestions()), and "L<tab>key" for the items on the list, not collected.
#
# The app re-reads the database every 2 s while it is in front (Storage.stamp), so added
# items and merged quantities show up without restarting it.

import base64
import configparser
import glob
import os
import re
import sqlite3
import sys
import time

UNITS = ["kg", "g", "l", "dl", "cl", "ml", "kpl", "pkt", "prk", "pss", "tlk", "rs", "plo",
         "pcs", "oz", "lb"]
_UNIT = "(" + "|".join(UNITS) + ")"
_NUMBER = r"(\d+(?:[.,]\d+)?)"
# re.ASCII: JavaScript's \d is ASCII only (Python's would also match e.g. Arabic digits).
_LEADING = re.compile("^" + _NUMBER + r"\s*(?:" + _UNIT + r"\.?)?\s+(.+)$", re.I | re.A)
_TRAILING = re.compile("^(.+?)\\s+" + _NUMBER + r"\s*(?:" + _UNIT + r"\.?)?$", re.I | re.A)
_PLUSES = re.compile(r"^(.+?)\s+(\d[^+]*(?:\+\s*\d[^+]*)+)$", re.A)
_TIMES = re.compile(r"^(.+?)\s+[x×]\s*(\d+)$", re.I | re.A)


def clean(text):
    return re.sub(r"\s+", " ", "" if text is None else str(text)).strip(" ")


def normalize(name):
    return clean(name).lower()


def _quantity(number, unit):
    return number + " " + unit.lower() if unit else number


def parse(text):
    s = clean(text)
    if s == "":
        return None
    m = _PLUSES.match(s)
    if m:
        return {"name": m.group(1), "quantity": re.sub(r"\s*\+\s*", " + ", clean(m.group(2)))}
    m = _TIMES.match(s)
    if m:
        return {"name": m.group(1), "quantity": m.group(2)}
    m = _LEADING.match(s)
    if m and m.group(3)[0] != "%":
        return {"name": m.group(3), "quantity": _quantity(m.group(1), m.group(2))}
    m = _TRAILING.match(s)
    if m:
        return {"name": m.group(1), "quantity": _quantity(m.group(2), m.group(3))}
    return {"name": s, "quantity": ""}


def _split_quantity(quantity):
    m = re.match(r"^(\d+(?:[.,]\d+)?)(?: (\S+))?$", clean(quantity), re.A)
    if not m:
        return None
    return {"number": float(m.group(1).replace(",", ".")), "comma": "," in m.group(1),
            "unit": (m.group(2) or "").lower()}


def _js_number(x):
    # String(Math.round(x * 1000) / 1000) in JavaScript.
    r = int(x * 1000 + 0.5) / 1000 if x >= 0 else -int(-x * 1000 + 0.5) / 1000
    return str(int(r)) if r == int(r) else repr(r)


def merge_quantities(old, added):
    old, added = clean(old), clean(added)
    if added == "":
        return old
    if old == "":
        return added
    a, b = _split_quantity(old), _split_quantity(added)
    if not a or not b or a["unit"] != b["unit"]:
        return old + " + " + added
    s = _js_number(a["number"] + b["number"])
    if a["comma"] or b["comma"]:
        s = s.replace(".", ",")
    return _quantity(s, b["unit"])


_NEXT = "(SELECT COALESCE(MAX(position), 0) + 1 FROM items WHERE collected = 0)"


def add(db, text, now):
    """storage.js add(): returns "empty" | "added" | "merged" | "restored"."""
    p = parse(text)
    if not p:
        return "empty"
    name, quantity = clean(p["name"]), clean(p["quantity"])
    key = normalize(name)
    with db:  # one transaction, like db.transaction() in the app
        row = db.execute("SELECT id, quantity FROM items WHERE name_key = ? AND collected = 0 "
                         "ORDER BY id LIMIT 1", [key]).fetchone()
        if row:
            db.execute("UPDATE items SET quantity = ? WHERE id = ?",
                       [merge_quantities(row[1], quantity), row[0]])
            status = "merged"
        else:
            row = db.execute("SELECT id FROM items WHERE name_key = ? "
                             "ORDER BY collected DESC, id DESC LIMIT 1", [key]).fetchone()
            if row:
                db.execute("UPDATE items SET name = ?, quantity = ?, collected = 0, added = ?, "
                           "position = " + _NEXT + " WHERE id = ?", [name, quantity, now, row[0]])
                status = "restored"
            else:
                db.execute("INSERT INTO items (name, name_key, quantity, added, position) "
                           "VALUES (?, ?, ?, ?, " + _NEXT + ")", [name, key, quantity, now])
                status = "added"
        if db.execute("UPDATE history SET name = ?, times = times + 1, last_used = ? "
                      "WHERE name_key = ?", [name, now, key]).rowcount == 0:
            db.execute("INSERT INTO history (name_key, name, times, last_used) VALUES (?, ?, 1, ?)",
                       [key, name, now])
    return status


def to_buy(db):
    return db.execute("SELECT name, quantity FROM items WHERE collected = 0 "
                      "ORDER BY position, added, id").fetchall()


def find_database():
    pattern = os.path.expanduser(
        "~/.local/share/fi.jmp/kauppalappu/QML/OfflineStorage/Databases/*.ini")
    for ini in glob.glob(pattern):
        c = configparser.ConfigParser()
        c.read(ini, encoding="utf-8")
        if c.get("General", "Name", fallback="") == "kauppalappu":
            return ini[:-len(".ini")] + ".sqlite"
    return None


def completion_data(db):
    """History and the keys on the list for the bash completion (see the top)."""
    history = db.execute("SELECT name, times, last_used FROM history").fetchall()
    history.sort(key=lambda h: (-h[1], -h[2], normalize(h[0])))
    lines = ["H\t%s\t%s" % (normalize(name), clean(name)) for name, _, _ in history]
    open_keys = {normalize(name) for name, _ in to_buy(db)}
    return lines + ["L\t" + k for k in sorted(open_keys)]


SEPARATOR = "\x1e"

WORDS = {"added": "added", "merged": "quantity merged", "restored": "back on the list"}


def main(argv):
    path = os.environ.get("LAPPU_DB") or find_database()
    if not path or not os.path.exists(path):
        print("Kauppalappu's database was not found: open Kauppalappu once on the phone.",
              file=sys.stderr)
        return 1
    db = sqlite3.connect(path, timeout=10)
    try:
        if db.execute("SELECT COUNT(*) FROM sqlite_master WHERE name = 'items'").fetchone()[0] == 0:
            print("The database has no items table: open Kauppalappu once on the phone.", file=sys.stderr)
            return 1
        now = int(os.environ.get("LAPPU_NOW") or time.time() * 1000)
        text = " ".join(argv)
        if os.environ.get("LAPPU_ARGS_B64"):  # from tools/lappu: no remote shell quoting
            text = base64.b64decode(os.environ["LAPPU_ARGS_B64"]).decode("utf-8")
        for part in re.split(r",\s+", text) if text.strip() else []:
            p = parse(part)
            status = add(db, part, now)
            if status != "empty":
                print("%s: %s%s" % (WORDS[status], p["name"],
                                    " (" + p["quantity"] + ")" if p["quantity"] else ""))
        rows = to_buy(db)
        print("To buy (%d):" % len(rows) if rows else "The list is empty.")
        for name, quantity in rows:
            print("  " + name + ("  " + quantity if quantity else ""))
        if os.environ.get("LAPPU_CACHE"):
            print(SEPARATOR)
            for line in completion_data(db):
                print(line)
    finally:
        db.close()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
