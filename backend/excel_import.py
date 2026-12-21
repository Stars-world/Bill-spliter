import re
from contextlib import closing
from decimal import Decimal
from io import BytesIO
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter

from .billing import MEMBER_LENGTH_ERROR, Pricing, line_amount, member_name_too_long, quantity_value


HEADERS = ["条目名称", "单价", "数量", "折扣", "金额", "备注"]
COUPON_PREFIX = re.compile(r"^(?:优惠券(?:[:：]|$)|【优惠券】)")
MAX_UPLOAD_BYTES = 5 * 1024 * 1024
MAX_UNPACKED_BYTES = 32 * 1024 * 1024


class InvalidBill(ValueError):
    pass


def _check_archive(content: bytes) -> None:
    if len(content) > MAX_UPLOAD_BYTES:
        raise InvalidBill("Excel 文件不能超过 5 MiB")
    with ZipFile(BytesIO(content)) as archive:
        entries = archive.infolist()
        if len(entries) > 512 or sum(entry.file_size for entry in entries) > MAX_UNPACKED_BYTES:
            raise InvalidBill("Excel 文件内容过多，解压后不能超过 32 MiB")
        if len(set(archive.namelist())) != len(entries):
            raise InvalidBill("Excel 文件包含重复的内部文件，请重新另存为 .xlsx")
        for entry in entries:
            if entry.flag_bits & 1 or entry.compress_type not in (ZIP_STORED, ZIP_DEFLATED):
                raise InvalidBill("不支持加密或使用特殊压缩格式的 Excel 文件")
            if entry.filename.lower().endswith("vbaproject.bin"):
                raise InvalidBill("不支持带宏的工作簿，请另存为 .xlsx")


def _cell_text(cell) -> str:
    value = cell.value
    if cell.data_type == "f":
        raise InvalidBill(f"{cell.coordinate} 含有公式，请粘贴为数值后再导入")
    if value is None:
        return ""
    if isinstance(value, str) and cell.data_type != "e":
        return value.strip()
    if cell.data_type != "n" or not isinstance(value, (int, float)):
        raise InvalidBill(f"{cell.coordinate} 请填写普通文本或数字，不支持日期、布尔值或错误值")
    number = Decimal(str(value))
    if "%" in cell.number_format:
        if cell.column != 4:
            raise InvalidBill(f"{cell.coordinate} 只有折扣列可以使用百分比")
        return format((number * 100).normalize(), "f") + "%"
    return format(number.normalize(), "f")


def _read_members(header: list[str]) -> list[str]:
    if header[:6] != HEADERS:
        raise InvalidBill("第 1 行前六列必须依次为：" + "、".join(HEADERS))
    members = header[6:]
    if len(members) > 32:
        raise InvalidBill("第 1 行最多填写 32 名成员")
    for column, name in enumerate(members, 7):
        if not name:
            raise InvalidBill(f"{get_column_letter(column)}1 成员姓名不能为空，请勿留空列")
        if member_name_too_long(name):
            raise InvalidBill(f"{get_column_letter(column)}1 {MEMBER_LENGTH_ERROR}")
        if members.count(name) > 1:
            raise InvalidBill(f"第 1 行成员姓名“{name}”重复")
    return members


def _coupon_cents(text: str, field: str) -> int:
    try:
        return -abs(line_amount(text, "1", ""))
    except ValueError as error:
        raise InvalidBill(str(error).replace("单价", field)) from error


def _read_coupon(name: str, values: list[str], members: list[str]) -> dict:
    price, quantity, discount, amount, note = values[1:6]
    if quantity and quantity_value(quantity) != 1:
        raise InvalidBill("优惠券数量须为 1 或留空")
    if discount:
        raise InvalidBill("优惠券的折扣列须留空")
    cents = _coupon_cents(amount or price, "优惠券金额")
    if not cents:
        raise InvalidBill("优惠券金额不能为 0")
    deductions = {
        member: _coupon_cents(text, f"成员“{member}”的减免金额")
        for member, text in zip(members, values[6:], strict=True) if text
    }
    if deductions and sum(deductions.values()) != cents:
        raise InvalidBill("成员减免金额合计须等于优惠券金额")
    return {
        "coupon": True,
        "name": name,
        "price": f"{Decimal(cents) / 100:.2f}",
        "quantity": "1",
        "discount": "",
        "override": None,
        "note": note,
        "shares": dict.fromkeys(deductions, 1),
        "locked": {member: f"{Decimal(value) / 100:.2f}" for member, value in deductions.items()},
    }


