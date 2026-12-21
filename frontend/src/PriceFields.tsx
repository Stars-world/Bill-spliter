import { useId, type ComponentPropsWithRef, type ReactNode } from 'react'
import { asInput, changeBase, finishPayment, switchUnit, type DiscountUnit, type PriceDraft, type pricePreview } from './pricing'

type PriceInputProps = ComponentPropsWithRef<'input'> & {
  label: string; error?: string; tools?: ReactNode; fieldClass?: string; marked?: boolean
}

export function PriceInput({ label, error, tools, fieldClass = '', marked, ...props }: PriceInputProps) {
  const id = useId()
  const input = <input {...props} id={id} aria-invalid={!!error} aria-describedby={error ? id + '-error' : undefined} />
  return <div className={'price-field ' + fieldClass}>
    <label htmlFor={id}><span>{label}{marked && <span className="red" aria-hidden="true"> *</span>}</span></label>
    {tools ? <div className="discount-input">{input}{tools}</div> : input}
    {error && <span className="field-error" role="alert" id={id + '-error'}>{error}</span>}
  </div>
}

type Props = {
  draft: PriceDraft; change: (draft: PriceDraft) => void; coupon?: boolean
  preview: ReturnType<typeof pricePreview>; grouped?: boolean; reviewing?: boolean; initial?: string
  errors?: Partial<Record<'price' | 'quantity' | 'paid', string>>
}

export function PriceFields({ draft, change, coupon, preview, grouped, reviewing, initial, errors }: Props) {
  const { amount, value, field, error } = preview
  const paid = draft.paidText ?? (amount === undefined ? '' : asInput(amount))
  const priceLabel = reviewing ? '单价' : '单价（元）'
  const finish = () => { if (draft.paidText !== null) change(finishPayment(draft)) }
  function editDiscount(input: string) {
    const text = input.trim().replace('％', '%').replace('￥', '¥')
    const unit = text.endsWith('%') ? '%' : text.includes('¥') ? '¥' : draft.unit
    change({ ...draft, unit, discountText: text.replace(/^¥|[%¥]$/g, '').trim(), paidText: null, previousRate: undefined })
  }
  const unitButton = (unit: DiscountUnit) => <button type="button" aria-pressed={draft.unit === unit}
    title={unit === '%' ? '按原价百分比减免' : '按整行金额减免'}
    onClick={() => change(switchUnit(draft, unit))}>{unit}</button>
  return <>
    <PriceInput label={priceLabel} aria-label={priceLabel} inputMode="text" required marked={reviewing} value={draft.price} maxLength={reviewing ? 20 : undefined}
      error={errors?.price || (field === 'price' ? error : '')} data-initial={initial === 'price' ? '' : undefined}
      placeholder={reviewing ? '单价（元）' : '0.00'} title="可填负数，如退款或抹零" onBlur={finish}
      onChange={event => change(changeBase(draft, 'price', event.target.value))} />
    <PriceInput label="数量" aria-label="数量" inputMode="decimal" required marked={reviewing} value={draft.quantity} disabled={grouped} maxLength={reviewing ? 20 : undefined}
      error={errors?.quantity || (field === 'quantity' ? error : '')} data-initial={initial === 'quantity' ? '' : undefined}
      placeholder="填写数量" title={grouped ? '组合后可修改总数量' : '支持最多三位小数'} onBlur={finish}
      onChange={event => change(changeBase(draft, 'quantity', event.target.value))} />
    {!coupon && <PriceInput fieldClass="discount-field" label="折扣" inputMode="decimal" placeholder="选填" value={value}
      error={field === 'discount' ? error : ''} autoComplete="off" onChange={event => editDiscount(event.target.value)} tools={
        <div className="discount-unit" role="group" aria-label="折扣单位" data-unit={draft.unit}>
          {unitButton('%')}{unitButton('¥')}
        </div>
      } />}
    <PriceInput fieldClass="paid-field" label="实付（元）" error={errors?.paid || (field === 'paid' ? error : '')} aria-label="实付" inputMode="decimal" value={paid}
      placeholder="自动计算" autoComplete="off"
      onChange={event => change({ ...draft, discountText: '', paidText: event.target.value.trim(), previousRate: undefined })}
      onBlur={finish} />
  </>
}
