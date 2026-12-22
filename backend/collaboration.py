from dataclasses import dataclass, field
from threading import RLock
from time import monotonic, time_ns
from uuid import uuid4

from pydantic import Field

from .billing import Item, Part, Project, Record, allocate, apportion, calculate, quantity_value


class RowEdit(Record):
    before: Item | None = None
    after: Item | None = None
    previous: str = Field(default="", max_length=64)


class Edit(Record):
    stamp: int = Field(ge=0)
    title: str | None = None
    members: list[str] | None = None
    previous_members: list[str] | None = None
    receipts: list[str] | None = None
    previous_receipts: list[str] | None = None
    rows: list[RowEdit] = Field(default_factory=list, max_length=4000)


def clock():
    return time_ns() // 1000


@dataclass
class Room:
    version: int
    saved: Project
    updated: str
    current: Project = field(init=False)
    revision: str = field(default_factory=lambda: uuid4().hex)
    clients: dict[str, float] = field(default_factory=dict)
    stamps: dict[tuple, int] = field(default_factory=dict)
    renamed: dict[str, str] = field(default_factory=dict)

    def __post_init__(self):
        self.current = self.saved

    def snapshot(self, version):
        result = {"clock": clock(), "revision": self.revision, "version": self.version, "project": self.current,
                  "fresh": not self.stamps and self.saved == self.current}
        if version != self.version:
            result.update(saved=self.saved, updated=self.updated)
        return result

    def publish(self, edits: list[Edit]):
        stamps = self.stamps.copy()
        renamed = self.renamed.copy()
        project = self.current
        for edit in edits:
            project = merge(project, edit, stamps, renamed)
        calculate(project)
        self.current, self.stamps, self.renamed = project, stamps, renamed
        self.revision = uuid4().hex


def merge(project: Project, edit: Edit, stamps: dict, renamed: dict[str, str]) -> Project:
    stamp = min(edit.stamp, clock())

    def take(*key):
        if stamp < stamps.get(key, 0):
            return False
        stamps[key] = stamp
        return True

    def merge_list(key, current, previous, requested):
        if requested is None:
            return current
        if previous is None:
            return requested if take(key) else current
        removed = {name for name in set(previous) - set(requested) if take(key, name)}
        result = [name for name in current if name not in removed]
        known = set(previous)
        for index, name in enumerate(requested):
            if name not in known and take(key, name) and name not in result:
                result.insert(index if index < len(previous) else len(result), name)
        return result

    title = edit.title if edit.title is not None and take('title') else project.title
    members = merge_list('members', project.members, edit.previous_members, edit.members)
    previous = edit.previous_receipts
    requested = edit.receipts
    receipts = project.receipts
    if previous and requested and len(previous) == len(requested):
        for old, new in zip(previous, requested, strict=True):
            if old == new:
                continue
            current = renamed.get(old, old)
            if current not in receipts or new in receipts or not take('receipts', current):
                continue
            receipts = [new if receipt == current else receipt for receipt in receipts]
            renamed.pop(new, None)
            for name in list(renamed):
                if renamed[name] == current:
                    renamed[name] = new
            renamed[current] = new
            stamps['receipts', new] = stamp
    else:
        receipts = merge_list('receipts', project.receipts, previous, requested)
        for receipt in receipts:
            renamed.pop(receipt, None)
    rows = {item.uid: item for item in project.items}
    order = list(rows)
    for change in edit.rows:
        before, after = change.before, change.after
        source = before or after
        if not source or not source.uid or (after and after.uid != source.uid):
            raise ValueError('条目标识不匹配')
        uid = source.uid
        if stamp < stamps.get((uid, 'structure'), 0):
            continue
        existing = rows.get(uid)
        if existing and before and after:
            rows[uid] = merge_item(existing, before, after, take, stamps, stamp)
            if before.receipt != after.receipt and rows[uid].receipt == after.receipt:
                order.remove(uid)
                order.insert(order.index(change.previous) + 1 if change.previous in order else 0, uid)
        elif stamp >= stamps.get((uid, 'last'), 0) and take(uid, 'structure'):
            if not after:
                if existing:
                    order.remove(uid)
                    del rows[uid]
            elif not existing:
                offset = order.index(change.previous) + 1 if change.previous in rows else 0
                order.insert(offset, uid)
                rows[uid] = after
        stamps[uid, 'last'] = max(stamp, stamps.get((uid, 'last'), 0))
    items = [rows[uid] for uid in order]
    if renamed:
        items = [item.model_copy(update={'receipt': renamed[item.receipt]}) if item.receipt in renamed else item for item in items]
    assigned = {name for item in items for part in item.parts for name in part.shares}
    members = list(dict.fromkeys([*members, *(name for name in project.members if name in assigned)]))
    if assigned - set(members):
        items = [remove_absent(item, members) for item in items]
    return Project(title=title, receipts=receipts, members=members, items=items)


