import re
from collections import Counter, defaultdict
from decimal import Decimal, ROUND_HALF_UP
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictInt, StringConstraints, field_validator, model_validator

MAX_CENTS = 9_999_999_999
Member = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=16)]
MEMBER_LENGTH_ERROR = "成员姓名最多 12 个字符，汉字占 2 个"
ReceiptName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=48)]
DEFAULT_RECEIPT = "账目 1"
Note = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
Weight = Annotated[StrictInt, Field(ge=0, le=99999)]


def member_name_too_long(name: str) -> bool:
    return sum(1 if character.isascii() else 2 for character in name) > 12


def decimal_value(text: str, places: int, field: str) -> Decimal:
    text = text.strip()
    if not re.fullmatch(rf"-?[0-9]{{1,12}}(?:\.[0-9]{{1,{places}}})?", text):
        raise ValueError(f"{field}应为数字，最多 {places} 位小数")
    return Decimal(text)


def quantity_value(text: str) -> Decimal:
    value = decimal_value(text, 3, "数量")
    if not 0 < value <= 9999:
        raise ValueError("数量须大于 0 且不超过 9999")
    return value


def line_amount(price: str, quantity: str, discount: str) -> int:
    unit = decimal_value(price, 2, "单价")
    if abs(unit) * 100 > MAX_CENTS:
        raise ValueError("单价绝对值不能超过 99,999,999.99 元")
    base = unit * quantity_value(quantity)
    discount = discount.strip()
    if discount:
        percent = discount.endswith("%")
        deduction = decimal_value(discount.removesuffix("%"), 6 if percent else 2, "折扣")
        if deduction < 0 or (percent and deduction > 100):
            raise ValueError("折扣不能为负，减免比例不能超过 100%")
        if base < 0 and deduction:
            raise ValueError("负金额不支持折扣")
        if percent:
            base -= base * deduction / 100
        else:
            base = base.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            if deduction > max(base, 0):
                raise ValueError("减免金额不能超过原价")
            base -= deduction
    cents = int((base * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))
    if abs(cents) > MAX_CENTS:
        raise ValueError("金额绝对值不能超过 99,999,999.99 元")
    return cents


def apportion(cents: int, weights: list[int]) -> list[int]:
    denominator = sum(weights)
    if denominator <= 0:
        raise ValueError("参与自动分配的总份数必须大于 0")
    portions, remainders = zip(*(divmod(abs(cents) * weight, denominator) for weight in weights))
    ranking = sorted(range(len(weights)), key=remainders.__getitem__, reverse=True)
    winners = set(ranking[:abs(cents) - sum(portions)])
    sign = -1 if cents < 0 else 1
    return [sign * (portion + (index in winners)) for index, portion in enumerate(portions)]


