/**
 * What an Ontario seller has left after a sale: price minus the mortgage payout, commission
 * and its HST, and the closing costs. Pure arithmetic on numbers the seller types; no MLS data,
 * no estimate of the home's value.
 *
 * Sources, read 2026-12-23:
 *  - 13% HST on commission: CRA, "GST/HST special cases", real estate agents (services).
 *  - Commission is agreed between seller and brokerage, not fixed by anyone: RECO,
 *    "Signing a contract with a real estate brokerage".
 *  - Discharge fee up to $400, legal fees $400 to $2,500: FCAC, "Mortgage discharge".
 */
import { HST_RATE } from "@/lib/hst/newHomeRelief";

export interface SaleInputs {
  price: number;
  mortgage: number;
  /** Lender's charge for paying the mortgage out early. */
  penalty: number;
  /** Percent of the price, before HST: 4 means 4%. */
  commissionPct: number;
  legal: number;
  discharge: number;
  other: number;
}

export interface SaleResult {
  commission: number;
  commissionHst: number;
  /** Everything except the mortgage balance. */
  sellingCosts: number;
  /** Negative = the seller must bring money to the closing. */
  net: number;
}

const amount = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);

export function saleProceeds(i: SaleInputs): SaleResult {
  const price = amount(i.price);
  const commission = Math.round((price * Math.min(amount(i.commissionPct), 100)) / 100);
  const commissionHst = Math.round(commission * HST_RATE);
  const sellingCosts = commission + commissionHst + amount(i.penalty) + amount(i.legal) + amount(i.discharge) + amount(i.other);
  return { commission, commissionHst, sellingCosts, net: price - amount(i.mortgage) - sellingCosts };
}
