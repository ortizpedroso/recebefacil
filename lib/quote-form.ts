import { z } from "zod";
import { DomainError } from "./errors";
import { cents, parseReais } from "./money";
import { LINE_KINDS, PAYMENT_KINDS, type QuoteInput } from "./quote";

// O que a tela manda: valores em texto, como a pessoa digitou. A conversão para centavos é feita uma vez, aqui.
export const quoteFormSchema = z.object({
  clientId: z.string(),
  contactLabel: z.string().max(80),
  contactPhone: z.string().max(30),
  quotedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  serviceStart: z.string().max(10),
  serviceEnd: z.string().max(10),
  paymentKind: z.enum(PAYMENT_KINDS),
  notIncluded: z.string().max(2000),
  notes: z.string().max(2000),
  lines: z
    .array(
      z.object({
        catalogItemId: z.string().nullable(),
        description: z.string().max(200),
        includes: z.string().max(1000),
        kind: z.enum(LINE_KINDS),
        quantity: z.string().max(8),
        unit: z.string().max(20),
        removable: z.boolean(),
        saveToCatalog: z.boolean().optional(),
      }),
    )
    .max(40),
});

export type QuoteForm = z.infer<typeof quoteFormSchema>;

export function toQuoteInput(form: QuoteForm): QuoteInput {
  return {
    ...form,
    lines: form.lines.map((line) => {
      const quantity = Number(line.quantity);
      let unitCents;
      try {
        unitCents = parseReais(line.unit);
      } catch {
        throw new DomainError(`Valor inválido em "${line.description || "item sem nome"}".`);
      }
      if (!Number.isInteger(quantity)) throw new DomainError(`Quantidade inválida em "${line.description || "item sem nome"}".`);
      return { catalogItemId: line.catalogItemId, description: line.description, includes: line.includes, kind: line.kind, quantity, unitCents: cents(unitCents), removable: line.removable, saveToCatalog: line.saveToCatalog === true };
    }),
  };
}
