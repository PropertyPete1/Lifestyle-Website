import { createContext, useContext } from "react";
import type { DocumentBrokerage, GuestCardBrokerage } from "@shared/apartmentsLeasing";
import { trpc } from "@/lib/trpc";

/**
 * Who is using the office screens (Dec 24, 2026): someone on the team, or an outside agent on the subscription.
 *
 * The screens are the same for both. What differs is where they talk to: the team's routes
 * (apartments.locator) or the subscriber's own (apartments.office). Every route a subscriber's screen uses
 * exists under apartments.office with the same name and shape, and the server decides what each one may
 * return; the screens that have no subscriber route (Books, Leases, Load pay, adding a community) are not
 * shown to them at all.
 */
export type OfficeWho = {
  subscriber: boolean;
  /** A subscriber's own brokerage as it prints on a guest card. Null for the team (ours prints) and until their details are complete. */
  guestCard: GuestCardBrokerage | null;
  /** A subscriber's own brokerage as it prints on the lease confirmation and the invoices. Null for the team (ours prints) and until "How my brokerage is paid" is filled in. */
  documents: DocumentBrokerage | null;
};
const OfficeContext = createContext<OfficeWho>({ subscriber: false, guestCard: null, documents: null });
export const OfficeProvider = OfficeContext.Provider;

type TeamApi = typeof trpc.apartments.locator;

export function useOffice() {
  const who = useContext(OfficeContext);
  const utils = trpc.useUtils();
  type TeamUtils = typeof utils.apartments.locator;
  return {
    ...who,
    api: who.subscriber ? (trpc.apartments.office as unknown as TeamApi) : trpc.apartments.locator,
    officeUtils: who.subscriber ? (utils.apartments.office as unknown as TeamUtils) : utils.apartments.locator,
  };
}