def remove_absent(item: Item, members: list[str]):
    parts = []
    for part in item.parts:
        if part.shares.keys() - set(members):
            part = part.model_copy(update={
                'shares': {name: weight for name, weight in part.shares.items() if name in members},
                'locked': {name: amount for name, amount in part.locked.items() if name in members},
                'order': [name for name in part.order if name in members], 'review': part.mode != 'equal',
            })
        parts.append(part)
    return item.model_copy(update={'parts': parts})


def merge_item(current: Item, before: Item, after: Item, take, stamps, stamp):
    uid = current.uid
    changes = {}
    for key in ('name', 'note', 'receipt'):
        if getattr(before, key) != getattr(after, key) and take(uid, key):
            changes[key] = getattr(after, key)
    pricing = ('price', 'discount', 'adjustment', 'quantity', 'coupon')
    if any(getattr(before, key) != getattr(after, key) for key in pricing) and take(uid, 'price'):
        changes.update({key: getattr(after, key) for key in pricing})
    if before.parts != after.parts and stamp >= stamps.get((uid, 'split'), 0):
        if len(before.parts) != len(after.parts) or len(current.parts) != len(after.parts):
            if stamp >= stamps.get((uid, 'allocation'), 0) and take(uid, 'split'):
                changes['parts'] = after.parts
                changes['quantity'] = after.quantity
        else:
            parts = zip(current.parts, before.parts, after.parts, strict=True)
            changes['parts'] = [merge_part((uid, index), part, old, new, take, stamps, stamp)
                                for index, (part, old, new) in enumerate(parts)]
        stamps[uid, 'allocation'] = max(stamp, stamps.get((uid, 'allocation'), 0))
    result = current.model_copy(update=changes)
    if len(result.parts) == 1 and result.quantity != result.parts[0].quantity:
        result.parts = [result.parts[0].model_copy(update={'quantity': result.quantity})]
    if current != before and any(part.locked for part in result.parts):
        amounts = apportion(result.amount(), [int(quantity_value(part.quantity) * 1000) for part in result.parts])
        result.parts = list(result.parts)
        for index, (part, amount) in enumerate(zip(result.parts, amounts, strict=True)):
            if part.locked and not part.review:
                try:
                    allocate(part, amount, list(part.shares))
                except ValueError:
                    result.parts[index] = part.model_copy(update={'review': True})
    return Item.model_validate(result.model_dump())


def merge_part(key, current: Part, before: Part, after: Part, take, stamps, stamp):
    changes = {}
    for name in ('name', 'note'):
        if getattr(before, name) != getattr(after, name) and take(*key, name):
            changes[name] = getattr(after, name)
    allocation = ('mode', 'locked', 'shares', 'order', 'review')
    if any(getattr(before, name) != getattr(after, name) for name in allocation):
        toggled = before.shares.keys() ^ after.shares.keys()
        equal = before.mode == 'equal' and not (before.locked or after.locked or current.locked)
        simple = before.mode == after.mode == current.mode and (equal or (toggled and after.review))
        if simple and stamp >= stamps.get((*key, 'mode'), 0):
            shares = current.shares.copy()
            for person in toggled:
                if take(*key, 'person', person):
                    if person in after.shares:
                        shares[person] = 1
                    else:
                        shares.pop(person, None)
            order = after.order if before.order != after.order and take(*key, 'order') else current.order
            locked = {name: value for name, value in current.locked.items() if name in shares}
            changes.update(shares=shares, locked=locked, order=[person for person in order if person in shares])
            if before.review != after.review and take(*key, 'review'):
                changes['review'] = after.review
        elif stamp >= stamps.get((*key, 'last'), 0) and take(*key, 'mode'):
            changes.update({name: getattr(after, name) for name in allocation})
        stamps[*key, 'last'] = max(stamp, stamps.get((*key, 'last'), 0))
    return current.model_copy(update=changes)


lock = RLock()
rooms: dict[str, Room] = {}


def expire():
    now = monotonic()
    for identity, room in list(rooms.items()):
        room.clients = {client: seen for client, seen in room.clients.items() if now - seen < 45}
        if not room.clients:
            del rooms[identity]
