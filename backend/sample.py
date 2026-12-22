from .billing import Item, Part, Project


def restore_demo_group_names(project: Project) -> None:
    groups = {("营地租赁", "双人帐篷"): {"靠海", "林荫下"}, ("烧烤采购", "气泡水"): {"青柠味", "白桃味"}}
    for item in project.items:
        if (item.receipt == "营地租赁" and item.name == "皮划艇租赁" and len(item.parts) == 1
                and not item.note and item.parts[0].note == "按使用小时分摊"):
            item.note, item.parts[0].note = item.parts[0].note, ""
        names = groups.get((item.receipt, item.name))
        if not names or len(item.parts) != 2 or {part.note for part in item.parts} != names:
            continue
        for part in item.parts:
            if not part.name:
                part.name, part.note = part.note, ""


def example_project() -> Project:
    members = ["小林", "阿杰", "可可", "晨曦"]
    camp, market, breakfast = "营地租赁", "烧烤采购", "返程早餐"

    def equal(*people: str, quantity: str = "1", name: str = "") -> Part:
        return Part(quantity=quantity, shares=dict.fromkeys(people or members, 1), name=name)

    def manual(amounts: dict[str, str]) -> Part:
        return Part(quantity="1", mode="manual", shares=dict.fromkeys(amounts, 1), locked=amounts)

    return Project(title="海边露营计划", members=members, items=[
        Item(receipt=camp, name="营地使用费", price="120", quantity="1", discount="20", parts=[Part(quantity="1")]),
        Item(receipt=camp, name="皮划艇租赁", price="30", quantity="4", note="按使用小时分摊", parts=[
            Part(quantity="4", mode="ratio", shares={"小林": 2, "阿杰": 1, "晨曦": 1}),
        ]),
        Item(receipt=camp, name="露营装备加租", price="56", quantity="1", note="天幕、折叠桌、营灯",
             parts=[manual({"小林": "26", "可可": "18", "晨曦": "12"})]),
        Item(receipt=camp, name="双人帐篷", price="88", quantity="2", discount="10%", parts=[
            equal("小林", "阿杰", name="靠海"),
            equal("可可", "晨曦", name="林荫下"),
        ]),
        Item(receipt=camp, name="装备租赁券", price="-6", quantity="1", coupon=True,
             parts=[manual({"小林": "-3", "可可": "-2", "晨曦": "-1"})]),

        Item(receipt=market, name="烧烤食材套餐", price="168", quantity="1", note="含木炭和调料", parts=[equal()]),
        Item(receipt=market, name="西瓜", price="7.80", quantity="2.35", note="按公斤称重", parts=[equal(quantity="2.35")]),
        Item(receipt=market, name="气泡水", price="8", quantity="5", parts=[
            equal("小林", "可可", quantity="2", name="青柠味"),
            Part(quantity="3", mode="ratio", shares={"阿杰": 2, "晨曦": 1}, name="白桃味"),
        ]),
        Item(receipt=market, name="保冷冰袋", price="6", quantity="3", parts=[equal(quantity="3")]),
        Item(receipt=market, name="冰袋退货", price="-6", quantity="1", note="退回未拆封的 1 袋", parts=[equal()]),
        Item(receipt=market, name="满 200 减 40", price="-40", quantity="1", coupon=True,
             parts=[Part(quantity="1", mode="spend")]),

        Item(receipt=breakfast, name="海鲜面", price="28", quantity="3", parts=[equal("小林", "阿杰", "晨曦", quantity="3")]),
        Item(receipt=breakfast, name="鲜虾馄饨", price="22", quantity="1", parts=[equal("可可")]),
        Item(receipt=breakfast, name="现磨豆浆", price="5", quantity="4", parts=[equal(quantity="4")]),
    ])