class Record(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")


class Pricing(Record):
    price: str = ""
    quantity: str
    discount: str = ""
    override: str | None = None

    @field_validator("override")
    @classmethod
    def reject_override(cls, value):
        if value:
            raise ValueError("实付不能单独覆盖，请修改折扣")
        return value

    def amount(self) -> int:
        return line_amount(self.price, self.quantity, self.discount)


class Part(Record):
    quantity: str
    name: str = Field(default="", max_length=48)
    shares: dict[Member, Weight] = Field(default_factory=dict, max_length=32)
    note: Note = ""
    mode: Literal["equal", "ratio", "manual", "spend"] = "equal"
    locked: dict[Member, str] = Field(default_factory=dict, max_length=32)
    order: list[Member] = Field(default_factory=list, max_length=32)
    review: bool = False

    @model_validator(mode="after")
    def validate_weights(self):
        if self.mode == "spend" and (self.shares or self.locked or self.order or self.review):
            raise ValueError("按消费分配的优惠券不能预设成员、金额、顺序或待确认状态")
        if self.mode != "ratio" and 0 in self.shares.values():
            raise ValueError("仅比例分配允许填写 0 份")
        return self


def allocate(part: Part, cents: int, members: list[str]) -> dict[str, int]:
    if part.mode == "spend":
        raise ValueError("按消费分配的优惠券需要根据完整账目计算")
    if len(set(members)) != len(members):
        raise ValueError("成员姓名不能重复")
    if part.shares.keys() - set(members) or part.locked.keys() - part.shares.keys():
        raise ValueError("请检查参与分配的成员")
    if not part.shares or part.review:
        return {}
    fixed = {name: line_amount(value, "1", "") for name, value in part.locked.items()}
    if any(part.shares[name] == 0 and value != 0 for name, value in fixed.items()):
        raise ValueError("0 份成员的指定金额必须为 0")
    if any((value < 0 if cents >= 0 else value > 0) for value in fixed.values()):
        raise ValueError("指定金额的正负号应与条目金额一致")
    remaining = cents - sum(fixed.values())
    if abs(sum(fixed.values())) > abs(cents):
        raise ValueError("指定金额合计不能超过条目金额")
    priority = dict.fromkeys([*part.order, *members])
    automatic = [name for name in priority if name in part.shares and name not in fixed]
    if part.mode == "manual" and automatic:
        raise ValueError("请填写所有参与人的金额")
    if not automatic:
        if not any(part.shares.values()):
            raise ValueError("总份数必须大于 0")
        if remaining:
            raise ValueError(f"指定金额合计与条目金额相差 {abs(remaining) / 100:.2f} 元")
        return fixed
    if part.mode == "equal":
        unit, extra = divmod(abs(remaining), len(automatic))
        sign = -1 if remaining < 0 else 1
        portions = [sign * unit] * len(automatic)
        portions[0] += sign * extra
    else:
        portions = apportion(remaining, [part.shares[name] for name in automatic])
    return {**fixed, **dict(zip(automatic, portions, strict=True))}


class Item(Pricing):
    uid: str = Field(default="", max_length=64, pattern="^[A-Za-z0-9_-]*$")
    name: str = Field(min_length=1, max_length=80)
    receipt: str = Field(default="", max_length=48)
    note: Note = ""
    adjustment: bool = False
    coupon: bool = False
    discountCorrection: str = ""
    parts: list[Part] = Field(min_length=1, max_length=9999)

    @field_validator("discountCorrection")
    @classmethod
    def reject_discount_correction(cls, value):
        if value:
            raise ValueError("折扣只能填写减免比例或金额，不能额外修正")
        return value

    @model_validator(mode="after")
    def validate_coupon(self):
        if not self.coupon:
            if any(part.mode == "spend" for part in self.parts):
                raise ValueError("仅优惠券支持按消费分配")
            return self
        if self.quantity != "1" or len(self.parts) != 1 or self.parts[0].quantity != "1":
            raise ValueError("优惠券数量须为 1，不能拆分")
        if self.discount or self.adjustment:
            raise ValueError("优惠券不支持折扣或矫正款项")
        if line_amount(self.price, "1", "") >= 0:
            raise ValueError("优惠券的金额须为负数")
        part = self.parts[0]
        if part.mode not in ("spend", "manual"):
            raise ValueError("优惠券仅支持按消费或自定义分配")
        if any(weight != 1 for weight in part.shares.values()):
            raise ValueError("自定义优惠券的参与人份数须为 1")
        if part.review and any(line_amount(value, "1", "") > 0 for value in part.locked.values()):
            raise ValueError("优惠券的指定金额不能为正数")
        return self


class People(Record):
    members: list[Member] = Field(max_length=32)

    @model_validator(mode="after")
    def unique_members(self):
        if len(set(self.members)) != len(self.members):
            raise ValueError("成员姓名不能重复")
        return self


class Project(People):
    title: str = Field(min_length=1, max_length=48)
    settled: bool = False
    receipts: list[ReceiptName] = Field(default_factory=list, max_length=2000)
    items: list[Item] = Field(default_factory=list, max_length=2000)

    @model_validator(mode="after")
    def collect_receipts(self):
        names = dict.fromkeys(self.receipts)
        identities = set()
        for index, item in enumerate(self.items):
            if not item.uid:
                item.uid = f"row-{index}"
            if item.uid in identities:
                raise ValueError("条目标识重复")
            identities.add(item.uid)
        if len(names) != len(self.receipts):
            raise ValueError("账目名称不能重复")
        for item in self.items:
            names.setdefault(item.receipt or DEFAULT_RECEIPT)
        if len(names) > 2000:
            raise ValueError("每张账单最多 2000 个账目")
        self.receipts = list(names)
        return self


def calculate(project: Project) -> dict:
    if sum(len(item.parts) for item in project.items) > 10000:
        raise ValueError("拆分后每张账单最多 10000 笔")
    spending = defaultdict(Counter)
    incomplete = set()
    rows = []
    total = 0
    volume = 0
    for item in project.items:
        amount = item.amount()
        total += amount
        volume += abs(amount)
        if volume > MAX_CENTS:
            raise ValueError("账单内所有条目的绝对金额之和不能超过 99,999,999.99 元")
        parts = []
        rows.append({"amount": amount, "parts": parts})
        if item.coupon and item.parts[0].mode == "spend":
            parts.append({"amount": amount, "allocations": {}})
            continue
        receipt = item.receipt or DEFAULT_RECEIPT
        if item.adjustment and (quantity_value(item.quantity) != 1 or item.discount):
            raise ValueError("矫正款项仅支持填写金额")
        quantities = [int(quantity_value(part.quantity) * 1000) for part in item.parts]
        if sum(quantities) != quantity_value(item.quantity) * 1000:
            raise ValueError(f"{item.name}：拆分数量与总数不符")
        for part, cents in zip(item.parts, apportion(amount, quantities), strict=True):
            try:
                allocations = allocate(part, cents, project.members)
            except ValueError as error:
                raise ValueError(f"{item.name}：{error}") from error
            if not item.coupon:
                if not allocations:
                    incomplete.add(receipt)
                spending[receipt].update(allocations)
            parts.append({"amount": cents, "allocations": allocations})

    totals = dict.fromkeys(project.members, 0)
    pending = 0
    for item, row in zip(project.items, rows, strict=True):
        if item.coupon:
            receipt = item.receipt or DEFAULT_RECEIPT
            net = spending[receipt]
            basis = {} if receipt in incomplete else {name: net[name] for name in project.members if net[name] > 0}
            coupon = row["parts"][0]
            coupon["basis"] = basis
            if item.parts[0].mode == "spend" and basis:
                portions = apportion(row["amount"], list(basis.values()))
                coupon["allocations"] = dict(zip(basis, portions, strict=True))
        for result in row["parts"]:
            if not result["allocations"]:
                pending += 1
            for name, value in result["allocations"].items():
                totals[name] += value
    if project.settled and (pending or not rows):
        raise ValueError("请完成所有条目的分配后再结算")
    return {"total": total, "pending": pending, "totals": totals, "rows": rows}
