import { emptyPart, type Item, type Project } from './model'
import { asInput } from './pricing'

export const title = '周末野餐'
export const shop = '湖畔小铺'
export const members = ['小满', '阿泽', '可可', '南星']
export const products = [
  { name: '鲜榨果汁', price: 1200, quantity: 4 },
  { name: '野餐篮', price: 8000, quantity: 1 },
  { name: '水果拼盘', price: 3600, quantity: 1 },
]
export const total = products.reduce((sum, product) => sum + product.price * product.quantity, 0)

export function project(): Project {
  const items = products.map(({ name, price, quantity }, index): Item => ({
    name, price: asInput(price), quantity: String(quantity), receipt: shop, adjustment: false, note: '', discount: '',
    parts: [{ ...emptyPart(String(quantity)), shares: index ? Object.fromEntries(members.map(person => [person, 1])) : {} }],
  }))
  return { title, members: [...members], receipts: [shop], items, settled: false }
}

export function splitJuice(project: Project): Project {
  const [juice, ...others] = project.items
  const parts = [
    { ...emptyPart('2'), name: '橙汁', shares: { 小满: 1, 阿泽: 1 } },
    { ...emptyPart('2'), name: '西瓜汁' },
  ]
  return { ...project, items: [{ ...juice, parts }, ...others] }
}

export function priceBasket(project: Project, locked: Record<string, string>): Project {
  const [juice, basket, fruit] = project.items
  const priced: Item = { ...basket, parts: [{ ...basket.parts[0], mode: 'manual', locked }] }
  return { ...project, items: [juice, priced, fruit] }
}
