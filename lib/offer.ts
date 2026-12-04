// Contas da campanha, sem banco: servem ao servidor e às telas.
export type Discount = { discountPercent: number; discountMonths: number };
export type Offer = { promotionId: string | null; name: string; percentOff: number; months: number; endsOn: string | null; spotsLeft: number | null };

export const discountedCents = (fullCents: number, percentOff: number): number => Math.round((fullCents * (100 - percentOff)) / 100);

// A mensalidade com desconto vale até a última mensalidade com desconto ser paga. Depois, o preço cheio.
export function monthlyCents(fullCents: number, discount: Discount, paidCount: number): number {
  return discount.discountPercent > 0 && paidCount < discount.discountMonths ? discountedCents(fullCents, discount.discountPercent) : fullCents;
}
