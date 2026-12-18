import {
  IDEASOL_INCOGNITO_BANK_ACCOUNT,
  IDEASOL_STANDARD_BANK_ACCOUNT,
} from "../incognitoSales";

export const invoiceBanks = {
  mbank: { name: "mBank", number: IDEASOL_STANDARD_BANK_ACCOUNT },
  bnp: { name: "BNP Paribas", number: IDEASOL_INCOGNITO_BANK_ACCOUNT },
} as const;

export type InvoiceBank = keyof typeof invoiceBanks;

export function isInvoiceBank(value: unknown): value is InvoiceBank {
  return typeof value === "string" && Object.hasOwn(invoiceBanks, value);
}
