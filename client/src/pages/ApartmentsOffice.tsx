import { OfficeProvider } from "@/components/apartments/officeApi";
import { trpc } from "@/lib/trpc";
import { OfficeScreens } from "./ApartmentsTeam";

/**
 * /apartments/office (Dec 24, 2026): an outside agent's own office, while their subscription is open. Linked
 * from their account page only; nothing public points here.
 *
 * It is the same set of screens the team uses, talking to the subscriber's own routes (apartments.office),
 * where the server scopes everything to them: their lists, leads, forms, leases and guest cards, and only
 * the pay they typed in themselves unless the owner's switch is on. Books and Load pay are not theirs.
 */
export default function ApartmentsOffice() {
  // The same question the screens ask, so it is asked once; here it only supplies their brokerage for the guest card and the other documents.
  const me = trpc.apartments.office.me.useQuery(undefined, { retry: false, staleTime: 60_000 });
  return <OfficeProvider value={{ subscriber: true, guestCard: me.data?.guestCard ?? null, documents: me.data?.documents ?? null }}><OfficeScreens /></OfficeProvider>;
}