def read_item(values: list[str], members: list[str]) -> dict:
    if len(values) > len(HEADERS) + len(members):
        raise InvalidBill("存在未填写成员姓名的分配列，请检查第 1 行")
    values.extend([""] * (len(HEADERS) + len(members) - len(values)))
    name, price, quantity, discount, amount, note = values[:6]
    coupon = COUPON_PREFIX.match(name)
    if coupon:
        name = name[coupon.end():].strip() or "优惠券"
    if not name or len(name) > 80:
        raise InvalidBill("条目名称须为 1 至 80 个字符")
    if len(note) > 200:
        raise InvalidBill("备注不能超过 200 个字符")
    if not price and not amount:
        raise InvalidBill("请填写单价或金额")
    if coupon:
        return _read_coupon(name, values, members)
    stated = None
    if amount:
        try:
            stated = line_amount(amount, "1", "")
        except ValueError as error:
            raise InvalidBill(str(error).replace("单价", "金额")) from error
    if not price:
        if discount or quantity:
            raise InvalidBill("未填单价时，请将数量和折扣留空，只填金额")
        price = amount
    quantity = quantity or "1"
    calculated = line_amount(price, quantity, discount)
    if stated is not None and stated != calculated:
        gross = line_amount(price, quantity, "")
        if Decimal(price) < 0:
            raise InvalidBill("负金额不支持折扣，实付须等于原价")
        if not 0 <= stated <= gross:
            raise InvalidBill("实付须在 0 和原价之间")
        discount = f"{Decimal(gross - stated) / 100:.2f}"
    if discount and not Decimal(discount.removesuffix("%")):
        discount = ""
    elif discount and not discount.endswith("%"):
        discount = f"{Decimal(discount):.2f}"

    shares = {}
    for member, text in zip(members, values[6:], strict=True):
        if not text:
            continue
        if not re.fullmatch(r"[0-9]{1,5}", text):
            raise InvalidBill(f"成员“{member}”的份数须为 0 至 99999 的整数或留空")
        if int(text):
            shares[member] = int(text)
    return {
        "name": name,
        "price": price,
        "quantity": quantity,
        "discount": discount,
        "override": None,
        "note": note,
        "shares": shares,
    }


def preview_item(item: dict) -> dict:
    amount = Pricing(**{key: item[key] for key in Pricing.model_fields}).amount()
    return {**item, "amount": amount}


def parse_excel(content: bytes) -> dict:
    try:
        _check_archive(content)
        with closing(load_workbook(BytesIO(content), read_only=True, keep_links=False)) as workbook:
            if not workbook.sheetnames or workbook.sheetnames[0] != "账单":
                raise InvalidBill("第一张工作表必须命名为“账单”")
            sheet = workbook["账单"]
            sheet.reset_dimensions()
            members = []
            items = []
            rows = []
            for row_number, row in enumerate(sheet.iter_rows(), 1):
                if row_number > 1_048_576:
                    raise InvalidBill("工作表行号超出 Excel 限制，请重新另存为 .xlsx")
                values = [_cell_text(cell) for cell in row]
                while values and not values[-1]:
                    values.pop()
                if row_number == 1:
                    members = _read_members(values)
                elif values:
                    if len(items) >= 1000:
                        raise InvalidBill(f"第 {row_number} 行超出限制，每次最多导入 1000 条账单")
                    try:
                        items.append(read_item(values, members))
                    except ValueError as error:
                        raise InvalidBill(f"第 {row_number} 行：{error}") from error
                    rows.append({"序号": len(items), **dict(zip(HEADERS, values[:len(HEADERS)], strict=True))})
            if not items:
                raise InvalidBill("账单为空，请从第 2 行开始填写条目")
            return {"members": members, "items": items, "rows": rows}
    except InvalidBill:
        raise
    except Exception as error:
        raise InvalidBill("无法读取 Excel，请确认文件为完整、未加密的 .xlsx 工作簿") from error
